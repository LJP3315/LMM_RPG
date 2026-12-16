/**
 * 流式文字显示队列。
 *
 * 职责分离：
 * - receivedText：网络层已经收到的完整原始文本（不裁剪、不改写）
 * - displayedText：已经展示到界面的文本
 * - pendingText：尚未展示的缓冲文本（待展示队列 + 暂存的最后一个字素簇）
 *
 * 队列独立于 Vue / Pinia 响应式状态，通过 onDisplay 回调通知界面更新。
 * 使用链式 setTimeout 实现逐字弹出：默认每 30ms 展示 1 个字素簇；
 * 遇到逗号、句号等标点会额外停顿，避免机械感；
 * 积压超过 softLimit 后按积压量自动加速（此时跳过标点停顿），避免落后模型生成速度。
 * finish() 表示网络已结束：不再接收增量，但会继续按节奏展示剩余文本，排空后 resolve；
 * flush() 立即展示全部剩余文本（跳过动画 / 切换场景）；
 * stop() 丢弃未展示内容，仅保留已经展示的文本。
 */

export const STREAM_DISPLAY_DEFAULTS = Object.freeze({
  /** 基础展示间隔（毫秒） */
  intervalMs: 30,
  /** 逐字节奏：每 tick 展示 1 个字素簇（可通过 initialMaxStep 调整为 1～2 个） */
  initialMinStep: 1,
  initialMaxStep: 1,
  /** 逗号、顿号、分号、冒号等句内标点后的额外停顿（毫秒） */
  clausePauseMs: 90,
  /** 句号、问号、感叹号、省略号等句末标点后的额外停顿（毫秒） */
  sentencePauseMs: 180,
  /** 积压超过该数量后开始加速，并跳过标点停顿 */
  softLimit: 12,
  /** 每积压 accelerationWindow 个字素簇，额外多展示 1 个 */
  accelerationWindow: 8,
  /** 单次 tick 最多展示的字素簇数量，避免长文本一次写入过多 DOM */
  maxStep: 2048,
});

const CLAUSE_PUNCTUATION = new Set(['，', '、', '；', '：', ',', ';', ':', '—']);
const SENTENCE_PUNCTUATION = new Set(['。', '！', '？', '!', '?', '…', '.']);

const GRAPHEME_SEGMENTER =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

/**
 * 按 Unicode 字素簇拆分文本，避免拆断 emoji、组合字符、代理对等。
 * 不支持 Intl.Segmenter 的环境退化为按码点（Array.from）拆分。
 * @param {string} text
 * @returns {string[]}
 */
export function splitGraphemes(text) {
  if (typeof text !== 'string' || text.length === 0) return [];
  if (GRAPHEME_SEGMENTER) {
    const clusters = [];
    for (const { segment } of GRAPHEME_SEGMENTER.segment(text)) {
      clusters.push(segment);
    }
    return clusters;
  }
  return Array.from(text);
}

export class StreamDisplayQueue {
  constructor(options = {}) {
    const config = { ...STREAM_DISPLAY_DEFAULTS, ...options };
    this.intervalMs = config.intervalMs;
    this.initialMinStep = config.initialMinStep;
    this.initialMaxStep = config.initialMaxStep;
    this.clausePauseMs = config.clausePauseMs;
    this.sentencePauseMs = config.sentencePauseMs;
    this.softLimit = config.softLimit;
    this.accelerationWindow = config.accelerationWindow;
    this.maxStep = config.maxStep;
    this.onDisplay = typeof options.onDisplay === 'function' ? options.onDisplay : null;

    /** 网络层已接收的完整原始文本 */
    this.receivedText = '';
    this._displayedText = '';
    /** 等待展示的字素簇队列（用 head 指针避免频繁 shift） */
    this._queue = [];
    this._head = 0;
    /** 暂存的最后一个字素簇，等待下一个增量或下一次 tick 再提交 */
    this._carry = '';
    this._timer = null;
    this._tickCount = 0;
    this._paused = false;
    /** 网络已结束（finish / stop）或已销毁，不再接收 append */
    this._finished = false;
    this._disposed = false;
    /** finish() 返回的 Promise：剩余文本全部展示完成、被 stop 或 dispose 时 resolve */
    this._finishPromise = null;
    this._finishResolve = null;
  }

  /** 已经展示到界面的文本 */
  get displayedText() {
    return this._displayedText;
  }

  /** 尚未展示的缓冲文本（已入队 + 暂存字素簇） */
  get pendingText() {
    if (this._head >= this._queue.length) return this._carry;
    return this._queue.slice(this._head).join('') + this._carry;
  }

  /** 尚未展示的字素簇数量 */
  get pendingCount() {
    return this._queue.length - this._head + (this._carry ? 1 : 0);
  }

  /** 是否仍在接收新的增量（finish / stop / dispose 之后为 false） */
  get isActive() {
    return !this._disposed && !this._finished;
  }

  _hasPending() {
    return this._head < this._queue.length || this._carry !== '';
  }

  /**
   * 追加一段网络增量：立即写入接收缓冲区并拆分为字素簇入队。
   * 不会丢弃或改写任何原始字符。
   * @param {string} delta
   */
  append(delta) {
    if (this._disposed || this._finished) return;
    if (typeof delta !== 'string' || delta.length === 0) return;
    this.receivedText += delta;

    // 与上一个增量暂存的最后一个字素簇合并后再切分，
    // 避免网络分片恰好落在代理对 / ZWJ emoji / 组合字符中间时被拆断
    const clusters = splitGraphemes(this._carry + delta);
    this._carry = '';
    if (clusters.length > 0) {
      this._carry = clusters.pop();
      for (let index = 0; index < clusters.length; index += 1) {
        this._queue.push(clusters[index]);
      }
    }
    this._scheduleTick();
  }

  _scheduleTick(delay = this.intervalMs) {
    if (this._paused || this._disposed || this._timer !== null) return;
    if (!this._hasPending()) return;
    this._timer = globalThis.setTimeout(() => {
      this._timer = null;
      this._tick();
    }, delay);
  }

  _cancelTimer() {
    if (this._timer === null) return;
    globalThis.clearTimeout(this._timer);
    this._timer = null;
  }

  _releaseCarry() {
    if (!this._carry) return;
    this._queue.push(this._carry);
    this._carry = '';
  }

  /**
   * 计算本次 tick 展示的字素簇数量：
   * - 队列未积压：按基础节奏（默认逐字 1 个）
   * - 队列积压：随积压量线性加速，直到 maxStep 上限
   */
  _computeStep(backlog) {
    const span = Math.max(1, this.initialMaxStep - this.initialMinStep + 1);
    const base = this.initialMinStep + (this._tickCount % span);
    if (backlog <= this.softLimit) return Math.min(base, backlog);
    const pressure = Math.ceil((backlog - this.softLimit) / this.accelerationWindow);
    return Math.min(backlog, base + pressure, this.maxStep);
  }

  /** 根据刚展示的字素簇计算标点额外停顿；积压加速时不额外停顿 */
  _pauseAfter(lastCluster, backlog) {
    if (backlog > this.softLimit) return 0;
    if (SENTENCE_PUNCTUATION.has(lastCluster)) return this.sentencePauseMs;
    if (CLAUSE_PUNCTUATION.has(lastCluster)) return this.clausePauseMs;
    return 0;
  }

  _resolveFinish() {
    const resolve = this._finishResolve;
    this._finishResolve = null;
    if (resolve) resolve(this._displayedText);
  }

  _completeIfDrained() {
    if (!this._finished || this._disposed) return;
    if (this._hasPending()) return;
    this._resolveFinish();
  }

  _tick() {
    if (this._paused || this._disposed) return;
    this._releaseCarry();
    const backlog = this._queue.length - this._head;
    if (backlog <= 0) {
      this._completeIfDrained();
      return;
    }

    const step = this._computeStep(backlog);
    const end = Math.min(this._queue.length, this._head + step);
    let chunk = '';
    for (let index = this._head; index < end; index += 1) {
      chunk += this._queue[index];
    }
    const lastCluster = this._queue[end - 1];
    this._head = end;
    this._tickCount += 1;
    this._compactQueue();
    this._displayedText += chunk;
    this._emit(chunk);

    // 展示回调里可能触发 stop / flush / dispose / pause
    if (this._disposed || this._paused) return;
    const remaining = this._queue.length - this._head + (this._carry ? 1 : 0);
    if (remaining > 0) {
      const pause = this._pauseAfter(lastCluster, remaining);
      this._scheduleTick(this.intervalMs + pause);
    } else {
      this._tickCount = 0;
      this._completeIfDrained();
    }
  }

  _compactQueue() {
    if (this._head >= this._queue.length) {
      this._queue = [];
      this._head = 0;
    } else if (this._head >= 1024) {
      this._queue = this._queue.slice(this._head);
      this._head = 0;
    }
  }

  _emit(chunk) {
    if (!this.onDisplay) return;
    try {
      this.onDisplay(this._displayedText, chunk);
    } catch {
      // 展示回调异常不应中断队列调度
    }
  }

  /**
   * 立即展示所有剩余内容并清理定时器（跳过动画 / 切换场景时调用）。
   * 队列仍可继续接收增量；若已调用 finish()，会立即完成 finish Promise。
   */
  flush() {
    if (this._disposed) return this._displayedText;
    this._cancelTimer();
    this._releaseCarry();
    const rest = this._head < this._queue.length ? this._queue.slice(this._head).join('') : '';
    this._queue = [];
    this._head = 0;
    this._tickCount = 0;
    if (rest) {
      this._displayedText += rest;
      this._emit(rest);
    }
    if (this._finished) this._completeIfDrained();
    return this._displayedText;
  }

  /**
   * 收到 done：停止接收新内容，继续按逐字节奏展示剩余文本。
   * 全部展示完成后 Promise resolve 为最终展示文本；重复调用返回同一个 Promise。
   * @returns {Promise<string>}
   */
  finish() {
    if (this._disposed || this._finished) {
      return this._finishPromise || Promise.resolve(this._displayedText);
    }
    this._finished = true;
    this._releaseCarry();
    this._finishPromise = new Promise((resolve) => {
      this._finishResolve = resolve;
    });
    if (this._hasPending()) {
      this._scheduleTick();
    } else {
      this._resolveFinish();
    }
    return this._finishPromise;
  }

  /** 用户主动停止：清理调度，丢弃未展示内容，仅保留已经展示的文本 */
  stop() {
    if (this._disposed) return this._displayedText;
    this._finished = true;
    this._cancelTimer();
    this._queue = [];
    this._head = 0;
    this._carry = '';
    this._tickCount = 0;
    this._resolveFinish();
    return this._displayedText;
  }

  /** 暂停调度（组件卸载 / 切场景时调用），清理定时器并保留队列内容以便恢复 */
  pause() {
    if (this._disposed) return;
    this._paused = true;
    this._cancelTimer();
  }

  /** 恢复调度（组件重新挂载时调用） */
  resume() {
    if (this._disposed || !this._paused) return;
    this._paused = false;
    if (this._hasPending()) {
      this._scheduleTick();
    } else {
      this._completeIfDrained();
    }
  }

  /** 异常 / 销毁：清理定时器、队列、回调与未完成的 finish Promise */
  dispose() {
    this._finished = true;
    this._disposed = true;
    this._cancelTimer();
    this._queue = [];
    this._head = 0;
    this._carry = '';
    this._tickCount = 0;
    this._resolveFinish();
    this.onDisplay = null;
  }
}

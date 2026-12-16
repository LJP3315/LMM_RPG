/**
 * 增量 SSE 解析器（配合 fetch + ReadableStream 使用）。
 * 处理被任意切分的网络分片，支持注释行（心跳）、多行 data 与 CRLF。
 *
 * @param {(event: { event: string, data: string }) => void} onEvent
 */
export function createSseParser(onEvent) {
  let buffer = '';
  let eventName = '';
  let dataLines = [];

  function dispatch() {
    const type = eventName || 'message';
    const hasData = dataLines.length > 0;
    const data = dataLines.join('\n');
    eventName = '';
    dataLines = [];
    if (hasData) onEvent({ event: type, data });
  }

  function processLine(rawLine) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line === '') {
      dispatch();
      return;
    }
    if (line.startsWith(':')) return; // 注释行 / 心跳

    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);

    if (field === 'event') eventName = value;
    else if (field === 'data') dataLines.push(value);
  }

  return {
    /** 喂入一段已解码的文本分片 */
    push(chunk) {
      if (typeof chunk !== 'string' || !chunk) return;
      buffer += chunk;
      let index = buffer.indexOf('\n');
      while (index !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        processLine(line);
        index = buffer.indexOf('\n');
      }
    },

    /** 流结束时调用：处理最后一行与尚未派发的事件 */
    end() {
      if (buffer) {
        processLine(buffer);
        buffer = '';
      }
      dispatch();
    },
  };
}

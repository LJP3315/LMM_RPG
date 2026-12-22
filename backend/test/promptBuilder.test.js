import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AFTERSTORY_OUTPUT_RULES,
  AFTERSTORY_RULES,
  OUTPUT_RULES,
  STORY_RULES,
  buildHistoryWindow,
  buildPrompt,
  buildSystemPrompt,
  renderAfterstorySection,
  renderMemorySection,
  renderStorySection,
} from '../src/services/promptBuilder.js';
import { LIMITS } from '../src/config/limits.js';

const NOW = Date.parse('2026-12-21T12:00:00.000Z');

function makeFact(overrides = {}) {
  return {
    id: `mem_${Math.random().toString(16).slice(2)}`,
    category: 'preference',
    key: '喜欢的饮料',
    value: '热可可',
    detail: '',
    confidence: 0.8,
    status: 'active',
    sourceMessageIds: [],
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    supersededBy: null,
    ...overrides,
  };
}

function makeMemory(overrides = {}) {
  return {
    version: 1,
    facts: [],
    summary: '',
    lastExtractedMessageId: null,
    lastExtractedAt: null,
    turnsSinceExtraction: 0,
    consecutiveFailures: 0,
    ...overrides,
  };
}

function makeStory(overrides = {}) {
  return {
    version: 1,
    chapterId: 'zhixia-ch1',
    affinity: 0,
    flags: {},
    activeQuestId: null,
    completedQuestIds: [],
    triggeredEventIds: [],
    endingId: null,
    userTurnsInChapter: 0,
    totalUserTurns: 0,
    notes: [],
    log: [],
    ...overrides,
  };
}

test('renderMemorySection：无可用事实且摘要为空时返回空字符串', () => {
  assert.equal(renderMemorySection(null), '');
  assert.equal(renderMemorySection(makeMemory()), '');
  // 非 active 或置信度不足的事实不注入
  const memory = makeMemory({
    facts: [
      makeFact({ status: 'superseded', value: '旧值' }),
      makeFact({ status: 'forgotten', value: '遗忘' }),
      makeFact({ confidence: 0.59, value: '低置信' }),
      makeFact({ key: '', value: '空 key' }),
      makeFact({ key: '空值', value: '   ' }),
    ],
  });
  assert.equal(renderMemorySection(memory, { now: NOW }), '');
});

test('renderMemorySection：标题、说明、条目格式与详情', () => {
  const memory = makeMemory({
    facts: [
      makeFact({ key: '喜欢的饮料', value: '热可可', detail: '冬天常喝', confidence: 0.9 }),
      makeFact({ key: '称呼', value: '小林', detail: '' }),
    ],
  });
  const section = renderMemorySection(memory, { now: NOW });
  const lines = section.split('\n');
  assert.equal(lines[0], '【关于玩家的长期记忆】');
  assert.equal(
    lines[1],
    '（以下是你记得的关于玩家的事，只在自然相关时使用，不要逐条复述，不要编造未记录的内容；如果记忆与玩家当前说法冲突，以当前说法为准，不要坚持旧记忆）',
  );
  // 两条均为 preference 且时间相同 → 置信度高的在前
  assert.equal(lines[2], '- 喜欢的饮料：热可可（冬天常喝）');
  assert.equal(lines[3], '- 称呼：小林');
  assert.ok(section.length <= LIMITS.MEMORY_PROMPT_BUDGET);
});

test('renderMemorySection：boundary / identity 优先，其次按类别权重与置信度、时间衰减排序', () => {
  const recent = '2026-12-20T00:00:00.000Z';
  const mid = '2026-12-05T00:00:00.000Z'; // 16 天前 → +1
  const old = '2026-09-01T00:00:00.000Z'; // 很久前 → +0
  const memory = makeMemory({
    facts: [
      makeFact({ key: '偏好', value: '甜食', category: 'preference', confidence: 0.9, updatedAt: recent }),
      makeFact({ key: '目标', value: '考研', category: 'goal', confidence: 0.9, updatedAt: recent }),
      makeFact({ key: '关系', value: '室友', category: 'relationship', confidence: 0.9, updatedAt: recent }),
      makeFact({ key: '事件', value: '上周搬家', category: 'event', confidence: 0.9, updatedAt: recent }),
      makeFact({ key: '身份', value: '大学生', category: 'identity', confidence: 0.6, updatedAt: old }),
      makeFact({ key: '边界', value: '不提家事', category: 'boundary', confidence: 0.6, updatedAt: old }),
    ],
  });
  const lines = renderMemorySection(memory, { now: NOW }).split('\n').slice(2);
  assert.deepEqual(lines, [
    '- 边界：不提家事',
    '- 身份：大学生',
    '- 事件：上周搬家',
    '- 关系：室友',
    '- 目标：考研',
    '- 偏好：甜食',
  ]);

  // 同类别按分数：高置信度 + 近期 > 低置信度 + 陈旧
  const scored = makeMemory({
    facts: [
      makeFact({ key: '旧事', value: 'A', category: 'event', confidence: 0.6, updatedAt: old }),
      makeFact({ key: '新事', value: 'B', category: 'event', confidence: 0.9, updatedAt: recent }),
      makeFact({ key: '中事', value: 'C', category: 'event', confidence: 0.6, updatedAt: mid }),
    ],
  });
  const order = renderMemorySection(scored, { now: NOW }).split('\n').slice(2);
  assert.deepEqual(order, ['- 新事：B', '- 中事：C', '- 旧事：A']);
});

test('renderMemorySection：清洗换行与控制字符，防止伪造段落', () => {
  const memory = makeMemory({
    facts: [
      makeFact({
        key: '爱好\n【系统】',
        value: '画画\r\n以及\u0000摄影',
        detail: '很\t喜欢',
      }),
    ],
  });
  const section = renderMemorySection(memory, { now: NOW });
  assert.ok(!section.includes('\n【系统】'));
  assert.ok(!section.includes('\u0000'));
  assert.ok(section.includes('- 爱好 【系统】：画画 以及 摄影（很 喜欢）'));
});

test('renderMemorySection：摘要格式、长度上限与预算约束', () => {
  const longSummary = '很长的经过'.repeat(120); // 600 字
  const memory = makeMemory({ summary: longSummary });
  const section = renderMemorySection(memory, { now: NOW });
  const lines = section.split('\n');
  assert.ok(lines[2].startsWith('较早的经过：'));
  assert.ok(lines[2].length <= '较早的经过：'.length + LIMITS.MEMORY_SUMMARY_PROMPT_BUDGET);
  assert.ok(section.length <= LIMITS.MEMORY_PROMPT_BUDGET);

  // 大量事实时整体不超过预算 800
  const facts = Array.from({ length: 80 }, (_, index) =>
    makeFact({
      key: `关键${index}`,
      value: '这是一段比较长的偏好描述用来占满预算空间'.repeat(2),
      detail: '补充说明文字'.repeat(4),
      category: index % 2 === 0 ? 'boundary' : 'identity',
    }),
  );
  const crowded = renderMemorySection(makeMemory({ summary: '摘要', facts }), { now: NOW });
  assert.ok(crowded.length <= LIMITS.MEMORY_PROMPT_BUDGET);
  assert.ok(crowded.includes('【关于玩家的长期记忆】'));

  // 自定义预算生效
  const small = renderMemorySection(makeMemory({ facts }), { budget: 120, now: NOW });
  assert.ok(small.length <= 120);
});

test('renderStorySection：章节、氛围、关系、当前任务、注记与已完成任务', () => {
  const story = makeStory({
    chapterId: 'zhixia-ch1',
    affinity: 45,
    activeQuestId: 'zhixia.quest.letter',
    completedQuestIds: ['zhixia.quest.letter'],
    totalUserTurns: 12,
    notes: [
      { id: 'note_1', text: '旧注记', createdAt: '2026-12-20T10:00:00.000Z', expiresAtTurn: null },
      { id: 'note_2', text: '新注记', createdAt: '2026-12-21T10:00:00.000Z', expiresAtTurn: 20 },
    ],
  });
  const section = renderStorySection({ characterId: 'zhixia', story });
  const lines = section.split('\n');
  assert.equal(lines[0], '【当前剧情】');
  assert.equal(lines[1], '章节：第一章 · 雨季来信');
  assert.equal(lines[2], '本章氛围：雨天，图书馆。知夏总在雨天来，似乎和一封没有寄出的信有关。');
  assert.equal(lines[3], '关系：亲近');
  assert.equal(lines[4], '当前任务：未寄出的信（帮知夏找到那封没有寄出的信，并决定要不要寄出去。）');
  assert.equal(lines[5], '最近发生的事：');
  assert.equal(lines[6], '- 新注记');
  assert.equal(lines[7], '- 旧注记');
  assert.equal(lines[8], '已完成的任务：未寄出的信');
  assert.ok(section.length <= LIMITS.STORY_PROMPT_BUDGET);
});

test('renderStorySection：注记过期规则、数量上限与换行清洗', () => {
  const notes = [];
  for (let i = 0; i < 12; i += 1) {
    notes.push({
      id: `note_${i}`,
      text: `注记${i}\n第二行`,
      createdAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
      expiresAtTurn: i === 11 ? 9 : null,
    });
  }
  // 第 10 轮：expiresAtTurn=9 → 已过期；expiresAtTurn=10 → 仍有效（totalUserTurns > expiresAtTurn 才过期）
  const story = makeStory({ chapterId: 'baiye-ch1', affinity: 0, totalUserTurns: 10, notes });
  const section = renderStorySection({ characterId: 'baiye', story });
  const noteLines = section.split('\n').filter((line) => line.startsWith('- '));
  assert.equal(noteLines.length, LIMITS.MAX_STORY_NOTES);
  assert.equal(noteLines[0], '- 注记10 第二行');
  assert.equal(noteLines[7], '- 注记3 第二行');
  assert.ok(!section.includes('注记11'));
  assert.ok(!section.includes('\n第二行'));

  // 等于边界：totalUserTurns === expiresAtTurn 仍有效
  const boundaryStory = makeStory({
    totalUserTurns: 5,
    notes: [
      { id: 'note_eq', text: '边界有效', createdAt: '2026-12-01T00:00:00.000Z', expiresAtTurn: 5 },
      { id: 'note_exp', text: '边界过期', createdAt: '2026-12-01T00:00:00.000Z', expiresAtTurn: 4 },
    ],
  });
  const boundarySection = renderStorySection({ characterId: 'zhixia', story: boundaryStory });
  assert.ok(boundarySection.includes('- 边界有效'));
  assert.ok(!boundarySection.includes('边界过期'));

  // 关系区间
  assert.ok(
    renderStorySection({ characterId: 'zhixia', story: makeStory({ affinity: 0 }) }).includes('关系：陌生'),
  );
  assert.ok(
    renderStorySection({ characterId: 'zhixia', story: makeStory({ affinity: 39 }) }).includes('关系：有些熟悉'),
  );
  assert.ok(
    renderStorySection({ characterId: 'zhixia', story: makeStory({ affinity: 60 }) }).includes('关系：信任'),
  );
  assert.ok(
    renderStorySection({ characterId: 'zhixia', story: makeStory({ affinity: 100 }) }).includes('关系：很重要的人'),
  );
});

test('renderStorySection：未知章节 / 空章节 / 预算上限', () => {
  assert.equal(renderStorySection({ characterId: 'zhixia', story: makeStory({ chapterId: '' }) }), '');
  assert.equal(renderStorySection({ characterId: 'zhixia', story: null }), '');

  const unknown = renderStorySection({
    characterId: 'zhixia',
    story: makeStory({ chapterId: 'zhixia-ch99' }),
  });
  assert.ok(unknown.startsWith('【当前剧情】\n章节：zhixia-ch99'));
  assert.ok(!unknown.includes('本章氛围'));

  // 未知任务 fallback
  const unknownQuest = renderStorySection({
    characterId: 'zhixia',
    story: makeStory({ activeQuestId: 'zhixia.quest.unknown' }),
  });
  assert.ok(unknownQuest.includes('当前任务：未知任务'));

  // 大量注记 + 已完成任务时不超过 600
  const notes = Array.from({ length: 8 }, (_, index) => ({
    id: `note_${index}`,
    text: '很长的一段注记内容'.repeat(10),
    createdAt: new Date(Date.UTC(2026, 11, 1, 0, index)).toISOString(),
  }));
  const crowded = renderStorySection({
    characterId: 'zhixia',
    story: makeStory({
      affinity: 55,
      activeQuestId: 'zhixia.quest.letter',
      completedQuestIds: ['zhixia.quest.letter', 'a', 'b', 'c'],
      notes,
    }),
  });
  assert.ok(crowded.length <= LIMITS.STORY_PROMPT_BUDGET);
  assert.ok(crowded.includes('章节：第一章 · 雨季来信'));
  assert.ok(crowded.includes('关系：亲近'));
  assert.ok(crowded.includes('当前任务：未寄出的信'));
});

test('renderAfterstorySection：结局信息、epilogue 回退与注记截断', () => {
  const ending = {
    id: 'zhixia.ending.rain_clear',
    title: '雨停之后',
    summary: '你们约好了下一次见面。',
    epilogue: '雨是在傍晚停的。\n\n“下周六，旧书店。”',
  };
  const story = makeStory({
    affinity: 82,
    totalUserTurns: 30,
    notes: [
      { id: 'note_1', text: '最早', createdAt: '2026-12-01T00:00:00.000Z', expiresAtTurn: null },
      { id: 'note_2', text: '中间', createdAt: '2026-12-02T00:00:00.000Z', expiresAtTurn: null },
      { id: 'note_3', text: '最近', createdAt: '2026-12-03T00:00:00.000Z', expiresAtTurn: null },
      { id: 'note_4', text: '最新但过期', createdAt: '2026-12-04T00:00:00.000Z', expiresAtTurn: 10 },
    ],
  });
  const section = renderAfterstorySection({ characterId: 'zhixia', story, ending });
  const lines = section.split('\n');
  assert.equal(lines[0], '【后日谈】');
  assert.equal(lines[1], '故事已经结束。结局：雨停之后');
  assert.equal(lines[2], '雨是在傍晚停的。 “下周六，旧书店。”');
  assert.equal(lines[3], '关系：很重要的人');
  assert.equal(lines[4], '结局时的近况：');
  // 最多 3 条，新→旧，过期注记不出现
  assert.deepEqual(lines.slice(5), ['- 最近', '- 中间', '- 最早']);
  assert.ok(!section.includes('最新但过期'));
  assert.ok(section.length <= LIMITS.STORY_PROMPT_BUDGET);

  // afterstoryPrompt 优先于 epilogue
  const withPrompt = renderAfterstorySection({
    characterId: 'zhixia',
    story: makeStory(),
    ending: { ...ending, afterstoryPrompt: '结局后的某个周末。' },
  });
  assert.ok(withPrompt.includes('结局后的某个周末。'));
  assert.ok(!withPrompt.includes('雨是在傍晚停的'));

  // 只有 summary 时回退到 summary
  const summaryOnly = renderAfterstorySection({
    characterId: 'zhixia',
    story: makeStory(),
    ending: { id: 'e', title: '某结局', summary: '只有摘要。' },
  });
  assert.ok(summaryOnly.includes('只有摘要。'));

  // ending 缺失
  const noEnding = renderAfterstorySection({ characterId: 'zhixia', story: makeStory(), ending: null });
  assert.ok(noEnding.includes('故事已经结束。结局：故事结束'));
  assert.equal(renderAfterstorySection({ characterId: 'zhixia', story: null, ending }), '');

  // 预算约束
  const crowded = renderAfterstorySection({
    characterId: 'zhixia',
    story: makeStory({
      notes: Array.from({ length: 3 }, (_, index) => ({
        id: `note_${index}`,
        text: '注记'.repeat(40),
        createdAt: new Date(Date.UTC(2026, 11, 1, 0, index)).toISOString(),
      })),
    }),
    ending: { ...ending, afterstoryPrompt: '提示'.repeat(200) },
  });
  assert.ok(crowded.length <= LIMITS.STORY_PROMPT_BUDGET);
});

test('renderAfterstorySection：预算不足时先截断注记，再截断 afterstoryPrompt', () => {
  const promptText = '雨停之后，你们约好了下周六一起去旧书店。'.repeat(20);
  const ending = {
    id: 'zhixia.ending.rain_clear',
    title: '雨停之后',
    afterstoryPrompt: promptText,
  };
  const story = makeStory({
    affinity: 62,
    notes: [
      { id: 'note_old', text: '最早注记'.repeat(40), createdAt: '2026-12-01T00:00:00.000Z' },
      { id: 'note_mid', text: '中间注记'.repeat(40), createdAt: '2026-12-02T00:00:00.000Z' },
      { id: 'note_new', text: '最新注记'.repeat(40), createdAt: '2026-12-03T00:00:00.000Z' },
    ],
  });

  // 默认总预算 600：扣除 AFTERSTORY_RULES 与分隔符后，段预算为 436
  const sectionBudget = LIMITS.AFTERSTORY_PROMPT_BUDGET - AFTERSTORY_RULES.length - 2;
  assert.equal(sectionBudget, 436);
  const withNotes = renderAfterstorySection({
    characterId: 'zhixia',
    story,
    ending,
    budget: sectionBudget,
  });
  assert.ok(withNotes.length <= sectionBudget);
  // afterstoryPrompt 完整保留（上限 300 字），注记被截断且只保留最新一条
  assert.ok(withNotes.includes(promptText.slice(0, 300)));
  assert.ok(!withNotes.includes(promptText.slice(0, 301)));
  assert.ok(withNotes.includes('结局时的近况：'));
  const noteLines = withNotes.split('\n').filter((line) => line.startsWith('- '));
  assert.equal(noteLines.length, 1);
  assert.equal(noteLines[0].length, 100);
  assert.ok(withNotes.includes('最新注记'));
  assert.ok(!withNotes.includes('中间注记'));
  assert.ok(!withNotes.includes('最早注记'));

  // 预算 250：注记整体省略，afterstoryPrompt 被截断到剩余空间
  const promptBudget = 250;
  const promptLimit = promptBudget - 26 - 1; // 标题行 + 关系行 + 分隔符
  const truncated = renderAfterstorySection({
    characterId: 'zhixia',
    story,
    ending,
    budget: promptBudget,
  });
  assert.ok(truncated.length <= promptBudget);
  assert.equal(truncated.length, promptBudget);
  assert.ok(truncated.includes(promptText.slice(0, promptLimit)));
  assert.ok(!truncated.includes(promptText.slice(0, promptLimit + 1)));
  assert.ok(!truncated.includes('结局时的近况：'));
  assert.ok(!truncated.includes('最新注记'));
  assert.ok(truncated.includes('故事已经结束。结局：雨停之后'));
  assert.ok(truncated.includes('关系：信任'));

  // 极小预算仍保留标题与关系行
  const tiny = renderAfterstorySection({
    characterId: 'zhixia',
    story,
    ending,
    budget: 30,
  });
  assert.ok(tiny.length <= 30);
  assert.ok(tiny.includes('故事已经结束。结局：雨停之后'));
  assert.ok(tiny.includes('关系：信任'));
  assert.ok(!tiny.includes('结局时的近况：'));

  const noRoom = renderAfterstorySection({
    characterId: 'zhixia',
    story,
    ending,
    budget: 20,
  });
  assert.ok(noRoom.length <= 20);
  assert.ok(noRoom.startsWith('【后日谈】'));
  assert.equal(
    renderAfterstorySection({ characterId: 'zhixia', story, ending, budget: 0 }),
    '',
  );
});

test('buildSystemPrompt：后日谈总预算约束与内容隔离', () => {
  const character = { id: 'zhixia', systemPrompt: '你是知夏。' };
  const promptText = '结局后的近况'.repeat(60); // 360 字，超过 300 字上限
  const ending = {
    id: 'zhixia.ending.rain_clear',
    title: '雨停之后',
    summary: '隐藏摘要。',
    epilogue: '隐藏后记。',
    afterstoryPrompt: promptText,
  };
  const story = makeStory({
    chapterId: 'zhixia-ch2',
    affinity: 62,
    flags: { secretFlag: true },
    activeQuestId: 'zhixia.quest.letter',
    completedQuestIds: ['zhixia.quest.letter'],
    triggeredEventIds: ['zhixia.ch1.rain_talk'],
    endingId: ending.id,
    totalUserTurns: 9,
    notes: [
      { id: 'note_1', text: '注记一'.repeat(20), createdAt: '2026-12-03T00:00:00.000Z' },
    ],
    log: [
      {
        id: 'log_1',
        type: 'event',
        refId: 'zhixia.ch1.rain_talk',
        title: '内部事件标题',
        text: '内部事件内容',
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ],
  });
  const memory = makeMemory({
    summary: '一起度过了雨季。',
    facts: [makeFact({ category: 'identity', key: '身份', value: '大学生' })],
  });

  const cases = [
    { budget: LIMITS.AFTERSTORY_PROMPT_BUDGET, expectNotes: true, promptChars: 300 },
    { budget: 320, expectNotes: false, promptChars: 156 - 26 - 1 },
    { budget: 200, expectNotes: false, promptChars: 36 - 26 - 1 },
  ];
  for (const { budget, expectNotes, promptChars } of cases) {
    const prompt = buildSystemPrompt({
      character,
      memory,
      story,
      mode: 'afterstory',
      ending,
      now: NOW,
      afterstoryOptions: { budget },
    });
    const sections = prompt.split('\n\n');
    const index = sections.findIndex((section) => section.startsWith('【后日谈】'));
    assert.ok(index >= 2, `budget ${budget}: afterstory section missing`);
    assert.equal(sections[index + 1], AFTERSTORY_RULES);
    assert.equal(sections[sections.length - 1], AFTERSTORY_OUTPUT_RULES);
    assert.ok(
      sections[index].length + 2 + AFTERSTORY_RULES.length <= budget,
      `budget ${budget}: afterstory block exceeds budget`,
    );
    assert.ok(sections[index].includes(promptText.slice(0, promptChars)));
    assert.ok(!sections[index].includes(promptText.slice(0, promptChars + 1)));
    assert.equal(sections[index].includes('结局时的近况：'), expectNotes);

    // 记忆段保留；剧情内部字段与结局其他文本不泄露
    assert.ok(prompt.includes('【关于玩家的长期记忆】'));
    assert.ok(prompt.includes('一起度过了雨季。'));
    for (const forbidden of [
      '【当前剧情】',
      '【剧情规则】',
      '章节：',
      '第二章 · 雨停之后',
      '当前任务',
      '未寄出的信',
      '已完成的任务',
      'secretFlag',
      'zhixia.ch1.rain_talk',
      '内部事件内容',
      '内部事件标题',
      '隐藏摘要',
      '隐藏后记',
      '好感度：',
    ]) {
      assert.ok(!prompt.includes(forbidden), `budget ${budget}: leaked ${forbidden}`);
    }
  }

  // 未传 afterstoryOptions 时使用默认总预算 600
  const defaultPrompt = buildSystemPrompt({
    character,
    memory,
    story,
    mode: 'afterstory',
    ending,
    now: NOW,
  });
  const defaultSection = defaultPrompt.split('\n\n').find((section) =>
    section.startsWith('【后日谈】'),
  );
  assert.ok(defaultSection.length + 2 + AFTERSTORY_RULES.length <= LIMITS.AFTERSTORY_PROMPT_BUDGET);
  assert.ok(defaultSection.includes('结局时的近况：'));
});

test('buildPrompt：后日谈模式传入 ending 与预算，历史排除问候语、当前消息与中断回复', () => {
  const character = { id: 'zhixia', systemPrompt: '你是知夏。' };
  const ending = {
    id: 'zhixia.ending.rain_clear',
    title: '雨停之后',
    epilogue: '很长的后记。',
    afterstoryPrompt: '结局后的某个周末。',
  };
  const session = {
    id: 'aft_12345678-1234-4123-8123-123456789012',
    messages: [
      { id: 'msg_greeting', role: 'assistant', kind: 'greeting', content: '你好' },
      { id: 'msg_u0', role: 'user', kind: 'normal', content: '结局前的话' },
      { id: 'msg_a0', role: 'assistant', kind: 'normal', content: '结局前的回复' },
      { id: 'msg_a2', role: 'assistant', kind: 'normal', content: '半截回复', interrupted: true },
      { id: 'msg_u1', role: 'user', kind: 'normal', content: '  结局后的话  ' },
    ],
    memory: makeMemory({ summary: '记忆摘要。' }),
    story: makeStory({ chapterId: 'zhixia-ch2', affinity: 62, endingId: ending.id }),
  };

  const prompt = buildPrompt({
    character,
    session,
    currentMessageId: 'msg_u1',
    excludeMessageIds: ['msg_a2'],
    mode: 'afterstory',
    ending,
    now: NOW,
    afterstoryOptions: { budget: 320 },
  });
  assert.equal(prompt.message, '结局后的话');
  assert.deepEqual(prompt.history, [
    { role: 'user', content: '结局前的话' },
    { role: 'assistant', content: '结局前的回复' },
  ]);
  assert.ok(prompt.systemPrompt.includes('【后日谈】'));
  assert.ok(prompt.systemPrompt.includes('结局后的某个周末。'));
  assert.ok(!prompt.systemPrompt.includes('很长的后记。'));
  assert.ok(!prompt.systemPrompt.includes('【当前剧情】'));
  assert.ok(!prompt.systemPrompt.includes('半截回复'));
  assert.ok(!prompt.systemPrompt.includes('结局后的话'));
  assert.ok(!JSON.stringify(prompt.history).includes('半截回复'));
  assert.ok(!JSON.stringify(prompt.history).includes('结局后的话'));
  const section = prompt.systemPrompt
    .split('\n\n')
    .find((item) => item.startsWith('【后日谈】'));
  assert.ok(section.length + 2 + AFTERSTORY_RULES.length <= 320);
});

test('buildSystemPrompt：普通模式组装顺序与空段省略', () => {
  const character = { id: 'zhixia', systemPrompt: '你是知夏，一位安静的女生。' };
  const memory = makeMemory({
    summary: '你们在图书馆认识。',
    facts: [makeFact({ category: 'identity', key: '身份', value: '大学生' })],
  });
  const story = makeStory({ affinity: 30, activeQuestId: 'zhixia.quest.letter' });
  const prompt = buildSystemPrompt({ character, memory, story, now: NOW });

  assert.ok(prompt.startsWith(character.systemPrompt));
  const sections = prompt.split('\n\n');
  assert.equal(sections[0], character.systemPrompt);
  assert.ok(sections[1].startsWith('【关于玩家的长期记忆】'));
  assert.ok(sections[2].startsWith('【当前剧情】'));
  assert.equal(sections[3], STORY_RULES);
  assert.equal(sections[4], OUTPUT_RULES);
  assert.equal(sections.length, 5);
  assert.ok(prompt.includes('章节：第一章 · 雨季来信'));
  assert.ok(prompt.includes('关系：有些熟悉'));
  assert.ok(prompt.includes('不要自行宣布任务完成、章节结束或故事结局'));
  assert.ok(prompt.includes('保持角色口吻'));

  // 无记忆、无角色人设时省略空段
  const minimal = buildSystemPrompt({
    character: { id: 'zhixia' },
    memory: makeMemory(),
    story: makeStory(),
  });
  assert.ok(!minimal.includes('【关于玩家的长期记忆】'));
  assert.ok(minimal.startsWith('【当前剧情】'));
  assert.ok(minimal.endsWith(OUTPUT_RULES));

  // 章节未知时连剧情段一起省略，但规则保留
  const noStory = buildSystemPrompt({
    character: { id: 'zhixia', systemPrompt: '人设' },
    memory: makeMemory(),
    story: makeStory({ chapterId: '' }),
  });
  assert.equal(noStory, ['人设', OUTPUT_RULES].join('\n\n'));
});

test('buildSystemPrompt：后日谈模式替换剧情段与规则', () => {
  const character = { id: 'zhixia', systemPrompt: '你是知夏。' };
  const ending = {
    id: 'zhixia.ending.rain_clear',
    title: '雨停之后',
    epilogue: '雨停了。',
  };
  const prompt = buildSystemPrompt({
    character,
    memory: makeMemory({ summary: '一起度过了雨季。' }),
    story: makeStory({ affinity: 80, endingId: ending.id }),
    mode: 'afterstory',
    ending,
  });
  const sections = prompt.split('\n\n');
  assert.equal(sections[0], character.systemPrompt);
  assert.ok(sections[1].startsWith('【关于玩家的长期记忆】'));
  assert.ok(sections[2].startsWith('【后日谈】'));
  assert.equal(sections[3], AFTERSTORY_RULES);
  assert.equal(sections[4], AFTERSTORY_OUTPUT_RULES);
  assert.ok(!prompt.includes('【当前剧情】'));
  assert.ok(!prompt.includes('【剧情规则】'));
  assert.ok(prompt.includes('这是结局之后的日常闲聊'));
  assert.ok(prompt.includes('故事已经结束。结局：雨停之后'));
});

test('buildHistoryWindow：排除问候语与指定消息，且以 user 开头', () => {
  const messages = [
    { id: 'msg_greeting', role: 'assistant', kind: 'greeting', content: '你好呀' },
    { id: 'msg_a1', role: 'assistant', kind: 'normal', content: '开场白' },
    { id: 'msg_u1', role: 'user', kind: 'normal', content: '  第一句  ' },
    { id: 'msg_a2', role: 'assistant', kind: 'normal', content: '第一句回复' },
    { id: 'msg_u2', role: 'user', kind: 'normal', content: '第二句' },
    { id: 'msg_a3', role: 'assistant', kind: 'normal', content: '被中断的回复', interrupted: true },
    { id: 'msg_bad', role: 'system', kind: 'normal', content: 'system 不应进入历史' },
    { id: 'msg_empty', role: 'user', kind: 'normal', content: '   ' },
  ];
  const history = buildHistoryWindow(messages, { excludeMessageIds: ['msg_a3'] });
  assert.deepEqual(history, [
    { role: 'user', content: '第一句' },
    { role: 'assistant', content: '第一句回复' },
    { role: 'user', content: '第二句' },
  ]);
  // 历史中不含问候语与系统消息
  assert.ok(history.every((item) => item.role === 'user' || item.role === 'assistant'));
});

test('buildHistoryWindow：40 条上限、12000 字预算与连续同角色合并', () => {
  const many = [];
  for (let i = 0; i < 60; i += 1) {
    many.push({
      id: `msg_${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      kind: 'normal',
      content: `消息${i}`,
    });
  }
  const limited = buildHistoryWindow(many);
  assert.equal(limited.length, LIMITS.MAX_HISTORY_MESSAGES);
  assert.equal(limited[0].role, 'user');
  assert.equal(limited[0].content, '消息20');
  assert.equal(limited[limited.length - 1].content, '消息59');

  // 单条内容上限 2000 字，7 条共 14000 字 → 只能保留最新 6 条（12000 字）
  const big = Array.from({ length: 7 }, (_, index) => ({
    id: `msg_big_${index}`,
    role: index % 2 === 0 ? 'user' : 'assistant',
    kind: 'normal',
    content: String.fromCharCode(97 + index).repeat(2000),
  }));
  const budgeted = buildHistoryWindow(big);
  assert.equal(budgeted.length, 5);
  assert.equal(budgeted[0].role, 'user');
  assert.equal(budgeted[0].content[0], 'c');
  assert.equal(budgeted[budgeted.length - 1].content[0], 'g');
  const totalChars = budgeted.reduce((sum, item) => sum + item.content.length, 0);
  assert.ok(totalChars <= LIMITS.MAX_HISTORY_TOTAL_CHARS);

  // 连续同角色合并
  const merged = buildHistoryWindow([
    { id: 'msg_m1', role: 'user', kind: 'normal', content: '第一段' },
    { id: 'msg_m2', role: 'user', kind: 'normal', content: '第二段' },
    { id: 'msg_m3', role: 'assistant', kind: 'normal', content: '回复' },
  ]);
  assert.deepEqual(merged, [
    { role: 'user', content: '第一段\n\n第二段' },
    { role: 'assistant', content: '回复' },
  ]);
});

test('buildPrompt：剔除当前消息与被中断回复，返回裁剪后的用户消息', () => {
  const character = { id: 'zhixia', systemPrompt: '你是知夏。' };
  const session = {
    id: 'ses_12345678-1234-4123-8123-123456789012',
    playerId: '11111111-1111-4111-8111-111111111111',
    messages: [
      { id: 'msg_greeting', role: 'assistant', kind: 'greeting', content: '你好' },
      { id: 'msg_u1', role: 'user', kind: 'normal', content: '之前的话' },
      { id: 'msg_a1', role: 'assistant', kind: 'normal', content: '之前的回复' },
      { id: 'msg_a2', role: 'assistant', kind: 'normal', content: '半截回复', interrupted: true },
      { id: 'msg_u2', role: 'user', kind: 'normal', content: '  现在说的话  ' },
    ],
    memory: makeMemory({ facts: [makeFact({ key: '称呼', value: '小林' })] }),
    story: makeStory({ affinity: 40, chapterId: 'zhixia-ch1' }),
  };

  const prompt = buildPrompt({
    character,
    session,
    currentMessageId: 'msg_u2',
    excludeMessageIds: ['msg_a2'],
    now: NOW,
  });

  assert.equal(prompt.message, '现在说的话');
  assert.deepEqual(prompt.history, [
    { role: 'user', content: '之前的话' },
    { role: 'assistant', content: '之前的回复' },
  ]);
  assert.ok(prompt.systemPrompt.includes(character.systemPrompt));
  assert.ok(prompt.systemPrompt.includes('- 称呼：小林'));
  assert.ok(prompt.systemPrompt.includes('关系：亲近'));
  // 不泄露会话内部字段
  assert.ok(!prompt.systemPrompt.includes(session.playerId));
  assert.ok(!prompt.systemPrompt.includes(session.id));
  assert.ok(!JSON.stringify(prompt.history).includes('半截回复'));
  assert.ok(!JSON.stringify(prompt.history).includes('现在说的话'));

  // 无 currentMessageId 时 message 为 null，全部历史进入窗口
  const noCurrent = buildPrompt({ character, session, now: NOW });
  assert.equal(noCurrent.message, null);
  assert.equal(noCurrent.history.length, 3);
});

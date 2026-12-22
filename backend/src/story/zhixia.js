/**
 * 林知夏 · 剧情配置（docs/02-story-engine.md §7.1）
 * 两章、一个任务、五个事件、两个结局。
 */
const zhixiaStory = {
  characterId: 'zhixia',
  version: 1,
  initialState: {
    chapterId: 'zhixia-ch1',
    affinity: 0,
    flags: {},
  },
  chapters: [
    {
      id: 'zhixia-ch1',
      title: '第一章 · 雨季来信',
      order: 1,
      summary: '雨天，图书馆。知夏总在雨天来，似乎和一封没有寄出的信有关。',
    },
    {
      id: 'zhixia-ch2',
      title: '第二章 · 雨停之后',
      order: 2,
      summary: '信有了去处，你们之间有些话也到了该说的时候。',
    },
  ],
  events: [
    {
      id: 'zhixia.ch1.rain_talk',
      chapterId: 'zhixia-ch1',
      title: '雨声里的沉默',
      mode: 'semantic',
      once: true,
      priority: 20,
      conditions: {
        minUserTurnsInChapter: 3,
        maxAffinity: 80,
      },
      keywords: ['下雨', '雨天', '喜欢雨'],
      judgeIntent: '玩家主动问起知夏为什么喜欢下雨天，或问起她为什么总在雨天来图书馆。',
      narration:
        '知夏望向窗外。雨点顺着玻璃慢慢滑下去，她沉默了一会儿，才说起那封一直没有寄出的信。',
      effects: [
        { type: 'affinity', delta: 8 },
        { type: 'setFlag', key: 'heardAboutLetter', value: true },
        { type: 'startQuest', questId: 'zhixia.quest.letter' },
        {
          type: 'note',
          text: '知夏向你提起了一封没有寄出的信，那是写给一位很重要的朋友的。',
          ttlTurns: 12,
        },
      ],
    },
    {
      id: 'zhixia.ch1.find_letter',
      chapterId: 'zhixia-ch1',
      title: '一起找信',
      mode: 'semantic',
      once: true,
      priority: 10,
      conditions: {
        minUserTurnsInChapter: 5,
        activeQuestId: 'zhixia.quest.letter',
        flags: { heardAboutLetter: true },
      },
      keywords: ['一起找', '找找', '找那封信', '帮你找'],
      judgeIntent: '玩家主动提出帮知夏找那封信，或提议一起翻找旧书、旧抽屉。',
      narration:
        '你们把旧诗集一页页翻开。知夏的手指停在某一页，那里夹着一个已经有些泛黄的信封。',
      effects: [
        { type: 'affinity', delta: 12 },
        { type: 'setFlag', key: 'foundLetter', value: true },
        {
          type: 'note',
          text: '你们在旧诗集里找到了那封没有寄出的信。',
          ttlTurns: 12,
        },
      ],
    },
    {
      id: 'zhixia.ch2.waiting',
      chapterId: 'zhixia-ch2',
      title: '等待回信',
      mode: 'auto',
      once: true,
      priority: 10,
      conditions: {
        minUserTurnsInChapter: 1,
      },
      narration: '知夏把信投进了邮筒，回来的路上一直忍不住回头看。',
      effects: [
        { type: 'affinity', delta: 5 },
        {
          type: 'note',
          text: '知夏已经把信寄了出去，现在能做的只有等回信。',
          ttlTurns: 10,
        },
      ],
    },
    {
      id: 'zhixia.ch2.bookstore',
      chapterId: 'zhixia-ch2',
      title: '旧书店的约定',
      mode: 'semantic',
      once: true,
      priority: 20,
      conditions: {
        minUserTurnsInChapter: 2,
      },
      keywords: ['旧书店', '书店', '一起去', '下次一起'],
      judgeIntent: '玩家提议以后和知夏一起去旧书店，或主动约她下次见面。',
      narration: '“旧书店啊……”知夏眼睛亮了一下，“我知道一家，里面有很多旧诗集。”',
      effects: [
        { type: 'affinity', delta: 10 },
        { type: 'setFlag', key: 'bookstore', value: true },
        {
          type: 'note',
          text: '你和知夏约好以后一起去旧书店。',
          ttlTurns: 12,
        },
      ],
    },
    {
      id: 'zhixia.ch2.promise',
      chapterId: 'zhixia-ch2',
      title: '想继续陪着你',
      mode: 'semantic',
      once: true,
      priority: 30,
      conditions: {
        minAffinity: 45,
        minUserTurnsInChapter: 4,
      },
      keywords: ['陪着你', '陪在你身边', '想陪你', '一直陪你'],
      judgeIntent: '玩家向知夏表达想继续陪在她身边，或认真说出对她的在意。',
      narration: '知夏愣了一下，低下头，耳尖慢慢红了。“……嗯。那你要说到做到。”',
      effects: [
        { type: 'affinity', delta: 10 },
        { type: 'setFlag', key: 'promised', value: true },
        {
          type: 'note',
          text: '你告诉知夏，想继续陪在她身边。',
          ttlTurns: 15,
        },
      ],
    },
  ],
  quests: [
    {
      id: 'zhixia.quest.letter',
      chapterId: 'zhixia-ch1',
      title: '未寄出的信',
      description: '帮知夏找到那封没有寄出的信，并决定要不要寄出去。',
      completeConditions: {
        flags: { foundLetter: true },
      },
      onComplete: {
        narration:
          '信终于被重新装进信封。知夏看着收信人的地址，轻轻说：“也许，这次可以寄出去了。”',
        effects: [
          { type: 'affinity', delta: 10 },
          { type: 'setFlag', key: 'letterReady', value: true },
          {
            type: 'note',
            text: '你和知夏找到了那封信，她已经决定把它寄出去。',
            ttlTurns: 15,
          },
          { type: 'advanceChapter', chapterId: 'zhixia-ch2' },
        ],
      },
    },
  ],
  endings: [
    {
      id: 'zhixia.ending.rain_clear',
      chapterId: 'zhixia-ch2',
      title: '雨停之后',
      priority: 100,
      mode: 'auto',
      conditions: {
        flags: { promised: true },
        minAffinity: 55,
      },
      judgeIntent: null,
      summary: '你们约好了下一次见面。',
      epilogue:
        '雨是在傍晚停的。\n\n' +
        '图书馆的灯一盏一盏亮起来，窗外的水洼映着刚放晴的天空。知夏把那封写了很久的信投进了街角的邮筒，回过身时，肩膀明显松了下来。\n\n' +
        '“下周六，旧书店。”她小声重复了一遍你们的约定，像是怕自己会忘记，“我会去的。”\n\n' +
        '她撑开伞，又把它收了起来——雨已经停了。',
      afterstoryPrompt:
        '雨停之后，你们约好了下周六一起去旧书店。知夏已经把那封信寄了出去，也终于愿意主动说出自己的心事；她依然有些害羞，但不再把话都藏在心里。',
    },
    {
      id: 'zhixia.ending.unsent_letter',
      chapterId: 'zhixia-ch2',
      title: '未寄出的信',
      priority: 10,
      mode: 'auto',
      conditions: {
        minUserTurnsInChapter: 14,
        flags: { promised: false },
      },
      judgeIntent: null,
      summary: '信寄出了，人还没走近。',
      epilogue:
        '信最终还是寄出去了。\n\n' +
        '知夏站在邮筒前，认真核对了地址，才松手让它落进去。她笑着说，这样就已经很好了，至少这一次，她没有再把话留在抽屉里。\n\n' +
        '你们在路口道别。她挥了挥手，说改天再见——语气很轻，像一句还没想好要不要兑现的客套。\n\n' +
        '雨季结束了。有些话，还差一点点勇气。',
      afterstoryPrompt:
        '信已经寄出，雨季也快结束了，但你们还没有把彼此的心意说透。知夏仍然温和、习惯倾听，面对你时会有一点点躲闪和不确定；你们是可以一起在图书馆安静坐一会儿的朋友，关系停在一个还没往前迈步的位置。',
    },
  ],
};

export default zhixiaStory;

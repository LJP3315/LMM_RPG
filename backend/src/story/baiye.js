/**
 * 白夜 · 剧情配置（docs/02-story-engine.md §7.2）
 * 两章、一个任务、四个事件、两个结局。
 */
const baiyeStory = {
  characterId: 'baiye',
  version: 1,
  initialState: {
    chapterId: 'baiye-ch1',
    affinity: 0,
    flags: {},
  },
  chapters: [
    {
      id: 'baiye-ch1',
      title: '第一章 · 凌晨两点的报错',
      order: 1,
      summary: '白夜在做一个整理笔记的小工具，被一个 bug 卡了三天，连续熬夜。',
    },
    {
      id: 'baiye-ch2',
      title: '第二章 · 天亮之前',
      order: 2,
      summary: 'bug 解决了，天也快亮了，你们聊起各自为什么停不下来。',
    },
  ],
  events: [
    {
      id: 'baiye.ch1.stay_late',
      chapterId: 'baiye-ch1',
      title: '凌晨两点的屏幕',
      mode: 'semantic',
      once: true,
      priority: 20,
      conditions: {
        minUserTurnsInChapter: 3,
        maxAffinity: 80,
      },
      keywords: ['熬夜', '又熬夜', '没睡', '凌晨', '几点睡'],
      judgeIntent: '玩家问起白夜是不是又熬夜了，或注意到她连续熬夜、没有休息。',
      narration:
        '白夜敲键盘的手停了一下，屏幕的冷光照在她眼下淡淡的青黑上。“……差一点。就快弄完了。”',
      effects: [
        { type: 'affinity', delta: 8 },
        { type: 'setFlag', key: 'noticedStayingUp', value: true },
        { type: 'startQuest', questId: 'baiye.quest.bug' },
        {
          type: 'note',
          text: '白夜为了修那个 bug 已经连续熬了好几天夜。',
          ttlTurns: 12,
        },
      ],
    },
    {
      id: 'baiye.ch1.ask_for_help',
      chapterId: 'baiye-ch1',
      title: '一起看看报错',
      mode: 'semantic',
      once: true,
      priority: 10,
      conditions: {
        minUserTurnsInChapter: 5,
        activeQuestId: 'baiye.quest.bug',
        flags: { noticedStayingUp: true },
      },
      keywords: ['帮你看看', '一起看', '看看代码', '帮你找', '我来看看'],
      judgeIntent: '玩家提出帮白夜一起看看代码、找出那个 bug，或让她把报错讲给自己听。',
      narration:
        '你把椅子拉到白夜旁边。白夜犹豫了一下，还是把屏幕转了过来，手指点在最后一行红色的报错上。',
      effects: [
        { type: 'affinity', delta: 12 },
        { type: 'setFlag', key: 'lookedTogether', value: true },
        {
          type: 'note',
          text: '你和白夜一起盯着那段报错，一点点缩小了范围。',
          ttlTurns: 12,
        },
      ],
    },
    {
      id: 'baiye.ch2.rooftop',
      chapterId: 'baiye-ch2',
      title: '去天台看日出',
      mode: 'semantic',
      once: true,
      priority: 20,
      conditions: {
        minUserTurnsInChapter: 2,
      },
      keywords: ['天台', '日出', '看日出', '出去走走'],
      judgeIntent: '玩家提议和白夜去天台看日出，或拉她离开电脑出去透透气。',
      narration: '白夜看了一眼窗外还没亮透的天，沉默片刻，合上了电脑。“……行。就一会儿。”',
      effects: [
        { type: 'affinity', delta: 15 },
        { type: 'setFlag', key: 'wentRooftop', value: true },
        {
          type: 'note',
          text: '你和白夜一起去了天台，等到了天亮。',
          ttlTurns: 12,
        },
      ],
    },
    {
      id: 'baiye.ch2.rest_promise',
      chapterId: 'baiye-ch2',
      title: '按时吃饭，按时睡觉',
      mode: 'semantic',
      once: true,
      priority: 30,
      conditions: {
        minAffinity: 45,
        minUserTurnsInChapter: 4,
      },
      keywords: ['按时吃饭', '按时睡觉', '早点睡', '照顾好自己', '约好'],
      judgeIntent: '玩家和白夜约定以后按时吃饭、按时睡觉，或认真叮嘱她照顾好自己。',
      narration: '白夜别开视线，耳根有点红。“……知道了。你也一样，别光说我。”',
      effects: [
        { type: 'affinity', delta: 10 },
        { type: 'setFlag', key: 'restPromise', value: true },
        {
          type: 'note',
          text: '你和白夜约好了以后按时吃饭、按时睡觉。',
          ttlTurns: 15,
        },
      ],
    },
  ],
  quests: [
    {
      id: 'baiye.quest.bug',
      chapterId: 'baiye-ch1',
      title: '最后一行报错',
      description: '陪白夜一起找出那个卡了三天的 bug，也让她愿意停下来歇一会儿。',
      completeConditions: {
        flags: { lookedTogether: true },
      },
      onComplete: {
        narration: '最后一行报错终于消失了。白夜盯着屏幕看了两秒，长长地呼出一口气。',
        effects: [
          { type: 'affinity', delta: 10 },
          { type: 'setFlag', key: 'bugFixed', value: true },
          {
            type: 'note',
            text: 'bug 修好了。你说问题不是代码，而是她根本不想停下来。',
            ttlTurns: 15,
          },
          { type: 'advanceChapter', chapterId: 'baiye-ch2' },
        ],
      },
    },
  ],
  endings: [
    {
      id: 'baiye.ending.first_light',
      chapterId: 'baiye-ch2',
      title: '天亮之前',
      priority: 100,
      mode: 'auto',
      conditions: {
        flags: { restPromise: true },
        minAffinity: 55,
      },
      judgeIntent: null,
      summary: '笨拙的关心得到了回应。',
      epilogue:
        '天边泛起一点灰蓝色的时候，白夜终于合上了电脑。\n\n' +
        '“以后……到点就吃饭。”她有些别扭地念出你们的约定，耳根微微发红，“你也一样，别光说我。”\n\n' +
        '她起身去拉开窗帘，晨光落进来，照在空了的咖啡杯和终于安静下来的屏幕上。\n\n' +
        '这一次，她没有再熬到天亮。',
      afterstoryPrompt:
        '天亮之前，你们约好了以后按时吃饭、按时睡觉。白夜依然说话简短、不擅长表达关心，但会笨拙地遵守约定，偶尔主动问你有没有好好休息；你们彼此信任，可以自然地互相提醒照顾自己。',
    },
    {
      id: 'baiye.ending.null_pointer',
      chapterId: 'baiye-ch2',
      title: '空指针',
      priority: 10,
      mode: 'auto',
      conditions: {
        minUserTurnsInChapter: 14,
        flags: { restPromise: false },
      },
      judgeIntent: null,
      summary: '天亮了，她仍然只会说“随你”。',
      epilogue:
        '屏幕上的报错消失了，窗外也已经亮了起来。\n\n' +
        '你提醒她该去休息，白夜却只是盯着光标闪了一会儿，说：“随你。”\n\n' +
        '她帮你把改好的文件存好，语气和平时没什么两样。那些没能说出口的话，像悬在半空的指针，指向一片空白。\n\n' +
        '你离开的时候，她还在敲键盘。',
      afterstoryPrompt:
        '那个 bug 修好了，天也亮了，但你们没有约好以后的事。白夜还是那副理性、寡言的样子，习惯用“随你”掩饰关心；你们是一起熬过夜的熟人，她会记得你说过的话，却不太会主动靠近。',
    },
  ],
};

export default baiyeStory;

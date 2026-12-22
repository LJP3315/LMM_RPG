/**
 * 夏目 · 剧情配置（docs/02-story-engine.md §7.3）
 * 两章、一个任务、四个事件、两个结局。
 */
const natsumeStory = {
  characterId: 'natsume',
  version: 1,
  initialState: {
    chapterId: 'natsume-ch1',
    affinity: 0,
    flags: {},
  },
  chapters: [
    {
      id: 'natsume-ch1',
      title: '第一章 · 周末逃跑计划',
      order: 1,
      summary: '夏目发现城郊旧车站改成了周末市集，想拉你一起去，又怕自己安排得太满。',
    },
    {
      id: 'natsume-ch2',
      title: '第二章 · 暴雨之后',
      order: 2,
      summary: '预报有暴雨，计划被打乱，你们决定换个方式过这个周末。',
    },
  ],
  events: [
    {
      id: 'natsume.ch1.weekend_plan',
      chapterId: 'natsume-ch1',
      title: '周末逃跑计划',
      mode: 'semantic',
      once: true,
      priority: 20,
      conditions: {
        minUserTurnsInChapter: 3,
        maxAffinity: 80,
      },
      keywords: ['周末', '安排', '去哪玩', '市集'],
      judgeIntent: '玩家问起夏目周末有什么安排，或问起他提到的城郊市集。',
      narration:
        '夏目立刻凑近了些，手机屏幕上是旧车站的照片。“怎么样？要不要一起去？我连路线都看好了！”',
      effects: [
        { type: 'affinity', delta: 8 },
        { type: 'setFlag', key: 'heardPlan', value: true },
        { type: 'startQuest', questId: 'natsume.quest.weekend' },
        {
          type: 'note',
          text: '夏目约你周末一起去城郊旧车站的市集。',
          ttlTurns: 12,
        },
      ],
    },
    {
      id: 'natsume.ch1.check_weather',
      chapterId: 'natsume-ch1',
      title: '备选方案',
      mode: 'semantic',
      once: true,
      priority: 10,
      conditions: {
        minUserTurnsInChapter: 5,
        activeQuestId: 'natsume.quest.weekend',
        flags: { heardPlan: true },
      },
      keywords: ['天气预报', '下雨', '备选', '带伞', '下雨怎么办'],
      judgeIntent: '玩家注意到天气预报可能有暴雨，提出备选方案或提醒夏目做准备。',
      narration:
        '夏目盯着天气预报上那朵乌云看了半天，挠了挠头。“诶……那要不我们准备个 Plan B？”',
      effects: [
        { type: 'affinity', delta: 10 },
        { type: 'setFlag', key: 'madePlanB', value: true },
        {
          type: 'note',
          text: '你们一起看了天气预报，也给周末准备了备选方案。',
          ttlTurns: 12,
        },
      ],
    },
    {
      id: 'natsume.ch2.rain_run',
      chapterId: 'natsume-ch2',
      title: '雨里跑一段',
      mode: 'semantic',
      once: true,
      priority: 20,
      conditions: {
        minUserTurnsInChapter: 2,
      },
      keywords: ['下雨也去', '淋雨', '雨里跑', '冲进雨里'],
      judgeIntent: '玩家说“下雨也去”，或提议和夏目一起在雨里跑一段。',
      narration:
        '雨突然大了起来。夏目看了你一眼，忽然笑起来，一把拉住你的手腕。“那还等什么——跑啊！”',
      effects: [
        { type: 'affinity', delta: 15 },
        { type: 'setFlag', key: 'ranInRain', value: true },
        {
          type: 'note',
          text: '你们一起淋着雨跑过了一段路，笑得停不下来。',
          ttlTurns: 12,
        },
      ],
    },
    {
      id: 'natsume.ch2.next_trip',
      chapterId: 'natsume-ch2',
      title: '下一次出发',
      mode: 'semantic',
      once: true,
      priority: 30,
      conditions: {
        minAffinity: 45,
        minUserTurnsInChapter: 4,
      },
      keywords: ['下次', '下次一起', '再约', '下次去哪'],
      judgeIntent: '玩家主动约夏目下一次见面，或问起下次想去哪里。',
      narration:
        '夏目眼睛一亮，倒退着走了两步，笑着朝你挥手。“下次去远一点的地方吧！说好了，不许放我鸽子。”',
      effects: [
        { type: 'affinity', delta: 10 },
        { type: 'setFlag', key: 'nextTrip', value: true },
        {
          type: 'note',
          text: '你和夏目约好了下一次一起出发。',
          ttlTurns: 15,
        },
      ],
    },
  ],
  quests: [
    {
      id: 'natsume.quest.weekend',
      chapterId: 'natsume-ch1',
      title: '周末出走计划',
      description: '和夏目一起把周末的市集之行安排妥当，也准备好应对天气的变数。',
      completeConditions: {
        flags: { madePlanB: true },
      },
      onComplete: {
        narration:
          '夏目把路线和备选地点都存进手机，满意地拍了拍手。“好！不管下不下雨，我们都出门！”',
        effects: [
          { type: 'affinity', delta: 12 },
          { type: 'setFlag', key: 'planReady', value: true },
          {
            type: 'note',
            text: '暴雨要来了，但你们约好了无论怎样都出门。',
            ttlTurns: 15,
          },
          { type: 'advanceChapter', chapterId: 'natsume-ch2' },
        ],
      },
    },
  ],
  endings: [
    {
      id: 'natsume.ending.after_rain',
      chapterId: 'natsume-ch2',
      title: '雨后的彩虹',
      priority: 100,
      mode: 'auto',
      conditions: {
        flags: { nextTrip: true },
        minAffinity: 55,
      },
      judgeIntent: null,
      summary: '热烈、约定下一次出发。',
      epilogue:
        '暴雨来得快，去得也快。\n\n' +
        '你们从便利店的屋檐下走出来，空气里全是潮湿的泥土味。夏目仰起头，忽然指着天边喊你的名字——一道彩虹正横在旧车站的方向。\n\n' +
        '“下次去远一点的地方吧！”他转过身，倒退着走了两步，笑得眼睛都弯起来，“说好了，不许放我鸽子。”\n\n' +
        '周末还很长，而他已经开始期待下一次出发。',
      afterstoryPrompt:
        '暴雨过后，你们一起淋着雨跑过一段路，也约好了下一次出发。夏目依旧行动力满满、说话直率，但现在会先认真问你想去哪里、想怎么过周末；你们彼此信任，可以随时约着出门。',
    },
    {
      id: 'natsume.ending.next_time',
      chapterId: 'natsume-ch2',
      title: '下次一定',
      priority: 10,
      mode: 'auto',
      conditions: {
        minUserTurnsInChapter: 14,
        flags: { nextTrip: false },
      },
      judgeIntent: null,
      summary: '计划赶不上变化，但这次没有下次的约定。',
      epilogue:
        '雨把整个周末都打乱了。\n\n' +
        '市集临时取消，你们在车站屋檐下躲了很久的雨。夏目挠着头笑，说都怪自己安排得太满，“下次一定提前看天气预报。”\n\n' +
        '“下次”两个字说得很轻，谁也没有接着约具体的时间。\n\n' +
        '雨停之后，你们各自回了家。手机里还留着他发来的市集海报。',
      afterstoryPrompt:
        '周末的计划被暴雨打乱，你们还是见了面，只是没有约好下一次。夏目依然乐观、话多，分开时笑着说“下次一定”，却没有真的定下时间；你们是玩得来的朋友，关系轻松但还没有确定。',
    },
  ],
};

export default natsumeStory;

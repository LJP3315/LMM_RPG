/**
 * 剧情静态元数据：章节、任务、结局（标题 / 摘要 / 尾声 / 后日谈背景）与好感区间标签，
 * 供会话、存档接口、PromptBuilder 与结局展示使用。
 * 内容必须与 backend/src/story/{zhixia,baiye,natsume}.js 及前端展示配置保持一致，
 * 由 backend/test/storySchema.test.js 与 backend/test/storyText.test.js 守护。
 */

export const AFFINITY_BANDS = Object.freeze([
  Object.freeze({ min: 0, max: 19, label: '陌生' }),
  Object.freeze({ min: 20, max: 39, label: '有些熟悉' }),
  Object.freeze({ min: 40, max: 59, label: '亲近' }),
  Object.freeze({ min: 60, max: 79, label: '信任' }),
  Object.freeze({ min: 80, max: 100, label: '很重要的人' }),
]);

export const STORY_METADATA = Object.freeze({
  zhixia: Object.freeze({
    chapters: Object.freeze([
      Object.freeze({
        id: 'zhixia-ch1',
        title: '第一章 · 雨季来信',
        summary: '雨天，图书馆。知夏总在雨天来，似乎和一封没有寄出的信有关。',
      }),
      Object.freeze({
        id: 'zhixia-ch2',
        title: '第二章 · 雨停之后',
        summary: '信有了去处，你们之间有些话也到了该说的时候。',
      }),
    ]),
    quests: Object.freeze([
      Object.freeze({
        id: 'zhixia.quest.letter',
        chapterId: 'zhixia-ch1',
        title: '未寄出的信',
        description: '帮知夏找到那封没有寄出的信，并决定要不要寄出去。',
      }),
    ]),
    endings: Object.freeze([
      Object.freeze({
        id: 'zhixia.ending.rain_clear',
        chapterId: 'zhixia-ch2',
        title: '雨停之后',
        summary: '你们约好了下一次见面。',
        epilogue:
          '雨是在傍晚停的。\n\n' +
          '图书馆的灯一盏一盏亮起来，窗外的水洼映着刚放晴的天空。知夏把那封写了很久的信投进了街角的邮筒，回过身时，肩膀明显松了下来。\n\n' +
          '“下周六，旧书店。”她小声重复了一遍你们的约定，像是怕自己会忘记，“我会去的。”\n\n' +
          '她撑开伞，又把它收了起来——雨已经停了。',
        afterstoryPrompt:
          '雨停之后，你们约好了下周六一起去旧书店。知夏已经把那封信寄了出去，也终于愿意主动说出自己的心事；她依然有些害羞，但不再把话都藏在心里。',
      }),
      Object.freeze({
        id: 'zhixia.ending.unsent_letter',
        chapterId: 'zhixia-ch2',
        title: '未寄出的信',
        summary: '信寄出了，人还没走近。',
        epilogue:
          '信最终还是寄出去了。\n\n' +
          '知夏站在邮筒前，认真核对了地址，才松手让它落进去。她笑着说，这样就已经很好了，至少这一次，她没有再把话留在抽屉里。\n\n' +
          '你们在路口道别。她挥了挥手，说改天再见——语气很轻，像一句还没想好要不要兑现的客套。\n\n' +
          '雨季结束了。有些话，还差一点点勇气。',
        afterstoryPrompt:
          '信已经寄出，雨季也快结束了，但你们还没有把彼此的心意说透。知夏仍然温和、习惯倾听，面对你时会有一点点躲闪和不确定；你们是可以一起在图书馆安静坐一会儿的朋友，关系停在一个还没往前迈步的位置。',
      }),
    ]),
  }),
  baiye: Object.freeze({
    chapters: Object.freeze([
      Object.freeze({
        id: 'baiye-ch1',
        title: '第一章 · 凌晨两点的报错',
        summary: '白夜在做一个整理笔记的小工具，被一个 bug 卡了三天，连续熬夜。',
      }),
      Object.freeze({
        id: 'baiye-ch2',
        title: '第二章 · 天亮之前',
        summary: 'bug 解决了，天也快亮了，你们聊起各自为什么停不下来。',
      }),
    ]),
    quests: Object.freeze([
      Object.freeze({
        id: 'baiye.quest.bug',
        chapterId: 'baiye-ch1',
        title: '最后一行报错',
        description: '陪白夜一起找出那个卡了三天的 bug，也让她愿意停下来歇一会儿。',
      }),
    ]),
    endings: Object.freeze([
      Object.freeze({
        id: 'baiye.ending.first_light',
        chapterId: 'baiye-ch2',
        title: '天亮之前',
        summary: '笨拙的关心得到了回应。',
        epilogue:
          '天边泛起一点灰蓝色的时候，白夜终于合上了电脑。\n\n' +
          '“以后……到点就吃饭。”她有些别扭地念出你们的约定，耳根微微发红，“你也一样，别光说我。”\n\n' +
          '她起身去拉开窗帘，晨光落进来，照在空了的咖啡杯和终于安静下来的屏幕上。\n\n' +
          '这一次，她没有再熬到天亮。',
        afterstoryPrompt:
          '天亮之前，你们约好了以后按时吃饭、按时睡觉。白夜依然说话简短、不擅长表达关心，但会笨拙地遵守约定，偶尔主动问你有没有好好休息；你们彼此信任，可以自然地互相提醒照顾自己。',
      }),
      Object.freeze({
        id: 'baiye.ending.null_pointer',
        chapterId: 'baiye-ch2',
        title: '空指针',
        summary: '天亮了，她仍然只会说“随你”。',
        epilogue:
          '屏幕上的报错消失了，窗外也已经亮了起来。\n\n' +
          '你提醒她该去休息，白夜却只是盯着光标闪了一会儿，说：“随你。”\n\n' +
          '她帮你把改好的文件存好，语气和平时没什么两样。那些没能说出口的话，像悬在半空的指针，指向一片空白。\n\n' +
          '你离开的时候，她还在敲键盘。',
        afterstoryPrompt:
          '那个 bug 修好了，天也亮了，但你们没有约好以后的事。白夜还是那副理性、寡言的样子，习惯用“随你”掩饰关心；你们是一起熬过夜的熟人，她会记得你说过的话，却不太会主动靠近。',
      }),
    ]),
  }),
  natsume: Object.freeze({
    chapters: Object.freeze([
      Object.freeze({
        id: 'natsume-ch1',
        title: '第一章 · 周末逃跑计划',
        summary: '夏目发现城郊旧车站改成了周末市集，想拉你一起去，又怕自己安排得太满。',
      }),
      Object.freeze({
        id: 'natsume-ch2',
        title: '第二章 · 暴雨之后',
        summary: '预报有暴雨，计划被打乱，你们决定换个方式过这个周末。',
      }),
    ]),
    quests: Object.freeze([
      Object.freeze({
        id: 'natsume.quest.weekend',
        chapterId: 'natsume-ch1',
        title: '周末出走计划',
        description: '和夏目一起把周末的市集之行安排妥当，也准备好应对天气的变数。',
      }),
    ]),
    endings: Object.freeze([
      Object.freeze({
        id: 'natsume.ending.after_rain',
        chapterId: 'natsume-ch2',
        title: '雨后的彩虹',
        summary: '热烈、约定下一次出发。',
        epilogue:
          '暴雨来得快，去得也快。\n\n' +
          '你们从便利店的屋檐下走出来，空气里全是潮湿的泥土味。夏目仰起头，忽然指着天边喊你的名字——一道彩虹正横在旧车站的方向。\n\n' +
          '“下次去远一点的地方吧！”他转过身，倒退着走了两步，笑得眼睛都弯起来，“说好了，不许放我鸽子。”\n\n' +
          '周末还很长，而他已经开始期待下一次出发。',
        afterstoryPrompt:
          '暴雨过后，你们一起淋着雨跑过一段路，也约好了下一次出发。夏目依旧行动力满满、说话直率，但现在会先认真问你想去哪里、想怎么过周末；你们彼此信任，可以随时约着出门。',
      }),
      Object.freeze({
        id: 'natsume.ending.next_time',
        chapterId: 'natsume-ch2',
        title: '下次一定',
        summary: '计划赶不上变化，但这次没有下次的约定。',
        epilogue:
          '雨把整个周末都打乱了。\n\n' +
          '市集临时取消，你们在车站屋檐下躲了很久的雨。夏目挠着头笑，说都怪自己安排得太满，“下次一定提前看天气预报。”\n\n' +
          '“下次”两个字说得很轻，谁也没有接着约具体的时间。\n\n' +
          '雨停之后，你们各自回了家。手机里还留着他发来的市集海报。',
        afterstoryPrompt:
          '周末的计划被暴雨打乱，你们还是见了面，只是没有约好下一次。夏目依然乐观、话多，分开时笑着说“下次一定”，却没有真的定下时间；你们是玩得来的朋友，关系轻松但还没有确定。',
      }),
    ]),
  }),
});

/** 好感区间标签：0–19 陌生 / 20–39 有些熟悉 / 40–59 亲近 / 60–79 信任 / 80–100 很重要的人 */
export function getAffinityBand(affinity) {
  const value = Number.isFinite(affinity) ? Math.max(0, Math.min(100, Math.trunc(affinity))) : 0;
  const band = AFFINITY_BANDS.find((item) => value >= item.min && value <= item.max);
  return band ? band.label : AFFINITY_BANDS[0].label;
}

export function getCharacterStory(characterId) {
  return STORY_METADATA[characterId] ?? null;
}

export function getInitialChapter(characterId) {
  const story = getCharacterStory(characterId);
  return story?.chapters?.[0] ?? null;
}

export function getInitialChapterId(characterId) {
  return getInitialChapter(characterId)?.id ?? `${characterId}-ch1`;
}

/** 根据章节 ID 查找章节；找不到时返回一个带兜底标题的对象 */
export function getChapter(characterId, chapterId) {
  if (!chapterId) return null;
  const story = getCharacterStory(characterId);
  const chapter = story?.chapters?.find((item) => item.id === chapterId);
  if (chapter) return chapter;
  return { id: chapterId, title: chapterId, summary: '' };
}

export function getChapterTitle(characterId, chapterId) {
  return getChapter(characterId, chapterId)?.title ?? chapterId ?? '';
}

export function getQuest(characterId, questId) {
  if (!questId) return null;
  const story = getCharacterStory(characterId);
  const quest = story?.quests?.find((item) => item.id === questId);
  if (quest) return quest;
  return { id: questId, title: '未知任务' };
}

/** 结局元数据；未知结局返回 null（endingId 仍保留在剧情状态中） */
export function getEnding(characterId, endingId) {
  if (!endingId) return null;
  const story = getCharacterStory(characterId);
  return story?.endings?.find((item) => item.id === endingId) ?? null;
}

export function getEndingTitle(characterId, endingId) {
  if (!endingId) return null;
  return getEnding(characterId, endingId)?.title ?? null;
}

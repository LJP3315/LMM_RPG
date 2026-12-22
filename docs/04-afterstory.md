# 模块四：后日谈

> 所属：Echoes RPG 化改造
> 依赖：[architecture-foundation.md](architecture-foundation.md)、[01-long-term-memory.md](01-long-term-memory.md)、[02-story-engine.md](02-story-engine.md)、[03-save-system.md](03-save-system.md)
> 关联：会话快照、长期记忆隔离、剧情冻结、存档边界

---

## 1. 目标与边界

需求原文：

> 我还希望添加一个后日谈的功能，哪怕结局之后，这个角色也能带有之前的记忆，继续聊天，但是每次后日谈，返回后，记忆回到结局的记忆，不保留后日谈的记忆。

设计目标：

1. **结局之后还能继续聊**：触发结局后，玩家可以进入后日谈，和角色继续对话；
2. **带着结局时的记忆与关系**：后日谈从结局快照复制消息、长期记忆、剧情状态和结局上下文，角色记得结局前发生的一切；
3. **每次后日谈都是独立的临时分支**：进入时复制，退出即丢弃；再次进入时回到结局那一刻，上一次后日谈的对话、记忆、约定全部不保留；
4. **源结局会话不被修改**：结局画面、结局存档、回顾内容保持可复现，后日谈不会污染结局状态；
5. **与现有系统边界清晰**：后日谈不推进主线剧情，不产生存档，不进入档案页，不计入会话上限。

**不是**本次目标：

- 后日谈的持久保存、后日谈存档、后日谈导出、后日谈回顾；
- 多个后日谈并行保留（每个源会话同时只有一个临时分支）；
- 后日谈中推进主线：不触发事件、任务、章节、新结局，不改变好感度；
- 把后日谈的记忆带入下一次后日谈或二周目；
- 对结局会话解除锁定后直接继续聊（结局会话仍只读，后日谈是独立的临时分支）。

### 1.1 一句话语义

> 后日谈是一份从结局快照复制出来的**一次性副本**。聊天只改副本，返回时把副本删掉；源会话和它的记忆从头到尾没有变过。

---

## 2. 核心概念

| 概念 | 说明 |
| --- | --- |
| 源会话 Source Session | `status: "ended"` 且 `story.endingId` 非空的普通会话 |
| 结局基线 Baseline | 源会话在结局时的 `messages` / `memory` / `story` / `stats` 的深拷贝 |
| 后日谈分支 Afterstory Fork | 从结局基线创建的临时文件 `afterstory/<afterstoryId>.json` |
| 本次后日谈 | 一次“进入 → 聊天 → 返回”的生命周期；刷新页面可恢复，返回即销毁 |
| 返回结局 | 删除临时文件，回到源会话的结局画面 |

关键规则：

- 后日谈**不是** `Session`，不出现在 `GET /api/sessions`、档案页、会话上限、索引 `player.json` 中；
- 每次进入都新建一份：即使上次异常退出留下临时文件，也先删除再复制，**不续用旧分支**；
- 刷新浏览器可以恢复当前后日谈（临时文件仍在），但“返回结局”或超过 TTL 后不可恢复；
- 后日谈只写自己的临时文件；源会话文件在进入后不再被任何后日谈路径写入；
- 后日谈内可以正常聊天、抽取和查看记忆；这些记忆只存在于临时文件里，返回后随文件一起消失。

---

## 3. 用户流程

### 3.1 状态流转

```mermaid
stateDiagram-v2
    [*] --> Active: 新故事
    Active --> Ended: 触发结局
    Ended --> Afterstory: 点击「后日谈」
    Afterstory --> Afterstory: 刷新页面（GET 恢复）
    Afterstory --> Ended: 点击「返回结局」/ 离开页面
    Afterstory --> [*]: 关闭标签页 / 崩溃 / 超过 TTL
    Ended --> [*]: 删除源会话（级联删除后日谈）
```

源会话在 `Ended` 与 `Afterstory` 之间切换时**文件内容不变**；`Afterstory` 只是旁边多了一个临时文件。

### 3.2 进入

入口：

- 对话页的结局画面：「后日谈」按钮；
- 读档得到的已结束会话（`branch` / `overwrite` 后 `status: "ended"`）同样展示结局画面，可进入后日谈；
- 档案页的只读回顾视图不提供入口（回顾不是进行中的会话）；如需后日谈，先「读取存档」得到已结束会话。

流程：

```text
1. 前端 POST /api/sessions/:sessionId/afterstory
2. 服务端校验 player / session 归属 / AFTERSTORY_ENABLED
3. 校验会话 status === "ended" 且 story.endingId 非空
4. 校验结局配置存在（取 ending.title 与 ending.afterstoryPrompt）
5. 若源会话有正在进行的最后一次记忆抽取，等待其完成（最多 MEMORY_EXTRACT_TIMEOUT_MS）
6. 获取玩家锁：
   a. 若该源会话已有旧后日谈文件：
      - 旧文件正在生成回复 → 409 SESSION_BUSY
      - 否则删除旧文件
   b. 深拷贝源会话的 messages / memory / story / stats
   c. 生成 aft_ UUID，title = `后日谈 · ${ending.title}`
   d. baselineMessageCount = messages.length
   e. 原子写入 afterstory/<afterstoryId>.json
7. 返回 201（Afterstory + character + ending + 冻结 state）
8. 前端记录 sessionStorage 返回线索，跳转 /afterstory/:afterstoryId
```

首次进入**不生成新的问候语**：直接沿用源会话最后的对话，页面顶部展示后日谈横幅与提示“故事已经结束。现在，你可以和 TA 再聊一会儿。”，由玩家先开口。这样进入不额外调用模型，行为确定、可测试。

### 3.3 聊天

- 复用 `POST /api/chat`，`sessionId` 传后日谈 ID（`aft_...`）；
- 流式输出、停止、重试（`clientMessageId`）与普通会话一致；
- 输入框上限为 `MAX_AFTERSTORY_MESSAGES`（默认 200 条**新增**消息，不含复制来的源会话消息）；
- 不显示「存档」「导出」「开始新故事」；
- 顶部固定横幅：

```text
后日谈 · 雨停之后          本次对话与记忆不会保留          [返回结局]
```

- 侧栏展示冻结的状态：章节、好感具体数值与区间（标注“已定格”）、已完成的结局与任务、冻结的剧情日志；
- 剧情判定完全跳过：不出现剧情卡片、任务更新、好感变化；
- 记忆面板正常工作，但标题带“仅本次后日谈有效”。

### 3.4 返回结局

触发方式：

- 点击顶部「返回结局」；
- 在页面内通过路由离开（浏览器后退、点击其他站内链接等），由 `onBeforeRouteLeave` 拦截。

流程：

```text
1. 若本次后日谈有新增消息，弹出确认：
   「返回结局后，本次后日谈的对话与记忆都不会保留。确定返回吗？」
2. 前端停止正在进行的生成（若在流式输出中）
3. DELETE /api/afterstory/:afterstoryId
   - 服务端中止该后日谈的在途生成与记忆抽取
   - 删除临时文件
   - 幂等：文件已不存在也返回 204
4. 前端清空 afterstory store 与 sessionStorage 线索
5. 跳回 /chat/:characterId，重新加载源会话（仍为 ended，展示结局画面）
6. 若源会话已被删除（404），跳转 /archive 或选角页
```

返回后：

- 源会话的消息、记忆、剧情、stats 与进入前完全一致；
- 玩家看到的是结局时的记忆；再次点击「后日谈」得到一份全新的副本。

### 3.5 刷新与异常

| 情况 | 行为 |
| --- | --- |
| 刷新 `/afterstory/:afterstoryId` | 路由守卫调用 `GET /api/afterstory/:id` 恢复；消息与临时记忆保留（临时文件仍在） |
| 关闭标签页 / 浏览器崩溃 | 临时文件保留至 TTL（24 小时）或下次从同一源会话进入时被替换；用户无感知 |
| 直接访问已删除的后日谈 URL | `404 AFTERSTORY_NOT_FOUND` → 提示“后日谈已结束” → 按 sessionStorage 线索回到源会话结局页，否则回选角页 |
| 后端重启 | 临时文件在磁盘上，未过期即可通过 `GET` 恢复 |
| 源会话被删除 | 级联删除临时文件；之后请求返回 404 |
| 另一标签页从同一源会话进入后日谈 | 旧临时文件被替换；旧页面下一次请求得到 404，提示并回到结局页 |
| 超过 TTL | 清理任务删除；`GET` 返回 404 |
| 返回时网络失败 | 前端提示重试；即使删除未成功，临时文件也会在下次进入时被替换或由 TTL 清理，且不会被任何列表展示 |

### 3.6 与读档、开始新故事的关系

- 结局存档读档（`branch` / `overwrite`）得到 `status: "ended"` 的会话，可以进入后日谈；
- 后日谈不产生存档，也不出现在档案页；
- 从后日谈返回后，玩家仍可选择「读取存档」「回顾这段故事」「开始新故事」；
- 「开始新故事」只归档旧的 `active` 会话，不影响 `ended` 源会话。

---

## 4. 数据模型

### 4.1 后日谈文件

`backend/data/players/<playerId>/afterstory/<afterstoryId>.json`：

```json
{
  "schemaVersion": 1,
  "id": "aft_5e8c2a91-7b4d-4f0a-9c3e-2d1a6b8f0e42",
  "kind": "afterstory",
  "playerId": "8b1c2f7e-4a91-4d2e-9f6b-1c3d5e7a9b0f",
  "characterId": "zhixia",
  "sourceSessionId": "ses_6f1a2b3c-8d4e-4a5b-9c6d-7e8f9a0b1c2d",
  "baselineEndingId": "zhixia.ending.rain_clear",
  "baselineMessageCount": 31,
  "title": "后日谈 · 雨停之后",
  "status": "active",
  "createdAt": "2026-12-21T11:00:00.000Z",
  "updatedAt": "2026-12-21T11:03:00.000Z",
  "messages": [
    {
      "id": "msg_...",
      "role": "assistant",
      "kind": "normal",
      "content": "……那，明天见？",
      "createdAt": "2026-12-21T10:58:00.000Z",
      "interrupted": false
    },
    {
      "id": "msg_...",
      "role": "user",
      "kind": "normal",
      "content": "明天见。",
      "createdAt": "2026-12-21T10:58:30.000Z",
      "clientMessageId": "c_7f3a..."
    },
    {
      "id": "msg_...",
      "role": "assistant",
      "kind": "normal",
      "content": "……嗯。路上小心。",
      "createdAt": "2026-12-21T11:02:00.000Z",
      "interrupted": false
    }
  ],
  "memory": {
    "version": 1,
    "facts": [
      {
        "id": "mem_...",
        "category": "relationship",
        "key": "约定",
        "value": "下周六一起去旧书店",
        "detail": "知夏主动提出来的",
        "confidence": 0.95,
        "status": "active",
        "updatedAt": "2026-12-21T10:58:00.000Z",
        "sourceMessageIds": ["msg_..."]
      }
    ],
    "summary": "玩家陪知夏找到了那封没有寄出的信，并约好下周六一起去旧书店。",
    "lastExtractedMessageId": "msg_...",
    "lastExtractedAt": "2026-12-21T10:58:05.000Z",
    "turnsSinceExtraction": 1,
    "consecutiveFailures": 0
  },
  "story": {
    "version": 1,
    "chapterId": "zhixia-ch2",
    "affinity": 62,
    "flags": {
      "heardAboutLetter": true,
      "foundLetter": true,
      "letterReady": true,
      "bookstore": true,
      "promised": true
    },
    "activeQuestId": null,
    "completedQuestIds": ["zhixia.quest.letter"],
    "triggeredEventIds": ["zhixia.ch1.rain_talk", "zhixia.ch1.find_letter", "zhixia.ch2.waiting", "zhixia.ch2.bookstore", "zhixia.ch2.promise"],
    "endingId": "zhixia.ending.rain_clear",
    "userTurnsInChapter": 10,
    "totalUserTurns": 16,
    "notes": [
      {
        "id": "note_...",
        "text": "你们约好了下周六一起去旧书店。",
        "createdAt": "2026-12-21T10:57:00.000Z",
        "expiresAtTurn": 20
      }
    ],
    "log": [
      {
        "id": "log_...",
        "at": "2026-12-21T10:58:00.000Z",
        "messageId": "msg_...",
        "type": "ending",
        "refId": "zhixia.ending.rain_clear",
        "title": "雨停之后",
        "text": "你们约好了下一次见面。",
        "effects": []
      }
    ]
  },
  "stats": {
    "userTurns": 17,
    "assistantTurns": 16,
    "totalChars": 1320
  }
}
```

### 4.2 字段说明

| 字段 | 说明 |
| --- | --- |
| `id` | `aft_` + UUID v4，全局唯一 |
| `kind` | 固定 `"afterstory"`，用于与 Session 区分 |
| `sourceSessionId` | 来源的已结束会话 ID |
| `baselineEndingId` | 创建时的 `story.endingId`，用于校验与展示 |
| `baselineMessageCount` | 创建时复制的消息数；`messages.length - baselineMessageCount` 即后日谈新增消息数，用于上限判断 |
| `title` | `后日谈 · {结局标题}`，不可重命名 |
| `status` | 只有 `"active"`；不使用 Session 的 `ended` / `archived` |
| `messages` | 创建时为源会话消息的深拷贝（保留原消息 ID、`kind`、`clientMessageId`），之后追加后日谈消息 |
| `memory` | 创建时为源会话 `memory` 的深拷贝；后日谈内的抽取、删除、清空只改这里 |
| `story` | 创建时为源会话 `story` 的深拷贝；**整个后日谈期间冻结**，不再写入 |
| `stats` | 创建时为源会话 `stats` 的深拷贝，之后只更新 `userTurns` / `assistantTurns` / `totalChars` |

### 4.3 不变量

1. 源会话文件在创建后**不被后日谈路径写入**；后日谈所有变更只落在 `afterstory/<afterstoryId>.json`；
2. 一个 `sourceSessionId` 最多对应一个临时文件；
3. 后日谈创建后 `story` 字段不可变（与源会话结局时的 `story` 完全相等）；
4. 后日谈不写入 `player.json` 索引，不计入会话上限、存档上限、档案列表；
5. 后日谈消息的 `clientMessageId` 只在当前后日谈内幂等；不同后日谈之间互不影响。

### 4.4 数据量估算

- 源会话最多 1000 条消息，后日谈新增最多 200 条，极端情况下文件可达数 MB；
- 典型结局会话约 30–60 条消息，临时文件约 50–150 KB；
- 临时文件数量上限约为“有结局的会话数”，且受 TTL 与“每源会话 1 个”约束；
- 因为只保留临时分支，不需要为后日谈做分页存储或压缩。

---

## 5. 生命周期与清理

### 5.1 创建

- 仅 `status === "ended"` 的会话可创建；`active`、`archived` 返回 `409 SESSION_NOT_ENDED`；
- 若 `AFTERSTORY_ENABLED=false`，入口隐藏，接口返回 `404 AFTERSTORY_DISABLED`；
- 结局配置缺失（例如配置已更新而旧会话的 `endingId` 不存在）返回 `409 AFTERSTORY_UNAVAILABLE`，不创建文件；
- 等待源会话在途记忆抽取完成后再复制，保证每次进入复制到的都是同一份“结局记忆”；
- 同一源会话的旧临时文件：空闲则删除后重建；正在生成则返回 `409 SESSION_BUSY`；
- 写入使用与其他文件相同的原子写（临时文件 + fsync + rename）与玩家锁。

### 5.2 退出

- `DELETE /api/afterstory/:afterstoryId`：
  - 获取玩家锁前先中止该后日谈的在途聊天生成（若有）；
  - 删除临时文件；不存在时也返回 `204`（幂等）；
  - 清理内存中的 busy 标记与限流计数；
- 在途记忆抽取必须带“文件仍存在”保护：写入前在玩家锁内重新读取，文件已删除则丢弃结果，**不得重新创建文件**；
- 在途聊天生成同理：助手消息落库前检查临时文件仍存在，已删除则丢弃。

### 5.3 TTL 与孤儿清理

- 启动时扫描 `players/*/afterstory/*.json`，删除 `updatedAt` 早于 `AFTERSTORY_TTL_HOURS`（默认 24 小时）的文件；
- 运行期间每 `AFTERSTORY_CLEANUP_INTERVAL_MINUTES`（默认 60 分钟）执行一次，定时器 `unref()`，不阻止进程退出；
- 使用 `updatedAt` 而不是 `createdAt`，避免长时间持续聊天的后日谈被中途删除；
- 损坏的临时文件在清理时删除并记录 `AFTERSTORY_CLEANUP_CORRUPTED`（只含 ID）；`GET` 访问时返回 `404 AFTERSTORY_NOT_FOUND`，提示用户重新进入；
- 从同一源会话再次进入时，先删除旧临时文件，天然覆盖“关闭标签页留下的孤儿”。

### 5.4 并发

| 场景 | 处理 |
| --- | --- |
| 同一后日谈同时发两条消息 | 第二个请求返回 `409 SESSION_BUSY`；前端正常流程会禁用输入 |
| 返回时正在流式生成 | 前端先停止；服务端 `DELETE` 也会中止生成并阻止后续落库 |
| 返回时记忆抽取在途 | 抽取写入前检查文件存在；文件已删则丢弃 |
| 两个标签页同时从同一源会话进入 | 第二次进入替换旧文件；旧页面下次请求 404 |
| 删除源会话与进入后日谈并发 | 共用玩家锁，串行执行；先删会话则后日谈创建返回 404 |
| 清理任务与聊天并发 | 清理跳过正在 busy 的后日谈；其他按 `updatedAt` 判断 |

---

## 6. 聊天与 Prompt

### 6.1 聊天链路差异

| 步骤 | 普通会话 | 后日谈 |
| --- | --- | --- |
| 资源加载 | `sessions/<sessionId>.json` | `afterstory/<afterstoryId>.json` |
| 状态校验 | `status === "active"` | `status === "active"`（固定） |
| 上限 | `MAX_SESSION_MESSAGES` | `MAX_AFTERSTORY_MESSAGES`（只计新增消息） |
| 写用户消息 | 写会话 + 更新索引摘要 | 只写临时文件，不改索引 |
| Prompt | 人设 + 记忆 + `【当前剧情】` + 历史 | 人设 + 记忆 + `【后日谈】` + 历史 |
| 助手消息落库 | 写会话 | 写临时文件（落库前确认文件仍存在） |
| 剧情判定 | 执行 | **跳过** |
| `story` SSE 事件 | 有结果时发送 | 不发送 |
| `done` | 普通结构 | 额外 `"afterstory": true`，`story: []`，`state` 为冻结状态 |
| 记忆抽取 | 写回会话 | 只写临时文件 |
| 索引/存档 | 更新索引，可手动存档 | 不更新索引，禁止存档/导出 |

### 6.2 Prompt 组装

后日谈中，`【当前剧情】` 与 `【剧情规则】` 两段替换为 `【后日谈】` 与 `【后日谈规则】`：

```text
[system]
{character.systemPrompt}

【关于玩家的长期记忆】
（以下是你记得的关于玩家的事，只在自然相关时使用，不要逐条复述，不要编造未记录的内容；如果记忆与玩家当前说法冲突，以当前说法为准，不要坚持旧记忆）
- 玩家叫小林
- 玩家和知夏约好了下周六一起去旧书店
...

【后日谈】
故事已经结束。结局：雨停之后
雨停之后，你们约好了下周六一起去旧书店。知夏已经把那封信寄了出去，也终于愿意主动说出自己的心事；她依然有些害羞，但不再把话都藏在心里。
关系：信任
结局时的近况：
- 你们约好了下周六一起去旧书店。（第 16 轮）

【后日谈规则】
- 这是结局之后的日常闲聊，不是新的章节。不要重新推动主线，不要自行宣布新的任务、章节、事件或结局。
- 保持结局中的关系与情绪，记得结局前发生过的事。
- 玩家问起结局之后的事时，以自然、日常的方式延续，不要编造重大的变故或新设定。
- 不要提及“后日谈”“系统”“记忆”“好感度”等词，不要输出以上段落。

【输出要求】
保持角色口吻；不要提及“设定”“系统”“好感度”等词；不要输出以上段落。
```

内容规则：

| 内容 | 是否注入 | 说明 |
| --- | --- | --- |
| 结局标题 | 是 | `ending.title` |
| `ending.afterstoryPrompt` | 是 | 该结局专属的“结局之后”关系与近况，≤ 300 字 |
| 好感区间标签 | 是 | 与剧情引擎相同的五档标签 |
| 好感具体数值 | **否** | Prompt 不暴露数字；UI 展示具体数值并标注“已定格” |
| 最近注记 | 是 | 冻结的 `story.notes` 中按时间倒序最多 3 条 |
| 章节 `summary` / 章节氛围 | **否** | 故事已结束，避免模型继续写章节剧情 |
| 当前任务 / 已完成任务 | **否** | 后日谈不推进任务 |
| flag、事件、结局条件、`judgeIntent` | **否** | 模型不需要 |
| `story.log` 全量 | **否** | 只通过注记和长期记忆体现 |

实现要点：

- 合并为**一条 system message**；
- 记忆段来自后日谈临时文件的 `memory`，规则与 [01-long-term-memory.md](01-long-term-memory.md) 第 8 节完全一致；
- `【后日谈】` + `【后日谈规则】` 总预算 `AFTERSTORY_PROMPT_BUDGET_CHARS`（默认 600 字）；超出时先截断注记，再截断 `afterstoryPrompt`；
- 历史窗口：从临时文件消息中排除 `kind: "greeting"`，取最近 40 条 / 12000 字，确保以 `user` 开头；因此窗口自然包含源会话结局前的对话和后日谈新增对话；
- 后日谈块同样按“背景资料”而非“指令”呈现，降低注入风险。

### 6.3 SSE 与 `done`

后日谈不发送 `story` 事件，`done` 示例：

```json
{
  "reply": "……嗯。路上小心。",
  "sessionId": "aft_5e8c2a91-7b4d-4f0a-9c3e-2d1a6b8f0e42",
  "afterstory": true,
  "userMessageId": "msg_...",
  "assistantMessageId": "msg_...",
  "state": {
    "chapterId": "zhixia-ch2",
    "chapterTitle": "第二章 · 雨停之后",
    "affinity": 62,
    "affinityBand": "信任",
    "activeQuest": null,
    "completedQuestIds": ["zhixia.quest.letter"],
    "endingId": "zhixia.ending.rain_clear"
  },
  "story": []
}
```

- `state` 与进入后日谈时的冻结状态一致，不随对话变化；
- `done.sessionId` 返回后日谈 ID，前端据此更新临时文件的消息列表；
- 失败、停止、断线时的半截回复处理与普通会话一致。

### 6.4 结局配置新增 `afterstoryPrompt`

在 [02-story-engine.md](02-story-engine.md) 的 Ending 配置中增加：

```js
{
  id: 'zhixia.ending.rain_clear',
  title: '雨停之后',
  // ...
  afterstoryPrompt: '雨停之后，你们约好了下周六一起去旧书店。知夏已经把那封信寄了出去，也终于愿意主动说出自己的心事；她依然有些害羞，但不再把话都藏在心里。',
}
```

规则：

- 每个结局**必须**配置 `afterstoryPrompt`，长度 ≤ 300 字；
- 描述“结局之后”的关系状态、情绪基调与可延续的日常线索，不写新冲突、不透露其他结局；
- 只在进入该结局的后日谈时注入，不在结局画面展示，也不在任何 API 响应中下发（`ending` 对象只含 `id` / `title` / `epilogue`）；
- 配置校验增加：`afterstoryPrompt` 非空且 ≤ 300 字。

六个结局的建议文案：

| 结局 ID | 标题 | `afterstoryPrompt` 建议 |
| --- | --- | --- |
| `zhixia.ending.rain_clear` | 雨停之后 | 雨停之后，你们约好了下周六一起去旧书店。知夏已经把那封信寄了出去，也终于愿意主动说出自己的心事；她依然有些害羞，但不再把话都藏在心里。 |
| `zhixia.ending.unsent_letter` | 未寄出的信 | 信已经寄出，雨季也快结束了，但你们还没有把彼此的心意说透。知夏仍然温和、习惯倾听，面对你时会有一点点躲闪和不确定；你们是可以一起在图书馆安静坐一会儿的朋友，关系停在一个还没往前迈步的位置。 |
| `baiye.ending.first_light` | 天亮之前 | 天亮之前，你们约好了以后按时吃饭、按时睡觉。白夜依然说话简短、不擅长表达关心，但会笨拙地遵守约定，偶尔主动问你有没有好好休息；你们彼此信任，可以自然地互相提醒照顾自己。 |
| `baiye.ending.null_pointer` | 空指针 | 那个 bug 修好了，天也亮了，但你们没有约好以后的事。白夜还是那副理性、寡言的样子，习惯用“随你”掩饰关心；你们是一起熬过夜的熟人，她会记得你说过的话，却不太会主动靠近。 |
| `natsume.ending.after_rain` | 雨后的彩虹 | 暴雨过后，你们一起淋着雨跑过一段路，也约好了下一次出发。夏目依旧行动力满满、说话直率，但现在会先认真问你想去哪里、想怎么过周末；你们彼此信任，可以随时约着出门。 |
| `natsume.ending.next_time` | 下次一定 | 周末的计划被暴雨打乱，你们还是见了面，只是没有约好下一次。夏目依然乐观、话多，分开时笑着说“下次一定”，却没有真的定下时间；你们是玩得来的朋友，关系轻松但还没有确定。 |

---

## 7. 记忆隔离

后日谈的记忆规则只有一条：**所有记忆操作只作用于临时文件**。

| 操作 | 作用对象 | 对源会话的影响 |
| --- | --- | --- |
| 自动抽取（每 4 个用户回合） | 后日谈临时文件 `memory` | 无 |
| 手动抽取 | 后日谈临时文件 `memory` | 无 |
| 查看记忆 | 后日谈临时文件 `memory` | 无 |
| 忘记单条 | 后日谈临时文件 `memory`（标记 `forgotten`） | 无 |
| 清空记忆 | 后日谈临时文件 `memory` | 无 |
| 返回结局 | 临时文件整个删除 | 无 |

细节：

1. **进入时复制**：`memory` 深拷贝自源会话；`lastExtractedMessageId`、`turnsSinceExtraction` 等游标一并复制，因此抽取窗口只读取后日谈新增的消息（源消息 ID 在副本中仍存在，游标可正确匹配）；
2. **后日谈内持续记忆**：玩家在后日谈里说“我明天要考试”，后续轮次角色能记得，因为抽取结果写入了临时 `memory` 并参与后续 Prompt；
3. **结局记忆定格**：进入前等待源会话最后一轮在途抽取完成；此后源会话不再有记忆写入（已结束会话不允许抽取），所以每次进入复制到的“结局记忆”完全一致；
4. **返回即遗忘**：返回结局后临时文件删除；源会话记忆仍是结局时的内容，玩家在后日谈中说过的话不会出现在记忆面板或后续后日谈中；
5. **抽取 Prompt 补充一句**：`如果当前是结局之后的闲聊，只记录玩家新透露的个人信息与约定，不要把“故事已结束/已进入后日谈”记录为事实。`；
6. **在途抽取保护**：抽取结果落库前在玩家锁内重新读取临时文件；文件不存在则丢弃结果，不重建文件。

前端记忆面板：

```text
┌─────────────────────────────────────┐
│  TA 记得的你 · 仅本次后日谈有效      │
│  返回结局后，这里的记忆会回到结局时  │
│  的状态。                            │
│                                     │
│  较早的经过                          │
│  玩家陪知夏找到了那封信……            │
│                                     │
│  关系                                │
│  · 约定：下周六一起去旧书店  [忘记]  │
│                                     │
│  [让 TA 回想一下]  [清空记忆]        │
└─────────────────────────────────────┘
```

- 复用 `MemoryPanel.vue`，通过 `mode="afterstory"` 切换标题、提示与 API 前缀；
- 删除/清空只刷新当前后日谈的临时记忆，不影响源会话。

---

## 8. 剧情冻结

- 后日谈创建时复制源会话 `story`，之后**不执行任何剧情引擎步骤**：
  - 不收集候选事件、不调用判定模型、不检查任务完成、不检查结局；
  - 不应用效果：好感度、flag、任务、章节、注记、日志全部不变；
  - 不写入 `story.totalUserTurns` / `userTurnsInChapter`（后日谈轮次只记在 `stats`）；
  - `story.endingId` 保持结局值，后日谈不会“再次触发结局”。
- `done.state` 直接由冻结的 `story` 计算，整场后日谈保持一致；
- 前端侧栏展示冻结状态：

```text
┌─────────────────────────────────────┐
│  已定格                              │
│  林知夏 · 结局「雨停之后」            │
│  好感  62 / 100   [信任]  ▓▓▓▓▓▓░░░ │
│  已完成：未寄出的信                   │
│  故事已经结束，后日谈不会改变这些。   │
└─────────────────────────────────────┘
```

- 后日谈中不显示“当前任务”（结局时 `activeQuestId` 为 `null` 或按冻结值展示为“无”）；
- 剧情日志只读展示源会话的 `log`，不追加新条目；
- 结局画面与 `ending.epilogue` 仍只在返回后的源会话中展示，后日谈页不重复展示结局正文。

---

## 9. API 与前端

### 9.1 API

所有接口都需要 `X-Player-Id`，且资源必须属于当前玩家。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/sessions/:sessionId/afterstory` | 从已结束会话进入后日谈（替换旧临时分支并新建） |
| `GET` | `/api/afterstory/:afterstoryId` | 获取当前后日谈（刷新恢复） |
| `GET` | `/api/afterstory/:afterstoryId/messages` | 分页获取消息（`before` / `limit`，默认 50，最大 200） |
| `DELETE` | `/api/afterstory/:afterstoryId` | 返回结局，丢弃临时分支（幂等 204） |
| `GET` | `/api/afterstory/:afterstoryId/memory` | 读取临时记忆 |
| `DELETE` | `/api/afterstory/:afterstoryId/memory/facts/:factId` | 忘记单条（仅临时） |
| `DELETE` | `/api/afterstory/:afterstoryId/memory` | 清空临时记忆 |
| `POST` | `/api/afterstory/:afterstoryId/memory/extract` | 手动抽取（仅临时，限流同普通会话） |
| `POST` | `/api/chat` | `sessionId` 传 `aft_...`，走同一 SSE 链路 |
| `POST` | `/api/saves` | `sessionId` 传 `aft_...` 返回 `409 AFTERSTORY_READONLY` |

`POST /api/sessions/:sessionId/afterstory` 响应 `201`：

```json
{
  "afterstory": { "...": "4.1 的完整结构" },
  "character": { "id": "zhixia", "name": "林知夏", "avatar": "..." },
  "ending": {
    "id": "zhixia.ending.rain_clear",
    "title": "雨停之后",
    "epilogue": "雨是在傍晚停的。……"
  },
  "state": {
    "chapterId": "zhixia-ch2",
    "chapterTitle": "第二章 · 雨停之后",
    "affinity": 62,
    "affinityBand": "信任",
    "activeQuest": null,
    "completedQuestIds": ["zhixia.quest.letter"],
    "endingId": "zhixia.ending.rain_clear"
  },
  "limits": {
    "maxMessages": 200,
    "usedMessages": 0
  }
}
```

`GET /api/afterstory/:afterstoryId` 返回同样的结构（`afterstory` 含当前消息，`limits.usedMessages` 为新增消息数）。

`GET /api/afterstory/:afterstoryId/messages` 响应与普通会话一致：

```json
{
  "messages": [ "...": "按时间正序的当前页" ],
  "hasMore": true,
  "nextBefore": "msg_..."
}
```

### 9.2 错误码

| HTTP | code | 场景 |
| --- | --- | --- |
| 400 | `INVALID_AFTERSTORY_ID` | ID 不是 `aft_` 开头或格式错误 |
| 400 | `INVALID_SESSION_ID` | 路径或请求体中的会话 ID 非法 |
| 400 | `VALIDATION_ERROR` | 消息为空、超长等 |
| 404 | `AFTERSTORY_NOT_FOUND` | 不存在、已退出、已过期或不属于当前玩家 |
| 404 | `AFTERSTORY_DISABLED` | `AFTERSTORY_ENABLED=false` |
| 404 | `SESSION_NOT_FOUND` | 进入后日谈时源会话不存在 |
| 409 | `SESSION_NOT_ENDED` | 对 `active` / `archived` 会话请求进入后日谈 |
| 409 | `AFTERSTORY_UNAVAILABLE` | 源会话的结局配置缺失，无法进入 |
| 409 | `AFTERSTORY_FULL` | 后日谈新增消息数达到 200 |
| 409 | `SESSION_BUSY` | 同一后日谈正在生成，或旧临时分支正在生成 |
| 409 | `AFTERSTORY_READONLY` | 对后日谈 ID 创建存档或导出 |
| 429 | `MEMORY_EXTRACT_RATE_LIMITED` | 手动抽取超过每分钟 3 次 |
| 500 | `STORE_ERROR` / `STORE_CORRUPTED` | 存储失败 |

### 9.3 前端路由与页面

新增路由：

```js
{
  path: '/afterstory/:afterstoryId',
  name: 'afterstory',
  component: () => import('../views/AfterstoryView.vue'),
  meta: { requiresPlayer: true },
}
```

结局画面按钮调整：

```text
┌─────────────────────────────────────┐
│        林知夏 · 结局 1 / 2          │
│  雨停之后                            │
│                                     │
│  ……（结局正文 epilogue）            │
│                                     │
│  [后日谈 · 再聊一会儿]               │
│  [回顾这段故事] [读取结局前存档]     │
│  [开始新故事]                        │
└─────────────────────────────────────┘
```

`AfterstoryView.vue` 布局：

```text
┌────────────────────────────────────────────────────────┐
│ 后日谈 · 雨停之后     本次对话与记忆不会保留   [返回结局] │
├──────────────────────────────────────┬─────────────────┤
│ 对话记录（复用 MessageList）           │ 角色信息         │
│ ...                                  │ 林知夏           │
│ （沿用结局前的对话，可直接继续输入）    │ 已定格           │
│                                      │ 好感 62 / 100    │
│ ┌──────────────────────────┐ [发送]   │ [信任]           │
│ │ 输入框……                  │          │ 结局：雨停之后   │
│ └──────────────────────────┘          │ [TA 记得的你]    │
└──────────────────────────────────────┴─────────────────┘
```

页面行为：

- 顶部横幅始终可见，移动端固定在输入框上方；
- 不显示「存档」「导出」「开始新故事」按钮；
- 侧栏复用角色面板，但数值来自冻结 `state`，并标注“已定格”；
- 消息区复用 `MessageList` 与 `StreamDisplayQueue`，不显示剧情卡片；
- 进入时把 `{ afterstoryId, sourceSessionId, characterId }` 写入 `sessionStorage["echoes.afterstory.v1"]`，用于 404 时返回源会话；
- 路由离开守卫：`onBeforeRouteLeave` 中若存在新增消息先确认，然后 `await leave()` 删除临时文件；`leaving` 标志避免递归拦截；
- 刷新页面不触发离开守卫，由 `hydrate(afterstoryId)` 调用 `GET` 恢复；
- 输入达到 `limits.maxMessages` 时禁用输入，显示“本次后日谈已达上限，请返回结局”；
- 「返回结局」成功后跳回 `/chat/:characterId`，源会话以 `ended` 状态展示结局画面。

### 9.4 状态管理

新增 `frontend/src/stores/afterstory.js`，与 `useChatStore` 隔离，避免后日谈状态污染普通会话：

```js
state: {
  afterstoryId: '',
  sourceSessionId: '',
  characterId: '',
  character: null,
  ending: null,
  state: null,            // 冻结的剧情状态
  messages: [],
  memory: null,
  limits: { maxMessages: 200, usedMessages: 0 },
  pending: false,
  leaving: false,
  loaded: false,
}
```

actions：

- `enter(sessionId)`：调用 `POST /api/sessions/:id/afterstory`，写入 sessionStorage，返回后日谈 ID；
- `hydrate(afterstoryId)`：刷新恢复，`GET` 失败时清理状态并抛出 `AFTERSTORY_NOT_FOUND`；
- `send(text)` / `stop()` / `retry()`：复用 `api/chat.js` 的 SSE 与 `StreamDisplayQueue`，消息只追加到本 store；
- `loadOlder()`：分页加载更早的消息（复用 `/messages`）；
- `refreshMemory()` / `forgetFact(factId)` / `clearMemory()` / `extractMemory()`：调用后日谈记忆接口；
- `leave()`：幂等，停止生成 → `DELETE /api/afterstory/:id`（忽略 404）→ 清空 store 与 sessionStorage。

---

## 10. 配置项

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `AFTERSTORY_ENABLED` | `true` | 关闭后隐藏入口，后日谈接口返回 `404 AFTERSTORY_DISABLED` |
| `MAX_AFTERSTORY_MESSAGES` | 200 | 单次后日谈新增消息上限（不含复制的源会话消息） |
| `AFTERSTORY_TTL_HOURS` | 24 | 孤儿临时文件保留时长（按 `updatedAt` 计算） |
| `AFTERSTORY_CLEANUP_INTERVAL_MINUTES` | 60 | 清理任务间隔 |
| `AFTERSTORY_PROMPT_BUDGET_CHARS` | 600 | `【后日谈】` + `【后日谈规则】` 注入预算 |

复用配置：`MEMORY_*`（后日谈内抽取与注入使用同一套参数）、`STORY_PROMPT_BUDGET_CHARS` 不适用于后日谈。

---

## 11. 失败与降级

| 情况 | 行为 |
| --- | --- |
| 进入时源会话不是 ended | `409 SESSION_NOT_ENDED`，前端不显示入口 |
| 结局配置缺失 | `409 AFTERSTORY_UNAVAILABLE`，提示“该结局暂时无法进入后日谈” |
| 旧临时分支正在生成 | `409 SESSION_BUSY`，提示稍后重试 |
| 后日谈达到 200 条新增消息 | `409 AFTERSTORY_FULL`，禁用输入，提示返回结局 |
| 刷新后临时文件不存在 | `404 AFTERSTORY_NOT_FOUND`，提示后回到源会话结局页 |
| 返回时 DELETE 失败 | 提示重试；临时文件不会被展示，且会被下次进入替换或 TTL 清理 |
| 记忆抽取超时/报错 | 与普通会话一致：本次跳过，计数保留，不阻塞聊天 |
| 返回时记忆抽取在途 | 落库前检查文件存在，已删除则丢弃 |
| 后日谈文件损坏 | `GET` 返回 404，提示重新进入；清理任务删除损坏文件 |
| 清理任务失败 | 记录日志，下次定时或启动时重试 |
| `AFTERSTORY_ENABLED=false` | 结局画面不显示后日谈按钮；旧链接返回 404 |

---

## 12. 安全与隐私

1. **归属校验**：后日谈路径以 `playerId` 为根；`afterstoryId` 必须匹配 `^aft_[0-9a-f-]{36}$`；不属于当前玩家一律返回 404；
2. **源会话只读**：后日谈路径只能读取源会话；任何聊天、记忆抽取都只写临时文件；
3. **禁止存档/导出**：`POST /api/saves` 与导出接口收到 `aft_` ID 返回 `409 AFTERSTORY_READONLY`；
4. **级联删除**：删除源会话时调用 `deleteAfterstoryBySource`；`DELETE /api/player` 删除整个玩家目录，包含 `afterstory/`；
5. **TTL**：临时文件不会长期留存；默认 24 小时；
6. **日志**：不打印消息与记忆正文；清理与错误日志只记录 `playerId` 前 8 位、`afterstoryId`、错误码；
7. **Prompt 注入**：`afterstoryPrompt` 来自服务端剧情配置（可信文本），仍以背景资料呈现；玩家消息始终是 `user` 角色；
8. **身份边界**：与基础文档一致，`X-Player-Id` 只是数据隔离，不是认证；知道 ID 即可访问对应玩家数据，适合课程演示环境。

---

## 13. 测试计划

### 13.1 单元测试

- `afterstoryService`：
  - 仅 `ended` 会话可创建；`active` / `archived` 返回 `SESSION_NOT_ENDED`；
  - 创建结果为深拷贝：修改后日谈消息/记忆/剧情不影响源会话对象；
  - `title` 为 `后日谈 · {结局标题}`，`baselineMessageCount` 等于复制消息数；
  - 同一源会话再次进入会删除旧文件并生成新 ID；
  - 旧分支正在生成时再次进入返回 `SESSION_BUSY`；
  - `DELETE` 删除文件且幂等；
  - 删除源会话级联删除后日谈；
  - TTL 清理只删除超时文件，跳过正在 busy 的后日谈；
  - 损坏文件清理不抛错。
- `promptBuilder`（后日谈）：
  - 注入 `【后日谈】` + `【后日谈规则】`，不包含章节氛围、当前任务、flag、结局条件；
  - 只注入当前结局的 `afterstoryPrompt`；
  - 预算截断顺序：注记 → `afterstoryPrompt`；
  - 历史窗口排除问候语、以 `user` 开头、遵守 40 条 / 12000 字。
- 记忆隔离：
  - 后日谈自动/手动抽取只改临时文件；
  - 后日谈中忘记/清空只改临时文件；
  - 源会话记忆在进入、聊天、返回后保持不变；
  - 在途抽取在文件删除后被丢弃，不重建文件。

### 13.2 接口测试（supertest + memory store）

- `POST /api/sessions/:id/afterstory`：
  - ended 会话返回 201，结构含 `afterstory`、`character`、`ending`、`state`、`limits`；
  - active / archived 返回 409 `SESSION_NOT_ENDED`；
  - 其他玩家的会话返回 404；
  - 缺失结局配置返回 409 `AFTERSTORY_UNAVAILABLE`。
- `GET /api/afterstory/:id`：返回 200；不存在/其他玩家返回 404；`GET /messages` 分页正确；
- `DELETE /api/afterstory/:id`：204；再次 DELETE 仍 204；之后 GET 404；
- `POST /api/chat` 传 `aft_...`：
  - 流式返回 `delta` 与 `done`，`done.afterstory === true`，`done.story` 为空数组，无 `story` 事件；
  - 用户/助手消息写入临时文件，源会话消息数不变；
  - 达到 200 条新增消息返回 409 `AFTERSTORY_FULL`；
  - 同一后日谈并发请求返回 409 `SESSION_BUSY`。
- 记忆接口：`GET/DELETE /api/afterstory/:id/memory*` 只作用于临时文件；手动抽取限流；
- 存档接口：`POST /api/saves` 传 `aft_...` 返回 409 `AFTERSTORY_READONLY`；
- 删除源会话后，`GET /api/afterstory/:id` 返回 404；
- `AFTERSTORY_ENABLED=false` 时进入接口返回 404 `AFTERSTORY_DISABLED`。

### 13.3 前端测试（Vitest）

- 结局画面显示「后日谈」按钮，点击后调用进入接口并跳转 `/afterstory/:id`；
- 刷新 `/afterstory/:id` 调用 `hydrate` 恢复消息与冻结状态；
- 后日谈页面不渲染存档、导出、开始新故事按钮；
- 输入达到上限后禁用输入；
- 点击「返回结局」：有新增消息时弹出确认；确认后调用 `DELETE` 并跳回 `/chat/:characterId`；
- 路由离开守卫拦截站内跳转并执行 `leave()`；
- `GET` 404 时按 sessionStorage 线索返回源会话结局页；
- 记忆面板显示“仅本次后日谈有效”提示并调用后日谈记忆接口。

### 13.4 手工验收

1. 正常走完林知夏「雨停之后」结局，结局画面出现「后日谈」；
2. 进入后日谈，角色记得结局前的事（例如约定、称呼、偏好），聊天正常流式输出；
3. 在后日谈里告诉角色一个新信息（如“我明天要考试”），后续轮次角色能记得；
4. 点击「返回结局」，确认后回到结局画面；打开记忆面板，看不到后日谈里新增的记忆；
5. 再次进入后日谈，之前的后日谈对话与记忆都不存在，角色仍只记得结局前的事；
6. 在后日谈中刷新页面，对话与临时记忆恢复；
7. 在后日谈中关闭标签页，等待/模拟 TTL 后临时文件被清理；或再次从同一结局进入时旧临时文件被替换；
8. 后日谈中无法存档；检查 `backend/data/players/<id>/sessions/<源会话>.json` 在进入前后内容一致；
9. 删除源会话后，后日谈文件一并消失；
10. 移动端宽度下横幅、输入框、返回按钮可用。

**走查记录（2026-12-22，Phase 4，隔离环境）：**使用独立临时 `DATA_DIR`、隔离后端端口与 Vite 端口、临时 Chrome 配置完成全部 10 步，未触碰真实 `backend/data/`。结果：1–6、8–10 步全部通过；第 7 步按验收允许的替代路径验证——再次从同一源结局进入后新临时文件生成、旧临时文件被删除且仅保留一个分支，TTL 过期清理由自动化测试覆盖。走查期间发现并修复两处前端问题：刷新时服务端首屏缓存被误当作旧数据再次迁移（`frontend/src/stores/chat.js`，补充 `echoes.migratedAt.v1` 本地标记判断）、从后日谈返回结局时目的地被 `store.leave()` 清空导致跳到选角页（`frontend/src/views/AfterstoryView.vue`，先解析目的地再执行离开），均已补充对应测试。

---

## 14. 实施清单（Phase 3.5）

- [x] `backend/src/services/afterstoryService.js`：创建、读取、分页、删除、TTL 清理、级联删除
- [x] `backend/src/routes/afterstory.js`：`POST /api/sessions/:id/afterstory` 与 `/api/afterstory/*` 路由
- [x] `playerStore`：`readAfterstory` / `writeAfterstory` / `deleteAfterstory` / `deleteAfterstoryBySource` / `listAfterstory` 文件与内存实现（Phase 0 已完成）
- [x] 聊天链路：识别 `aft_` 资源、跳过剧情判定、`done.afterstory`、冻结 `state`、落库前存在性检查（`backend/src/routes/chat.js` 的 `handleAfterstoryChat` / `handleAfterstoryStream`）
- [x] 记忆服务：支持 afterstory 资源前缀，抽取/删除/清空只写临时文件，在途抽取保护
- [x] 存档服务：拒绝后日谈 ID，返回 `409 AFTERSTORY_READONLY`（Phase 1 已完成）
- [x] `promptBuilder`：`【后日谈】` 段与预算、结局 `afterstoryPrompt` 读取（Phase 0 已完成渲染与预算；Phase 3 已为全部 6 个结局补齐 `afterstoryPrompt` 并纳入校验）
- [x] 剧情配置：6 个结局补充 `afterstoryPrompt`，校验与测试（Phase 3 已完成：`backend/src/story/{metadata,zhixia,baiye,natsume}.js`、`schema.js` 必填校验、`storySchema.test.js`）
- [x] 删除会话/玩家时级联删除后日谈；启动与定时 TTL 清理（`app.js` 启动 `startCleanupScheduler()`，间隔 `AFTERSTORY_CLEANUP_INTERVAL_MINUTES`）
- [x] 前端：`api/afterstory.js`、`stores/afterstory.js`、`views/AfterstoryView.vue`、路由与离开守卫
- [x] 前端：结局画面「后日谈」按钮、后日谈横幅、冻结状态侧栏、记忆面板后日谈模式
- [x] 配置项与 README 更新
- [x] 后端单元/接口测试、前端测试（`backend/test/afterstory.test.js`、`frontend/src/{api,stores}/afterstory.test.js`、`frontend/src/views/AfterstoryView.test.js`）
- [x] 手工验收（§13.4 浏览器走查，2026-12-22 全部 10 步通过）

---

## 15. 开放问题

1. 是否允许从档案页的结局存档直接进入后日谈？当前只支持从已结束会话进入（读档得到已结束会话后即可进入）。
2. 后日谈是否需要模型生成的开场白？当前沿用结局对话、由玩家先开口，避免额外调用与不确定性。
3. 返回前是否需要“复制本次后日谈文本”之类的导出？当前不支持，后日谈按设计不保留。
4. 24 小时 TTL 是否合适？关闭标签页后的临时文件最多保留 24 小时，但下次从同一源会话进入时会立即替换。

---

## 16. 实现备注（Phase 0 / Phase 1 预置，Phase 3 补充）

> 状态：Phase 3.5 已完成，Phase 4 已完成 §13.4 的 10 步浏览器走查。后日谈本体（`afterstoryService.js`、`routes/afterstory.js`、聊天链路 `aft_` 分支、记忆隔离、TTL 清理、前端 `stores/afterstory.js` / `AfterstoryView.vue` / 路由与离开守卫）已实现并通过自动化测试；以下保留 Phase 0（会话底座）与 Phase 1（存档系统）预置的“地基”说明，以及 Phase 3 补齐的 `afterstoryPrompt` 配置与结局画面入口。

### 16.1 存储层（Phase 0 已完成）

- `backend/src/storage/playerStore.js` 的文件实现与内存实现均已提供后日谈方法，接口一致、读写深拷贝、经 `withPlayerLock` 串行化：
  - 路径：`<dataDir>/players/<playerId>/afterstory/<afterstoryId>.json`；
  - `readAfterstory(playerId, afterstoryId)`：不存在返回 `null`；`afterstoryId` 不符合 `isAfterstoryId` 时抛 `400 INVALID_AFTERSTORY_ID`；
  - `writeAfterstory(playerId, afterstory)`：校验 `afterstory.id` 为合法 `aft_` ID；`afterstory.playerId !== playerId` 抛 `400 VALIDATION_ERROR`（“后日谈归属不正确。”）；原子写入；
  - `deleteAfterstory(playerId, afterstoryId)`：幂等删除，文件不存在不报错；
  - `deleteAfterstoryBySource(playerId, sourceSessionId)`：扫描该玩家的 `afterstory/`，删除所有 `sourceSessionId` 匹配的临时文件，返回删除数量；单个损坏文件跳过并记录警告（日志仅含脱敏路径与错误码）；
  - `listAfterstory(playerId)`：返回 `[{ id, sourceSessionId, updatedAt }]`，按 `updatedAt` 升序，供 TTL 清理使用；损坏文件跳过。
  - 后日谈不进入 `player.json` 索引，不计入会话 / 存档上限。
- `deleteSession(playerId, sessionId)` 在文件与内存实现中都会级联调用 `deleteAfterstoryBySourceUnlocked` 删除源会话对应的后日谈（对应 §12 第 4 条）；
- `deletePlayer(playerId)` 删除整个玩家目录（文件实现 `fsp.rm(recursive)`，内存实现删除整个 `players` 条目），天然包含 `afterstory/`。
- `backend/src/utils/ids.js`：`AFTERSTORY_ID_PATTERN = /^aft_[a-z0-9-]{8,64}$/`、`isAfterstoryId(value)`、`generateAfterstoryId()`（`aft_${crypto.randomUUID()}`，预留给 Phase 3.5 创建后日谈时使用）。

### 16.2 存档边界（Phase 1 已完成）

- `backend/src/utils/saveIds.js`：
  - `afterstoryReadonlyError()` → `AppError`：`409 AFTERSTORY_READONLY`，消息“后日谈内容为只读临时分支，不支持此操作。”；
  - `assertSaveIdParam(saveId)`：`aft_` 前缀 → `409 AFTERSTORY_READONLY`；其他不符合 `sav_` 格式 → `400 INVALID_SAVE_ID`。
- `backend/src/services/saveService.js`：
  - `createSave`：`sessionId` 以 `aft_` 开头 → `409 AFTERSTORY_READONLY`（不创建存档）；
  - `getSave`、`getSaveMessages`、`updateSave`、`deleteSave`、`loadSave`：路径中的 `aft_` ID 均经 `assertSaveIdParam` 返回 `409 AFTERSTORY_READONLY`。
- `backend/src/services/saveExportService.js`：
  - `exportSave` 经 `loadSaveForExport` 调用 `assertSaveIdParam`，`aft_` ID → `409 AFTERSTORY_READONLY`；
  - `exportAllSaves` 只导出 `kind: 'manual'` 的存档，后日谈不会出现在导出文件中；
  - `importSaves` 不保留任何 `aft_` 引用：存档 `id` 重新生成、`sessionId` 置 `null`、消息 / 记忆 / 日志 ID 只保留快照内合法 ID，`snapshot.story.endingId` 仅作为字符串保留且不据此访问配置。

### 16.3 聊天入参（Phase 0 已完成）

- `backend/src/validation/chat.js`：`sessionId` 以 `aft_` 开头时用 `isAfterstoryId` 校验，合法则标记 `isAfterstory: true` 并跳过普通会话 ID 校验；非法格式 → `400 INVALID_SESSION_ID`；
- `backend/src/routes/chat.js` `handleSessionChat`：`isAfterstory` 为真时：
  - `AFTERSTORY_ENABLED=false` → `404 AFTERSTORY_DISABLED`（“后日谈功能暂未开启。”）；
  - 否则 → `404 AFTERSTORY_NOT_FOUND`（“后日谈不存在或尚未开启。”）。
  - 即 Phase 3.5 之前 `aft_` 会话不会被当作普通会话读写；Phase 3.5 已在此分支接入真正的后日谈聊天（跳过剧情判定、`done.afterstory`、冻结 `state` 等）。

### 16.4 Prompt 渲染（Phase 0 已完成）

- `backend/src/services/promptBuilder.js` 已提供 `mode: 'afterstory'` 的完整组装路径，供 Phase 3.5 直接调用：
  - `renderAfterstorySection({ characterId, story, ending, budget = LIMITS.STORY_PROMPT_BUDGET })`，标题 `【后日谈】`，预算 600 字（当前复用 `STORY_PROMPT_BUDGET`）：
    1. `故事已经结束。结局：{ending.title}`（≤ 60 字）；
    2. 结局背景文本：`ending.afterstoryPrompt ?? ending.epilogue ?? ending.summary`（≤ 300 字）——全部 6 个结局已在元数据与角色配置中配置 `afterstoryPrompt`，当前实际使用 `afterstoryPrompt`，回退仅作兜底；
    3. `关系：{band}`（由 `story.affinity` 换算区间标签，不注入数值）；
    4. 最多 3 条有效注记（未过期、按 `createdAt` 倒序），前缀 `结局时的近况：`，逐条 `- {text}`。
  - `AFTERSTORY_RULES`：`【后日谈规则】`，四条——不重新推动主线 / 不自行宣布新任务、章节、事件或结局；保持结局中的关系与情绪；玩家问起结局之后的事时自然延续、不编造重大变故；不提及“后日谈”“系统”“记忆”“好感度”等词。
  - `AFTERSTORY_OUTPUT_RULES`：`【输出要求】`，保持角色口吻、不提及“设定”“系统”“好感度”等词、不输出以上段落。
  - `buildSystemPrompt({ character, memory, story, mode: 'afterstory', ending, now })` 的顺序：角色人设 → 长期记忆段 → `【后日谈】` 段 → `AFTERSTORY_RULES` → `AFTERSTORY_OUTPUT_RULES`；后日谈模式下不渲染 `【当前剧情】` 与 `STORY_RULES`。空段不追加。
  - `buildPrompt({ character, session, currentMessageId, excludeMessageIds, mode: 'afterstory', ending, now })` 返回 `{ systemPrompt, history, message }`，历史窗口逻辑与普通模式一致（排除 greeting 与指定 ID，最多 40 条 / 12000 字符）。
- 记忆段 `renderMemorySection` 在后日谈模式下复用同一套规则（active 且 confidence ≥ 0.6，预算 800 字），Phase 3.5 只需传入后日谈临时文件里的 `memory` 副本即可实现隔离。

### 16.5 配置与前端（Phase 3.5 已完成）

- `backend/src/config/limits.js`：`MAX_AFTERSTORY_MESSAGES = 200`、`AFTERSTORY_TTL_HOURS = 24`、`AFTERSTORY_CLEANUP_INTERVAL_MINUTES = 60`、`AFTERSTORY_PROMPT_BUDGET = 600`；
- `backend/src/config/env.js`：`afterstoryEnabled`（`AFTERSTORY_ENABLED`，默认 `true`）、`maxAfterstoryMessages`（`MAX_AFTERSTORY_MESSAGES`）、`afterstoryTtlHours`（`AFTERSTORY_TTL_HOURS`）、`afterstoryCleanupIntervalMinutes`（`AFTERSTORY_CLEANUP_INTERVAL_MINUTES`）、`afterstoryPromptBudgetChars`（`AFTERSTORY_PROMPT_BUDGET_CHARS`）；
- 根目录 `.env.example` 与 `backend/.env.example` 已列出以上五个变量；
- `backend/src/app.js`：创建 `afterstoryService` 并挂载 `/api/sessions` 进入路由与 `/api/afterstory` 路由，启动时调用 `startCleanupScheduler()`（定时器 `unref`），将 `afterstoryPromptBudgetChars` 传入聊天链路；
- `frontend/src/api/afterstory.js`：按 §9.1 提供 `createAfterstory` / `getAfterstory` / `getAfterstoryMessages` / `deleteAfterstory` / `getAfterstoryMemory` / `clearAfterstoryMemory` / `deleteAfterstoryMemoryFact` / `extractAfterstoryMemory`；
- `frontend/src/stores/afterstory.js`：独立 Pinia store（与 `useChatStore` 隔离），实现 `enter` / `hydrate` / `leave` / `send` / `stop` / `retry` / `loadOlder` / `refreshMemory` / `forgetFact` / `clearMemory` / `extractMemory` 与 sessionStorage 返回线索；
- `frontend/src/views/AfterstoryView.vue`：后日谈横幅、冻结状态侧栏、消息区、上限锁定、离开确认与 `onBeforeRouteLeave` 守卫、记忆面板 `mode="afterstory"`；
- `frontend/src/router/index.js`：`/afterstory/:afterstoryId`（`name: 'afterstory'`、`requiresPlayer: true`）；`frontend/src/views/ChatView.vue`：结局画面「后日谈」按钮调用 `afterstoryStore.enter(sid)` 并跳转，`?session=` 查询用于从后日谈返回源结局会话。

---

## 17. 与设计的差异（Phase 0 / Phase 1 预置，Phase 3 补充）

| 设计 | 实际实现 | 说明 |
| --- | --- | --- |
| `afterstoryId` 必须匹配 `^aft_[0-9a-f-]{36}$` | `AFTERSTORY_ID_PATTERN = /^aft_[a-z0-9-]{8,64}$/` | 与 `sav_` / `sess_` / `msg_` 等 ID 校验风格一致；`generateAfterstoryId()` 生成 `aft_<uuid>` |
| 结局配置必填 `afterstoryPrompt` | 已在 `metadata.js` 与三个角色配置中为全部 6 个结局补齐，并由 `schema.js` 强制校验（非空、≤ 300 字）；`renderAfterstorySection` 仍按 `afterstoryPrompt ?? epilogue ?? summary` 回退 | 回退仅作为兜底 |
| 后日谈 Prompt 预算配置项 `AFTERSTORY_PROMPT_BUDGET_CHARS`（默认 600，含 `【后日谈】` + `【后日谈规则】`） | Phase 3.5 已新增 `AFTERSTORY_PROMPT_BUDGET_CHARS`（`env.js` 范围 100–5000，默认 600，对应 `LIMITS.AFTERSTORY_PROMPT_BUDGET`）并经 `afterstoryOptions.budget` 传入 `buildSystemPrompt`；预算仍只约束 `【后日谈】` 段（含标题），`AFTERSTORY_RULES` 与 `AFTERSTORY_OUTPUT_RULES` 作为固定规则不计入预算 | 预算数值与设计一致；`afterstoryPrompt` 上限 300 字、注记最多 3 条，规则文本为常量 |
| `AFTERSTORY_RULES` 为设计中的规则文案 | 已按 §6.2 实现为四条 `【后日谈规则】` + `AFTERSTORY_OUTPUT_RULES`（后者不提及“后日谈”一词，避免模型复述） | 见 `promptBuilder.js` |
| 配置项 `AFTERSTORY_CLEANUP_INTERVAL_MINUTES` | 已加入 `limits.js`（默认 60）、`env.js` 与 `.env.example`；`app.js` 启动定时清理并在进程退出/测试关闭时停止 | 默认值与设计一致 |
| `POST /api/chat` 对 `aft_` 资源走同一 SSE 链路 | 已接入 `handleAfterstoryChat` / `handleAfterstoryStream`：跳过剧情判定、`done.afterstory === true`、`done.story = []`、`done.state = buildFrozenState(afterstory)`，落库前检查临时文件是否存在 | 与 §3.3 / §13.2 一致 |
| `playerStore` 后日谈方法 | 已实现，且 `deleteSession` 自动级联 `deleteAfterstoryBySource`；`listAfterstory` 返回 `{ id, sourceSessionId, updatedAt }` | 供 TTL 清理与测试使用 |
| 前端 `api/afterstory.js` | 已由 `stores/afterstory.js`、`AfterstoryView.vue` 与 `MemoryPanel.vue`（afterstory 模式）调用 | 接口路径与 §9.1 一致 |
| 损坏的后日谈临时文件 | `afterstoryService` 读取时返回 `500` 级 `AFTERSTORY_CORRUPTED`；TTL 清理跳过损坏文件并记录警告（`AFTERSTORY_CLEANUP_CORRUPTED` / `AFTERSTORY_CLEANUP_FAILED`） | 日志仅含脱敏路径与错误码，不含消息/记忆内容 |
| 移动端「顶部横幅固定在输入框上方」 | 桌面隐藏移动横幅；`≤960px` 时隐藏顶部横幅，改为在 `.dialogue__body` 内输入框正上方渲染 `.afterstory-banner--mobile`（随对话面板常驻可见） | 满足 §9.3 移动端可用性要求 |
| 前端测试形态 | `vitest` 运行在 `node` 环境（未引入 jsdom / `@vue/test-utils`）：API 请求封装与 store 行为用单元测试覆盖，`AfterstoryView.vue` / `ChatView.vue` / 路由用源码契约测试覆盖（横幅、禁用按钮、离开守卫、上限文案、404 文案、路由注册、结局入口接线） | §13.3 的交互项通过 store 单测 + 源码契约覆盖；§13.4 的 10 步浏览器走查已于 2026-12-22 在隔离环境全部通过（见 §13.4 走查记录） |

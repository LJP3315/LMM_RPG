# 模块三：存档与历史系统

> 所属：Echoes RPG 化改造
> 依赖：[architecture-foundation.md](architecture-foundation.md)
> 关联：长期记忆、剧情状态会随会话一起被快照

---

## 1. 目标与边界

课程要求是：

> 对话存档与历史记录：持久化完整对话历史，支持存档/读档，回顾过去的对话。

对应到本项目的三个层次：

| 层次 | 机制 | 用户感知 |
| --- | --- | --- |
| 完整历史 | 服务端会话文件持续落盘 | 关掉浏览器、重启后端，回来还在原来的对话里 |
| 命名存档 | 手动创建不可变快照 | “在告白前存一个档”，随时回到那个时刻 |
| 回顾 | 档案页列出所有会话与存档，只读查看 | 翻看以前的故事、不同结局 |

**不是**本次目标：云同步、跨账号迁移、存档分享、二进制导出格式。导出 JSON 作为 Phase 4 加分项。

### 1.1 “会话自动保存”和“存档”的区别

这两个概念容易混，必须区分：

- **会话（Session）**：正在进行的游戏进程，每轮对话后自动落盘，只有一份，会不断变化；
- **存档（Save）**：某一时刻会话的**不可变快照**，可以有很多份，创建后内容不再改变。

因此：

- 玩家不需要手动“保存进度”也不会丢对话；
- 存档用于**标记关键时刻**、**尝试分支**、**保留结局**；
- 读档不会修改原存档，而是从快照派生新的会话（默认）或覆盖当前会话（可选）。

---

## 2. 数据结构

### 2.1 存档文件

`backend/data/players/<playerId>/saves/<saveId>.json`：

```json
{
  "schemaVersion": 1,
  "id": "sav_9d8e7f6a-1b2c-4d3e-8f90-123456789abc",
  "playerId": "8b1c2f7e-4a3d-4f6b-9c21-5d7e8f9a0b1c",
  "sessionId": "ses_6f1a2b3c-...",
  "characterId": "zhixia",
  "name": "告白之前",
  "note": "想看看如果那天没有下雨会怎样",
  "kind": "manual",
  "createdAt": "2026-12-21T10:18:00.000Z",
  "snapshot": {
    "characterId": "zhixia",
    "messages": [
      { "id": "msg_...", "role": "assistant", "kind": "greeting", "content": "...", "createdAt": "..." },
      { "id": "msg_...", "role": "user", "kind": "normal", "content": "...", "createdAt": "..." }
    ],
    "memory": {
      "version": 1,
      "facts": [],
      "summary": "",
      "lastExtractedMessageId": null,
      "lastExtractedAt": null,
      "turnsSinceExtraction": 0,
      "consecutiveFailures": 0
    },
    "story": {
      "version": 1,
      "chapterId": "zhixia-ch2",
      "affinity": 35,
      "flags": {
        "heardAboutLetter": true,
        "foundLetter": true,
        "letterReady": true
      },
      "activeQuestId": null,
      "completedQuestIds": ["zhixia.quest.letter"],
      "triggeredEventIds": ["zhixia.ch1.rain_talk", "zhixia.ch1.find_letter"],
      "endingId": null,
      "userTurnsInChapter": 3,
      "totalUserTurns": 12,
      "notes": [
        {
          "id": "note_...",
          "text": "你和知夏找到了那封信，她已经决定把它寄出去。",
          "createdAt": "2026-12-21T10:15:00.000Z",
          "expiresAtTurn": 27
        }
      ],
      "log": [
        {
          "id": "log_...",
          "at": "2026-12-21T10:15:00.000Z",
          "messageId": "msg_...",
          "type": "quest_complete",
          "refId": "zhixia.quest.letter",
          "title": "任务完成 · 未寄出的信",
          "text": "信终于被重新装进信封。",
          "effects": [{ "type": "affinity", "delta": 10 }]
        }
      ]
    },
    "stats": {
      "userTurns": 12,
      "assistantTurns": 12,
      "totalChars": 3200
    }
  }
}
```

字段说明：

| 字段 | 说明 |
| --- | --- |
| `kind` | `manual`（玩家创建）/ `auto`（读档前自动备份） |
| `snapshot` | 完整快照，创建后只读 |
| `sessionId` | 来源会话，仅作溯源；会话删除后存档仍有效 |
| `name` | 1–40 字，允许重名 |
| `note` | 0–200 字，可编辑 |

快照不包含 `session.status`。读档时根据 `snapshot.story.endingId` 推导：有结局 → 新会话为 `ended`，否则为 `active`。

### 2.2 玩家索引中的摘要

`player.json` 的 `saves` 数组保存轻量摘要，避免列表页读取所有快照：

```json
{
  "id": "sav_9d8e7f6a-...",
  "sessionId": "ses_6f1a2b3c-...",
  "characterId": "zhixia",
  "name": "告白之前",
  "kind": "manual",
  "createdAt": "2026-12-21T10:18:00.000Z",
  "messageCount": 25,
  "chapterId": "zhixia-ch2",
  "endingId": null,
  "preview": "你说，那天如果雨停了，你会留下来吗？"
}
```

`preview` 取最后一条非问候消息的前 60 字。

### 2.3 数据量估算

| 对象 | 上限 | 单份大小（约） | 最坏合计 |
| --- | --- | --- | --- |
| 会话 | 20 | 1000 条 × 150 B ≈ 150 KB | 3 MB |
| 手动存档 | 20 | 同上 | 3 MB |
| 自动备份 | 3 | 同上 | 0.5 MB |

单玩家最坏约 6.5 MB，可接受。若后续要支持更多，改用 SQLite 或压缩快照即可，接口不变。

---

## 3. 存档创建

### 3.1 规则

- 只能对**当前玩家自己的**会话创建存档；
- `active`、`ended`、`archived` 会话都可以存档；
- 会话正在生成回复时**禁止**存档（前端禁用按钮，后端返回 `409 SESSION_BUSY`），避免快照缺少半轮对话；
- 快照创建后不可修改；只允许重命名、改备注、删除；
- 同名允许，UI 用创建时间区分；
- 手动存档达到 20 份返回 `409 SAVE_LIMIT_REACHED`。

### 3.2 名称

前端预填：

```text
{角色名} · {章节名} · {MM-DD HH:mm}
```

例如 `林知夏 · 第二章 雨停之后 · 12-21 18:32`。玩家可修改，服务端截断到 40 字。

### 3.3 快照一致性

创建存档时在玩家锁内完成：

1. 读取会话最新版本；
2. 校验状态与消息数；
3. 深拷贝 `messages` / `memory` / `story` / `stats`；
4. 写入 `saves/<saveId>.json`；
5. 更新 `player.json` 的 `saves` 摘要。

读取与写入都在同一把玩家锁内，保证快照不会读到“用户消息已写入、助手消息未写入”的中间态。

---

## 4. 读档语义

### 4.1 两种模式

```json
POST /api/saves/:saveId/load
{ "mode": "branch" }
```

| 模式 | 行为 | 适用场景 |
| --- | --- | --- |
| `branch`（默认） | 从快照创建一个**新会话**，保留当前 active 会话并归档 | 想看另一条分支、保留现有进度 |
| `overwrite` | 用快照**覆盖**当前角色的 active 会话 | 确定要回到过去，不需要当前进度 |

### 4.2 branch 流程

```text
1. 读取存档，校验归属与 schemaVersion
2. 找到该角色的 active 会话（可能没有）
3. 若有，将其 status 置为 archived，更新索引摘要
4. 用 snapshot 创建新会话：
   - 新 sessionId
   - source = "save-load"
   - parentSaveId = saveId
   - title = 存档名（超长截断）
   - messages 保留原消息 ID（在同一会话内仍唯一）
   - status = endingId ? "ended" : "active"
   - createdAt = 当前时间，updatedAt = 当前时间
5. 更新索引，返回新会话
```

响应：

```json
{
  "session": { "...": "完整会话" },
  "archivedSessionId": "ses_previous",
  "mode": "branch"
}
```

前端提示：

> 已从「告白之前」继续。原来的进度已归档，可在故事档案中查看。

### 4.3 overwrite 流程

```text
1. 读取存档，校验
2. 读取该角色当前 active 会话
3. 若不存在 → 等价于 branch
4. 若当前会话有真实消息（非问候语）：
   a. 创建自动备份存档 kind="auto"，名称「自动备份 · 读档前 · MM-DD HH:mm」
   b. 自动备份最多 3 份，超出删除最旧的一份
5. 用快照内容替换当前会话的 messages / memory / story / stats
6. 保留 sessionId，更新 updatedAt
7. 若快照有 endingId → status = "ended"，否则 "active"
8. 更新索引，返回会话与 checkpointSaveId
```

响应：

```json
{
  "session": { "...": "完整会话" },
  "checkpointSaveId": "sav_auto_...",
  "mode": "overwrite"
}
```

前端必须二次确认：

> 这会覆盖当前进度。系统会先自动备份一份，但仍建议你先手动存档。确定继续吗？

### 4.4 读档后的状态

| 场景 | 结果 |
| --- | --- |
| 快照有 `endingId` | 新会话为 `ended`，只读，展示结局页 |
| 快照无结局 | 新会话为 `active`，可继续聊天 |
| 当前角色已有 active | branch 会归档它；overwrite 会覆盖它 |
| 读的是其他角色的存档 | 只影响该角色的会话，不影响当前正在聊的角色 |
| 存档文件损坏 | `500 STORE_CORRUPTED`，不创建会话 |
| schemaVersion 不支持 | `409 SAVE_VERSION_UNSUPPORTED` |

### 4.5 为什么默认 branch

- RPG 的核心乐趣是“看看另一个选择会怎样”；
- 覆盖是破坏性操作，即使有自动备份，也不应该成为默认；
- branch 保留旧进度，符合“多结局回顾”的课程展示需求；
- 存档本身不可变，branch 不会消耗存档。

---

## 5. 历史回顾

### 5.1 范围

“回顾”覆盖三类对象：

1. **当前 active 会话**：直接回到对话页；
2. **已归档/已结束的会话**：只读查看完整消息、章节、结局、剧情日志；
3. **存档**：只读查看快照内容，可读档继续。

### 5.2 会话列表

`GET /api/sessions` 返回按 `updatedAt` 倒序的摘要：

```json
{
  "sessions": [
    {
      "id": "ses_...",
      "characterId": "zhixia",
      "title": "与林知夏的故事",
      "status": "archived",
      "source": "save-load",
      "messageCount": 25,
      "chapterTitle": "第二章 · 雨停之后",
      "endingId": null,
      "preview": "...",
      "createdAt": "...",
      "updatedAt": "..."
    }
  ]
}
```

### 5.3 存档列表

`GET /api/saves` 支持：

- `characterId` 过滤；
- `kind=manual|auto` 过滤；
- 默认按 `createdAt` 倒序；
- 返回摘要数组，不返回 `snapshot`。

### 5.4 分页读取

长会话/长存档不一次性返回全部消息：

```http
GET /api/sessions/:sessionId/messages?limit=50&before=msg_xxx
GET /api/saves/:saveId/messages?limit=50&before=msg_xxx
```

响应：

```json
{
  "messages": [],
  "hasMore": true,
  "nextBefore": "msg_..."
}
```

前端首次进入回顾页加载最近 50 条，向上滚动加载更早消息。消息总数在摘要中已给出。

### 5.5 只读视图

回顾页复用对话页的消息气泡组件，但：

- 不显示输入框、停止按钮、重试按钮；
- 不建立 SSE 连接；
- 显示状态横幅：“已归档”“已结束 · 结局：雨停之后”；
- 显示剧情日志（触发过的事件、完成的任务、结局）；
- 可选显示当时的记忆快照（“那时 TA 记得的你”），默认折叠。

---

## 6. API 汇总

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/saves` | 创建存档 |
| `GET` | `/api/saves` | 存档摘要列表 |
| `GET` | `/api/saves/:saveId` | 存档完整内容（含 snapshot） |
| `GET` | `/api/saves/:saveId/messages` | 分页读取快照消息 |
| `PATCH` | `/api/saves/:saveId` | 重命名 / 修改备注 |
| `DELETE` | `/api/saves/:saveId` | 删除存档 |
| `POST` | `/api/saves/:saveId/load` | 读档（branch / overwrite） |

### 6.1 创建

```http
POST /api/saves
X-Player-Id: <uuid>
Content-Type: application/json

{
  "sessionId": "ses_...",
  "name": "告白之前",
  "note": "想看看另一条路"
}
```

`201` 返回存档摘要 + `messageCount`。

### 6.2 重命名

```http
PATCH /api/saves/sav_...
{ "name": "雨夜之前", "note": "" }
```

只允许改 `name`、`note`；请求体中出现 `snapshot` 被忽略。

### 6.3 删除

- 物理删除 `saves/<saveId>.json` 与索引摘要；
- 不影响来源会话；
- 前端二次确认，提示不可恢复；
- `204 No Content`。

### 6.4 错误码

| HTTP | code | 场景 |
| --- | --- | --- |
| 400 | `INVALID_SAVE_ID` | ID 格式错误 |
| 400 | `VALIDATION_ERROR` | 名称/备注/模式非法 |
| 404 | `SAVE_NOT_FOUND` | 不存在或不属于当前玩家 |
| 404 | `SESSION_NOT_FOUND` | 创建存档时会话不存在 |
| 409 | `SESSION_BUSY` | 会话生成中，禁止存档/读档 |
| 409 | `SAVE_LIMIT_REACHED` | 手动存档达到 20 |
| 409 | `SAVE_VERSION_UNSUPPORTED` | 快照版本不支持 |
| 409 | `SESSION_ENDED` | 对已结束会话发起聊天（读档本身允许） |
| 500 | `STORE_CORRUPTED` | 存档文件损坏 |

---

## 7. 前端设计

### 7.1 入口

| 位置 | 操作 |
| --- | --- |
| 对话页顶部 | 「存档」按钮 → 存档弹窗 |
| 对话页侧栏 | 「故事档案」→ `/archive` |
| 选角页 | 「故事档案」入口 |
| 结局页 | 「回顾这段故事」「读取结局前存档」「开始新故事」 |

### 7.2 存档弹窗

```text
┌─────────────────────────────────────┐
│  保存这段故事                        │
│                                     │
│  名称                                │
│  [林知夏 · 第二章 雨停之后 · 12-21]  │
│                                     │
│  备注（可选）                        │
│  [_______________________________]  │
│                                     │
│  将保存 25 条对话、当前记忆和剧情进度 │
│                                     │
│            [取消]  [保存]            │
└─────────────────────────────────────┘
```

- 默认名已选中，方便直接输入覆盖；
- 保存中禁用按钮；
- 成功 toast：“已保存「告白之前」”；
- 若当前会话已结束，名称默认加结局名。

### 7.3 档案页 `/archive`

```text
┌──────────────────────────────────────────────────────┐
│  故事档案                                             │
│  [全部] [林知夏] [白夜] [夏目]                        │
│                                                      │
│  手动存档 (3)                                         │
│  ┌────────────────────────────────────────────────┐  │
│  │ 告白之前                    林知夏 · 第二章     │  │
│  │ 12-21 18:32 · 25 条对话                        │  │
│  │ “那天如果雨停了，你会留下来吗？”               │  │
│  │            [回顾] [读档] [重命名] [删除]        │  │
│  └────────────────────────────────────────────────┘  │
│                                                      │
│  自动备份 (1)                                         │
│  ┌────────────────────────────────────────────────┐  │
│  │ 自动备份 · 读档前 · 12-21 19:02                 │  │
│  └────────────────────────────────────────────────┘  │
│                                                      │
│  历史会话                                             │
│  ┌────────────────────────────────────────────────┐  │
│  │ 与林知夏的故事     已归档 · 第二章 · 25 条      │  │
│  │ 12-21 18:40                          [回顾]     │  │
│  └────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────┘
```

- 移动端单列卡片；
- 手动存档与自动备份分组；
- 空状态文案：“还没有存档。在对话页点击「存档」记录这一刻。”

### 7.4 读档弹窗

```text
┌─────────────────────────────────────┐
│  读取「告白之前」                    │
│                                     │
│  林知夏 · 第二章 雨停之后            │
│  25 条对话 · 12-21 18:32            │
│                                     │
│  ( ) 从这里开新分支（推荐）           │
│      当前进度会归档，随时可以回看      │
│                                     │
│  ( ) 覆盖当前进度                    │
│      会先自动备份，但仍可能打乱当前故事 │
│                                     │
│            [取消]  [读取]            │
└─────────────────────────────────────┘
```

- 默认选中“开新分支”；
- 若当前角色没有 active 会话，隐藏“覆盖”选项；
- 覆盖模式必须输入/勾选确认；
- 读档成功后跳转 `/chat/:characterId`，重新加载会话。

### 7.5 回顾页 `/archive/sessions/:id` 与 `/archive/saves/:id`

- 左侧/顶部显示角色、章节、状态、时间、消息数；
- 中间复用消息列表（只读）；
- 右侧/折叠面板显示剧情日志；
- 底部按钮：存档的显示「读档」「删除」；会话的显示「继续」（仅 active）或「另存为存档」；
- 长会话向上滚动加载更早消息；
- 支持键盘 `Esc` 返回。

### 7.6 状态管理

新增 `useArchiveStore`：

```js
state: {
  sessions: [],
  saves: [],
  loading: false,
  error: '',
  activeSessionIdByCharacter: {},
}
```

- `loadArchive()`：并行请求 sessions + saves；
- `createSave(sessionId, name, note)`；
- `loadSave(saveId, mode)`；
- `removeSave(saveId)`；
- 操作成功后局部更新列表，不整页刷新。

`useChatStore` 增加：

- `sessionIdByCharacter`；
- `saveCurrent(characterId, name, note)`；
- `loadSession(session)`：替换当前消息、剧情、记忆状态；
- 读档后清空输入草稿与失败状态。

---

## 8. 生命周期与边界情况

| 情况 | 处理 |
| --- | --- |
| 存档后继续聊天 | 存档不受影响，快照不变 |
| 删除来源会话 | 存档仍可读取、读档 |
| 删除存档后读档 | 404 |
| 同名存档 | 允许，列表按时间排序 |
| 读档时存档属于其他角色 | 正常处理该角色，不影响当前聊天 |
| 读档到已结束存档 | 新会话只读，进入结局页 |
| 会话生成中存档 | 禁止，返回 409 |
| 读档时当前会话生成中 | 禁止，返回 409 |
| 浏览器刷新 | active 会话从服务端恢复，不依赖 localStorage |
| 清空浏览器数据 | playerId 丢失，服务端数据无法再访问（演示级限制，需在 UI 说明） |
| 服务端数据被删 | 前端收到 404，提示“故事数据已不存在”，可创建新会话 |

---

## 9. 安全与隐私

1. 所有存档操作先校验 `X-Player-Id`，再以玩家目录为根读取；
2. `saveId` 使用 `^sav_[a-z0-9-]{8,64}$` 校验，禁止路径分隔符；
3. 跨玩家访问统一返回 404；
4. 存档名称、备注按纯文本处理，前端渲染时转义，不解析 Markdown/HTML；
5. 存档内容包含角色对话与玩家个人信息，默认不写日志；
6. `DELETE /api/player` 会同时删除会话与存档，前端需要强确认；
7. 导出功能（若实现）由玩家主动触发，导出文件不包含 API Key、systemPrompt 或服务端路径。

---

## 10. 测试计划

### 10.1 单元测试

- 快照创建后修改会话，存档内容不变；
- 快照深拷贝：修改存档对象不影响会话；
- branch：新会话 ID 不同、消息一致、旧会话归档、`parentSaveId` 正确；
- overwrite：会话 ID 不变、消息被替换、自动备份创建；
- 自动备份超过 3 份时删除最旧；
- 存档上限、名称截断、备注截断；
- 非法 `mode`、非法 ID、跨玩家访问；
- 读档 ended 存档后新会话为 ended。

### 10.2 接口测试

- 创建 → 列表 → 详情 → 重命名 → 删除；
- 创建存档不影响会话 `updatedAt`（或按设计只更新存档索引）；
- branch 读档后 `GET /api/sessions` 能看到旧会话为 archived；
- overwrite 响应包含 `checkpointSaveId`；
- 会话生成中调用存档返回 409（用可控的 mock LLM 挂起）；
- 删除会话后存档仍可读。

### 10.3 前端测试

- 存档弹窗默认名生成；
- 读档弹窗默认 branch，覆盖需确认；
- 读档成功后聊天页消息替换；
- 回顾页只读，不渲染输入框；
- 长消息分页加载。

### 10.4 手工验收

1. 与知夏聊 10 轮，存档“告白之前”；
2. 继续聊 5 轮，存档“另一条路”；
3. 读到“告白之前”并选择分支，确认旧进度在档案页可见；
4. 重启后端，刷新页面，确认两个存档和三个会话都在；
5. 打开每个存档/会话，确认消息完整、无重复问候语；
6. 删除一个存档，确认来源会话仍在。

---

## 11. 实施清单（Phase 1）

- [ ] `backend/src/services/saveService.js`：创建、列表、读取、重命名、删除、读档
- [ ] `backend/src/routes/saves.js`
- [ ] `playerStore` 增加存档文件读写与自动备份轮转
- [ ] 读档 branch / overwrite 与自动备份
- [ ] 前端 `api/saves.js`、`stores/archive.js`
- [ ] `SaveDialog.vue`、`LoadSaveDialog.vue`
- [ ] `/archive`、`/archive/sessions/:id`、`/archive/saves/:id`
- [ ] 对话页与选角页入口
- [ ] 回顾模式的消息列表只读适配
- [ ] 测试与 README 更新

---

## 12. 开放问题

1. 自动备份是否需要在档案页默认展开？建议折叠，避免喧宾夺主。
2. 是否允许给 active 会话创建“快速存档”而不命名？建议不允许，命名能强化“关键时刻”的仪式感。
3. 删除会话时，是否提示“该会话有 N 个存档”？建议提示，但不阻止删除。
4. 是否需要存档导出/导入？建议作为 Phase 4 加分项，格式为单个 JSON 文件，导入时重新生成 ID。
5. 结局后是否自动创建“结局存档”？建议自动创建一份，命名为「结局 · {结局名}」，方便回顾；这需要单独的数量上限或复用自动备份额度。

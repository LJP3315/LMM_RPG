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

**不是**本次目标：云同步、跨账号迁移、在线分享链接、整库导出、二进制导出格式。存档 JSON 导出/导入已确认随 Phase 1 实现，详见第 6 章。

### 1.1 “会话自动保存”和“存档”的区别

这两个概念容易混，必须区分：

- **会话（Session）**：正在进行的游戏进程，每轮对话后自动落盘，只有一份，会不断变化；
- **存档（Save）**：某一时刻会话的**不可变快照**，可以有很多份，创建后内容不再改变。

因此：

- 玩家不需要手动“保存进度”也不会丢对话；
- 存档用于**标记关键时刻**、**尝试分支**、**保留结局**；
- 读档不会修改原存档，而是从快照派生新的会话（默认）或覆盖当前会话（可选）。

后日谈（见 [04-afterstory.md](04-afterstory.md)）既不是会话也不是存档：它是从已结束会话复制的临时分支，不进入档案、不计入会话/存档上限，不能创建存档或导出；返回结局或离开即丢弃。本模块只需要保证两点：对后日谈 ID 的存档/导出请求返回 `409 AFTERSTORY_READONLY`；删除源会话时级联删除对应的后日谈临时文件。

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
| `sessionId` | 来源会话，仅作溯源；会话删除后存档仍有效；导入的存档为 `null` |
| `importedAt` | 仅导入的存档存在，ISO 时间 |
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
- `active`、`ended`、`archived` 会话都可以存档；后日谈临时分支不能存档，`sessionId` 为 `aft_...` 时返回 `409 AFTERSTORY_READONLY`；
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
| 快照有 `endingId` | 新会话为 `ended`，只读，展示结局页；可从结局页进入后日谈（见 [04-afterstory.md](04-afterstory.md)） |
| 快照无结局 | 新会话为 `active`，可继续聊天 |
| 读档后的会话与后日谈 | 读档创建的是普通会话；进入后日谈时再从该会话复制临时分支，后日谈不写回该会话 |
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

后日谈临时分支不在回顾范围内：`GET /api/sessions` 不返回后日谈，档案页也不提供后日谈入口。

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
- 返回摘要数组，不返回 `snapshot`；
- 只包含 `saves/` 下的存档，不包含后日谈临时文件。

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

## 6. JSON 导出与导入

> 已确认：导出/导入随 Phase 1 实现。导出范围仅限**存档**（单份或全部手动存档），不导出会话与后日谈；导出文件不包含 `playerId`、`saveId`、`sessionId`、API Key、`systemPrompt` 或服务端路径。

### 6.1 设计原则

- **导出是纯读取**：不改存档、不改索引、不触发自动备份；
- **导入不信任外部文件**：先完整校验，再分配新 ID，任何字段都不能直接决定文件路径；
- **导入是原子的**：校验失败或超出上限时整批拒绝，不产生半批存档；
- **导入的存档等同于手动存档**：`kind` 固定为 `manual`，占用 20 份手动存档额度，可读档、回顾、改名、删除；
- 导入不恢复来源会话（`sessionId` 置 `null`），读档时走正常的 branch / overwrite 流程。

### 6.2 导出格式

单份存档（`format: "echoes.save"`）：

```json
{
  "format": "echoes.save",
  "formatVersion": 1,
  "exportedAt": "2026-12-21T12:30:00.000Z",
  "app": "echoes-rpg",
  "save": {
    "characterId": "zhixia",
    "name": "告白之前",
    "note": "想看看如果那天没有下雨会怎样",
    "createdAt": "2026-12-21T10:18:00.000Z",
    "snapshot": {
      "characterId": "zhixia",
      "messages": [],
      "memory": {},
      "story": {},
      "stats": {}
    }
  }
}
```

全部存档（`format: "echoes.saves"`）：

```json
{
  "format": "echoes.saves",
  "formatVersion": 1,
  "exportedAt": "2026-12-21T12:30:00.000Z",
  "app": "echoes-rpg",
  "saves": [
    {
      "characterId": "zhixia",
      "name": "告白之前",
      "note": "",
      "createdAt": "2026-12-21T10:18:00.000Z",
      "snapshot": {}
    }
  ]
}
```

说明：

- `snapshot` 与存档文件中的 `snapshot` 完全一致（深拷贝导出）；
- 导出对象**不含** `id`、`playerId`、`sessionId`、`kind`、`importedAt`；
- 全部导出只包含 `kind: "manual"` 的存档，按 `createdAt` 升序；自动备份属于读档前的临时保护，不参与批量导出（单份导出仍可导出任意存档，导入后一律视为手动存档）；
- 单份导出文件名由服务端生成：`echoes-save-{characterId}-{yyyyMMdd-HHmm}.json`；全部导出：`echoes-saves-{yyyyMMdd-HHmm}.json`；只含 `[a-z0-9-]`，不包含玩家输入；
- 单份导出超过 2 MB 时返回 `413 PAYLOAD_TOO_LARGE`（与导入 body 上限一致，极端 1000 条消息才可能接近）。

### 6.3 导出接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/saves/:saveId/export` | 导出单份存档 |
| `GET` | `/api/saves/export` | 导出当前玩家全部手动存档（可选 `characterId` 过滤） |

- 路由顺序：`GET /api/saves/export` 必须注册在 `GET /api/saves/:saveId` 之前，否则 `export` 会被当作 `saveId`；
- 响应头：`Content-Type: application/json; charset=utf-8`，`Content-Disposition: attachment; filename="echoes-save-....json"`；
- 响应体就是上面的信封 JSON，不额外包 `data`；
- 校验 `X-Player-Id` 与存档归属；不存在或不属于当前玩家返回 `404 SAVE_NOT_FOUND`；
- 若路径 ID 以 `aft_` 开头（后日谈），返回 `409 AFTERSTORY_READONLY`；其他非法 ID 返回 `400 INVALID_SAVE_ID`；
- 没有可导出的存档时，全部导出返回 `200` + `saves: []`，前端提示“还没有可导出的存档”。

### 6.4 导入接口

```http
POST /api/saves/import
X-Player-Id: <uuid>
Content-Type: application/json

{ "format": "echoes.save", "formatVersion": 1, ... }
```

- 请求体上限 2 MB（该路由单独放宽，其他路由仍为 128kb）；超出返回 `413 PAYLOAD_TOO_LARGE`；
- 接受 `echoes.save`（1 份）与 `echoes.saves`（1–20 份）两种信封；
- 成功返回 `201`：

```json
{
  "imported": 2,
  "saves": [
    {
      "id": "sav_...",
      "characterId": "zhixia",
      "name": "告白之前",
      "kind": "manual",
      "messageCount": 25,
      "endingId": null,
      "createdAt": "2026-12-21T12:31:00.000Z",
      "importedAt": "2026-12-21T12:31:00.000Z"
    }
  ]
}
```

导入校验顺序（全部在玩家锁内完成）：

1. 解析 JSON：失败 → `400 INVALID_EXPORT_FORMAT`；
2. `format` 必须是 `echoes.save` 或 `echoes.saves`，否则 `400 INVALID_EXPORT_FORMAT`；
3. `formatVersion` 必须为 `1`，否则 `409 EXPORT_VERSION_UNSUPPORTED`；
4. 取出 `save` / `saves` 数组，数量必须为 1–20，否则 `400 IMPORT_VALIDATION_FAILED`；
5. 逐份校验：
   - `characterId` 必须是已注册角色，否则 `400 IMPORT_VALIDATION_FAILED`；
   - `name` 为字符串，trim 后截断到 40 字；为空时使用 `导入的存档 · MM-DD HH:mm`；
   - `note` 为字符串，截断到 200 字；缺失按空串处理；
   - `snapshot` 必须是对象，只保留白名单字段 `characterId`、`messages`、`memory`、`story`、`stats`，丢弃其余字段；
   - `snapshot.characterId` 必须与 `characterId` 一致；
   - `messages` 为数组，最多 1000 条；每条 `role` 仅允许 `user` / `assistant`（拒绝 `system` / `tool`），`content` 为字符串且 ≤ 2000 字，`kind` 仅允许 `greeting` / `normal`；`id` 合法（`^msg_[a-z0-9-]{8,64}$`）且在本快照内唯一时保留，否则重新生成；缺失的 `createdAt` 由服务端补齐；快照内重复或指向不存在消息的引用（`memory.facts[].sourceMessageIds`、`story.log[].messageId`）被清理；
   - `memory`：`facts` 为数组（总数 ≤ 100，`active` ≤ 40）；每条按 [01-long-term-memory.md](01-long-term-memory.md) 第 7.1 节的规则校验：`category` / `status` 在白名单内，`key` ≤ 20 字，`value` ≤ 60 字，`detail` ≤ 120 字，`confidence` 夹紧到 0–1，`sourceMessageIds` ≤ 5 个，命中敏感信息正则的丢弃；`summary` 截断到 500 字；`id` 合法且唯一时保留，否则重新生成，`supersededBy` 指向不存在的事实时置为 `null`；游标与计数字段截断到合法范围；
   - `story`：`affinity` 为 0–100 的整数，`flags` 为布尔值对象（键数量上限 100），字符串数组字段去重并截断，`chapterId` 为字符串，`endingId` 为 `null` 或字符串，`log` 为数组（≤ 200 条）；无法识别的 `endingId` 保留原值（读档后仍为 ended，进入后日谈时由服务端返回 `AFTERSTORY_UNAVAILABLE`）；
   - `stats` 字段截断为非负整数，缺失时由服务端重新统计；
   - 其中 `messages` / `story` 的结构性错误导致**整份存档被拒绝**（`400 IMPORT_VALIDATION_FAILED`）；`memory` 中单条事实不合法时只丢弃该条；
6. 上限检查：当前手动存档数 + 本批数量 > 20 → `409 SAVE_LIMIT_REACHED`，整批不导入；
7. 逐份分配新 ID `sav_<uuid>`，写入 `saves/<saveId>.json`，并在同一次 `mutateIndex` 中追加摘要；
8. 返回 `201`；任何一份写入失败时回滚本批已写入的文件（尽力而为），返回 `500 STORE_ERROR`。

导入后字段：

| 字段 | 处理 |
| --- | --- |
| `id` | 重新生成 `sav_<uuid>` |
| `playerId` | 当前玩家 |
| `sessionId` | `null`（导入存档没有来源会话） |
| `kind` | 固定 `manual` |
| `createdAt` | 导入时间（列表按导入时间排序） |
| `importedAt` | 导入时间 |
| `name` / `note` | 使用校验后的值；允许与现有存档重名 |

### 6.5 导入的信任边界

- 外部文件只作为数据，不执行、不解析 HTML/Markdown，渲染时与其他存档一样按纯文本转义；
- 不信任文件里的 `playerId` / `id` / `sessionId` / `createdAt`：前三者被忽略或重写，`createdAt` 不采用（用导入时间）；
- 不信任 `snapshot.story.endingId` 去访问配置；即使指向不存在的结局也不会崩溃，只影响进入后日谈时返回 `AFTERSTORY_UNAVAILABLE`；
- 不信任文件大小与数组长度：先检查 body 上限与各数组上限，再深拷贝；
- 导入不会修改任何现有会话、存档或后日谈。

### 6.6 前端交互

- 档案页顶部：「导出全部」按钮 → `GET /api/saves/export` → 浏览器下载 JSON；无手动存档时禁用并提示；
- 每张存档卡片操作增加「导出」→ `GET /api/saves/:saveId/export` → 下载；
- 档案页顶部：「导入存档」按钮 → 选择 `.json` 文件（或拖拽）→ 前端先读取并展示预览弹窗（文件名、份数、角色、名称、消息数、是否已有结局、将占用 N 个存档位）→ 确认后调用 `POST /api/saves/import`；
- 预览弹窗不信任文件内容，所有字段按纯文本渲染；
- 文件超过 2 MB 或 JSON 解析失败时前端直接提示，不发送请求；
- 导入成功后刷新存档列表并 toast：“已导入 2 份存档”；若返回 `SAVE_LIMIT_REACHED`，提示“手动存档已达 20 份，请先删除旧存档再导入”；
- 导入弹窗：

```text
┌─────────────────────────────────────┐
│  导入存档                            │
│                                     │
│  echoes-saves-20261221-1230.json    │
│  共 2 份存档                         │
│                                     │
│  · 告白之前   林知夏 · 25 条 · 无结局 │
│  · 雨停之后   林知夏 · 31 条 · 结局   │
│                                     │
│  导入后会作为新的手动存档保存，       │
│  当前存档不受影响。                   │
│                                     │
│            [取消]  [导入 2 份]       │
└─────────────────────────────────────┘
```

### 6.7 导出/导入错误码

| HTTP | code | 场景 |
| --- | --- | --- |
| 400 | `INVALID_EXPORT_FORMAT` | 文件不是 JSON、`format` 不是 `echoes.save` / `echoes.saves`、缺少 `save` / `saves` |
| 400 | `IMPORT_VALIDATION_FAILED` | 存档字段/快照校验失败、角色不存在、单批数量非法 |
| 409 | `EXPORT_VERSION_UNSUPPORTED` | `formatVersion` 不是 1 |
| 409 | `SAVE_LIMIT_REACHED` | 导入后手动存档超过 20 |
| 409 | `AFTERSTORY_READONLY` | 导出路径传入后日谈 ID |
| 413 | `PAYLOAD_TOO_LARGE` | 导入请求体超过 2 MB 或导出文件超过上限 |

---

## 7. API 汇总

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/saves` | 创建存档 |
| `GET` | `/api/saves` | 存档摘要列表 |
| `GET` | `/api/saves/:saveId` | 存档完整内容（含 snapshot） |
| `GET` | `/api/saves/:saveId/messages` | 分页读取快照消息 |
| `PATCH` | `/api/saves/:saveId` | 重命名 / 修改备注 |
| `DELETE` | `/api/saves/:saveId` | 删除存档 |
| `POST` | `/api/saves/:saveId/load` | 读档（branch / overwrite） |
| `GET` | `/api/saves/:saveId/export` | 导出单份存档 JSON |
| `GET` | `/api/saves/export` | 导出全部手动存档 JSON（需注册在 `:saveId` 之前） |
| `POST` | `/api/saves/import` | 导入存档 JSON（body 上限 2 MB） |

### 7.1 创建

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

- 若 `sessionId` 是后日谈 ID（`aft_...`），返回 `409 AFTERSTORY_READONLY`，不创建存档；
- 若 `sessionId` 格式非法，返回 `400 INVALID_SESSION_ID`。

### 7.2 重命名

```http
PATCH /api/saves/sav_...
{ "name": "雨夜之前", "note": "" }
```

只允许改 `name`、`note`；请求体中出现 `snapshot` 被忽略。

### 7.3 删除

- 物理删除 `saves/<saveId>.json` 与索引摘要；
- 不影响来源会话；
- 前端二次确认，提示不可恢复；
- `204 No Content`。

### 7.4 错误码

| HTTP | code | 场景 |
| --- | --- | --- |
| 400 | `INVALID_SAVE_ID` | ID 格式错误 |
| 400 | `INVALID_SESSION_ID` | 创建存档时 `sessionId` 格式非法 |
| 400 | `VALIDATION_ERROR` | 名称/备注/模式非法 |
| 400 | `INVALID_EXPORT_FORMAT` | 导入文件不是合法导出信封 |
| 400 | `IMPORT_VALIDATION_FAILED` | 导入快照/字段校验失败 |
| 404 | `SAVE_NOT_FOUND` | 不存在或不属于当前玩家 |
| 404 | `SESSION_NOT_FOUND` | 创建存档时会话不存在 |
| 409 | `SESSION_BUSY` | 会话生成中，禁止存档/读档 |
| 409 | `SAVE_LIMIT_REACHED` | 手动存档达到 20（含导入后超限） |
| 409 | `SAVE_VERSION_UNSUPPORTED` | 快照版本不支持 |
| 409 | `EXPORT_VERSION_UNSUPPORTED` | 导出信封 `formatVersion` 不支持 |
| 409 | `SESSION_ENDED` | 对已结束会话发起聊天（读档本身允许） |
| 409 | `AFTERSTORY_READONLY` | 对后日谈 ID 创建存档或导出 |
| 413 | `PAYLOAD_TOO_LARGE` | 导入请求体或导出文件超过 2 MB |
| 500 | `STORE_CORRUPTED` | 存档文件损坏 |

---

## 8. 前端设计

### 8.1 入口

| 位置 | 操作 |
| --- | --- |
| 对话页顶部 | 「存档」按钮 → 存档弹窗 |
| 对话页侧栏 | 「故事档案」→ `/archive` |
| 选角页 | 「故事档案」入口 |
| 结局页 | 「后日谈」「回顾这段故事」「读取结局前存档」「开始新故事」 |
| 档案页顶部 | 「导出全部」「导入存档」 |
| 后日谈页 | **不显示**「存档」「导出」「开始新故事」；仅显示「返回结局」 |

### 8.2 存档弹窗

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
- 若当前会话已结束，名称默认加结局名；
- 后日谈页不提供此弹窗入口。

### 8.3 档案页 `/archive`

```text
┌──────────────────────────────────────────────────────┐
│  故事档案                        [导出全部] [导入存档] │
│  [全部] [林知夏] [白夜] [夏目]                        │
│                                                      │
│  手动存档 (3)                                         │
│  ┌────────────────────────────────────────────────┐  │
│  │ 告白之前                    林知夏 · 第二章     │  │
│  │ 12-21 18:32 · 25 条对话                        │  │
│  │ “那天如果雨停了，你会留下来吗？”               │  │
│  │       [回顾] [读档] [导出] [重命名] [删除]      │  │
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
- 「导入存档」打开文件选择器，预览弹窗见第 6.6 节；
- 后日谈不出现在档案页的任何分组中。

### 8.4 读档弹窗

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

### 8.5 回顾页 `/archive/sessions/:id` 与 `/archive/saves/:id`

- 左侧/顶部显示角色、章节、状态、时间、消息数；
- 中间复用消息列表（只读）；
- 右侧/折叠面板显示剧情日志；
- 底部按钮：存档的显示「读档」「删除」；会话的显示「继续」（仅 active）或「另存为存档」；
- 长会话向上滚动加载更早消息；
- 支持键盘 `Esc` 返回。

### 8.6 状态管理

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
- `exportSave(saveId)` / `exportAllSaves()`：请求导出接口并触发浏览器下载；
- `importSaves(envelope)`：提交导入，成功后局部追加返回的存档摘要；
- 操作成功后局部更新列表，不整页刷新。

`useChatStore` 增加：

- `sessionIdByCharacter`；
- `saveCurrent(characterId, name, note)`；
- `loadSession(session)`：替换当前消息、剧情、记忆状态；
- 读档后清空输入草稿与失败状态。

---

## 9. 生命周期与边界情况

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
| 后日谈中尝试存档/导出 | 入口隐藏；直接调用接口返回 `409 AFTERSTORY_READONLY`，不产生存档 |
| 删除结局源会话 | 级联删除对应后日谈临时文件；该会话的存档仍有效，读档得到的 ended 会话可重新进入后日谈 |
| 删除源会话后读档结局存档 | 新会话为 ended，可进入后日谈；原后日谈临时文件不受影响（属于旧会话，已被级联删除） |
| 导入文件含未知角色或非法字段 | 整批拒绝，返回 `400 IMPORT_VALIDATION_FAILED`，不产生任何存档 |
| 导入后超过 20 份手动存档 | 整批拒绝，返回 `409 SAVE_LIMIT_REACHED` |
| 导入的存档重名 | 允许，按导入时间排序 |
| 导入的存档含无法识别的结局 | 可保存、可回顾；进入后日谈时返回 `409 AFTERSTORY_UNAVAILABLE` |
| 导出全部时没有手动存档 | 返回空 `saves`，前端提示 |

---

## 10. 安全与隐私

1. 所有存档操作先校验 `X-Player-Id`，再以玩家目录为根读取；
2. `saveId` 使用 `^sav_[a-z0-9-]{8,64}$` 校验，禁止路径分隔符；`aft_` 前缀交给后日谈只读校验；
3. 跨玩家访问统一返回 404；
4. 存档名称、备注按纯文本处理，前端渲染时转义，不解析 Markdown/HTML；
5. 存档内容包含角色对话与玩家个人信息，默认不写日志；
6. `DELETE /api/player` 会同时删除会话、存档与后日谈临时文件，前端需要强确认；
7. 导出由玩家主动触发，导出文件不包含 `playerId`、`saveId`、`sessionId`、API Key、`systemPrompt` 或服务端路径；下载文件名由服务端生成，不使用玩家输入；
8. 导入视为不可信输入：校验 `format` / `formatVersion`、白名单字段、角色存在性、数组与文本长度、`role` 白名单，所有 ID 重新生成，拒绝任何 `aft_` 相关引用；导入路由单独设置 2 MB body 上限；
9. 后日谈临时文件与存档隔离：存档、导出接口拒绝后日谈 ID；后日谈不会出现在存档列表、会话列表或档案页中；
10. 导出文件包含完整对话与记忆，UI 在导出前提示玩家妥善保管文件。

---

## 11. 测试计划

### 11.1 单元测试

- 快照创建后修改会话，存档内容不变；
- 快照深拷贝：修改存档对象不影响会话；
- branch：新会话 ID 不同、消息一致、旧会话归档、`parentSaveId` 正确；
- overwrite：会话 ID 不变、消息被替换、自动备份创建；
- 自动备份超过 3 份时删除最旧；
- 存档上限、名称截断、备注截断；
- 非法 `mode`、非法 ID、跨玩家访问；
- 读档 ended 存档后新会话为 ended；
- 导出信封结构：`format`、`formatVersion`、`save`/`saves` 正确，且不含 `id` / `playerId` / `sessionId` / `kind`；
- 导出全部只包含 `manual` 存档，按 `createdAt` 升序；
- 导入校验：非法 `format`、未知 `formatVersion`、未知角色、`role: "system"`、超长数组、`affinity` 越界均被拒绝且不落盘；
- 导入成功：新 ID、`kind: "manual"`、`sessionId: null`、`importedAt` 存在、名称/备注截断、重名允许；
- 导入数量 + 现有手动存档 > 20 时整批拒绝；
- 对 `aft_` ID 创建存档或导出返回 `AFTERSTORY_READONLY`。

### 11.2 接口测试

- 创建 → 列表 → 详情 → 重命名 → 删除；
- 创建存档不影响会话 `updatedAt`（或按设计只更新存档索引）；
- branch 读档后 `GET /api/sessions` 能看到旧会话为 archived；
- overwrite 响应包含 `checkpointSaveId`；
- 会话生成中调用存档返回 409（用可控的 mock LLM 挂起）；
- 删除会话后存档仍可读；
- 导出单份/全部返回 200、`Content-Disposition` 正确；不存在的存档返回 404；
- 导入 1 份与多份返回 201，随后 `GET /api/saves` 可见；
- 导入 body 超过 2 MB 返回 413；
- `POST /api/saves` 传入后日谈 ID 返回 409 `AFTERSTORY_READONLY`；
- 删除源会话后 `GET /api/afterstory/:afterstoryId` 返回 404，存档仍可读。

### 11.3 前端测试

- 存档弹窗默认名生成；
- 读档弹窗默认 branch，覆盖需确认；
- 读档成功后聊天页消息替换；
- 回顾页只读，不渲染输入框；
- 长消息分页加载；
- 导入预览弹窗渲染名称/角色/消息数，确认后才调用接口；
- 导出按钮触发下载，失败时 toast 提示；
- 后日谈页不渲染存档/导出入口，档案页不出现后日谈。

### 11.4 手工验收

1. 与知夏聊 10 轮，存档“告白之前”；
2. 继续聊 5 轮，存档“另一条路”；
3. 读到“告白之前”并选择分支，确认旧进度在档案页可见；
4. 重启后端，刷新页面，确认两个存档和三个会话都在；
5. 打开每个存档/会话，确认消息完整、无重复问候语；
6. 删除一个存档，确认来源会话仍在；
7. 导出全部存档为 JSON，在另一个浏览器（新的 `playerId`）导入，确认存档出现在档案页且可读档、可进入后日谈；
8. 修改导出文件中的 `role` 为 `system` 后导入，确认被拒绝且没有新增存档；
9. 在结局会话进入后日谈，确认后日谈页没有存档/导出按钮，档案页也不出现后日谈。

---

## 12. 实施清单（Phase 1）

- [ ] `backend/src/services/saveService.js`：创建、列表、读取、重命名、删除、读档
- [ ] `backend/src/services/saveExportService.js`：导出信封构造、导入校验与落盘
- [ ] `backend/src/routes/saves.js`（含 `/export` 路由顺序、`/import` 独立 2 MB body 限制）
- [ ] `playerStore` 增加存档文件读写与自动备份轮转
- [ ] 读档 branch / overwrite 与自动备份
- [ ] 对后日谈 ID 的存档/导出请求返回 `409 AFTERSTORY_READONLY`
- [ ] 前端 `api/saves.js`、`stores/archive.js`
- [ ] `SaveDialog.vue`、`LoadSaveDialog.vue`、`ImportPreviewDialog.vue`
- [ ] `/archive`、`/archive/sessions/:id`、`/archive/saves/:id`
- [ ] 对话页与选角页入口；档案页导出/导入按钮
- [ ] 回顾模式的消息列表只读适配
- [ ] 测试与 README 更新

---

## 13. 开放问题

1. 自动备份是否需要在档案页默认展开？建议折叠，避免喧宾夺主。
2. 是否允许给 active 会话创建“快速存档”而不命名？建议不允许，命名能强化“关键时刻”的仪式感。
3. 删除会话时，是否提示“该会话有 N 个存档”？建议提示，但不阻止删除。

> 已确认：实现存档 JSON 导出/导入（单份与全部手动存档，导入重新生成 ID 并校验快照，见第 6 章）；结局时不自动创建“结局存档”，玩家可在结局页手动存档（见 [README.md](README.md) 第 8 节）。

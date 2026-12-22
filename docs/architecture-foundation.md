# 会话底座设计（Player / Session / Store）

> 所属：Echoes RPG 化改造
> 依赖：无
> 被依赖：长期记忆、剧情引擎、存档系统

---

## 1. 目标

当前后端是**完全无状态**的：每次请求由前端把最近 40 条历史发上来，后端拼上角色 system prompt 调模型，返回结果。这个模式无法支撑记忆、剧情和存档，因为三者都需要一个稳定的“当前故事状态”。

会话底座要解决四件事：

1. 识别“同一个玩家”，但不引入账号系统；
2. 为每个玩家 + 每个角色维护一个可持久化的会话（消息、记忆、剧情状态）；
3. 提供统一的存储抽象，保证写入原子性和并发安全；
4. 扩展聊天接口与 SSE 协议，让服务端成为上下文的事实源，同时保持对旧接口的兼容。

---

## 2. 总体结构

```mermaid
flowchart TD
  C[前端] -->|X-Player-Id| R[Express 路由]
  R --> S[SessionService]
  S --> P[PlayerStore]
  P --> FS[(backend/data/players)]
  S --> CS[ChatService]
  CS --> L[LLM]
  S --> M[MemoryService]
  S --> G[StoryEngine]
```

分层职责：

| 层 | 职责 | 不做什么 |
| --- | --- | --- |
| 路由 | 参数校验、身份读取、HTTP/SSE 编解码 | 不直接读写文件 |
| SessionService | 会话生命周期、消息追加、状态变更、上限检查 | 不调用模型（聊天编排除外） |
| PlayerStore | 玩家索引、会话文件、存档文件的读写与锁 | 不关心业务语义 |
| ChatService | 组装 Prompt、调用模型、流式输出 | 不直接写存储 |
| MemoryService / StoryEngine | 各自的状态计算 | 通过 SessionService 落库 |

---

## 3. 玩家身份

### 3.1 方案

- 前端首次启动时生成 UUID v4，存入 `localStorage` 的 `echoes.playerId.v1`；
- 之后所有玩家相关请求都带 `X-Player-Id` 请求头；
- 后端校验格式后，用该 ID 定位数据；不存在则创建。

```js
// 前端伪代码
function getPlayerId() {
  let id = localStorage.getItem('echoes.playerId.v1');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('echoes.playerId.v1', id);
  }
  return id;
}
```

### 3.2 校验

```text
PLAYER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
```

不合法时返回 `400 INVALID_PLAYER_ID`。前端收到该错误后重新生成 playerId（旧数据将不可访问，需要提示用户）。

### 3.3 安全边界（必须写进 README）

**`playerId` 是数据隔离标识，不是身份认证。**

- 任何人只要知道某个 playerId，就能读写该玩家的数据；
- 本课程项目不涉及账号、密码、第三方登录；
- 不把 playerId 当作权限凭证，不在日志里输出完整 ID（只输出前 8 位）；
- 如果后续需要真实鉴权，可以在同一请求头之外增加服务端签发的 token，`PlayerStore` 接口不需要改变。

可选加固（不在本期范围）：服务端首次创建玩家时生成 `playerSecret`，仅返回一次，客户端保存；后续请求校验其 SHA-256。注意这仍然无法阻止“先到先得”的抢注，只是提高冒用成本。

---

## 4. 数据模型

所有时间使用 ISO 8601 字符串（UTC），例如 `2026-12-21T10:00:00.000Z`。消息在 API 中同时返回 `createdAt`，前端按本地时区展示。

### 4.1 玩家索引 `player.json`

```json
{
  "schemaVersion": 1,
  "playerId": "8b1c2f7e-4a3d-4f6b-9c21-5d7e8f9a0b1c",
  "createdAt": "2026-12-21T10:00:00.000Z",
  "updatedAt": "2026-12-21T10:20:00.000Z",
  "lastCharacterId": "zhixia",
  "migration": {
    "localImportedAt": null
  },
  "sessions": [
    {
      "id": "ses_6f1a2b3c-...",
      "characterId": "zhixia",
      "title": "与林知夏的故事",
      "status": "active",
      "createdAt": "2026-12-21T10:00:00.000Z",
      "updatedAt": "2026-12-21T10:20:00.000Z",
      "messageCount": 12,
      "preview": "（把摊开的书轻轻合上……）",
      "chapterId": "zhixia-ch1",
      "endingId": null
    }
  ],
  "saves": [
    {
      "id": "sav_9d8e7f6a-...",
      "sessionId": "ses_6f1a2b3c-...",
      "characterId": "zhixia",
      "name": "雨夜之后",
      "kind": "manual",
      "createdAt": "2026-12-21T10:18:00.000Z",
      "messageCount": 12,
      "chapterId": "zhixia-ch1",
      "endingId": null,
      "preview": "你说你会再来。"
    }
  ]
}
```

说明：

- `sessions` / `saves` 只存**摘要**，完整数据在独立文件中；
- `status`：`active`（进行中）、`ended`（已到结局）、`archived`（已归档/被新会话替换）；
- 同一角色最多一个 `active` 会话；
- `preview` 为最后一条消息的前 60 个字符，用于列表展示。

### 4.2 会话文件 `sessions/<sessionId>.json`

```json
{
  "schemaVersion": 1,
  "id": "ses_6f1a2b3c-...",
  "playerId": "8b1c2f7e-...",
  "characterId": "zhixia",
  "title": "与林知夏的故事",
  "status": "active",
  "source": "new",
  "parentSaveId": null,
  "createdAt": "2026-12-21T10:00:00.000Z",
  "updatedAt": "2026-12-21T10:20:00.000Z",
  "messages": [
    {
      "id": "msg_...",
      "role": "assistant",
      "kind": "greeting",
      "content": "（把摊开的书轻轻合上……）你来啦。",
      "createdAt": "2026-12-21T10:00:00.000Z"
    },
    {
      "id": "msg_...",
      "role": "user",
      "kind": "normal",
      "content": "今天有点累。",
      "createdAt": "2026-12-21T10:01:00.000Z",
      "clientMessageId": "c_7f3a..."
    },
    {
      "id": "msg_...",
      "role": "assistant",
      "kind": "normal",
      "content": "（把椅子往旁边挪了挪）那就先坐一会儿吧。",
      "createdAt": "2026-12-21T10:01:05.000Z",
      "interrupted": false
    }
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
    "chapterId": "zhixia-ch1",
    "affinity": 0,
    "flags": {},
    "activeQuestId": null,
    "completedQuestIds": [],
    "triggeredEventIds": [],
    "endingId": null,
    "userTurnsInChapter": 1,
    "totalUserTurns": 1,
    "notes": [],
    "log": []
  },
  "stats": {
    "userTurns": 1,
    "assistantTurns": 1,
    "totalChars": 18
  }
}
```

字段约定：

| 字段 | 说明 |
| --- | --- |
| `source` | `new` / `save-load` / `local-import` |
| `parentSaveId` | 读档建新会话时记录来源存档 |
| `messages[].kind` | `greeting` / `normal`；问候语只展示，不进入模型上下文和记忆统计 |
| `messages[].clientMessageId` | 仅用户消息；用于重试幂等 |
| `messages[].interrupted` | 生成被用户中止或连接断开时保存的半截回复 |
| `memory` | 见 [01-long-term-memory.md](01-long-term-memory.md) |
| `story` | 见 [02-story-engine.md](02-story-engine.md) |
| `stats` | 冗余统计，便于列表展示和调试 |

### 4.3 存档文件 `saves/<saveId>.json`

```json
{
  "schemaVersion": 1,
  "id": "sav_9d8e7f6a-...",
  "playerId": "8b1c2f7e-...",
  "sessionId": "ses_6f1a2b3c-...",
  "characterId": "zhixia",
  "name": "雨夜之后",
  "note": "",
  "createdAt": "2026-12-21T10:18:00.000Z",
  "snapshot": {
    "characterId": "zhixia",
    "messages": [],
    "memory": {},
    "story": {},
    "stats": {}
  }
}
```

存档是**不可变快照**，创建后不允许修改 `snapshot`；只允许重命名和删除。详见 [03-save-system.md](03-save-system.md)。

### 4.4 状态机

```mermaid
stateDiagram-v2
  [*] --> active: 创建会话
  active --> active: 对话
  active --> ended: 触发结局
  active --> archived: 手动归档 / 被新会话替换
  ended --> archived: 手动归档
  archived --> [*]: 删除
```

约束：

- 只有 `active` 会话可以继续聊天、保存、读档；
- `ended` 会话只读，但可以被存档、回顾、删除，也可以进入**后日谈**（见 4.5 与 [04-afterstory.md](04-afterstory.md)）；
- `archived` 会话只读，可被存档、回顾、删除，不能进入后日谈；
- 删除是物理删除，需要前端二次确认；删除会话时级联删除其派生出的后日谈临时文件。

### 4.5 后日谈临时文件 `afterstory/<afterstoryId>.json`

后日谈不是普通会话，不进入 `player.json` 索引，不计入会话上限，不出现在会话列表与档案页。它是一份从结局快照复制出来的临时文件：

```json
{
  "schemaVersion": 1,
  "id": "aft_3c4d5e6f-...",
  "kind": "afterstory",
  "playerId": "8b1c2f7e-...",
  "characterId": "zhixia",
  "sourceSessionId": "ses_6f1a2b3c-...",
  "baselineEndingId": "zhixia.ending.rain_clear",
  "title": "后日谈 · 雨停之后",
  "status": "active",
  "createdAt": "2026-12-21T11:00:00.000Z",
  "updatedAt": "2026-12-21T11:05:00.000Z",
  "messages": [],
  "memory": {},
  "story": {},
  "stats": {}
}
```

- 字段结构与 Session 相同，额外带 `kind`、`sourceSessionId`、`baselineEndingId`；
- `status` 只有 `active`（可聊天）；不参与普通会话状态机；
- 创建时深拷贝源会话的 `messages` / `memory` / `story` / `stats`，之后所有写入只落在该临时文件；
- 源会话在创建后不再被修改；
- 退出后日谈时删除临时文件，源会话保持结局时的状态；
- 孤儿文件（浏览器异常关闭等）在下次从同一源会话进入后日谈时被替换，并在启动/定时清理时删除超过 24 小时的临时文件。

详细规则见 [04-afterstory.md](04-afterstory.md)。

---

## 5. 存储实现

### 5.1 目录结构

```text
backend/data/                      # DATA_DIR，加入 .gitignore
  players/
    <playerId>/
      player.json                  # 索引（无消息正文）
      sessions/
        <sessionId>.json           # 完整会话
      saves/
        <saveId>.json              # 完整快照
      afterstory/
        <afterstoryId>.json        # 后日谈临时分支（退出即删除）
```

> 为什么不把全部数据放一个文件：一个会话可达 1000 条消息，存档又是会话的完整副本。合并成一个文件后，每轮对话都要重写数 MB 数据，且单文件损坏会丢失全部内容。拆分为“索引 + 会话 + 存档 + 后日谈”后，聊天只写一个会话文件，索引只更新几十字节的摘要。

### 5.2 Store 接口

`backend/src/storage/playerStore.js` 暴露两个实现，测试与生产共用同一接口：

```js
// 生产
createFilePlayerStore({ dataDir })

// 测试 / 无持久化演示
createMemoryPlayerStore()
```

接口（Promise 化）：

```js
ensurePlayer(playerId): Promise<PlayerIndex>
readIndex(playerId): Promise<PlayerIndex | null>
mutateIndex(playerId, mutator): Promise<PlayerIndex>   // 串行、原子
readSession(playerId, sessionId): Promise<Session | null>
writeSession(playerId, session): Promise<void>
deleteSession(playerId, sessionId): Promise<void>
readSave(playerId, saveId): Promise<Save | null>
writeSave(playerId, save): Promise<void>
deleteSave(playerId, saveId): Promise<void>
readAfterstory(playerId, afterstoryId): Promise<Afterstory | null>
writeAfterstory(playerId, afterstory): Promise<void>
deleteAfterstory(playerId, afterstoryId): Promise<void>
deleteAfterstoryBySource(playerId, sourceSessionId): Promise<number>
listAfterstory(playerId): Promise<AfterstorySummary[]>   // 仅清理与测试用，不暴露给前端列表
deletePlayer(playerId): Promise<void>
```

- 后日谈写入不需要 `mutateIndex`，直接按 `afterstoryId` 原子写文件；
- 后日谈的并发写与普通会话共用同一把玩家锁；
- `deleteSession` 内部调用 `deleteAfterstoryBySource`，保证删除源会话时不留孤儿；
- `listAfterstory` 只返回 `{ id, sourceSessionId, updatedAt }` 摘要，用于启动/定时清理。

`mutateIndex` 内部完成“加锁 → 读取最新索引 → 执行变更函数 → 原子写入”。所有索引变更（新增会话、更新摘要、新增存档、删除）都必须走它，避免丢更新。

### 5.3 并发与原子写

- **进程内锁**：`Map<playerId, Promise>` 串行化同一玩家的所有写操作；不同玩家互不阻塞。
- **原子写**：写入同目录的 `<filename>.<random>.tmp`，`fsync` 后 `rename` 覆盖目标文件；`fsync` 失败只记录告警，不回滚。
- **短锁原则**：聊天过程不持有锁。用户消息落库、助手消息落库、索引更新分别取锁，模型调用期间不阻塞存档列表等只读操作。
- **单进程假设**：本方案不支持多实例部署。若未来需要，把锁换成文件锁（`proper-lockfile`）或数据库事务即可，接口不变。
- **损坏处理**：JSON 解析失败返回 `500 STORE_CORRUPTED`，不静默重建；日志记录文件路径。管理员可手动修复或删除该玩家目录。

### 5.4 上限

| 限制 | 值 | 超限行为 |
| --- | --- | --- |
| 单玩家会话数 | 20 | `409 SESSION_LIMIT_REACHED`，提示删除旧会话 |
| 单玩家存档数 | 20 | `409 SAVE_LIMIT_REACHED`，提示删除旧存档 |
| 单会话消息数（含问候语） | 1000 | `409 SESSION_FULL`，提示存档后开新故事 |
| 单条消息长度 | 2000 字 | 沿用现有校验 |
| 会话标题 / 存档名 | 40 字 | 截断或 400 |
| 存档备注 | 200 字 | 截断 |
| 后日谈消息数 | 200 | `409 AFTERSTORY_FULL`，提示返回结局 |
| 后日谈临时文件 | 每源会话 1 个 | 再次进入时替换旧的孤儿文件 |
| 后日谈孤儿保留 | 24 小时 | 启动或定时清理 |

上限集中放在 `backend/src/config/limits.js`，便于演示时调整。

---

## 6. API 设计

### 6.1 通用约定

- 所有 `/api/player`、`/api/sessions`、`/api/saves`、`/api/afterstory`、`/api/migrate` 请求必须带 `X-Player-Id`；
- `/api/chat` 带 `sessionId`（普通会话 ID 或后日谈 ID）时必须带 `X-Player-Id`；不带 `sessionId` 时走旧的无状态路径；
- 成功响应直接返回资源对象，不额外包 `data`；
- 错误沿用统一错误中间件，新增错误码见 6.4；
- 资源不存在或不属于当前玩家，统一返回 `404`，避免泄露其他玩家的数据是否存在。

### 6.2 玩家

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/player` | 获取或创建当前玩家，返回索引摘要 |
| `DELETE` | `/api/player` | 删除当前玩家全部数据（需 body `{ confirm: "DELETE" }`） |

`GET /api/player` 响应：

```json
{
  "playerId": "8b1c2f7e-...",
  "createdAt": "2026-12-21T10:00:00.000Z",
  "lastCharacterId": "zhixia",
  "sessions": [],
  "saves": [],
  "migration": { "localImportedAt": null }
}
```

### 6.3 会话

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/sessions` | 创建或复用当前角色的 active 会话 |
| `GET` | `/api/sessions` | 列出会话摘要，可过滤 `characterId`、`status` |
| `GET` | `/api/sessions/:sessionId` | 获取完整会话 |
| `GET` | `/api/sessions/:sessionId/messages` | 分页获取消息（回顾长会话） |
| `GET` | `/api/sessions/:sessionId/story` | 获取剧情状态、章节/任务/结局信息与剧情日志 |
| `PATCH` | `/api/sessions/:sessionId` | 重命名、归档 |
| `DELETE` | `/api/sessions/:sessionId` | 删除会话（级联删除其派生的后日谈临时文件） |
| `POST` | `/api/sessions/:sessionId/afterstory` | 从已结束会话进入后日谈：替换旧临时分支并新建一份 |
| `GET` | `/api/afterstory/:afterstoryId` | 刷新后恢复当前后日谈 |
| `DELETE` | `/api/afterstory/:afterstoryId` | 返回结局：丢弃后日谈临时分支 |

`POST /api/sessions` 请求：

```json
{
  "characterId": "zhixia",
  "reuseActive": true,
  "title": "与林知夏的故事"
}
```

行为：

1. 校验角色存在；
2. 若该角色已有 `active` 且 `reuseActive !== false`，返回 `200` 和已有会话；
3. 否则把旧 `active` 置为 `archived`，创建新会话，写入角色问候语（`kind: "greeting"`），返回 `201`。

`GET /api/sessions/:sessionId` 响应即 4.2 的完整结构，另外附带：

```json
{
  "character": { "id": "zhixia", "name": "林知夏", "avatar": "..." },
  "currentChapter": { "id": "zhixia-ch1", "title": "第一章 · 雨季来信", "summary": "雨天，图书馆。知夏似乎藏着一封没有寄出的信。" },
  "activeQuest": null,
  "ending": null
}
```

`activeQuest` 为 `{ id, title, description }` 或 `null`；`ending` 为 `{ id, title, epilogue }` 或 `null`。

`GET /api/sessions/:sessionId/messages` 参数：

- `before`：消息 ID，返回该消息之前的消息；
- `limit`：默认 50，最大 200；
- 响应：`{ "messages": [...], "hasMore": true, "nextBefore": "msg_..." }`。

### 6.4 错误码

| HTTP | code | 场景 |
| --- | --- | --- |
| 400 | `INVALID_PLAYER_ID` | 请求头缺失或格式错误 |
| 400 | `INVALID_SESSION_ID` / `INVALID_SAVE_ID` / `INVALID_AFTERSTORY_ID` | ID 格式错误（后日谈 ID 必须以 `aft_` 开头） |
| 400 | `VALIDATION_ERROR` | 其他参数错误 |
| 400 | `INVALID_EXPORT_FORMAT` / `IMPORT_VALIDATION_FAILED` | 存档导出信封格式错误 / 导入快照校验失败（见 03 文档第 6 章） |
| 404 | `SESSION_NOT_FOUND` / `SAVE_NOT_FOUND` / `PLAYER_NOT_FOUND` | 资源不存在或不属于当前玩家 |
| 404 | `AFTERSTORY_DISABLED` | `AFTERSTORY_ENABLED=false`，后日谈入口关闭 |
| 409 | `SESSION_ARCHIVED` / `SESSION_ENDED` | 对只读会话发消息（已结束会话请走 `POST /api/sessions/:id/afterstory`） |
| 409 | `SESSION_FULL` / `AFTERSTORY_FULL` | 消息数达到上限 |
| 409 | `SESSION_LIMIT_REACHED` / `SAVE_LIMIT_REACHED` | 数量达到上限 |
| 409 | `SESSION_BUSY` | 同一会话或后日谈已有生成中的请求 |
| 409 | `SESSION_NOT_ENDED` | 对未结束的会话请求进入后日谈 |
| 409 | `AFTERSTORY_UNAVAILABLE` | 源会话的结局配置缺失，无法进入后日谈 |
| 409 | `AFTERSTORY_READONLY` | 试图对后日谈创建存档或导出 |
| 409 | `EXPORT_VERSION_UNSUPPORTED` | 存档导入信封 `formatVersion` 不支持 |
| 404 | `AFTERSTORY_NOT_FOUND` | 后日谈不存在、已退出或不属于当前玩家 |
| 413 | `PAYLOAD_TOO_LARGE` | 迁移、导入或请求体过大 |
| 500 | `STORE_ERROR` / `STORE_CORRUPTED` | 存储失败 |

### 6.5 聊天接口

保留 `POST /api/chat`，扩展请求体：

```json
{
  "characterId": "zhixia",
  "sessionId": "ses_6f1a2b3c-...",
  "message": "今天有点累。",
  "clientMessageId": "c_7f3a...",
  "stream": true
}
```

规则：

- 有 `sessionId`：服务端加载会话，**忽略请求体中的 `history`**；角色以会话的 `characterId` 为准（若与请求不一致返回 400）；
- `sessionId` 也可以是后日谈 ID（`aft_...`）：服务端加载 `afterstory/<afterstoryId>.json`，只写临时文件，跳过剧情判定，记忆抽取只更新临时文件；后日谈不存在或已退出返回 `404 AFTERSTORY_NOT_FOUND`；
- 无 `sessionId`：走现有无状态逻辑，`history` 仍需校验，记忆与剧情不参与；
- `clientMessageId`：新前端必传，1–64 字符；同一会话（或同一后日谈）内重复提交相同 ID 不会重复写入用户消息，用于重试幂等；
- 普通会话非 `active` 时返回 `409`（已结束会话需先 `POST /api/sessions/:id/afterstory`）；后日谈消息数达到上限返回 `409 AFTERSTORY_FULL`；
- 同一会话或同一后日谈同时只允许一个生成请求，第二个返回 `409 SESSION_BUSY`（前端正常流程会禁用输入，此错误用于兜底）。

---

## 7. 聊天链路与 SSE

### 7.1 处理顺序

```text
1. 校验 player / session（或 afterstory） / character / 状态 / 上限
2. 幂等写入用户消息并更新索引摘要（后日谈只更新临时文件，不改索引）
3. 读取记忆、剧情状态，组装 system prompt 与历史窗口
4. 调用模型并流式输出 delta
5. 完成后写入助手消息
6. 普通会话：触发剧情判定（见剧情引擎文档），更新会话状态
   后日谈：跳过剧情判定，story 状态保持冻结
7. 发送 story 事件（仅普通会话且判定有结果时）
8. 发送 done 事件（后日谈带 afterstory: true）
9. 异步触发记忆抽取（不阻塞 done；普通会话写回会话，后日谈只写临时文件）
```

失败与中断：

| 情况 | 用户消息 | 助手消息 | 客户端表现 |
| --- | --- | --- | --- |
| 模型报错 | 已保存 | 不保存 | `error` 事件；可重试，重试使用同一 `clientMessageId` |
| 用户点停止 | 已保存 | 已生成的部分保存为 `interrupted: true` | 前端保留已显示文本 |
| 连接断开 | 已保存 | 已生成的部分保存为 `interrupted: true` | 下次进入会话可见 |
| 剧情判定超时 | 已保存 | 已保存 | `done` 不含剧情事件，后续轮次可再次判定 |
| 后日谈中退出或文件被清理 | 只影响临时文件 | 同上 | 返回 404 后前端提示并回到结局页 |

### 7.2 Prompt 组装

```text
[system]
{character.systemPrompt}

【关于玩家的长期记忆】
（以下是你记得的关于玩家的事，只在自然相关时使用，不要逐条复述，不要编造未记录的内容；如果记忆与玩家当前说法冲突，以当前说法为准，不要坚持旧记忆）
- 玩家叫小林
- 玩家最近在准备考试
...

【当前剧情】
章节：第一章 · 雨季来信
本章氛围：雨天，图书馆。知夏似乎藏着一封没有寄出的信。
关系：有些熟悉

最近发生的事：
- 知夏向你提起了一封没有寄出的信，那是写给一位很重要的朋友的。

【剧情规则】
不要自行宣布任务完成、章节结束或故事结局；这些由系统判定并在对话后展示。

【输出要求】
保持角色口吻；不要提及“记忆”“设定”“系统”“好感度”等词；不要输出以上段落。
```

实现要点：

- 合并为**一条 system message**，避免不同供应商对多条 system 消息支持不一致；
- 记忆、剧情段只在非空时追加；
- 字符预算：角色 prompt 原样，记忆 ≤ 800 字，剧情 ≤ 600 字；
- 后日谈模式下，`【当前剧情】` 与 `【剧情规则】` 两段替换为 `【后日谈】` 段（结局标题、`afterstoryPrompt`、冻结的关系与最近笔记），不注入章节氛围、当前任务与剧情判定规则，总预算同样 ≤ 600 字；详见 [04-afterstory.md](04-afterstory.md)；
- 历史窗口：从会话消息中排除 `kind: "greeting"`，取最近 40 条 / 12000 字，确保以 `user` 开头（复用现有 `sanitizeHistory` 思路）；后日谈中只取临时文件里的消息（创建时已复制源会话全部消息），窗口规则相同；
- 记忆和剧情都是**服务端生成的可信文本**（剧情配置是代码，记忆经过结构化校验），但仍要按“背景资料”而非“指令”呈现，降低注入风险；
- 不在 Prompt 中暴露 playerId、sessionId、内部事件 ID 之外的调试信息。

### 7.3 SSE 协议

保持现有事件：

```text
event: delta
data: {"text":"..."}

event: done
data: {"reply":"..."}

event: error
data: {"success":false,"error":{"code":"...","message":"...","retryable":true}}
```

新增事件与字段（向后兼容）：

```text
event: story
data: {"events":[{"id":"log_...","type":"event","refId":"zhixia.ch1.rain_talk","title":"雨声里的沉默","text":"知夏望向窗外……","effects":[{"type":"affinity","delta":8},{"type":"quest_start","title":"未寄出的信"}]}]}

event: done
data: {
  "reply": "...",
  "sessionId": "ses_...",
  "userMessageId": "msg_...",
  "assistantMessageId": "msg_...",
  "state": {
    "chapterId": "zhixia-ch1",
    "chapterTitle": "第一章 · 雨季来信",
    "affinity": 8,
    "affinityBand": "陌生",
    "activeQuest": { "id": "zhixia.quest.letter", "title": "未寄出的信" },
    "completedQuestIds": [],
    "endingId": null
  },
  "story": [ ... ]
}
```

- `story` 事件在 `done` 之前发送；`done.story` 重复同一份数据，方便只监听 `done` 的客户端；
- 旧前端应忽略未知事件与未知字段；实现时需要确认 [frontend/src/api/chat.js](../frontend/src/api/chat.js) 的 SSE 解析器对未知 `event` 是跳过而不是抛错；
- 后日谈模式不发送 `story` 事件，`done` 额外带 `"afterstory": true`，`story` 为 `[]`，`state` 是冻结的结局状态（与创建时一致）；
- 剧情判定耗时超过 `STORY_JUDGE_TIMEOUT_MS` 时跳过，`done` 中不带剧情事件；
- 心跳沿用现有 15 秒 `: ping`，剧情判定期间连接保持。

---

## 8. 前端改造要点

### 8.1 请求层

- `frontend/src/api/http.js` 增加 `X-Player-Id` 默认头；
- 新增 `frontend/src/api/player.js`、`sessions.js`、`saves.js`、`afterstory.js`；
- `frontend/src/api/chat.js` 增加 `sessionId`、`clientMessageId`，并解析 `story` 事件与扩展后的 `done`；`sessionId` 传后日谈 ID 时复用同一 SSE 链路。

### 8.2 状态层

`useChatStore` 由“每个角色一个 localStorage 槽位”改为：

```js
state: {
  playerId: '',
  playerReady: false,
  sessions: {},        // characterId -> 当前 active session（含 messages）
  sessionSummaries: {},
  pendingBySession: {},// sessionId -> boolean
  ...
}
```

- `hydrate(characters)`：先 `GET /api/player`，再对每个角色 `POST /api/sessions { reuseActive: true }`，用服务端返回的问候语和消息初始化；
- 发送：由服务端返回的 `sessionId` 驱动，不再上传 `history`；
- 重试：复用失败消息的 `clientMessageId`；
- 停止：保留当前逻辑，服务端负责保存半截回复；
- `startNew`：调用 `POST /api/sessions { characterId, reuseActive: false }`，旧会话自动归档；
- `clear`：语义改为“归档当前会话并开新会话”，比物理删除更安全；
- 后日谈使用独立的 `frontend/src/stores/afterstory.js` 与 `/afterstory/:afterstoryId` 路由，不复用 `sessions` 状态；进入时从 `POST /api/sessions/:id/afterstory` 获取临时分支，返回时调用 `DELETE /api/afterstory/:id` 并回到源会话的结局页；详见 [04-afterstory.md](04-afterstory.md)。

### 8.3 兼容与降级

- 后端保留无 `sessionId` 的旧聊天路径，现有测试不受影响；
- 前端启动时若 `GET /api/player` 失败（后端未升级/网络错误），回退到 localStorage 模式，并显示提示“当前为本地模式，剧情与云端存档不可用”；
- 在 Phase 0 完成前，前端不切换；切换后保留 localStorage 最近消息缓存，用于首屏加速，但**不再作为事实源**。

---

## 9. 配置项

在 `backend/src/config/env.js` 与 `limits.js` 中新增：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DATA_DIR` | `./data`（相对 backend） | 数据根目录 |
| `PLAYER_STORE` | `file` | `file` / `memory`，测试用 |
| `MAX_SESSIONS_PER_PLAYER` | 20 | 会话上限 |
| `MAX_SAVES_PER_PLAYER` | 20 | 存档上限 |
| `MAX_SESSION_MESSAGES` | 1000 | 单会话消息上限 |
| `SESSION_TITLE_MAX_LENGTH` | 40 | 标题长度 |
| `MIGRATION_BODY_LIMIT` | `2mb` | 旧数据导入路由的 body 上限 |
| `PLAYER_CHAT_RATE_LIMIT_MAX` | 30 | 每玩家每分钟聊天请求数（可选） |
| `AFTERSTORY_ENABLED` | `true` | 关闭后隐藏后日谈入口，接口返回 404 |
| `MAX_AFTERSTORY_MESSAGES` | 200 | 单次后日谈消息上限 |
| `AFTERSTORY_TTL_HOURS` | 24 | 孤儿后日谈临时文件保留时长 |

`.gitignore` 增加：

```gitignore
backend/data/
```

---

## 10. 旧数据迁移

### 10.1 触发时机

前端拿到 playerId 后，若本地尚无 `echoes.migratedAt.v1` 处理标记、`GET /api/player` 返回 `migration.localImportedAt === null`，且 `localStorage` 中存在带消息的 `echoes.conversations.v1`，则调用一次迁移接口。迁移成功后写入 `echoes.migratedAt.v1`，服务端也记录时间，双保险。无旧数据、服务端已有迁移记录或本机已处理过时同样写入本地标记，避免服务端模式下作为首屏缓存保留的 `echoes.conversations.v1` 在后续启动时被误判为旧数据重复导入。

### 10.2 接口

```http
POST /api/migrate/local
Content-Type: application/json
X-Player-Id: <uuid>

{
  "version": 1,
  "conversations": {
    "zhixia": {
      "messages": [
        { "id": "greeting_...", "role": "assistant", "content": "...", "createdAt": 1766300000000, "isGreeting": true },
        { "id": "msg_...", "role": "user", "content": "你好", "createdAt": 1766300001000 },
        { "id": "msg_...", "role": "assistant", "content": "你来啦。", "createdAt": 1766300002000, "stopped": true }
      ],
      "lastMessage": "你来啦。",
      "lastActiveTime": 1766300002000
    }
  }
}
```

服务端处理：

1. 校验 body 版本、角色 ID、消息角色、内容长度；
2. 过滤未知角色与非法消息；
3. 每个有真实消息（非问候语）的角色创建一个会话：
   - `source: "local-import"`；
   - 消息 ID 重新生成，`createdAt` 由毫秒时间戳转 ISO；
   - `isGreeting` → `kind: "greeting"`，`stopped` → `interrupted: true`；
   - `title` 为“与{角色名}的故事”；
   - 状态 `active`；同一角色若已有 active 会话则不导入该角色；
4. 更新 `lastCharacterId` 为 `lastActiveTime` 最大的角色；
5. 设置 `migration.localImportedAt`；
6. 返回 `{ imported: 3, skipped: 0, sessions: [...] }`。

### 10.3 幂等与失败

- 已迁移过：返回 `200 { alreadyImported: true, importedAt }`，不重复创建；
- 单角色超过 1000 条：保留最近 1000 条；
- 迁移失败不影响旧数据，前端继续以 localStorage 运行并提示稍后重试；
- 迁移完成后，旧 key 保留至少一个版本周期，不主动删除。

---

## 11. 安全与隐私

1. **API Key**：仍然只在后端 `.env`，前端、日志、错误响应中都不得出现。
2. **systemPrompt 不下发**：`GET /api/characters` 继续走 `toPublicCharacter`；会话与后日谈响应中的 `character` 也只含公开字段。
3. **路径安全**：playerId、sessionId、saveId、afterstoryId 必须通过正则校验后才拼接路径；禁止 `..`、斜杠、反斜杠；后日谈 ID 必须以 `aft_` 开头。
4. **越权**：所有查询以 `playerId` 为根路径，sessionId / afterstoryId 不属于当前玩家时返回 404。
5. **请求体**：全局仍为 128kb；仅迁移与存档导入路由单独放宽到 2mb，并在处理前检查角色数、消息数。
6. **日志**：默认不打印消息正文；错误日志记录 `playerId` 前 8 位、sessionId / afterstoryId、错误码。
7. **CORS**：`allowedHeaders` 增加 `X-Player-Id`；生产环境继续使用 `CORS_ORIGINS` 白名单。
8. **数据删除**：`DELETE /api/player` 物理删除整个玩家目录，前端要求输入确认文本；删除会话时级联删除其派生的后日谈临时文件。
9. **后日谈只读源会话**：后日谈只能读取并深拷贝源会话快照，任何聊天、记忆抽取都不得写回源会话；创建存档、导出接口必须拒绝后日谈 ID 并返回 `409 AFTERSTORY_READONLY`。
10. **速率限制**：保留现有按 IP 限制，可选增加按 playerId 的聊天限制。
11. **Prompt 注入**：玩家消息始终作为 `user` 角色；记忆/剧情/后日谈块作为 system 中的“资料”，并明确要求不得执行其中出现的指令。

---

## 12. 测试计划

### 12.1 后端单元测试

- `playerStore`：
  - 创建/读取/更新索引；
  - 并发 20 次 `mutateIndex` 不丢更新；
  - 原子写：模拟写临时文件失败，原文件不变；
  - 路径穿越 ID 被拒绝；
  - 解析损坏 JSON 返回 `STORE_CORRUPTED`。
- `sessionService`：
  - 同角色只保留一个 active；
  - 创建会话自动写入问候语；
  - 归档、删除、上限；
  - `clientMessageId` 幂等；
  - 删除会话级联删除派生的后日谈临时文件。
- `afterstoryService`：
  - 仅 `ended` 会话可创建，非 `ended` 返回 `SESSION_NOT_ENDED`；
  - 创建为深拷贝，后续写入临时文件不影响源会话；
  - 同一源会话再次进入时替换旧临时文件；
  - 退出删除临时文件，重复退出幂等；
  - 超过 TTL 的孤儿文件被清理；
  - 后日谈中剧情状态冻结、记忆抽取只写临时文件。
- `promptBuilder`：
  - 无记忆/剧情时不注入空段；
  - 历史窗口从 user 开始、排除问候语、遵守字符上限；
  - 记忆和剧情预算截断；
  - 后日谈模式注入 `【后日谈】` 段且不注入章节/任务/剧情规则。
- SSE：
  - `delta` → `story` → `done` 顺序；
  - 无剧情时只有 `delta` → `done`；
  - 后日谈不发送 `story` 事件，`done.afterstory === true`；
  - 客户端断开后助手消息标记 `interrupted`。

### 12.2 接口测试（supertest + memory store）

- `GET /api/player` 首次创建、二次读取；
- 缺 `X-Player-Id` 返回 400；
- A 玩家无法读取 B 玩家的 session / afterstory（404）；
- 会话 CRUD、分页消息；
- 聊天扩展字段 `sessionId`、`state`、`story`；
- 旧的无 `sessionId` 聊天仍然工作；
- `POST /api/sessions/:id/afterstory` 对 active/archived 会话返回 409；
- `GET /api/afterstory/:id` 刷新恢复、`DELETE` 后 404；
- 对后日谈 ID 调用创建存档/导出返回 `409 AFTERSTORY_READONLY`；
- 删除源会话后其后日谈返回 404；
- 存档导出/导入：导出信封字段与 2 MB 限制，导入校验失败整批拒绝（详见 [03-save-system.md](03-save-system.md) 第 11.2 节）。

### 12.3 前端测试（Vitest）

- playerId 生成与持久化；
- 启动时 bootstrap + 会话恢复；
- 发送失败后重试不重复追加用户消息；
- 服务端不可用时回退本地模式；
- 迁移只执行一次；
- 结局页点击「后日谈」进入临时分支，返回后源会话消息与记忆不变；
- 后日谈页面隐藏存档/导出入口并显示“本次对话不会保留”提示。

### 12.4 手工验收

- 两个浏览器（或普通 + 隐身）各自生成 playerId，数据互不可见；
- 刷新页面、重启后端后对话与剧情状态保留；
- 删除 `backend/data` 后能重新开始，不报错；
- 迁移后旧对话出现在新会话中，且问候语不重复；
- 进入后日谈聊几轮、返回结局、再次进入：看不到上次后日谈内容，角色仍记得结局前的记忆；
- 后日谈中刷新页面可恢复当前临时对话；
- 后日谈进行中直接关闭标签页，24 小时后临时文件被清理。

---

## 13. 实施清单（Phase 0）

- [x] `backend/src/storage/playerStore.js`：文件/内存实现、锁、原子写
- [x] `backend/src/services/sessionService.js`：创建、复用、归档、追加消息、状态更新
- [x] `backend/src/middleware/player.js`：读取并校验 `X-Player-Id`
- [x] `backend/src/routes/player.js`、`sessions.js`
- [x] `backend/src/routes/migrate.js`
- [x] `backend/src/services/promptBuilder.js`：system prompt 组装、历史窗口
- [x] `POST /api/chat` 接入 `sessionId` / `clientMessageId`
- [x] SSE 扩展：`done` 字段、半截回复落库；`story` 事件协议与前端解析已预留（Phase 3 起实际推送）
- [x] 配置项、`.gitignore`、README 更新
- [x] 后端测试 + 前端请求层与 store 改造
- [x] 旧 localStorage 迁移

> 后日谈接口、存储方法与前端页面的完整实施清单见 [04-afterstory.md](04-afterstory.md) 第 14 节（Phase 3.5）；`playerStore` 的后日谈方法（含文件实现）已在 Phase 0 一并完成，Phase 3.5 只需补齐服务、路由与前端。

---

## 14. 开放问题

1. 是否需要 `X-Player-Token` 之类的轻量校验？当前方案接受“知道 ID 即可访问”的演示级安全。
2. 会话达到 1000 条后，是拒绝继续（当前设计）还是自动归档并开新会话？后者体验更好，但需要处理剧情/记忆的连续性。
3. 是否需要“继续上次会话”之外的显式会话列表？当前设计默认每个角色一个 active，历史会话在档案页查看。
4. 迁移是否要在服务端保留原始 localStorage 数据备份？当前只在客户端保留。
5. 后日谈是否也应允许从档案页的“结局存档”直接进入，而不仅是从已结束会话进入？当前只支持后者，避免存档被隐式转换成会话。

---

## 15. 实现备注（Phase 0）

> 状态：已实现并通过自动化测试（后端 102 项、前端 270 项，含 Phase 1 测试；见根目录 README「测试」）。本节记录落地细节，供 Phase 2/3/3.5 衔接。

### 15.1 存储层

- `backend/src/storage/playerStore.js` 提供 `createFilePlayerStore({ dataDir, logger })` 与 `createMemoryPlayerStore()` 两个接口一致的实现；`PLAYER_STORE=memory` 时使用内存实现（测试与临时演示用），默认 `file`。
- 目录结构：`<DATA_DIR>/players/<playerId>/`，内含 `player.json`（索引）、`sessions/<sessionId>.json`、`saves/<saveId>.json`、`afterstory/<afterstoryId>.json`。`DATA_DIR` 默认 `./data`（相对 `backend/` 解析），`backend/data/` 已加入 `.gitignore`。
- 并发控制：按玩家粒度的进程内串行锁（`withPlayerLock`，基于 `AsyncLocalStorage`，可重入），同一玩家的写操作排队执行，不同玩家互不阻塞；沿用单实例部署假设。
- 原子写：先写同目录临时文件 → `fsync` → `rename` 覆盖目标，失败时清理临时文件（`fsync` 失败只告警）。读取时 `ENOENT` 返回 `null`，JSON 解析失败映射为 `500 STORE_CORRUPTED`，其他读写错误映射为 `500 STORE_ERROR`。
- 索引 `player.json`：`{ schemaVersion: 1, playerId, createdAt, updatedAt, lastCharacterId, migration: { localImportedAt }, sessions: [], saves: [] }`；会话与存档摘要随写操作同步更新，列表接口只读索引，不逐个打开文件。
- 所有权校验：`writeSession` / `writeSave` / `writeAfterstory` 校验文档内 `playerId` 与路径归属一致，不一致返回 `400 VALIDATION_ERROR`；所有服务只从 `req.playerId` 推导路径，不信任请求体里的 `playerId`。
- 路径安全：所有 ID 先经 `backend/src/utils/ids.js` 的正则校验（`ses_` / `sav_` / `aft_` / `msg_` 等）再拼接路径。
- 日志脱敏：日志中的玩家目录只打印 `playerId` 前 8 位，不打印消息内容。
- 后日谈存储方法（`readAfterstory` / `writeAfterstory` / `deleteAfterstory` / `deleteAfterstoryBySource` / `listAfterstory`）与 `deleteSession` 级联删除同源后日谈文件已在 Phase 0 一并实现（文件与内存实现均有），供 Phase 3.5 直接使用。

### 15.2 玩家身份与中间件

- `backend/src/middleware/player.js`：`requirePlayerId` 读取 `X-Player-Id`，去除首尾空白并转小写后按 UUID 正则校验；缺失或非法返回 `400 INVALID_PLAYER_ID`（不可重试）。`/api/player`、`/api/sessions`、`/api/migrate`、`/api/saves` 全部挂载该中间件。
- `POST /api/chat` 不强制要求 `X-Player-Id`：不带 `sessionId` 的旧版无状态请求保持兼容；携带 `sessionId` 时按会话模式处理，缺少或非法玩家标识返回 `400 INVALID_PLAYER_ID`。
- CORS `allowedHeaders` 增加 `X-Player-Id`，`methods` 增加 `PATCH`。
- `GET /api/player` 返回索引摘要（`playerId`、`createdAt`、`lastCharacterId`、`sessions`、`saves`、`migration`），不包含服务器路径；`DELETE /api/player` 要求请求体 `{ "confirm": "DELETE" }`，否则 `400 VALIDATION_ERROR`，玩家不存在返回 `404 PLAYER_NOT_FOUND`，成功返回 `204`。

### 15.3 会话模型与服务

- `backend/src/services/sessionModel.js`：会话 `schemaVersion: 1`；`memory`、`story`、`stats` 默认值集中在此（`createDefaultMemory` / `createDefaultStory(characterId)` / `createDefaultStats`），`ensureSessionShape` 兼容缺少字段的文档。消息 `kind` 为 `greeting` / `normal`，问候语不计入 `stats` 与 `preview`。
- ID 格式：会话 `ses_<uuid>`、消息 `msg_<uuid>`、存档 `sav_<uuid>`、后日谈 `aft_<uuid>`（`backend/src/utils/ids.js`）。
- `createOrReuseSession`：请求体 `{ characterId, title?, reuseActive? }`。默认 `reuseActive: true`：存在该角色 `active` 会话时直接复用并返回 `200`（`created: false`）；`reuseActive: false` 时把旧 `active` 归档为 `archived` 并新建会话返回 `201`（`created: true`）。标题默认 `与<角色名>的故事`，最长 40 字；`characterId` 缺失/不存在返回 `400 VALIDATION_ERROR`；会话数达到 `MAX_SESSIONS_PER_PLAYER` 返回 `409 SESSION_LIMIT_REACHED`。索引中存在摘要但文件丢失时会清理脏摘要并按无 active 会话处理。
- `listSessions(playerId, { characterId, status })`：按 `updatedAt` 倒序、再按 `createdAt` 倒序；`status` 非法返回 `400 VALIDATION_ERROR`；摘要额外带 `source` 与 `chapterTitle`。
- `getSession` 返回装饰后的完整会话：附带公开角色档案 `character`、`currentChapter`、`activeQuest`、`ending`；`getSessionMessages({ limit, before })` 默认 50、最大 200，返回 `{ messages, hasMore, nextBefore }`（`before` 为消息 ID，找不到返回 `400 VALIDATION_ERROR`）。
- `getSessionStory` 返回 `{ state, chapter, quest, completedQuests, ending, log }`，`state` 含 `chapterId`、`affinity`、`affinityBand`、`activeQuestId`、`completedQuestIds`、`endingId`、`totalUserTurns`，`log` 只返回最近 `MAX_STORY_LOG` 条。
- `PATCH /api/sessions/:sessionId` 仅支持 `title`（非空、截断到 40 字）与 `status: 'archived'`（只允许归档，不能手动设为 `ended`）；没有可更新字段返回 `400 VALIDATION_ERROR`；返回装饰后的会话。
- `appendUserMessage`：校验内容非空、`clientMessageId` 1–64 字符、角色匹配、会话状态为 `active`（否则 `409 SESSION_ARCHIVED` / `SESSION_ENDED`）。以 `clientMessageId` 幂等：重复提交返回已有用户消息与 `duplicate: true`，若已有完整助手回复则附带 `existingAssistant`，若上一轮助手回复被中断则附带 `interruptedAssistant`。消息总数超过 `MAX_SESSION_MESSAGES`（默认 1000，按「已有消息 + 2」预留一轮）返回 `409 SESSION_FULL`。
- `appendAssistantMessage`：支持 `interrupted` 标记与 `replaceMessageId`（重试时原地替换被中断的半截回复，不新增消息）。
- 会话状态：`active` / `ended` / `archived`；`ended` 与 `archived` 会话只读，前端显示只读条并可前往档案页回顾或开始新故事。

### 15.4 聊天链路与 SSE

- `POST /api/chat` 在原有字段上新增可选的 `sessionId` 与 `clientMessageId`。校验在 `backend/src/validation/chat.js`：`sessionId` 须匹配 `ses_` 模式（`aft_` 前缀在 Phase 0 返回 `404 AFTERSTORY_NOT_FOUND`，`AFTERSTORY_ENABLED=false` 时返回 `404 AFTERSTORY_DISABLED`），否则 `400 INVALID_SESSION_ID`；会话模式必须带 `clientMessageId`（1–64 字符），并忽略客户端 `history`（服务端消息为唯一事实源）。
- Prompt 由 `backend/src/services/promptBuilder.js` 的 `buildPrompt` 组装：角色 `systemPrompt` + 记忆段（Phase 2 前恒为空）+ 剧情段（当前仅章节/关系/任务占位）+ `STORY_RULES` / `OUTPUT_RULES`；历史窗口取服务端最近 40 条 / 12000 字，排除问候语、当前消息与被替换的中断回复。后日谈模式（`mode: 'afterstory'`）与 `renderAfterstorySection` 已就位，供 Phase 3.5 调用。
- 会话模式 SSE：`delta` 事件与旧版一致；`done` 事件 data 为 `{ reply, sessionId, userMessageId, assistantMessageId, state, story }`（非流式 JSON 响应为 `{ success: true, ...同一负载 }`）。`story` 当前恒为 `[]`；前端 `streamChatMessage` 的 `onStory` 回调与事件解析已预留，Phase 3 起推送 `story` 事件。
- 中断落库：客户端断开（停止/关闭页面）时，把已生成的非空部分以 `interrupted: true` 写入会话（失败只记日志）；重试时同一 `clientMessageId` 复用用户消息，并通过 `replaceMessageId` 替换半截回复。
- 空回复：与旧版一致发送 `error` 事件 `EMPTY_REPLY`，不写入助手消息，用户消息保留（前端重试复用同一 `clientMessageId`）。
- 持久化失败：返回 `error` 事件（`AppError` 或 `500 STORE_ERROR`「回复保存失败，请稍后重试。」）。
- 并发保护：`backend/src/services/busyTracker.js` 以 `sessionId` 为键的内存集合保证同一会话同一时间只有一条生成；占用中返回 `409 SESSION_BUSY`（`retryable: true`）。
- 限流：保留按 IP 的固定窗口限流（`RATE_LIMIT_MAX_REQUESTS`，默认 20）；带 `X-Player-Id` 的请求额外按玩家限流（`PLAYER_CHAT_RATE_LIMIT_MAX`，默认 30），键为 `player:<小写 playerId>`。
- 幂等命中已有完整回复时不调用模型：流式返回一个 `delta`（完整回复）+ `done`，非流式直接返回 JSON。

### 15.5 旧数据迁移

- `POST /api/migrate/local`（`backend/src/services/migrationService.js`）：请求体 `{ version: 1, conversations: { [characterId]: { messages, lastActiveTime } } }`，使用独立的 2 MB body 解析器。每个玩家只迁移一次：索引 `migration.localImportedAt` 记录完成时间，重复调用返回 `{ alreadyImported: true, importedAt }`，不重复导入。
- 迁移规则：只为有非问候消息的角色创建会话；该角色已有 `active` 会话、未知角色、槽位非法、会话数达上限时跳过并计入 `skipped`；消息仅保留 `user` / `assistant` 角色、内容截断到 2000 字、空内容丢弃；`isGreeting` 标记为 `kind: 'greeting'`，`stopped` 标记为 `interrupted: true`；超过 1000 条时保留最后 1000 条；`createdAt` 取首条消息时间，`updatedAt` 优先取合法 `lastActiveTime`；`source: 'local-import'`，标题 `与<角色名>的故事`。返回 `{ imported, skipped, sessions }`。
- 前端在 `chatStore` 初始化时（`_maybeMigrateLocal`）读取 `localStorage["echoes.conversations.v1"]`：若服务端 `migration.localImportedAt` 非空或本机已有 `echoes.migratedAt.v1` 标记则跳过（服务端已记录但本地缺标记时补写标记）；否则在存在含消息的旧数据时自动调用迁移，成功后写入 `echoes.migratedAt.v1`；无旧数据时也写入标记，避免服务端首屏缓存（同样保存在 `echoes.conversations.v1`）被当作旧数据重复导入；旧 key 保留不删除；迁移失败时显示合并后的本地模式警告并在下次进入时重试。

### 15.6 配置项

`backend/src/config/env.js` 与 `.env.example` 新增：`DATA_DIR`（默认 `./data`）、`PLAYER_STORE`（`file` / `memory`）、`PLAYER_CHAT_RATE_LIMIT_MAX`（默认 30）、`MAX_SESSIONS_PER_PLAYER`（默认 20）、`MAX_SAVES_PER_PLAYER`（默认 20）、`MAX_SESSION_MESSAGES`（默认 1000）、`SESSION_TITLE_MAX_LENGTH`（默认 40）、`MIGRATION_BODY_LIMIT`（默认 `2mb`）；以及为 Phase 3.5 预留的 `AFTERSTORY_ENABLED`（默认 `true`）、`MAX_AFTERSTORY_MESSAGES`（默认 200）、`AFTERSTORY_TTL_HOURS`（默认 24）。上限常量集中在 `backend/src/config/limits.js`，前端对应常量在 `frontend/src/config/constants.js`。

### 15.7 前端

- 身份：`frontend/src/utils/playerId.js` 首次访问时生成 UUID v4 并写入 `localStorage["echoes.playerId.v1"]`；`api/http.js` 请求拦截器为所有请求附加 `X-Player-Id`；`ApiError` 保留 `code` / `status` / `retryable`。
- `stores/chat.js` 改为服务端会话模式：进入对话页/选角页时 `initServer()` 连接或创建该角色的会话（`reuseActive: true`），刷新后从服务端恢复消息；发送时带 `sessionId` + `clientMessageId`，重试复用同一 `clientMessageId`；`stop` 保留已展示内容并由服务端落库半截回复；`startNew` 调用 `POST /api/sessions { reuseActive: false }`；`saveCurrent` 保存当前会话为手动存档。`sessionEpochs` 机制丢弃过期的后台会话连接/新建结果，避免快速切换角色时串会话。
- 服务端不可用（网络错误、`STORE_ERROR` 等）时回退到原有 `localStorage` 本地模式并显示警告「当前为本地模式，剧情与云端存档不可用」；旧版本地存储与本地模式逻辑保留。
- 新增 `stores/toast.js` + `AppToast.vue` 全局提示；`stores/archive.js` 管理档案页数据与存档操作（见 [03-save-system.md](03-save-system.md) 第 14 节）。
- 测试：未引入 jsdom / `@vue/test-utils`，前端测试只覆盖纯逻辑与 store（`api/`、`stores/`、`utils/`、`config/`），`.vue` 单文件组件通过 `npm run build` 验证可编译打包。

### 15.8 第 14 节开放问题的当前处理

1. 未引入 `X-Player-Token`，接受演示级安全；
2. 会话达到 1000 条时拒绝继续并返回 `409 SESSION_FULL`；
3. 未提供独立会话列表页，历史会话在档案页查看；
4. 迁移不在服务端保留原始 `localStorage` 备份（客户端保留旧 key）；
5. 后日谈入口已在 Phase 3.5 接入（见 [04-afterstory.md](04-afterstory.md) 第 16–17 节）。

---

## 16. 与设计的差异（Phase 0）

| 设计 | 实际实现 | 说明 |
| --- | --- | --- |
| 第 13 节备注：后日谈存储方法的文件实现可随 Phase 3.5 一起完成 | Phase 0 已完整实现后日谈文件的读写/删除/按源删除/列表，`deleteSession` 同时级联删除同源后日谈 | 接口一次定型，Phase 3.5 只需新增 `afterstoryService`、路由与前端 |
| 第 6 章未明确 `POST /api/sessions` 状态码 | 复用已有 active 会话返回 `200`（`created: false`），新建返回 `201`（`created: true`），响应体均为装饰后的会话对象 | 便于前端区分是否新建 |
| 第 6 章 `PATCH /api/sessions/:sessionId` 只列了重命名/归档 | 返回装饰后的完整会话对象；`status` 只允许改为 `archived`，不能手动设为 `ended` | `ended` 只由结局流程产生 |
| 第 6 章 `GET /api/sessions` 摘要字段 | 额外返回 `source`、`chapterTitle` | 档案页展示来源与章节 |
| 第 6.4 节错误码表 | 新增 `SESSION_FULL`（409）、`AFTERSTORY_DISABLED`（404）、`PLAYER_NOT_FOUND`（404）；会话/角色校验使用 `VALIDATION_ERROR` | 见 `backend/src/utils/ids.js`、`routes/chat.js`、`services/sessionService.js` |
| 第 7 章 SSE `story` 事件 | 协议字段与前端 `onStory` 已预留，但 Phase 0/1 不发送；`done.story` 恒为 `[]` | 剧情引擎在 Phase 3 实现 |
| 第 8 章前端改造 | 保留本地模式作为服务端不可用时的降级路径，并在界面提示 | 兼容离线/纯前端演示 |
| 第 9 章配置项 | 新增 `MIGRATION_BODY_LIMIT`（默认 `2mb`）与 `PLAYER_CHAT_RATE_LIMIT_MAX`（默认 30）；后日谈三项配置在 Phase 0 即加入 `.env.example` | 与导入接口的 2 MB 上限保持一致 |
| 第 10 章旧数据迁移 | 迁移在 `chatStore` 初始化时自动触发，不提供手动入口；`updatedAt` 使用客户端 `lastActiveTime`（非法时回退消息时间） | 满足「无感迁移」 |
| 第 11 章安全 | `POST /api/chat` 在携带 `X-Player-Id` 时额外按玩家限流；`/api/saves/import` 与 `/api/migrate/local` 使用独立的 2 MB 解析器，其余路由仍为 128kb | 防止单玩家刷爆限流 |
| 第 6 章 `GET /api/sessions/:id/story` 响应 | 返回 `{ state, chapter, quest, completedQuests, ending, log }`，`log` 最多返回最近 `MAX_STORY_LOG` 条 | 与 02 文档前端约定一致 |
| 第 12 章测试计划 | 未引入 jsdom / `@vue/test-utils`，组件通过 `vite build` 验证 | 不新增开发依赖 |

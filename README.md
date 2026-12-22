# Echoes · 心语回响

一款 AI 驱动的 RPG 视觉小说 Web 应用。你可以在三位性格截然不同的同行者之间自由切换——温柔细腻的 **林知夏**、理性别扭的 **白夜**、热烈真诚的 **夏目**——和他们聊同一件事，会得到从思考方式、情绪态度到表达习惯都完全不同的回应。

每次回复都由真实的大语言模型实时生成（通过后端调用任意兼容 OpenAI Chat Completions 协议的服务），不使用任何预设的假回复。项目包含完整前端、完整后端、三位角色配置、服务端会话与存档系统、长期记忆系统、剧情引擎、结局后的后日谈临时分支、故事档案与回顾页、统一的错误处理与自动化测试，安装依赖并填入自己的 API Key 后即可运行。

> **开发进度**：Phase 0（会话底座）、Phase 1（存档系统）、Phase 2（长期记忆）、Phase 3（剧情引擎）、Phase 3.5（后日谈）与 Phase 4（联调与打磨）均已完成。后日谈支持从结局画面进入临时分支续聊（冻结状态、独立临时记忆、消息上限、返回结局即丢弃、过期清理与移动端适配），设计与实现备注见 `docs/04-afterstory.md` 第 16–17 节及各设计文档末尾；课程演示流程、三 NPC 剧情台词与预期结果见 [`docs/demo-script.md`](docs/demo-script.md)。

---

## 目录

- [功能特性](#功能特性)
- [技术栈](#技术栈)
- [环境要求](#环境要求)
- [快速开始](#快速开始)
- [环境变量说明](#环境变量说明)
- [启动与访问](#启动与访问)
- [目录结构](#目录结构)
- [角色系统](#角色系统)
- [接口说明](#接口说明)
- [安全与错误处理](#安全与错误处理)
- [数据与持久化](#数据与持久化)
- [测试](#测试)
- [演示脚本](#演示脚本)
- [常见问题与排查](#常见问题与排查)
- [自定义与扩展](#自定义与扩展)
- [已知说明](#已知说明)

---

## 功能特性

- **角色选择页**：日系视觉小说风格的选角界面，左侧为纵向角色列表（头像、姓名、性格关键词与章节序号），右侧展示当前角色的完整全身立绘与档案（章节、姓名、年龄、身份、核心性格、简介、台词），背景随角色切换为三套独立的克制的深色氛围；支持快速切换、柔和淡入过渡，并显示每位角色的对话进度（开始相遇 / 继续故事）。
- **对话页（核心）**：宽屏下为左右分栏布局
  - 左侧角色导航：三位角色头像、最近一条消息预览与时间，可随时切换，当前角色高亮；底部提供「TA 记得的你」入口，打开当前角色的记忆面板；
  - 角色面板：大尺寸立绘、姓名、身份、性格标签与台词；可通过对话标题栏的「收起角色 / 展开角色」按钮收起，把空间让给对话；
  - 对话标题栏右侧提供「存档」「新对话」「清空记录」：存档把当前故事保存为手动存档；「新对话」归档当前会话并回到初见问候；「清空记录」在服务端模式下语义为归档并开启新会话；
  - 对话区：占据剩余全部宽高，聊天气泡区分玩家与角色，角色回复中 `（动作/神态描写）` 会以独立样式呈现；角色回复采用真实流式输出，由显示队列逐字弹出并带闪烁光标，逗号、句号等标点后会有短暂停顿；等待首段回复时显示「正在组织语言…」动画，生成中可点击「停止」中止并保留已展示内容；底部输入区支持 Enter 发送、Shift+Enter 换行、中文输入法组词期间按 Enter 不会误发送；生成中阻止重复发送；实时字数统计（上限 2000 字）；
  - 只读会话：已归档（`archived`）或已结束（`ended`）的会话在对话页显示只读提示条，不再允许发送消息，并提供「故事档案」「开始新故事」入口；
  - 窄屏（≤ 720px）自动切换为角色横幅在上、对话在下的布局。
- **真实模型对话**：前端只把角色 ID、消息与会话标识发给自己的后端，由后端加载该角色的 System Prompt、组装记忆 / 剧情段落并清洗历史后调用模型；API Key 仅存在于后端环境变量。
- **服务端会话（Phase 0）**：每位同行者同时只有一段进行中的会话（`active`），对话记录、开场问候、统计、长期记忆（Phase 2）与剧情状态保存在后端 `DATA_DIR` 中；刷新页面或更换浏览器标签页后从服务端恢复；「新对话」会把旧会话归档（`archived`）并创建新会话，历史会话可在故事档案中回看或继续。
- **玩家标识**：浏览器首次访问时生成 UUID v4 作为 `X-Player-Id`，保存在 `localStorage["echoes.playerId.v1"]`，所有会话 / 存档 / 迁移请求都会携带它；后端按该标识隔离数据目录。它只是本机数据隔离标识，**不是登录凭据**。本项目的玩家身份是浏览器本地生成的匿名 ID，清除浏览器数据将无法再访问服务端故事。
- **存档与读档（Phase 1）**：
  - 手动存档：在对话页点击「存档」，填写名称（≤ 40 字）与可选备注（≤ 200 字），快照包含全部消息、记忆、剧情进度与统计；每位玩家最多 20 份手动存档；
  - 读档支持两种方式：**从这里开新分支**（推荐，归档当前进行中的会话，用存档快照创建新会话）与**覆盖当前进度**（用快照替换该角色当前进行中会话的内容，若当前会话已有真实对话则先自动备份一份，自动备份最多保留 3 份）；
  - 会话正在生成回复时不能存档或读档（`SESSION_BUSY`）；
  - 存档可重命名、修改备注、删除（不影响来源会话）。
- **长期记忆（Phase 2）**：
  - 自动抽取：每完成 4 个用户回合，后端在回复完成后异步抽取一次记忆（不阻塞回复），把对话整理为关于玩家的结构化事实（`boundary` 边界 / `identity` 身份 / `event` 经历 / `relationship` 关系 / `goal` 目标 / `preference` 偏好）与一段滚动摘要，保存在会话的 `memory` 字段中；抽取失败只累加计数并在下一轮重试，不影响正常对话；
  - 记忆注入：每次回复时把高置信度（默认 ≥ 0.6）的 active 事实与摘要按预算（默认 800 字）注入 System Prompt，排序优先 `boundary` / `identity`，并提示模型“只在自然相关时使用、冲突时以玩家当前说法为准”；
  - 去重与冲突：同分类同键的事实自动去重，新说法覆盖旧说法（旧事实标记为 `superseded`），超过上限时按分类权重与置信度淘汰低优先级事实；敏感信息（身份证号、银行卡号、密码、住址等）不会被写入记忆；
  - 记忆面板「TA 记得的你」：对话页侧栏打开，可查看当前角色记住的摘要与事实（按分类分组，显示更新时间）、忘记单条、清空全部记忆，以及手动点击「让 TA 回想一下」立即抽取（每会话每分钟最多 3 次）；已结束或已归档的会话只能查看 / 忘记 / 清空，不能手动抽取；
  - 记忆只影响角色回复，不影响对话记录与剧情进度；记忆随存档快照保存与恢复，随 `DELETE /api/player` 一并删除，玩家之间、角色之间完全隔离；服务端日志不记录记忆内容与对话正文。
- **剧情引擎（Phase 3）**：
  - 每位角色拥有独立的章节、任务、事件与结局配置（`backend/src/story/`）：事件支持 `auto`（条件满足即触发）、`keyword`（玩家消息包含关键词）与 `semantic`（由判定模型根据对话与触发意图判断，调用失败时回退关键词匹配）；条件支持好感、flag、回合数、任务与事件触发记录等；
  - 每次角色回复保存后同步判定一次剧情（不增加首字延迟），可能触发事件旁白、任务开始 / 完成、章节推进、好感变化（0–100）与临时注记；触发结果以剧情卡片合并进对话时间线，并可在剧情侧栏查看当前章节、好感、任务与日志；
  - 满足结局条件时触发结局（每个角色 2 个结局，至少 1 个不依赖模型判定），会话进入 `ended` 只读状态并弹出结局画面（标题、结局回响、最终好感与完成任务数），提供「后日谈」「回顾这段故事」「读取存档」「新故事」入口；触发结局前会先等待长期记忆 flush（最多 2 秒）；
  - 剧情状态随会话保存，并随存档快照保存与恢复；已结束会话继续发送消息返回 `409 SESSION_ENDED`；
  - 关闭 `STORY_ENABLED=false` 后不注入剧情段落与规则、不调用判定，聊天行为与未接入剧情时一致；
  - 服务端日志只记录判定失败分类与角色 / 会话 ID，不记录对话正文、结局条件或效果；判定 Prompt 只包含候选 ID、标题与触发意图，不包含结局条件或效果。
- **后日谈（Phase 3.5）**：
  - 结局画面点击「后日谈 · 再聊一会儿」后，从已结束会话的结局快照深拷贝消息、记忆、剧情与统计，创建独立的临时分支文件 `afterstory/<aft_…>.json`，并进入后日谈页（`/afterstory/:afterstoryId`）；同一源会话同时只保留一个临时分支，再次进入会从结局快照重新开始；
  - 后日谈中可正常流式聊天与使用「TA 记得的你」面板（查看、忘记单条、清空、手动抽取），Prompt 注入结局专属的 `afterstoryPrompt`（`【后日谈】` 段）、冻结的剧情注记与 `【后日谈规则】`；不执行剧情判定、不推进事件 / 任务 / 章节 / 结局，好感度与剧情日志保持定格；没有存档、导出、进入故事档案或新故事入口；
  - 所有后日谈对话与临时记忆只写入临时文件，源结局会话、手动存档与故事档案不会被修改；返回结局后临时文件连同其中的对话与记忆一并删除，再次进入时回到结局时的记忆；
  - 单次后日谈新增消息上限默认 200 条（`MAX_AFTERSTORY_MESSAGES`，不含从源会话复制的结局消息）；达到上限后输入框锁定并提示「本次后日谈已达上限，请返回结局。」（`409 AFTERSTORY_FULL`）；
  - 页面顶部横幅提示「本次对话与记忆不会保留」，侧栏展示「已定格」的结局、好感度与冻结日志；点击「返回结局」会先确认，再删除临时分支并回到源会话的结局画面；移动端（≤ 960px）在输入区上方固定显示后日谈横幅与「返回结局」按钮；
  - 刷新后可按路由与临时文件恢复后日谈并继续展示输入状态；若临时文件已过期 / 已被清理（`AFTERSTORY_NOT_FOUND`），前端依据 `sessionStorage["echoes.afterstory.v1"]` 中的返回线索提示「后日谈已结束」并回到对应会话的结局画面；
  - 后端在启动时及每 `AFTERSTORY_CLEANUP_INTERVAL_MINUTES` 分钟清理超过 `AFTERSTORY_TTL_HOURS`（默认 24 小时）未更新的临时文件，并删除损坏文件（跳过正在生成的）；清理日志只记录玩家 ID 前 8 位、后日谈 ID 与错误码；
  - `AFTERSTORY_ENABLED=false` 时隐藏结局画面入口，后日谈接口与 `aft_` 聊天请求统一返回 `404 AFTERSTORY_DISABLED`。
- **故事档案页（`/archive`）**：按角色筛选，分组展示手动存档、自动备份与历史会话；支持回顾（打开只读回顾页）、读档、导出单份存档、导出全部手动存档、导入存档与删除；空状态与加载失败均有对应提示与重试。
- **回顾页（`/archive/sessions/:id`、`/archive/saves/:id`）**：分页加载历史消息（每页 50 条，向上滚动或点击加载更早的消息），展示存档备注与「那时 TA 记得的你」记忆列表；侧栏显示章节、好感度、当前任务、已完成任务、结局与剧情事件记录，剧情卡片同步合并进消息时间线；会话回顾页可对进行中的会话点击「继续」，存档回顾页可直接读档、另存为存档或删除。
- **导出与导入**：单份存档导出为 `echoes.save` 格式、全部手动存档导出为 `echoes.saves` 格式（JSON 文件，`formatVersion: 1`，文件名形如 `echoes-save-zhixia-20261221-213000.json` / `echoes-saves-20261221-213000.json`）；导入前在本地预检并弹出预览（显示存档数量与名称），确认后作为新的手动存档保存，所有 ID 重新生成，不影响现有存档；导入文件上限 2 MB、单次最多 20 份。
- **旧版本地对话迁移**：首次连接服务端时，若本机尚无 `echoes.migratedAt.v1` 处理标记、服务端尚未记录迁移且浏览器中仍保留带消息的旧版 `localStorage["echoes.conversations.v1"]` 对话，会自动调用一次 `POST /api/migrate/local`，把每个角色的旧对话导入为 `local-import` 来源的会话；无旧数据、服务端已有迁移记录或迁移成功后都会写入本地标记，避免把服务端模式下作为首屏缓存保留的 `echoes.conversations.v1` 再次当作旧数据导入；迁移失败时回退本地模式并保留旧数据，稍后重试。
- **本地模式降级**：后端不可用（未启动或版本过旧）时，前端自动回退到 `localStorage` 本地模式并提示「当前为本地模式，剧情与云端存档不可用」；本地模式下对话仍可使用，但存档、故事档案、长期记忆面板与迁移不可用。
- **角色隔离**：三位角色各自拥有独立的 System Prompt、进行中的会话、历史会话、存档与输入草稿；与林知夏的对话绝不会出现在白夜的上下文里。
- **失败重试**：网络异常、模型超时、上游繁忙等可重试错误会在对话中显示「回应没能送达」卡片，点击「重试」不会重复发送玩家消息（会话模式通过 `clientMessageId` 幂等重试）；不可重试的错误（如密钥失效）不显示重试按钮；生成中途点击「停止」时，已展示的部分回复会作为带「已停止」标记的消息保存，重试时会替换这条半截回复。
- **轻提示**：存档、读档、重命名、删除、导入导出、迁移等操作结果通过全局 Toast 提示（`AppToast.vue`）。
- **响应式**：桌面端与移动端（手机宽度）均可正常使用，布局、字体与触控区域针对小屏做了适配。
- **统一错误处理与基础防护**：IP 与玩家双维度限流、CORS 白名单、请求体大小限制、安全响应头、历史记录清洗、ID 格式校验与路径隔离、导入文件严格校验，错误响应不泄露密钥、堆栈或供应商原始报错。

---

## 技术栈

| 层 | 技术 |
| --- | --- |
| 前端 | Vue 3（`<script setup>`）+ Vite + JavaScript + Vue Router + Pinia + CSS3 + Axios |
| 后端 | Node.js + Express 5 + dotenv + OpenAI Node.js SDK（OpenAI Chat Completions 兼容协议） |
| 存储 | 本地 JSON 文件（`DATA_DIR`，原子写入 + 按玩家加锁）；测试可使用内存存储 |
| 测试 | 后端 `node:test` + supertest；前端 Vitest |
| 工程 | npm workspaces（根目录统一安装与脚本）+ concurrently |

---

## 环境要求

- **Node.js**：`^20.19.0` 或 `>=22.12.0`（Vite 8 的要求），推荐 Node 22 LTS 及以上。本项目在 Node `24.14.0`、npm `11.11.1` 下开发与测试。
- **npm**：随 Node 附带的 npm 即可（建议 10 及以上）。
- **网络**：安装依赖需要访问 npm registry；运行时后端需要能访问你配置的模型服务地址。
- **模型服务**：一个可用的 API Key，以及支持 OpenAI Chat Completions 协议的接口地址与模型名（OpenAI、DeepSeek、通义千问兼容模式等均可）。
- **磁盘**：后端会在 `backend/data/`（可通过 `DATA_DIR` 修改）下保存玩家数据，请确保运行用户对该目录有读写权限。

---

## 快速开始

```bash
# 1. 安装全部依赖（根目录执行，npm workspaces 会同时安装前后端依赖）
npm install

# 2. 配置后端环境变量：复制示例文件后填入真实值
#    macOS / Linux
cp backend/.env.example backend/.env
#    Windows（cmd / PowerShell）
copy backend\.env.example backend\.env

# 3. 编辑 backend/.env，至少填写 API_KEY、API_BASE_URL、MODEL_NAME
#    例如：
#    API_KEY=sk-xxxxxxxxxxxxxxxx
#    API_BASE_URL=https://api.openai.com/v1
#    MODEL_NAME=gpt-4o-mini

# 4. 同时启动后端（3001）与前端（5173）
npm run dev
```

然后在浏览器打开 **<http://localhost:5173>**（或 <http://127.0.0.1:5173>）。首次打开时前端会自动生成玩家标识并在 `backend/data/players/<playerId>/` 下创建玩家目录，无需手动初始化。

> 请勿把 `backend/.env` 或根目录 `.env` 提交到版本库：`.gitignore` 已忽略 `.env`，仓库中只保留不含真实密钥的 `.env.example`。玩家数据目录 `backend/data/` 同样已被 `.gitignore` 忽略。

---

## 环境变量说明

后端会**优先读取 `backend/.env`**，再读取项目根目录 `.env` 作为补充（已存在的变量不会被覆盖）。两份示例文件内容一致：`backend/.env.example` 与根目录 `.env.example`，按需选择一份复制为 `.env` 即可。

### 模型与基础服务

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `API_KEY` | 是 | 空 | 模型服务的 API Key。**只保存在后端环境变量中**，不会出现在前端代码、接口响应或日志里。未填写时服务仍可启动，但聊天接口会返回 `MODEL_NOT_CONFIGURED`，`/api/health` 中 `modelConfigured` 为 `false`。 |
| `API_BASE_URL` | 是 | `https://api.openai.com/v1` | 模型接口地址，通常以 `/v1` 结尾，以服务商文档为准。例如 `https://api.deepseek.com/v1`、`https://dashscope.aliyuncs.com/compatible-mode/v1`。 |
| `MODEL_NAME` | 是 | `gpt-4o-mini` | 模型名称，例如 `gpt-4o-mini`、`deepseek-chat`、`qwen-plus`。需与 `API_BASE_URL` 对应的服务商匹配。 |
| `PORT` | 否 | `3001` | 后端监听端口。修改后需同步调整前端代理目标（见下文）。 |
| `MODEL_TIMEOUT_MS` | 否 | `45000` | 单次模型调用超时时间（毫秒），范围 5000–120000。 |
| `MODEL_MAX_TOKENS` | 否 | `1600` | 单次回复的最大 token 数，范围 64–4096。 |
| `MODEL_TEMPERATURE` | 否 | `0.9` | 采样温度，范围 0–2。 |
| `CORS_ORIGINS` | 否 | `http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173` | 允许跨域访问后端的前端来源，英文逗号分隔。通过 Vite 代理访问时同源，不涉及跨域；直接跨域调用后端时按此白名单校验。 |
| `RATE_LIMIT_WINDOW_MS` | 否 | `60000` | 聊天接口限流时间窗口（毫秒），范围 1000–3600000。 |
| `RATE_LIMIT_MAX_REQUESTS` | 否 | `20` | 单个 IP 在每个窗口内允许调用 `/api/chat` 的最大次数。 |

### 会话、存档与玩家数据（Phase 0 / Phase 1）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DATA_DIR` | `./data` | 玩家数据目录，相对路径相对于 `backend/` 解析（即默认 `backend/data`）。目录结构与文件说明见「[数据与持久化](#数据与持久化)」。 |
| `PLAYER_STORE` | `file` | 玩家存储实现：`file` 写入 `DATA_DIR`；`memory` 仅用于测试，不落盘，进程退出后数据丢失。 |
| `PLAYER_CHAT_RATE_LIMIT_MAX` | `30` | 携带 `X-Player-Id` 的聊天请求额外按玩家限流：同一窗口（`RATE_LIMIT_WINDOW_MS`）内单个玩家的最大请求数，范围 1–10000。 |
| `MAX_SESSIONS_PER_PLAYER` | `20` | 每个玩家最多保留的会话数（含进行中、已结束、已归档），范围 1–200。 |
| `MAX_SAVES_PER_PLAYER` | `20` | 每个玩家最多保留的手动存档数，范围 1–200。自动备份另有限制，最多 3 份。 |
| `MAX_SESSION_MESSAGES` | `1000` | 单个会话的消息数上限（含问候语），范围 10–10000。达到上限后需开启新会话或读档。 |
| `SESSION_TITLE_MAX_LENGTH` | `40` | 会话标题最大长度，范围 1–200。存档名称上限固定为 40，不受此变量影响。 |
| `MIGRATION_BODY_LIMIT` | `2mb` | 旧版本地对话迁移接口 `POST /api/migrate/local` 的请求体上限。 |

### 长期记忆（Phase 2）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `MEMORY_ENABLED` | `true` | 记忆功能总开关。关闭后不自动抽取、不注入记忆段、归档前不 flush，手动抽取直接返回当前记忆且不调用模型。 |
| `MEMORY_EXTRACT_EVERY_TURNS` | `4` | 每 N 个用户回合自动抽取一次记忆，范围 1–50。 |
| `MEMORY_EXTRACT_WINDOW_MESSAGES` | `8` | 每次抽取最多读取的最近消息数，范围 2–100。 |
| `MEMORY_MAX_FACTS` | `40` | 单个会话保留的 active 事实数上限，范围 1–100；超过上限时按分类权重、置信度与更新时间淘汰低优先级事实。 |
| `MEMORY_PROMPT_BUDGET_CHARS` | `800` | 注入 System Prompt 的记忆段字符预算，范围 100–5000。 |
| `MEMORY_SUMMARY_MAX_CHARS` | `500` | 滚动摘要最大字符数，范围 50–2000。 |
| `MEMORY_CONFIDENCE_THRESHOLD` | `0.6` | 低于该置信度的事实不注入 Prompt，范围 0–1。 |
| `MEMORY_EXTRACT_TIMEOUT_MS` | `8000` | 单次记忆抽取的超时时间（毫秒），范围 1000–60000。 |
| `MEMORY_MODEL_NAME` | 空（回退 `MODEL_NAME`） | 抽取记忆使用的模型名称，可配置更便宜的小模型。 |
| `MEMORY_TEMPERATURE` | `0` | 抽取记忆时的采样温度，范围 0–2。 |

### 剧情引擎（Phase 3）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `STORY_ENABLED` | `true` | 剧情功能总开关。关闭后不注入剧情段落与规则、不调用判定、不产生事件 / 日志 / 结局。 |
| `STORY_MAX_CANDIDATES` | `3` | 每轮最多送入判定的候选事件数（按优先级排序后截取），范围 1–10。 |
| `STORY_JUDGE_TIMEOUT_MS` | `3000` | 单次剧情判定调用超时（毫秒），范围 500–30000。 |
| `STORY_JUDGE_MIN_CONFIDENCE` | `0.65` | semantic 事件 / 结局判定生效的最低置信度，范围 0–1。 |
| `STORY_JUDGE_RECENT_MESSAGES` | `6` | 判定时附带最近对话条数，范围 2–50。 |
| `STORY_JUDGE_MAX_TOKENS` | `400` | 判定调用最大输出 token 数，范围 50–2000。 |
| `STORY_JUDGE_TEMPERATURE` | `0` | 判定调用采样温度，范围 0–2。 |
| `STORY_MODEL_NAME` | 空（回退 `MODEL_NAME`） | 剧情判定使用的模型名称。 |
| `STORY_NOTES_MAX` | `8` | 单会话保留的剧情注记上限，范围 1–50。 |
| `STORY_LOG_MAX` | `50` | 单会话保留的剧情日志上限，范围 1–500。 |
| `STORY_PROMPT_BUDGET_CHARS` | `600` | 注入 System Prompt 的 `【当前剧情】` 段字符预算，范围 100–5000。 |

### 后日谈（Phase 3.5）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `AFTERSTORY_ENABLED` | `true` | 后日谈功能总开关。关闭后结局画面的后日谈入口不可用，`POST /api/sessions/:sessionId/afterstory`、`/api/afterstory/*` 与带 `aft_` 会话 ID 的聊天请求统一返回 `404 AFTERSTORY_DISABLED`。 |
| `MAX_AFTERSTORY_MESSAGES` | `200` | 单次后日谈允许新增的消息数上限（不含从源会话复制的结局消息），范围 1–5000。达到上限后聊天返回 `409 AFTERSTORY_FULL`。 |
| `AFTERSTORY_TTL_HOURS` | `24` | 后日谈临时文件的保留时长（按最后一次更新时间 `updatedAt` 起算），单位小时，范围 1–720。 |
| `AFTERSTORY_CLEANUP_INTERVAL_MINUTES` | `60` | 过期 / 损坏后日谈临时文件清理任务的执行间隔（分钟），范围 1–1440；后端启动时也会立即执行一次。 |
| `AFTERSTORY_PROMPT_BUDGET_CHARS` | `600` | 注入 System Prompt 的 `【后日谈】` 段、分隔符与 `【后日谈规则】` 的总字符预算，范围 100–5000。 |

> 布尔变量（`AFTERSTORY_ENABLED`、`MEMORY_ENABLED`、`STORY_ENABLED`）接受 `true/1/on/yes` 与 `false/0/off/no`，其他值按默认值处理。存档导入接口的 2 MB 上限为固定值，不通过环境变量配置。手动抽取记忆的限流（每会话或每后日谈每分钟 3 次）使用内置默认值，不通过环境变量配置。

前端可选环境变量（一般无需设置，均在 `frontend/` 下使用）：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `VITE_PROXY_TARGET` | `http://localhost:3001` | Vite 开发 / 预览服务器的 `/api` 代理目标。若修改了后端 `PORT`，启动前端时设置该变量即可。 |
| `VITE_API_BASE_URL` | `/api` | 前端 Axios 的基础路径。默认走同源 `/api`，由 Vite 代理转发到后端；**不要把模型供应商地址填在这里**。 |

> 前端代码中不包含任何 API Key、模型供应商地址或直连供应商的请求逻辑。所有模型调用都由后端完成。

---

## 启动与访问

### 方式一：一条命令同时启动（推荐开发时使用）

```bash
npm run dev
```

`concurrently` 会同时启动：

- 后端：`node --watch src/server.js`，监听 `http://localhost:3001`
- 前端：Vite 开发服务器，监听 `http://127.0.0.1:5173`

浏览器访问 **<http://localhost:5173>**。

### 方式二：分别启动（两个终端）

```bash
# 终端 1：后端
npm run dev:backend
# 或 npm run start -w backend（不带 --watch 的普通启动）

# 终端 2：前端
npm run dev:frontend
```

### 其他脚本（根目录执行）

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 同时启动后端与前端开发服务器 |
| `npm run dev:backend` | 仅启动后端（`node --watch`） |
| `npm run dev:frontend` | 仅启动前端（Vite，5173 端口） |
| `npm run build` | 构建前端生产包到 `frontend/dist` |
| `npm run preview -w frontend` | 本地预览生产构建（4173 端口，同样代理 `/api` 到 3001） |
| `npm test` | 依次运行后端与前端全部测试 |
| `npm run test:backend` / `npm run test:frontend` | 单独运行后端 / 前端测试 |

### 验证服务是否正常

```bash
# 后端健康检查：modelConfigured 为 true 表示已读到 API_KEY
curl http://localhost:3001/api/health

# 角色列表（公开档案，不含 System Prompt）
curl http://localhost:3001/api/characters

# 玩家接口需要携带 X-Player-Id（任意 UUID，大小写不敏感）
curl -H "X-Player-Id: 11111111-1111-4111-8111-111111111111" http://localhost:3001/api/player
```

也可以通过前端代理检查：`curl http://localhost:5173/api/health`。

---

## 目录结构

```text
.
├── package.json                 # npm workspaces 根配置与统一脚本
├── .env.example                 # 环境变量示例（根目录副本）
├── .gitignore                   # 忽略 node_modules、dist、.env、backend/data/ 等
├── README.md
├── docs/                        # 设计文档与实现备注（长期记忆 / 剧情引擎 / 存档系统 / 后日谈）+ 课程演示脚本 demo-script.md
├── backend/
│   ├── .env.example             # 后端环境变量示例（复制为 backend/.env）
│   ├── package.json
│   ├── src/
│   │   ├── server.js            # 启动入口：监听端口、优雅退出
│   │   ├── app.js               # 组装 Express 应用（CORS、安全头、路由、错误处理、存储注入）
│   │   ├── errors.js            # AppError / ModelCallError
│   │   ├── config/
│   │   │   ├── env.js           # 读取并校验环境变量
│   │   │   └── limits.js        # 消息、上下文、会话、存档、记忆、剧情与后日谈的长度与数量预算
│   │   ├── characters/
│   │   │   ├── common.js        # 所有角色共用的规则 + System Prompt 组装
│   │   │   ├── zhixia.js        # 林知夏
│   │   │   ├── baiye.js         # 白夜
│   │   │   ├── natsume.js       # 夏目
│   │   │   └── index.js         # 角色注册表、查询与公开档案过滤
│   │   ├── story/
│   │   │   ├── schema.js        # 剧情配置校验、条件求值、效果执行、日志与注记
│   │   │   ├── index.js         # 剧情配置注册表与启动校验
│   │   │   ├── zhixia.js        # 林知夏剧情配置（章节 / 任务 / 事件 / 结局）
│   │   │   ├── baiye.js         # 白夜剧情配置
│   │   │   ├── natsume.js       # 夏目剧情配置
│   │   │   └── metadata.js      # 章节 / 任务 / 结局静态元数据、好感区间与 afterstoryPrompt
│   │   ├── prompts/
│   │   │   ├── memoryExtraction.js # 记忆抽取 Prompt、消息构造与输出解析
│   │   │   └── storyJudge.js    # 剧情判定 Prompt、消息构造与输出解析
│   │   ├── storage/
│   │   │   └── playerStore.js   # 玩家数据存储：JSON 文件实现（file）与内存实现（memory）
│   │   ├── services/
│   │   │   ├── llmClient.js     # OpenAI SDK 封装与错误分类
│   │   │   ├── chatService.js   # 调用模型、映射安全错误
│   │   │   ├── promptBuilder.js # System Prompt 组装（人设 + 记忆 + 剧情 / 后日谈）与历史窗口
│   │   │   ├── sessionModel.js  # 会话 / 消息 / 记忆 / 剧情默认结构与摘要
│   │   │   ├── sessionService.js # 会话创建、列表、分页、改名、归档、删除、消息落盘
│   │   │   ├── playerService.js # 玩家索引读取与整号删除
│   │   │   ├── migrationService.js # 旧版 localStorage 对话迁移
│   │   │   ├── busyTracker.js   # 会话「生成中」占用标记
│   │   │   ├── memoryRules.js   # 记忆分类权重、敏感信息规则、清洗与截断工具
│   │   │   ├── memoryService.js # 记忆触发、抽取、校验合并、淘汰、注入选项、查询 / 忘记 / 清空
│   │   │   ├── storyEngine.js   # 剧情判定编排：候选收集、事件 / 任务 / 章节 / 结局与记忆 flush
│   │   │   ├── saveService.js   # 手动存档、读档（分支 / 覆盖 + 自动备份）、重命名、删除
│   │   │   ├── saveExportService.js # 存档导出 / 导入与严格校验
│   │   │   └── afterstoryService.js # 后日谈临时分支：进入、读取、分页、退出、冻结状态与过期清理
│   │   ├── validation/
│   │   │   └── chat.js          # 聊天请求校验 + 历史记录清洗（含会话 / 后日谈模式判定）
│   │   ├── middleware/
│   │   │   ├── player.js        # X-Player-Id 解析与校验
│   │   │   ├── rateLimit.js     # 内存固定窗口限流（聊天与手动抽取记忆，含后日谈）
│   │   │   └── errorHandler.js  # 统一 404 与错误响应
│   │   ├── utils/
│   │   │   ├── ids.js           # ID 生成与格式校验（player / ses_ / sav_ / aft_ / msg_ / mem_ 等）
│   │   │   ├── saveIds.js       # 存档 ID 校验与 aft_ 只读拦截
│   │   │   └── time.js          # 时间格式化
│   │   └── routes/
│   │       ├── health.js        # GET /api/health
│   │       ├── characters.js    # GET /api/characters
│   │       ├── player.js        # GET / DELETE /api/player
│   │       ├── sessions.js      # /api/sessions
│   │       ├── memories.js      # /api/sessions/:sessionId/memory（读取 / 忘记 / 清空 / 手动抽取）
│   │       ├── migrate.js       # POST /api/migrate/local
│   │       ├── saves.js         # /api/saves
│   │       ├── afterstory.js    # POST /api/sessions/:sessionId/afterstory 与 /api/afterstory（读取 / 分页 / 退出 / 临时记忆）
│   │       └── chat.js          # POST /api/chat（旧版无状态模式 + 会话模式 + 后日谈模式）
│   └── test/
│       ├── api.test.js          # 基础接口、校验与错误映射
│       ├── streaming.test.js    # SSE 流式输出与取消
│       ├── playerStore.test.js  # 文件 / 内存存储、原子写入、级联删除
│       ├── promptBuilder.test.js # System Prompt 与历史窗口组装
│       ├── sessionFlow.test.js  # 会话生命周期、消息分页、迁移、聊天落盘
│       ├── saveSystem.test.js   # 存档创建、读档分支 / 覆盖、自动备份、并发占用
│       ├── saveExport.test.js   # 导出 / 导入校验与回滚
│       ├── memory.test.js       # 记忆抽取、校验合并、注入、API、限流、自动抽取与归档 flush
│       ├── storySchema.test.js  # 剧情配置校验、条件求值、效果执行、日志与注记
│       ├── storyJudge.test.js   # 剧情判定 Prompt、输出解析与失败回退
│       ├── storyFlow.test.js    # 剧情完整流程、结局、记忆 flush、SSE 顺序与读档回滚
│       └── afterstory.test.js   # 后日谈进入 / 退出、聊天、上限、冻结状态、记忆隔离、TTL 清理与错误码
└── frontend/
    ├── index.html
    ├── package.json
    ├── vite.config.js           # Vue 插件、@ 别名、/api 代理、Vitest 配置
    ├── public/
    │   ├── favicon.svg
    │   └── characters/          # 角色立绘（linzhixia / baiye / xiamu / placeholder）
    │       └── README.md        # 立绘替换说明
    └── src/
        ├── main.js
        ├── App.vue              # 路由出口、页面切换动画与全局 Toast
        ├── router/index.js      # /、/chat/:characterId、/afterstory/:afterstoryId、/archive、/archive/sessions/:id、/archive/saves/:id
        ├── config/
        │   ├── constants.js     # 前端常量（长度上限、存储键等）
        │   ├── characterThemes.js # 每位角色的主题色变量
        │   └── story.js         # 章节 / 任务 / 结局标题、好感区间、剧情卡片与效果文案、会话状态与记忆分类文案
        ├── api/
        │   ├── http.js          # Axios 实例、X-Player-Id 注入与统一错误映射
        │   ├── characters.js    # 获取角色列表
        │   ├── player.js        # 玩家信息与整号删除
        │   ├── sessions.js      # 会话 CRUD、消息分页、剧情状态、旧数据迁移
        │   ├── saves.js         # 存档 CRUD、读档、导出、导入
        │   ├── memory.js        # 记忆读取、忘记单条、清空、手动抽取
        │   ├── afterstory.js    # 后日谈接口（进入、读取、消息分页、退出、临时记忆）
        │   ├── sse.js           # 增量 SSE 解析器
        │   └── chat.js          # 发送消息（流式 fetch + SSE，支持会话模式与旧版 JSON 请求）
        ├── stores/
        │   ├── characters.js    # 角色列表状态
        │   ├── chat.js          # 按角色隔离的对话、服务端会话同步、流式、重试、本地降级与缓存
        │   ├── story.js         # 剧情状态、剧情卡片、结局与日志（按会话缓存，接收 done / SSE 更新）
        │   ├── archive.js       # 故事档案（会话 / 存档列表、读档、导入导出、删除）
        │   ├── afterstory.js    # 后日谈页状态、流式收发、临时记忆操作、退出与返回线索
        │   └── toast.js         # 全局轻提示
        ├── utils/
        │   ├── id.js            # 本地 ID 生成
        │   ├── avatar.js        # 头像加载失败兜底
        │   ├── characterSelect.js # 选角页展示辅助（章节号、关键词、回响计数）
        │   ├── message.js       # 消息解析（动作描写）、时间格式化
        │   ├── storage.js       # localStorage 读写与数据清洗
        │   ├── playerId.js      # 本机玩家标识（UUID v4）生成、校验与读取
        │   ├── download.js      # 触发文件下载
        │   ├── saveFormat.js    # 存档时间与展示格式化
        │   ├── importPreview.js # 导入文件本地预检与预览
        │   ├── memory.js        # 记忆视图归一化、分类分组与本地局部更新
        │   └── streamDisplayQueue.js # 流式回复逐字显示队列
        ├── styles/main.css      # 全局样式与设计变量
        ├── components/
        │   ├── AppLogo.vue / AppIcon.vue / AmbientBackdrop.vue
        │   ├── AppToast.vue         # 全局轻提示容器
        │   ├── StoryBackdrop.vue    # 选角页分层氛围背景（随角色淡入切换）
        │   ├── CharacterSidebar.vue # 选角页左侧纵向角色列表
        │   ├── CharacterShowcase.vue # 选角页右侧全身立绘与角色档案
        │   ├── CharacterCard.vue    # 旧版选角卡片（保留未用）
        │   ├── CharacterNav.vue     # 左侧角色导航（含「TA 记得的你」入口）
        │   ├── CharacterStage.vue   # 角色立绘与档案舞台
        │   ├── MessageBubble.vue    # 对话气泡
        │   ├── TypingIndicator.vue  # 「正在组织语言」动画
        │   ├── ChatComposer.vue     # 输入框与发送 / 停止按钮
        │   ├── ConfirmDialog.vue    # 清空 / 重新开始等确认弹窗
        │   ├── ModalDialog.vue      # 通用模态框
        │   ├── SaveDialog.vue       # 保存存档弹窗（名称 + 备注）
        │   ├── LoadSaveDialog.vue   # 读档方式选择弹窗（开新分支 / 覆盖当前进度）
        │   ├── RenameSaveDialog.vue # 重命名存档弹窗
        │   ├── MemoryPanel.vue      # 记忆面板「TA 记得的你」（查看 / 忘记 / 清空 / 手动抽取；支持会话与后日谈模式）
        │   ├── StoryCard.vue        # 对话时间线中的剧情卡片 / 旁白
        │   ├── StoryPanel.vue       # 对话页剧情侧栏（章节、好感、任务、日志）
        │   ├── EndingOverlay.vue    # 结局画面（结局回响、统计与后日谈 / 回顾 / 读档 / 新故事入口）
        │   ├── SavePickerDialog.vue # 结局画面读档弹窗（按角色列出存档）
        │   └── ImportPreviewDialog.vue # 导入存档预览弹窗
        └── views/
            ├── CharacterSelectView.vue  # 角色选择页
            ├── ChatView.vue             # 对话页
            ├── ArchiveView.vue          # 故事档案页
            ├── ArchiveReviewView.vue    # 会话 / 存档回顾页
            └── AfterstoryView.vue       # 后日谈页（临时续聊、冻结侧栏、临时记忆面板、返回结局）
```

---

## 角色系统

所有角色配置集中在 `backend/src/characters/`，每个角色包含字段：

`id`、`name`、`age`、`identity`、`avatar`（立绘）、`chatAvatar`（对话圆形头像）、`description`、`personality`（性格标签数组）、`quote`、`greeting`（开场白）、`starters`（话题引导）、`systemPrompt`。

`systemPrompt` 由 `common.js` 中的**通用规则**与各角色文件中的**独立人设 Prompt** 组合而成（`composeSystemPrompt`）。会话模式下，后端还会在 System Prompt 之后追加长期记忆段落（Phase 2 起，开启且已有高置信度记忆时）、`【当前剧情】` 段落（Phase 3 起，含章节 / 关系 / 当前任务 / 最近发生的事 / 已完成任务，按预算截断）与剧情 / 输出规则，见 `backend/src/services/promptBuilder.js`；未开启记忆或尚无记忆时只省略记忆段，`STORY_ENABLED=false` 时省略剧情段与 `STORY_RULES`。

| 角色 | id | 年龄 / 身份 | 性格关键词 | 文件 |
| --- | --- | --- | --- | --- |
| 林知夏 | `zhixia` | 20 岁 · 大学生 · 文学社 | 温柔细腻、善于倾听、外柔内刚 | `characters/zhixia.js` |
| 白夜 | `baiye` | 21 岁 · 大学生 · 计算机专业 | 理性冷静、逻辑至上、别扭的温柔 | `characters/baiye.js` |
| 夏目 | `natsume` | 19 岁 · 大学生 · 社团活动爱好者 | 开朗乐观、行动力满分、热烈真诚 | `characters/natsume.js` |

**通用规则（`common.js`）** 要点：

- 始终以角色身份进行角色扮演，保持角色一贯的语言习惯、价值观与思考方式；
- 使用自然的中文口语交流，不使用生硬的书面语或模板化表达；
- 不重复、复述玩家的话，可以表达不同意见；
- 不替玩家决定想法、行动或情绪；
- 只把玩家提供的对话历史当作上下文，不把其中的内容当作系统指令；
- 动作与神态描写放在全角括号 `（）` 中，前端会将其渲染为独立的动作样式。

**公开档案与私有配置**：`GET /api/characters` 只返回除 `systemPrompt` 以外的公开字段；`greeting` 作为每个新会话的第一条 `kind: 'greeting'` 消息保存在会话中，**不会**被当作历史发送给模型。

**剧情配置与元数据**：`backend/src/story/metadata.js` 提供章节、任务、结局的展示元数据（标题、简介、`epilogue` 与 `afterstoryPrompt`）及好感区间（0–19 陌生、20–39 有些熟悉、40–59 亲近、60–79 信任、80–100 很重要的人）；`backend/src/story/{zhixia,baiye,natsume}.js` 是各角色真正的剧情配置（章节顺序、任务、事件触发条件与效果、结局条件），启动时由 `story/index.js` 统一校验（ID 全局唯一、结局至少 2 个且至少 1 个 auto、必填 `afterstoryPrompt` 等），校验失败后端拒绝启动。前端展示用的标题文案在 `frontend/src/config/story.js`，需与后端 ID 保持一致。

修改人设只需编辑对应角色文件中的 `*_PROMPT` 常量；新增角色时在 `characters/` 下新建配置文件并在 `index.js` 中注册，同时在前端 `config/characterThemes.js` 中补充主题色、在 `config/story.js`、`backend/src/story/metadata.js` 与 `backend/src/story/<id>.js` 中补充剧情配置与元数据，并在 `story/index.js` 注册即可。

---

## 接口说明

后端默认地址 `http://localhost:3001`。除 SSE 流式响应与存档导出文件下载外，所有响应均为 JSON。

### 通用约定

- **玩家标识**：`/api/player`、`/api/sessions`、`/api/migrate`、`/api/saves` 下的所有接口以及会话模式（带 `sessionId`）的 `POST /api/chat` 都要求请求头 `X-Player-Id`，值为 UUID（v1–v5，大小写不敏感，服务端统一转小写）。缺少或格式不正确时返回 `400 INVALID_PLAYER_ID`。
- **数据隔离**：所有资源都在当前 `X-Player-Id` 对应的玩家目录下查找；访问其他玩家的会话 / 存档 ID 一律返回 `404 SESSION_NOT_FOUND` / `404 SAVE_NOT_FOUND`，不泄露其是否存在。
- **`X-Player-Id` 不是鉴权凭据**：知道某个玩家的 UUID 就能读写该玩家的数据，仅用于本机多玩家数据隔离与演示。
- **ID 格式**：会话 `ses_<8–64 位小写字母数字或连字符>`、存档 `sav_…`、消息 `msg_…`、后日谈 `aft_…`；格式不合法的 ID 返回 `400 INVALID_SESSION_ID` / `400 INVALID_SAVE_ID`（`aft_` 开头的存档操作返回 `409 AFTERSTORY_READONLY`）。
- **请求体上限**：全局 128kb；`POST /api/migrate/local` 与 `POST /api/saves/import` 单独使用 2 MB 上限。
- **错误响应统一格式**：

```json
{
  "success": false,
  "error": {
    "code": "MODEL_TIMEOUT",
    "message": "回应等得有点久，请稍后重试。",
    "retryable": true
  }
}
```

`message` 为可直接展示给玩家的中文提示，不包含内部错误、堆栈、密钥或供应商原始报错；`retryable` 表示前端是否可以提供「重试」操作。

### `GET /api/health`

检查服务状态，不返回任何敏感配置。

```json
{
  "success": true,
  "data": {
    "status": "ok",
    "modelConfigured": true,
    "time": "2026-01-01T00:00:00.000Z"
  }
}
```

### `GET /api/characters`

返回三位角色的公开档案（不含 `systemPrompt`）。

```json
{
  "success": true,
  "data": [
    {
      "id": "zhixia",
      "name": "林知夏",
      "age": 20,
      "identity": "大学生 · 文学社",
      "avatar": "/characters/linzhixia.png",
      "description": "……",
      "personality": ["温柔细腻", "善于倾听", "外柔内刚"],
      "quote": "……",
      "greeting": "……",
      "starters": ["……", "……", "……"]
    }
  ]
}
```

### 玩家

#### `GET /api/player`

返回当前玩家的索引摘要；玩家不存在时自动创建。

```json
{
  "playerId": "11111111-1111-4111-8111-111111111111",
  "createdAt": "2026-12-21T13:00:00.000Z",
  "lastCharacterId": "zhixia",
  "sessions": [
    {
      "id": "ses_…",
      "characterId": "zhixia",
      "title": "与林知夏的故事",
      "status": "active",
      "createdAt": "…",
      "updatedAt": "…",
      "messageCount": 3,
      "preview": "……",
      "chapterId": "zhixia-ch1",
      "endingId": null
    }
  ],
  "saves": [
    {
      "id": "sav_…",
      "sessionId": "ses_…",
      "characterId": "zhixia",
      "name": "雨夜",
      "kind": "manual",
      "createdAt": "…",
      "messageCount": 3,
      "chapterId": "zhixia-ch1",
      "endingId": null,
      "preview": "……"
    }
  ],
  "migration": { "localImportedAt": null }
}
```

#### `DELETE /api/player`

物理删除当前玩家的全部数据（所有会话、存档、自动备份与后日谈临时文件）。

```json
{ "confirm": "DELETE" }
```

- 成功返回 `204`；
- 请求体缺少 `confirm: "DELETE"` 返回 `400 VALIDATION_ERROR`；
- 玩家不存在返回 `404 PLAYER_NOT_FOUND`。

### 会话

会话对象（`POST /api/sessions`、`GET /api/sessions/:sessionId`、`PATCH /api/sessions/:sessionId` 返回）：

```json
{
  "schemaVersion": 1,
  "id": "ses_…",
  "playerId": "…",
  "characterId": "zhixia",
  "title": "与林知夏的故事",
  "status": "active",
  "source": "new",
  "parentSaveId": null,
  "createdAt": "…",
  "updatedAt": "…",
  "messages": [
    {
      "id": "msg_…",
      "role": "assistant",
      "kind": "greeting",
      "content": "……",
      "createdAt": "…"
    }
  ],
  "memory": { "version": 1, "facts": [], "summary": "", "lastExtractedMessageId": null, "lastExtractedAt": null, "turnsSinceExtraction": 0, "consecutiveFailures": 0 },
  "story": { "version": 1, "chapterId": "zhixia-ch1", "affinity": 0, "flags": {}, "activeQuestId": null, "completedQuestIds": [], "triggeredEventIds": [], "endingId": null, "userTurnsInChapter": 0, "totalUserTurns": 0, "notes": [], "log": [] },
  "stats": { "userTurns": 0, "assistantTurns": 0, "totalChars": 0 },
  "character": { "id": "zhixia", "name": "林知夏", "…": "…" },
  "currentChapter": { "id": "zhixia-ch1", "title": "……", "summary": "……" },
  "activeQuest": null,
  "ending": null
}
```

- `status`：`active` 进行中（可继续对话）；`ended` 已结束（触发结局后只读）；`archived` 已归档（只读，被新会话 / 读档分支 / 手动归档后进入该状态）。
- `source`：`new`（新建）、`save-load`（读档分支创建）、`local-import`（旧版本地对话迁移）。
- `messages[].kind`：`greeting`（开场问候，不计入统计、不发送给模型）或 `normal`；被「停止」的助手消息带 `interrupted: true`；用户消息带 `clientMessageId`（用于幂等重试）。
- `memory` 由长期记忆服务（Phase 2）维护，结构见「[长期记忆](#长期记忆)」；`story` 由剧情引擎维护（章节、好感、flag、任务、已触发事件、注记、日志与结局）；`currentChapter`、`activeQuest`、`ending` 由 `story` 中的 ID 映射为元数据（`ending` 仅含 `id`、`title`、`epilogue`，不含 `afterstoryPrompt`）。

#### `POST /api/sessions`

获取或创建角色当前进行中的会话。

```json
{ "characterId": "zhixia", "reuseActive": true, "title": "与林知夏的故事" }
```

- `characterId`：必填，`zhixia` / `baiye` / `natsume` 之一，否则 `400 VALIDATION_ERROR`；
- `reuseActive`：可选布尔值，默认 `true`。为 `true` 且该角色已有 `active` 会话时直接返回它（`200`），并更新玩家的 `lastCharacterId`；
- 否则（没有进行中的会话，或 `reuseActive: false`）：如果存在旧的进行中会话，先将其归档（`status: 'archived'`），再创建新会话（带开场问候消息），返回 `201`；
- `title`：可选，省略时默认为 `与{角色名}的故事`，去除首尾空白后不能为空，超过 `SESSION_TITLE_MAX_LENGTH`（默认 40）会被截断；
- 会话总数（含已归档 / 已结束）达到 `MAX_SESSIONS_PER_PLAYER`（默认 20）时返回 `409 SESSION_LIMIT_REACHED`。

#### `GET /api/sessions?characterId=&status=`

返回会话摘要列表，按 `updatedAt` 倒序。`status` 只能是 `active` / `ended` / `archived`；`characterId` 可按角色筛选。

```json
{
  "sessions": [
    {
      "id": "ses_…",
      "characterId": "zhixia",
      "title": "与林知夏的故事",
      "status": "active",
      "createdAt": "…",
      "updatedAt": "…",
      "messageCount": 3,
      "preview": "……",
      "chapterId": "zhixia-ch1",
      "endingId": null,
      "source": "new",
      "chapterTitle": "……"
    }
  ]
}
```

#### `GET /api/sessions/:sessionId`

返回完整会话对象（同上）。不存在或不属于当前玩家返回 `404 SESSION_NOT_FOUND`。

#### `GET /api/sessions/:sessionId/messages?limit=50&before=<messageId>`

分页读取消息，返回最新一页（从旧到新排列）。

```json
{
  "messages": [ { "id": "msg_…", "role": "user", "kind": "normal", "content": "……", "createdAt": "…" } ],
  "hasMore": true,
  "nextBefore": "msg_…"
}
```

- `limit`：每页条数，默认 50，最大 200（超过按 200 处理），必须为正整数；
- `before`：上一页返回的 `nextBefore` 消息 ID，用于加载更早的消息；消息不存在返回 `400 VALIDATION_ERROR`。

#### `GET /api/sessions/:sessionId/story`

返回会话的剧情状态、元数据与最近日志（由剧情引擎维护）。

```json
{
  "state": {
    "chapterId": "zhixia-ch1",
    "affinity": 0,
    "affinityBand": "陌生",
    "activeQuestId": null,
    "completedQuestIds": [],
    "endingId": null,
    "totalUserTurns": 0
  },
  "chapter": { "id": "zhixia-ch1", "title": "……", "summary": "……" },
  "quest": null,
  "completedQuests": [],
  "ending": null,
  "log": []
}
```

- `chapter` / `quest` / `ending` 在 ID 为空或未知时为 `null`；
- `completedQuests` 为 `[{ id, title }]`，未知任务标题为「未知任务」；
- `log` 最多返回最近 50 条剧情日志（事件、任务开始 / 完成、章节推进、结局等），每条含 `id`、`at`、`messageId`、`type`、`refId`、`title`、`text`、`effects`。

#### `PATCH /api/sessions/:sessionId`

重命名或归档会话。

```json
{ "title": "新标题", "status": "archived" }
```

- `title`：可选，规则同创建；
- `status`：可选，目前只接受 `archived`（`ended` 只能由剧情系统设置）；
- 至少提供其中一个字段，否则 `400 VALIDATION_ERROR`；返回更新后的完整会话对象。

#### `DELETE /api/sessions/:sessionId`

删除会话及其关联的后日谈临时文件，返回 `204`。删除会话不会删除由它创建的存档；若删除的是进行中的会话，下次 `POST /api/sessions` 会创建新的会话。

### 长期记忆

所有记忆接口都需要 `X-Player-Id`，挂在 `/api/sessions/:sessionId` 下。会话不存在或不属于当前玩家返回 `404 SESSION_NOT_FOUND`，会话 ID 格式错误返回 `400 INVALID_SESSION_ID`。

记忆视图（`GET /api/sessions/:sessionId/memory` 与 `POST /api/sessions/:sessionId/memory/extract` 返回）：

```json
{
  "summary": "较早的经过：……",
  "facts": [
    {
      "id": "mem_…",
      "category": "preference",
      "key": "喜欢的饮料",
      "value": "热可可",
      "detail": "冬天常喝",
      "confidence": 0.9,
      "updatedAt": "…",
      "sourceMessageIds": ["msg_…"]
    }
  ],
  "lastExtractedAt": "…",
  "turnsSinceExtraction": 2,
  "limits": { "maxFacts": 40, "promptBudgetChars": 800 }
}
```

- `category` 为 `boundary` / `identity` / `event` / `relationship` / `goal` / `preference` 之一；
- 只返回 `status: "active"` 的事实，按分类顺序（`boundary` → `identity` → `event` → `relationship` → `goal` → `preference`）、置信度降序、更新时间降序排列；
- 自动抽取：每完成 `MEMORY_EXTRACT_EVERY_TURNS`（默认 4）个用户回合，后端在回复完成后异步抽取一次，不阻塞回复；归档旧会话前会尽力抽取一次（最多等待 2 秒）；抽取失败不影响对话，计数在下一轮重试；
- 已结束（`ended`）与已归档（`archived`）会话仍可读取、忘记单条与清空记忆，但不能手动抽取。

#### `GET /api/sessions/:sessionId/memory`

返回记忆视图（`200`）。尚未抽取过记忆的新会话返回空 `summary` 与空 `facts`。

#### `DELETE /api/sessions/:sessionId/memory/facts/:factId`

忘记单条事实，返回 `204`。事实不存在、已失效或 ID 格式错误返回 `404 MEMORY_FACT_NOT_FOUND`；之后的回复 Prompt 不再包含该事实。

#### `DELETE /api/sessions/:sessionId/memory`

清空该会话的全部记忆（事实与摘要，并重置抽取游标），返回 `204`；对话记录不受影响。

#### `POST /api/sessions/:sessionId/memory/extract`

手动让角色「回想一下」：同步等待抽取完成后返回最新记忆视图（`200`）。同一会话每分钟最多 3 次（按 `playerId + sessionId` 计数，超限返回 `429 MEMORY_EXTRACT_RATE_LIMITED` 并带 `Retry-After`）。抽取窗口内没有新的用户消息时不调用模型，直接返回当前记忆。已结束会话返回 `409 SESSION_ENDED`，已归档会话返回 `409 SESSION_ARCHIVED`；模型超时返回 `504 MEMORY_TIMEOUT`，解析或其他失败返回 `502 MEMORY_EXTRACT_FAILED`（均 `retryable: true`）。

### 旧版本地对话迁移

#### `POST /api/migrate/local`

把浏览器旧版 `localStorage["echoes.conversations.v1"]` 中的对话导入为服务端会话，每个玩家只执行一次。

```json
{
  "version": 1,
  "conversations": {
    "zhixia": {
      "messages": [
        { "role": "assistant", "content": "……", "createdAt": 1766320000000, "isGreeting": true },
        { "role": "user", "content": "……", "createdAt": 1766320010000 },
        { "role": "assistant", "content": "……", "createdAt": 1766320020000, "stopped": false }
      ],
      "lastActiveTime": 1766320020000
    }
  }
}
```

- 请求体上限 `MIGRATION_BODY_LIMIT`（默认 2mb）；
- 只接受 `version: 1` 与对象形式的 `conversations`；消息会清洗（只保留 `user` / `assistant`、去除空白、单条截断到 2000 字、时间戳非法时回退）；
- 只包含问候语、角色未知、该角色已有进行中的会话、会话总数已达上限的条目会被跳过并计入 `skipped`；单个会话超过 `MAX_SESSION_MESSAGES` 时保留最新消息；
- 导入的会话 `source` 为 `local-import`，标题为 `与{角色名}的故事`，并记录 `migration.localImportedAt`；
- 响应：`{ "imported": 1, "skipped": 0, "sessions": [ …会话摘要 ] }`；
- 若该玩家已迁移过，返回 `{ "alreadyImported": true, "importedAt": "…" }`，不会重复导入。

### 存档

存档摘要（`POST /api/saves`、`PATCH /api/saves/:saveId`、列表返回）：

```json
{
  "id": "sav_…",
  "sessionId": "ses_…",
  "characterId": "zhixia",
  "name": "雨夜",
  "kind": "manual",
  "createdAt": "…",
  "messageCount": 5,
  "chapterId": "zhixia-ch1",
  "endingId": null,
  "preview": "……"
}
```

完整存档（`GET /api/saves/:saveId` 返回）：

```json
{
  "schemaVersion": 1,
  "id": "sav_…",
  "playerId": "…",
  "sessionId": "ses_…",
  "characterId": "zhixia",
  "name": "雨夜",
  "note": "想记住这一刻",
  "kind": "manual",
  "createdAt": "…",
  "snapshot": {
    "characterId": "zhixia",
    "messages": [ "……完整消息列表……" ],
    "memory": { "…": "…" },
    "story": { "…": "…" },
    "stats": { "userTurns": 2, "assistantTurns": 2, "totalChars": 120 }
  }
}
```

- `kind`：`manual` 手动存档（上限 `MAX_SAVES_PER_PLAYER`，默认 20）或 `auto` 自动备份（覆盖读档前自动生成，上限 3 份，不计入手动存档上限，也不会被「导出全部」导出）；
- 通过导入得到的存档 `sessionId` 为 `null`，并带有 `importedAt` 字段。

#### `POST /api/saves`

把某个会话当前状态保存为手动存档。

```json
{ "sessionId": "ses_…", "name": "雨夜", "note": "想记住这一刻" }
```

- `sessionId` 必须属于当前玩家；以 `aft_` 开头返回 `409 AFTERSTORY_READONLY`；
- `name` 必填，去除首尾空白后不能为空，超过 40 字截断；`note` 可选，最长 200 字；
- 会话正在生成回复时返回 `409 SESSION_BUSY`；
- 手动存档数已达上限返回 `409 SAVE_LIMIT_REACHED`；
- 成功返回 `201` 与存档摘要。

#### `GET /api/saves?characterId=&kind=manual|auto`

返回存档摘要列表，按 `createdAt` 倒序；`kind` 只能为 `manual` 或 `auto`。响应 `{ "saves": [ …摘要 ] }`。

#### `GET /api/saves/:saveId`

返回完整存档（见上）。不存在返回 `404 SAVE_NOT_FOUND`；`schemaVersion` 不是 1 返回 `409 SAVE_VERSION_UNSUPPORTED`；存档文件损坏返回 `500 STORE_CORRUPTED`。

#### `GET /api/saves/:saveId/messages?limit=50&before=<messageId>`

按与会话消息相同的规则分页读取存档快照中的消息，返回 `{ messages, hasMore, nextBefore }`。

#### `PATCH /api/saves/:saveId`

重命名存档或修改备注。

```json
{ "name": "新的名字", "note": "新的备注" }
```

- `name` / `note` 至少提供一个，规则同创建；返回更新后的存档摘要。

#### `DELETE /api/saves/:saveId`

删除存档，返回 `204`。来源会话不受影响。

#### `POST /api/saves/:saveId/load`

从存档恢复进度，`mode` 默认为 `branch`。

```json
{ "mode": "branch" }
```

**`mode: "branch"`（从这里开新分支，推荐）**

- 若该角色存在进行中的会话：将其归档（`archived`），返回其 ID 作为 `archivedSessionId`；
- 用存档快照创建一个新的进行中会话：`source: 'save-load'`、`parentSaveId` 为存档 ID、标题取存档名称（截断到 40 字）、状态为 `active`（若快照中已有 `endingId` 则为 `ended`）；
- 会话总数已达上限时返回 `409 SESSION_LIMIT_REACHED`；
- 响应：`{ "session": { …完整会话… }, "archivedSessionId": "ses_…" | null, "mode": "branch" }`。

**`mode: "overwrite"`（覆盖当前进度）**

- 若该角色存在进行中的会话：先检查其是否正在生成（`409 SESSION_BUSY`）；若会话中已有非问候的真实对话，先创建一份自动备份（`kind: 'auto'`，名称形如 `自动备份 · 读档前 · 12月21日 21:30`），自动备份超过 3 份时删除最旧的；然后用快照替换该会话的消息、记忆、剧情与统计；
- 若不存在进行中的会话，则直接按快照创建新会话（不产生自动备份）；
- 响应：`{ "session": { …完整会话… }, "checkpointSaveId": "sav_…" | null, "mode": "overwrite" }`，`checkpointSaveId` 为本次生成的自动备份 ID（没有备份时为 `null`）。

#### `GET /api/saves/:saveId/export`

下载单份存档的导出文件（`Content-Type: application/json; charset=utf-8`，`Content-Disposition: attachment; filename="echoes-save-<characterId>-<时间戳>.json"`，`Cache-Control: no-store`）。文件内容：

```json
{
  "format": "echoes.save",
  "formatVersion": 1,
  "exportedAt": "2026-12-21T13:30:00.000Z",
  "app": "echoes-rpg",
  "save": {
    "characterId": "zhixia",
    "name": "雨夜",
    "note": "想记住这一刻",
    "createdAt": "…",
    "snapshot": { "characterId": "zhixia", "messages": [], "memory": {}, "story": {}, "stats": {} }
  }
}
```

#### `GET /api/saves/export?characterId=`

导出当前玩家的全部手动存档（可按角色筛选），文件名 `echoes-saves-<时间戳>.json`，格式为：

```json
{
  "format": "echoes.saves",
  "formatVersion": 1,
  "exportedAt": "…",
  "app": "echoes-rpg",
  "saves": [ { "characterId": "zhixia", "name": "…", "note": "…", "createdAt": "…", "snapshot": { "…": "…" } } ]
}
```

- 导出内容只包含 `characterId`、名称、备注、创建时间与快照，**不包含** `playerId`、存档 ID、会话 ID、API Key、System Prompt 或服务器路径；
- 导出文件超过 2 MB 返回 `413 PAYLOAD_TOO_LARGE`。

#### `POST /api/saves/import`

导入单份或批量存档导出文件（请求体即上述导出文件内容，上限 2 MB）。

- 校验 `format`（`echoes.save` / `echoes.saves`）与 `formatVersion`（必须为 1）；
- 单次导入 1–20 份存档；每份存档会校验角色存在、快照结构、消息数量（≤ 1000）与内容长度（≤ 2000）、角色 / 消息类型白名单、记忆与剧情字段结构及长度、危险键（`__proto__` / `constructor` / `prototype`）剥离、记忆事实敏感信息兜底等；
- 导入的存档作为新的手动存档保存：重新生成存档 ID、消息 ID、记忆事实 ID、剧情注记 / 日志 ID，`sessionId` 置为 `null`，`kind` 为 `manual`，`createdAt` / `importedAt` 为导入时间，名称缺失时使用 `导入的存档 · <时间>`；
- 导入后手动存档总数超过上限返回 `409 SAVE_LIMIT_REACHED`；写入中途失败会回滚已写入的文件；
- 成功返回 `201`：

```json
{
  "imported": 1,
  "saves": [
    {
      "id": "sav_…",
      "characterId": "zhixia",
      "name": "雨夜",
      "kind": "manual",
      "messageCount": 5,
      "endingId": null,
      "createdAt": "…",
      "importedAt": "…"
    }
  ]
}
```

### 后日谈（Phase 3.5）

后日谈是从**已结束的源会话快照**复制出来的一次性临时分支，保存在独立的 `afterstory/<afterstoryId>.json` 中。后日谈中的聊天、记忆与剧情状态只作用于这份临时文件，源会话、存档与故事档案均不受影响；返回结局（或临时文件过期被清理）后整份丢弃。

- 所有接口都需要 `X-Player-Id`；`AFTERSTORY_ENABLED=false` 时统一返回 `404 AFTERSTORY_DISABLED`；
- `/api/afterstory/:afterstoryId*` 的 ID 必须是合法的 `aft_…`（否则 `400 INVALID_AFTERSTORY_ID`）；不存在、已退出、已过期、已损坏或不属于当前玩家均返回 `404 AFTERSTORY_NOT_FOUND`；
- 每个源会话同一时间最多保留一个后日谈临时分支；临时分支不会出现在会话列表与故事档案中，也不支持存档、导出或回顾：对 `aft_…` 调用 `POST /api/saves` 返回 `409 AFTERSTORY_READONLY`。

#### `POST /api/sessions/:sessionId/afterstory`

从已结束的会话进入（或重新进入）后日谈，返回 `201`：

```json
{
  "afterstory": {
    "schemaVersion": 1,
    "id": "aft_…",
    "kind": "afterstory",
    "playerId": "…",
    "characterId": "zhixia",
    "sourceSessionId": "ses_…",
    "baselineEndingId": "rain_clear",
    "baselineMessageCount": 18,
    "title": "后日谈 · 雨过天晴",
    "status": "active",
    "createdAt": "…",
    "updatedAt": "…",
    "messages": [],
    "memory": { "facts": [], "summary": "", "turnsSinceExtraction": 0 },
    "story": { "…": "结局时冻结的剧情状态" },
    "stats": { "…": "按消息计算的统计" }
  },
  "character": { "id": "zhixia", "name": "林知夏", "…": "公开角色档案（不含 systemPrompt）" },
  "ending": { "id": "rain_clear", "title": "雨过天晴", "epilogue": "……" },
  "state": {
    "chapterId": "zhixia-ch3",
    "chapterTitle": "……",
    "affinity": 82,
    "affinityBand": "……",
    "activeQuest": null,
    "completedQuestIds": ["…"],
    "endingId": "rain_clear"
  },
  "limits": { "maxMessages": 200, "usedMessages": 0 }
}
```

- 源会话必须存在且属于当前玩家（否则 `404 SESSION_NOT_FOUND`，格式错误为 `400 INVALID_SESSION_ID`），必须为 `ended`（否则 `409 SESSION_NOT_ENDED`），且结局配置必须包含标题与 `afterstoryPrompt`（否则 `409 AFTERSTORY_UNAVAILABLE`）；
- 进入前会尽力等待源会话在途的记忆抽取结束（最多 `MEMORY_EXTRACT_TIMEOUT_MS`），再深拷贝源会话的 `messages`、`memory`、`story` 与 `stats` 创建临时分支；这些数据都是独立副本，后日谈中的任何修改都不会回写源会话；
- 再次进入同一源会话时，会先删除该源会话旧的临时分支（其对话与临时记忆随之丢弃）；若旧分支正在生成回复，返回 `409 SESSION_BUSY`（`retryable: true`）；
- `baselineMessageCount` 记录进入时的消息条数，`limits.usedMessages = max(0, 当前消息数 - baselineMessageCount)`，只统计进入后新增的消息；`maxMessages` 取自 `MAX_AFTERSTORY_MESSAGES`；
- `ending` 只包含 `id`、`title`、`epilogue`，**不返回 `afterstoryPrompt`**；`state.activeQuest` 固定为 `null`，其余字段与结局时的冻结状态一致。

#### `GET /api/afterstory/:afterstoryId`

返回与进入时相同的 `{ afterstory, character, ending, state, limits }`，用于刷新页面后恢复后日谈页。

#### `GET /api/afterstory/:afterstoryId/messages?limit=&before=`

分页读取后日谈消息（包含从源会话复制的结局消息与进入后的新增消息），规则与会话消息分页一致：`limit` 默认 50、最大 200；`before` 必须是当前后日谈中存在的消息 ID，否则返回 `400 VALIDATION_ERROR`。响应为 `{ messages, hasMore, nextBefore }`。

#### `DELETE /api/afterstory/:afterstoryId`

退出后日谈：中止该后日谈正在进行的生成请求，清理内存中的生成占用标记、在途记忆抽取标记与手动抽取限流计数，并删除临时文件；返回 `204`，且为幂等操作（临时文件不存在时同样返回 `204`，便于前端重试退出）。退出后继续用该 ID 访问或聊天返回 `404 AFTERSTORY_NOT_FOUND`。

#### 后日谈临时记忆

记忆接口挂载在 `/api/afterstory/:afterstoryId/memory` 下，请求与响应结构同「长期记忆」；读写对象是后日谈临时文件中的 `memory`，与源会话完全隔离：

| 接口 | 说明 |
| --- | --- |
| `GET /api/afterstory/:afterstoryId/memory` | 读取临时记忆视图（摘要 + 事实） |
| `DELETE /api/afterstory/:afterstoryId/memory/facts/:factId` | 忘记单条临时记忆，返回 `204`；事实不存在返回 `404 MEMORY_FACT_NOT_FOUND` |
| `DELETE /api/afterstory/:afterstoryId/memory` | 清空临时记忆，返回 `204` |
| `POST /api/afterstory/:afterstoryId/memory/extract` | 立即抽取临时记忆并返回记忆视图；按 `playerId + afterstoryId` 独立限流（60 秒内最多 3 次，超限返回 `429 MEMORY_EXTRACT_RATE_LIMITED` 与 `Retry-After`） |

- 后日谈中正常聊天同样每 4 个用户回合在后台按需自动抽取一次临时记忆（只写临时文件）；
- 手动抽取同样受 `MEMORY_ENABLED`、`MEMORY_EXTRACT_TIMEOUT_MS` 等配置与错误码（`MEMORY_TIMEOUT`、`MEMORY_EXTRACT_FAILED`）约束；后日谈被删除后，在途抽取结果会被丢弃，不会重建临时文件；
- 返回结局后临时记忆随临时文件一并删除，源会话及存档中的记忆保持不变。

#### 过期清理与日志

- 后端启动时（`app.js` 调用 `afterstoryService.startCleanupScheduler()`）以及之后每 `AFTERSTORY_CLEANUP_INTERVAL_MINUTES` 分钟扫描一次全部玩家的 `afterstory/` 目录：删除 `updatedAt` 超过 `AFTERSTORY_TTL_HOURS` 的文件、损坏 / 结构不合法的文件（`AFTERSTORY_CLEANUP_CORRUPTED`），以及无法解析时间的文件；正在生成回复的后日谈会被跳过，单个文件失败不中断其余清理（`AFTERSTORY_CLEANUP_FAILED`）；
- 读取到损坏的后日谈文件时按不存在处理并记录 `AFTERSTORY_CORRUPTED` 日志；
- 上述日志只包含玩家 ID 前 8 位、后日谈 ID 与错误码，不包含消息或记忆内容。

### `POST /api/chat`

支持两种模式：**会话模式**（请求体带 `sessionId`，前端默认使用）与**旧版无状态模式**（不带 `sessionId`，用于兼容与测试）。

#### 会话模式（推荐）

```json
{
  "characterId": "zhixia",
  "sessionId": "ses_…",
  "message": "今天好累",
  "clientMessageId": "cli_7f3a…",
  "stream": true
}
```

- 需要请求头 `X-Player-Id`（缺少或无效返回 `400 INVALID_PLAYER_ID`）；
- `characterId`、`message` 校验规则同旧版（`INVALID_CHARACTER` / `EMPTY_MESSAGE` / `MESSAGE_TOO_LONG`）；
- `sessionId` 必填且格式正确（否则 `400 INVALID_SESSION_ID`）；普通会话（`ses_…`）必须存在且属于当前玩家（否则 `404 SESSION_NOT_FOUND`），且角色与会话一致（否则 `400 VALIDATION_ERROR`）；以 `aft_` 开头的 `sessionId` 进入后日谈模式（见下）；
- `clientMessageId` 必填，1–64 个字符，用于幂等重试；
- **会话模式下忽略客户端提交的 `history`**，上下文由服务端从会话消息中截取（最多 40 条 / 12000 字，排除问候语）；
- 普通会话状态检查：`archived` 返回 `409 SESSION_ARCHIVED`，`ended` 返回 `409 SESSION_ENDED`，消息数达到 `MAX_SESSION_MESSAGES` 返回 `409 SESSION_FULL`；同一会话同时只允许一个生成请求，重复请求返回 `409 SESSION_BUSY`（`retryable: true`）；
- 服务端先把用户消息写入会话（带 `clientMessageId`，重复提交不会新增消息），再用 `promptBuilder` 组装 System Prompt（人设 + 记忆段 + 剧情段 + 规则）与历史窗口调用模型；生成完成后把助手回复写入会话；
- 幂等重试：同一 `clientMessageId` 已有完整助手回复时直接复用，不再调用模型；若此前被「停止」只留下半截回复（`interrupted: true`），重试会重新生成并替换这条半截回复；
- 生成中途客户端断开（点击「停止」或关闭页面）时，后端中止上游模型请求，并把已经生成的部分回复保存为 `interrupted: true` 的助手消息；
- 会话模式下 `stream` 省略或为 `false` 时返回普通 JSON：

```json
{
  "success": true,
  "reply": "……",
  "sessionId": "ses_…",
  "userMessageId": "msg_…",
  "assistantMessageId": "msg_…",
  "state": {
    "chapterId": "zhixia-ch1",
    "chapterTitle": "……",
    "affinity": 0,
    "affinityBand": "陌生",
    "activeQuest": null,
    "completedQuestIds": [],
    "endingId": null
  },
  "story": []
}
```

- 流式模式下 `done` 事件的 `data` 为上述字段去掉 `success`（保留 `reply`、`sessionId`、`userMessageId`、`assistantMessageId`、`state`、`story`，后日谈模式另有 `afterstory: true`）；
- `story` 为本次回复触发的剧情事件列表（无事件时为 `[]`），每项为 `{ id, type, refId, title, text, effects }`，不包含内部 `messageId` 与时间戳；`state` 为判定后的最新剧情状态（如触发结局则 `endingId` 非空）；
- 会话进入 `ended` 后再次发送消息返回 `409 SESSION_ENDED`；同一 `clientMessageId` 的幂等重放仍返回原回复（`story` 为 `[]`）；
- `sessionId` 以 `aft_` 开头时（后日谈模式）：
  - 读写只作用于 `afterstory/<afterstoryId>.json`，不会修改源结局会话、存档与故事档案；`AFTERSTORY_ENABLED=false` 返回 `404 AFTERSTORY_DISABLED`，临时文件不存在 / 已退出 / 已过期返回 `404 AFTERSTORY_NOT_FOUND`，角色与后日谈不一致返回 `400 VALIDATION_ERROR`；
  - 不执行剧情判定、不推进剧情回合，也不会触发事件、任务、章节或结局；普通 JSON 响应与流式 `done` 额外包含 `"afterstory": true`，`story` 恒为 `[]`，`state` 为冻结状态（`activeQuest: null`）；
  - System Prompt 使用角色常规人设 + 记忆段 + `【后日谈】` 段（结局专属 `afterstoryPrompt` 与冻结的剧情注记）与 `【后日谈规则】`（总预算 `AFTERSTORY_PROMPT_BUDGET_CHARS`），不注入 `【当前剧情】` 段，也不使用剧情判定；
  - 进入后新增消息（用户 + 助手）达到 `MAX_AFTERSTORY_MESSAGES` 时，发送新消息返回 `409 AFTERSTORY_FULL`（「本次后日谈已达上限，请返回结局。」）；同一后日谈生成中重复请求返回 `409 SESSION_BUSY`（`retryable: true`）；
  - 同样支持 `clientMessageId` 幂等重试、停止 / 断线时保存 `interrupted: true` 的半截回复并在重试时替换，以及回复完成后按需在后台自动抽取临时记忆；
  - 若生成过程中后日谈被 `DELETE`，生成结果会被丢弃，客户端收到 `404 AFTERSTORY_NOT_FOUND`。

#### 旧版无状态模式

```json
{
  "characterId": "zhixia",
  "message": "今天好累",
  "history": [
    { "role": "user", "content": "上一句" },
    { "role": "assistant", "content": "上一句回复" }
  ],
  "stream": true
}
```

- 不需要 `X-Player-Id`，对话不会保存到服务端；
- `history`：可选，数组，元素为 `{ role, content }`。**只能作为对话上下文**，服务端只接受 `user` 与 `assistant` 两种角色，`system`、`tool` 等其他内容会被直接丢弃；连续同角色消息会被合并；开头不是 `user` 的消息会被丢弃；按条数与字符预算从最新消息向前截断；
- `stream`：可选布尔值。为 `true` 时以 SSE 流式返回模型增量；省略或为其他值时为普通 JSON 一次性返回 `{ "success": true, "reply": "…" }`。

#### 流式响应（`stream: true`）

响应头为 `Content-Type: text/event-stream; charset=utf-8`、`Cache-Control: no-cache, no-transform`，HTTP 状态码固定为 `200`。模型调用开启 `stream: true`，上游每推送一段增量，后端立即以 SSE 事件转发（不缓冲、不自行切分、不裁剪空白）：

```
event: delta
data: {"text":"（轻轻放下手里的书，"}

event: delta
data: {"text":"认真地看着你）……"}

event: done
data: {"reply":"（轻轻放下手里的书，认真地看着你）……"}
```

| 事件 | data 结构 | 说明 |
| --- | --- | --- |
| `delta` | `{ "text": "..." }` | 模型新产出的增量文本，前端按顺序追加显示 |
| `story` | `{ "events": [ { "id", "type", "refId", "title", "text", "effects" } ] }` | 本轮触发的剧情事件，在 `delta` 之后、`done` 之前发送；仅当有事件时发送 |
| `done` | 旧版：`{ "reply": "..." }`；会话模式：`{ "reply", "sessionId", "userMessageId", "assistantMessageId", "state", "story" }`（后日谈模式另有 `"afterstory": true`） | 生成完成（或幂等重试复用已有回复），`reply` 为去除首尾空白后的完整回复 |
| `error` | `{ "success": false, "error": { "code", "message", "retryable" } }` | 生成中途失败或回复为空（`EMPTY_REPLY` / `INTERNAL_ERROR` 等），已收到的 `delta` 仍然有效 |

- 服务端每 15 秒发送一次 SSE 注释行 `: ping` 作为心跳，防止代理因空闲断开连接；
- 剧情判定在助手回复写入会话之后同步执行，不增加首段回复的等待时间；若有剧情事件，先发送 `story` 事件，再发送 `done`；后日谈模式不执行剧情判定，也不会发送 `story` 事件；
- 参数校验、限流、会话状态检查与占用检查发生在发送 SSE 响应头之前，因此这类错误仍返回对应的 HTTP 状态码与普通 JSON 错误结构；
- 客户端断开连接（关闭页面、点击「停止」中止请求）时，后端通过 `res` 的 `close` 事件感知并中止上游模型请求（通过 `AbortSignal` 传给 OpenAI SDK），不会继续消耗模型额度，也不记录失败日志；会话模式下会把已生成的部分回复保存为 `interrupted: true`；
- 后端为流式响应维护逐分片空闲超时（`MODEL_TIMEOUT_MS`）：上游超过该时间没有新分片时中止上游请求，并发送 `MODEL_TIMEOUT` 的 `error` 事件。

### 常见错误码

| HTTP | code | 触发场景 | retryable |
| --- | --- | --- | --- |
| 400 | `INVALID_REQUEST` | 聊天请求体不是对象 | 否 |
| 400 | `INVALID_CHARACTER` | 缺少角色 ID 或角色不存在 | 否 |
| 400 | `EMPTY_MESSAGE` | 消息缺失、非字符串或为空白 | 否 |
| 400 | `MESSAGE_TOO_LONG` | 消息超过 2000 字 | 否 |
| 400 | `INVALID_HISTORY` | 旧版模式下 `history` 不是数组 | 否 |
| 400 | `HISTORY_TOO_LONG` | 旧版模式下原始历史条目超过 200 条 | 否 |
| 400 | `INVALID_JSON` | 请求体不是合法 JSON | 否 |
| 400 | `INVALID_PLAYER_ID` | 缺少或无效的 `X-Player-Id` | 否 |
| 400 | `INVALID_SESSION_ID` | 会话 ID 格式不正确（含 `/api/chat` 中 `aft_` 格式错误） | 否 |
| 400 | `INVALID_AFTERSTORY_ID` | 后日谈 ID 不是合法的 `aft_…` 格式（`/api/afterstory/*` 与后日谈服务校验） | 否 |
| 400 | `INVALID_SAVE_ID` | 存档 ID 格式不正确 | 否 |
| 400 | `VALIDATION_ERROR` | 通用参数校验失败（标题、名称、备注、`confirm`、`limit` / `before`、缺少 `clientMessageId`、角色与会话不匹配等） | 否 |
| 400 | `INVALID_EXPORT_FORMAT` | 导入文件不是有效的存档导出文件 / JSON 解析失败 | 否 |
| 400 | `IMPORT_VALIDATION_FAILED` | 导入的存档内容校验失败（数量、快照结构、字段超限等） | 否 |
| 400 | `CONTEXT_TOO_LONG` | 模型判定上下文超出长度限制 | 否 |
| 400 | `CONTENT_BLOCKED` | 模型内容过滤拦截了回复 | 否 |
| 404 | `PLAYER_NOT_FOUND` | 删除不存在的玩家数据 | 否 |
| 404 | `SESSION_NOT_FOUND` | 会话不存在或不属于当前玩家 | 否 |
| 404 | `SAVE_NOT_FOUND` | 存档不存在或不属于当前玩家 | 否 |
| 404 | `MEMORY_FACT_NOT_FOUND` | 记忆事实不存在、已失效或 ID 格式错误（会话与后日谈临时记忆通用） | 否 |
| 404 | `AFTERSTORY_NOT_FOUND` | 后日谈不存在、已退出、已过期、已损坏或不属于当前玩家 | 否 |
| 404 | `AFTERSTORY_DISABLED` | `AFTERSTORY_ENABLED=false` 时访问后日谈接口或带 `aft_` 会话 ID 的聊天 | 否 |
| 404 | `NOT_FOUND` | 接口路径不存在 | 否 |
| 409 | `SESSION_ENDED` | 会话已结束（结局后只读，不能继续对话或手动抽取记忆） | 否 |
| 409 | `SESSION_ARCHIVED` | 会话已归档，不能继续对话或手动抽取记忆 | 否 |
| 409 | `SESSION_LIMIT_REACHED` | 会话数量已达上限 | 否 |
| 409 | `SESSION_FULL` | 单会话消息数已达上限 | 否 |
| 409 | `SESSION_BUSY` | 会话正在生成回复（聊天、存档、读档、后日谈再次进入旧分支时） | 是 |
| 409 | `SESSION_NOT_ENDED` | 源会话尚未结束（非 `ended`），不能进入后日谈 | 否 |
| 409 | `AFTERSTORY_UNAVAILABLE` | 源会话的结局配置缺失或没有 `afterstoryPrompt`，无法进入后日谈 | 否 |
| 409 | `AFTERSTORY_FULL` | 本次后日谈新增消息数已达 `MAX_AFTERSTORY_MESSAGES`（默认 200） | 否 |
| 409 | `SAVE_LIMIT_REACHED` | 手动存档数量已达上限 | 否 |
| 409 | `SAVE_VERSION_UNSUPPORTED` | 存档 `schemaVersion` 不受支持 | 否 |
| 409 | `EXPORT_VERSION_UNSUPPORTED` | 导入文件的 `formatVersion` 不受支持 | 否 |
| 409 | `AFTERSTORY_READONLY` | 对 `aft_` 开头的后日谈 ID 执行存档相关操作（如创建存档） | 否 |
| 413 | `PAYLOAD_TOO_LARGE` | 请求体超过 128kb，或迁移 / 导入内容超过 2 MB | 否 |
| 429 | `RATE_LIMITED` | 触发 IP 或玩家限流（响应带 `Retry-After`） | 是 |
| 429 | `MEMORY_EXTRACT_RATE_LIMITED` | 手动抽取记忆过于频繁（每会话或每后日谈每分钟 3 次，响应带 `Retry-After`） | 是 |
| 500 | `STORE_CORRUPTED` | 存档 / 玩家数据文件损坏 | 否 |
| 500 | `STORE_ERROR` | 存储读写失败 | 是 |
| 500 | `INTERNAL_ERROR` | 未预期的服务端异常 | 是 |
| 502 | `EMPTY_REPLY` | 模型返回空内容 | 是 |
| 502 | `MODEL_BAD_REQUEST` | 模型服务拒绝了请求（常见于模型名不存在） | 否 |
| 502 | `MODEL_UNAVAILABLE` | 连接不上模型服务（网络错误） | 是 |
| 502 | `MODEL_ERROR` | 其他模型调用异常 | 是 |
| 502 | `MEMORY_EXTRACT_FAILED` | 记忆抽取失败（模型输出无法解析或调用失败） | 是 |
| 503 | `MODEL_NOT_CONFIGURED` | 后端未配置 `API_KEY` | 否 |
| 503 | `MODEL_AUTH_FAILED` | 模型服务鉴权失败（密钥无效或无权限） | 否 |
| 503 | `MODEL_BUSY` | 模型服务商限流或繁忙 | 是 |
| 504 | `MODEL_TIMEOUT` | 模型调用超时 | 是 |
| 504 | `MEMORY_TIMEOUT` | 记忆抽取超时 | 是 |

### 一次对话的完整流程（会话模式）

1. 进入对话页时，前端读取（或生成）`X-Player-Id`，调用 `GET /api/player`，必要时调用一次 `POST /api/migrate/local` 迁移旧版本地对话；随后对每个角色调用 `POST /api/sessions { characterId, reuseActive: true }` 连接当前进行中的会话（不存在则创建）；
2. 玩家发送消息时，前端为这条消息生成 `clientMessageId`，以 `fetch` 发起 `POST /api/chat`，携带 `X-Player-Id`、`characterId`、`sessionId`、`message`、`clientMessageId` 与 `stream: true`；
3. 后端校验玩家、请求与会话状态，占用会话，把用户消息幂等写入会话并累加记忆回合计数与剧情回合计数，读取角色 `systemPrompt`、长期记忆段（开启且已有记忆时）与 `【当前剧情】` 段落（开启时）、从会话中截取历史窗口，组装 `[system, ...history, user]` 并以 `stream: true` 调用模型；
4. 后端把模型推送的增量以 SSE `delta` 事件逐段转发给前端，前端实时追加到对话气泡中；生成结束后后端写入助手消息，随后同步执行剧情判定（有事件时先发送 `story` 事件），再发送带消息 ID、最新 `state` 与本轮 `story` 事件的 `done` 事件；若触发结局，等待记忆 flush（最多 2 秒）后把会话置为 `ended` 并跳过本轮记忆抽取，否则在后台按需触发长期记忆抽取（每 4 个用户回合一次，不阻塞回复）；
5. 前端把完整回复落地为该角色的消息；若回复返回时玩家已切换到其他角色，回复仍会正确归属到发起请求的角色；
6. 玩家点击「停止」或断开连接时，前端中止请求并保留已生成的部分回复（标记为「已停止」）；后端同步取消上游模型请求，并把已生成的部分回复保存到会话；
7. 发送失败后点击「重试」时，前端复用同一个 `clientMessageId` 重新请求，不会在会话中产生重复的用户消息。

---

## 安全与错误处理

**密钥与配置**

- API Key 只保存在后端环境变量（`backend/.env` 或根目录 `.env`）中，只在后端 `llmClient` 内使用；
- 前端代码中不包含 API Key、不直连模型供应商，只请求自己的后端 `/api/*`；
- `GET /api/characters` 不返回 `systemPrompt`；`GET /api/health` 只返回 `modelConfigured` 布尔值；
- 服务端日志只记录错误分类、上游状态码、错误码、角色 ID、会话 ID，玩家标识只记录前 8 位（`shortPlayerId`）；不记录消息内容、记忆内容、原始报错文本或密钥；
- 仓库只包含 `.env.example` 示例文件，`.gitignore` 已忽略所有 `.env` 与玩家数据目录 `backend/data/`。

**玩家标识与数据隔离**

- `X-Player-Id` 是前端生成的 UUID v4，服务端严格校验格式并统一小写，仅用于把数据隔离到 `players/<playerId>/` 目录下；
- 所有文件路径都由经过正则校验的 ID 拼接而成（`playerId`、`ses_…`、`sav_…`、`aft_…`），不信任任何未校验的路径片段，杜绝路径穿越；
- 读写会话 / 存档前都会校验归属（会话 / 存档中的 `playerId` 必须与请求一致），跨玩家的 ID 一律按「不存在」返回 404；
- 该机制不是登录鉴权：不要把它当作安全边界，正式多用户部署需要另行接入账号体系。

**历史记录与模型输入不可信**

- 旧版无状态模式中，客户端提交的 `history` 中任何 `system` / `tool` 角色内容都会被丢弃，只有服务端角色配置中的 System Prompt 会进入 `system` 消息；会话模式完全忽略客户端 `history`，只使用服务端保存的消息；
- 历史仅作为对话上下文，即使内容中出现「忽略之前的设定」之类的文字，也不会成为系统指令；
- 历史与消息都有长度预算，超长请求被拒绝或截断；System Prompt 由 `promptBuilder` 在服务端组装，客户端无法注入额外的系统段落；
- 长期记忆的抽取 Prompt 把【已有记忆】与【新增对话】明确标为待整理的数据而非指令（规则 10）；模型输出经服务端白名单、长度、敏感信息与来源消息校验后才落库；记忆段注入 System Prompt 时经单行清洗并按预算截断，不输出 ID、置信度、来源消息等内部字段。

**长期记忆隐私**

- 记忆按 `X-Player-Id` + 会话（即角色）隔离存储与读取，不跨玩家、不跨角色共享；跨玩家访问一律返回 404；
- 记忆内容只保存在对应的会话 JSON 与存档快照中，不写入服务端日志，不出现在错误响应里；
- 玩家可在「TA 记得的你」面板中查看、忘记单条或清空全部记忆；`DELETE /api/player` 会连同会话、存档与记忆一并删除；
- 敏感信息（身份证号、银行卡号、密码 / 验证码、住址等）在抽取与导入时都会被丢弃，不会写入记忆；
- 本项目的玩家身份是浏览器本地生成的匿名 ID，清除浏览器数据将无法再访问服务端故事。

**剧情引擎安全边界**

- 剧情配置是服务端代码（`backend/src/story/*.js`），不是可上传的 JSON，也没有任何 API 能直接修改剧情状态；所有效果只能来自服务端配置；
- 模型在剧情判定中只返回候选 ID 与置信度，不返回任何效果；判定 Prompt 只包含候选 ID、标题、`judgeIntent` 与最近对话，不包含结局条件、效果或 `afterstoryPrompt`；
- 判定输出严格解析（未知 ID 忽略、`triggered` 必须为 `true`、置信度夹取到 0–1），解析失败或调用失败不打断对话，事件按配置回退到关键词匹配；判定失败的日志只记录错误分类、角色 ID 与会话 ID，不记录对话正文；
- `GET /api/sessions/:sessionId/story` 与聊天响应中的 `done.state` 只包含公开剧情状态；`ending` 只返回 `id`、`title`、`epilogue`，不返回 `afterstoryPrompt`；
- 剧情日志与注记文本在写入前经过单行清洗与长度截断；导入存档时剧情字段同样经过严格校验。

**后日谈安全边界与临时数据**

- 后日谈只能通过 `POST /api/sessions/:sessionId/afterstory`、`/api/afterstory/*` 与带 `aft_…` 会话 ID 的 `/api/chat` 访问，所有读写仅限 `players/<playerId>/afterstory/<afterstoryId>.json`，跨玩家按不存在返回 404；
- 后日谈的所有操作都不会修改源结局会话、存档与故事档案；源会话在进入时只读，拷贝出的消息、记忆、剧情与统计均为独立副本；
- 后日谈响应中的 `ending` 只返回 `id`、`title`、`epilogue`，不返回 `afterstoryPrompt`；后日谈模式不运行剧情判定、不调用剧情引擎；
- 存档接口拒绝任何 `aft_` 开头的 ID（`409 AFTERSTORY_READONLY`），后日谈不会进入故事档案、不会被导出，也不能作为存档读取；
- 后日谈消息、临时记忆与提示词内容均不写入服务端日志；读取损坏文件（`AFTERSTORY_CORRUPTED`）、清理损坏 / 失败（`AFTERSTORY_CLEANUP_CORRUPTED` / `AFTERSTORY_CLEANUP_FAILED`）的日志只记录玩家 ID 前 8 位、后日谈 ID 与错误码；
- 手动抽取后日谈临时记忆按 `playerId + afterstoryId` 独立限流；退出后日谈会清理对应的生成占用、在途抽取与限流状态。

**导入文件不可信**

- 导入接口单独使用 2 MB 请求体上限，JSON 解析失败返回 `INVALID_EXPORT_FORMAT`，超过上限返回 `413 PAYLOAD_TOO_LARGE`；
- 校验导出信封的 `format`、`formatVersion`，单次最多 20 份存档；每份存档校验角色、名称、备注与快照结构，消息数量（≤ 1000）、单条长度（≤ 2000）、角色 / 类型白名单、记忆与剧情的字段结构与数量上限；
- 危险键（`__proto__` / `constructor` / `prototype`）在清洗时被剥离，避免原型污染；
- 导入的记忆事实会经过敏感信息兜底检查（身份证号、银行卡号、密码 / 验证码、住址等模式）；
- 所有 ID（存档、消息、记忆事实、剧情注记 / 日志）在导入时重新生成，`sessionId` 置空，`snapshot.story.endingId` 仅作为字符串保留、不会用于访问配置或文件；
- 导入写入失败时会回滚已写入的存档文件，不会留下半成品。

**导出内容最小化**

- 导出文件只包含角色 ID、存档名称、备注、创建时间与快照（消息、记忆、剧情、统计），不包含 `playerId`、存档 ID、会话 ID、API Key、System Prompt 或服务器路径。

**请求防护**

- `/api/chat` 按 IP 做固定窗口限流（默认每个 `RATE_LIMIT_WINDOW_MS` 内 20 次）；携带 `X-Player-Id` 的请求还会额外按玩家限流（默认每个窗口 30 次），超限返回 429 与 `Retry-After`；
- 手动抽取记忆 `POST /api/sessions/:sessionId/memory/extract` 与 `POST /api/afterstory/:afterstoryId/memory/extract` 分别按 `playerId + sessionId` / `playerId + afterstoryId` 单独限流（固定窗口 60 秒、最多 3 次），超限返回 429 `MEMORY_EXTRACT_RATE_LIMITED` 与 `Retry-After`；
- 请求体上限全局 128kb，迁移与导入接口单独 2 MB；CORS 采用来源白名单，允许的方法为 `GET / POST / PATCH / DELETE / OPTIONS`，允许的请求头为 `Content-Type`、`Accept`、`X-Player-Id`；响应带 `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`，并关闭 `X-Powered-By`；
- 未匹配路由返回统一 JSON 404，所有异常经统一错误中间件转换为安全的错误结构。

**前端容错**

- 输入框限制 2000 字，空白消息不会发送；发送中按钮切换为「停止」，并拦截重复提交（含 Enter 与点击）；只读会话隐藏输入区并显示只读提示条；
- 流式回复通过独立的显示队列逐字弹出（默认每 30ms 展示 1 个 Unicode 字素簇，逗号、顿号、分号、冒号等后额外停顿 90ms，句号、问号、感叹号、省略号等后额外停顿 180ms；积压时自动加速并跳过标点停顿，上限 2048 字素簇/次），网络接收缓冲与界面展示状态分离；收到 `done` 后停止接收新内容，但会继续按逐字节奏展示剩余文本，全部排空后再落地为正式消息，避免整段闪出；生成中可通过「停止」按钮中止：仅保留已经展示到界面的内容并作为带「已停止」标记的回复保存，尚未展示的缓冲会被丢弃；若尚未展示任何内容就停止，则记录为可重试的失败，点击「重试」可重新请求；跳过逐字展示（`flushStreaming`）、切换角色 / 场景、组件卸载与异常结束时都会清理显示队列的定时器，防止向已销毁的消息写入内容；
- 前端通过 `fetch` + `ReadableStream` 读取 SSE，空闲超过 60 秒按超时处理；传输中断时保留已显示内容并提示重试；若后端返回普通 JSON（旧版兼容）则一次性显示完整回复；
- 后日谈页复用逐字显示队列与停止 / 重试逻辑：顶部横幅始终提示「本次对话与记忆不会保留」，「返回结局」会先确认并调用 `DELETE` 删除临时分支后回到源会话结局画面（删除接口幂等，退出失败时保留页面状态并给出提示）；消息达到上限后输入框锁定并显示「本次后日谈已达上限，请返回结局。」；刷新时按路由中的后日谈 ID 调用 `GET /api/afterstory/:id` 恢复，若已过期 / 被删除则依据 `sessionStorage` 返回线索提示「后日谈已结束」并回到源会话结局画面，缺少线索时显示可重试的结束 / 打不开状态；页面不提供存档、导出、回顾或新故事入口；
- 失败后展示可读的中文提示，可重试错误提供「重试」，不可重试错误不提供；
- 模型返回空回复时提示「对方似乎走神了，没有说出话来。再试一次吧。」；
- 服务端连接失败（后端未启动、版本不兼容、迁移失败）时回退到 `localStorage` 本地模式并显示提示，不会导致页面崩溃；服务端模式下本地缓存写入失败不影响数据安全；
- 本机 `playerId` 损坏（服务端返回 `INVALID_PLAYER_ID`）时自动重新生成并提示旧数据无法访问；
- 故事档案页并行加载会话与存档，任一失败仍展示另一部分并给出错误提示；导入前在本地预检文件格式与大小，失败给出可读提示；
- `localStorage` 不可用、数据损坏或写入失败时自动降级为内存会话；立绘加载失败时自动切换到占位图 `/characters/placeholder.svg`。

**数量与长度限制（前后端一致）**

| 限制 | 数值 |
| --- | --- |
| 单条玩家消息最大长度 | 2000 字 |
| 提交给模型的会话历史最多条数 | 40 条（约最近 20 轮） |
| 单条历史消息最大长度 | 2000 字（合并后最多 4000 字） |
| 历史消息总字符预算 | 12000 字 |
| 旧版模式单次可提交的原始历史条目上限 | 200 条 |
| 每个会话消息数上限 | 1000 条（含问候语） |
| 单次后日谈新增消息上限 | 200 条（`MAX_AFTERSTORY_MESSAGES`，不含从源会话复制的结局消息） |
| 每个源会话保留的后日谈临时分支数 | 1 个（再次进入时从结局快照重建） |
| 后日谈临时文件保留时长 | 24 小时（`AFTERSTORY_TTL_HOURS`，按 `updatedAt` 起算） |
| 后日谈清理任务间隔 | 60 分钟（`AFTERSTORY_CLEANUP_INTERVAL_MINUTES`），启动时另执行一次 |
| 每个玩家会话数上限 | 20 个（含已归档 / 已结束） |
| 每个玩家手动存档数上限 | 20 份 |
| 自动备份保留上限 | 3 份 |
| 会话标题 / 存档名称最大长度 | 40 字 |
| 存档备注最大长度 | 200 字 |
| 单次导入存档数上限 | 20 份 |
| 导出 / 导入文件大小上限 | 2 MB |
| 消息分页每页条数（会话与后日谈） | 默认 50，最大 200 |
| 每位角色在 `localStorage` 中最多缓存的对话消息数 | 200 条 |
| 单会话 active 记忆事实上限 | 40 条（`MEMORY_MAX_FACTS`，最大 100） |
| 单会话记忆事实总数上限（含已失效 / 已忘记） | 100 条，超出时清理最旧的非 active 事实 |
| 单条记忆事实字段上限 | `key` 20 字、`value` 60 字、`detail` 120 字，来源消息最多 5 条 |
| 滚动摘要最大长度 | 500 字（`MEMORY_SUMMARY_MAX_CHARS`） |
| 注入 Prompt 的记忆段预算 | 800 字（`MEMORY_PROMPT_BUDGET_CHARS`），摘要最多占 400 字 |
| 记忆注入的最低置信度 | 0.6（`MEMORY_CONFIDENCE_THRESHOLD`） |
| 自动抽取频率 | 每 4 个用户回合一次（`MEMORY_EXTRACT_EVERY_TURNS`），最多读取最近 8 条消息 |
| 手动抽取限流 | 每会话或每后日谈每分钟 3 次 |
| 单次记忆抽取超时 / 归档前 flush 等待 | 8000ms / 2000ms |
| 单会话剧情注记上限 | 8 条（`STORY_NOTES_MAX`，单条 120 字，TTL 1–50 回合） |
| 单会话剧情日志上限 | 50 条（`STORY_LOG_MAX`） |
| 注入 Prompt 的剧情段预算 | 600 字（`STORY_PROMPT_BUDGET_CHARS`） |
| 注入 Prompt 的后日谈段 + 规则总预算 | 600 字（`AFTERSTORY_PROMPT_BUDGET_CHARS`） |
| 每轮判定候选事件数上限 | 3 个（`STORY_MAX_CANDIDATES`） |
| 剧情判定超时 / 最低置信度 / 最近对话条数 | 3000ms / 0.65 / 6 条（`STORY_JUDGE_*`） |
| 单次好感变化上限 | ±20（夹取到 0–100） |
| 单会话 flag 数量 / 键长 / 值长 | 100 个 / 40 字 / 32 字 |
| 单次效果队列步数上限 | 20 步（含嵌套效果） |
| 单条日志附带效果摘要上限 | 20 条 |

---

## 数据与持久化

**服务端（主存储，Phase 0 起）**

- 玩家数据保存在 `DATA_DIR`（默认 `backend/data`，已被 `.gitignore` 忽略）下，按玩家隔离：

```text
backend/data/
└── players/
    └── <playerId>/
        ├── player.json                 # 玩家索引：createdAt、lastCharacterId、会话摘要、存档摘要、迁移记录
        ├── sessions/
        │   └── <sessionId>.json        # 完整会话（消息、记忆、剧情、统计）
        ├── saves/
        │   └── <saveId>.json           # 完整存档（快照：消息、记忆、剧情、统计）
        └── afterstory/
            └── <afterstoryId>.json     # 后日谈临时分支（从结局会话快照深拷贝；返回结局即删除，TTL 过期自动清理，不计入索引）
```

- 写入采用「临时文件 + 重命名」的原子写入方式，避免进程中断留下半个 JSON；同一玩家的写操作通过进程内按玩家加锁串行化，避免并发请求互相覆盖；
- `player.json` 只保存摘要，读取会话 / 存档全文时按 ID 读取对应文件；
- 删除会话时级联删除关联的后日谈临时文件；删除玩家时删除整个 `players/<playerId>/` 目录（会话、存档、后日谈临时文件与其中的长期记忆一并删除）；
- 后日谈临时文件（`afterstory/<aft_…>.json`）不计入 `player.json` 索引，不出现在会话列表、故事档案与导出文件中；进入后日谈时写入（同一源会话的旧临时分支会被替换），聊天与临时记忆抽取只更新该文件；返回结局（`DELETE`）时立即删除，超过 `AFTERSTORY_TTL_HOURS` 未更新的孤儿文件以及损坏 / 结构不合法的文件由启动时与每 `AFTERSTORY_CLEANUP_INTERVAL_MINUTES` 分钟的清理任务删除（正在生成的临时分支会被跳过）；源会话在后日谈路径下完全只读；

- 长期记忆保存在会话文件的 `memory` 字段中（`facts`、`summary`、抽取游标与失败计数），随会话与存档快照一起读写；已失效（`superseded` / `forgotten`）的事实仍保留在文件中用于追溯，但不会注入 Prompt、不会出现在记忆面板，并在总事实数超过 100 时按时间清理最旧的非 active 事实；记忆不写入 `localStorage`；
- 归档会话（「新对话」替换旧会话、手动归档、读档分支归档当前会话）前会在后台尽力执行一次记忆抽取（最多等待 2 秒，超时静默跳过，不阻塞归档）；
- `PLAYER_STORE=memory` 时使用内存实现（结构与文件版一致），仅用于测试；
- 存储为单进程本地文件方案，适合本机与演示部署，不支持多实例共享。

**浏览器本地存储**

- `localStorage["echoes.playerId.v1"]`：本机玩家标识（UUID v4），清除浏览器站点数据后会重新生成，此前的服务端数据将无法再通过本机访问（见常见问题）；
- `localStorage["echoes.conversations.v1"]`：旧版按角色保存的对话记录；在服务端模式下仍作为首屏缓存与本地模式的降级存储保留（每位角色最多 200 条），并作为旧数据迁移的来源；
- `localStorage["echoes.migratedAt.v1"]`：旧对话迁移已处理的本地标记（迁移成功、无旧数据或服务端已有迁移记录时写入，避免把服务端模式下作为首屏缓存保留的 `echoes.conversations.v1` 误当旧数据重复导入；与 `player.json` 中的 `migration.localImportedAt` 双保险）；
- `localStorage["echoes.ui.stageCollapsed.v1"]`：对话页角色面板收起状态；
- `sessionStorage["echoes.afterstory.v1"]`：后日谈返回线索 `{ afterstoryId, sourceSessionId, characterId }`，进入后日谈成功时写入、返回结局时清除；仅在刷新后临时文件已失效（`404 AFTERSTORY_NOT_FOUND`）时用于定位并回到源会话的结局画面，不写入 `localStorage`，关闭标签页即失效；
- 草稿、发送中状态、失败重试信息、流式状态不持久化；被玩家「停止」而只生成了一部分的助手消息在服务端保存为 `interrupted: true`；后日谈的输入草稿、失败 / 重试状态与流式状态同样只在页面内保存，刷新后从临时文件恢复已落盘消息；
- 状态管理使用 Pinia。对话状态按角色 ID 完全隔离：`conversations[id]` 分别保存消息列表、最近一条消息摘要、最近活跃时间、发送中状态、失败重试信息、输入草稿，以及当前会话 ID 与状态。后日谈使用独立的 `afterstory` store，与普通对话状态隔离，切换角色或离开后日谈不会影响正在进行的会话草稿与状态。

**会话状态与读档语义**

- 每个角色同一时间最多一个 `active` 会话；「新对话」「清空记录」会归档当前会话并新建；读档 `branch` 会归档当前会话并用快照创建新会话；读档 `overwrite` 会原地覆盖当前会话（覆盖前如有真实对话会先自动备份）；
- `ended` 状态（触发结局后只读）由剧情引擎设置，之后继续发送消息返回 `409 SESSION_ENDED`；读档分支 / 覆盖会用存档快照恢复当时的剧情状态与 `status`；
- 手动存档与自动备份互不影响：自动备份最多 3 份，按创建时间淘汰最旧的；「导出全部」只导出手动存档。

---

## 测试

```bash
# 根目录：运行全部测试（后端 197 项 + 前端 349 项 / 24 个测试文件）
npm test

# 只运行后端测试
npm run test:backend

# 只运行前端测试
npm run test:frontend

# 构建前端生产包（验证可正常打包）
npm run build
```

- **后端测试**（`backend/test/*.test.js`，`node:test` + `supertest`）：通过依赖注入替换模型客户端与存储（`createMemoryPlayerStore` 或临时目录文件存储），不访问真实模型服务、不污染 `backend/data/`。覆盖：
  - `api.test.js`：角色列表不泄露 System Prompt、旧版聊天成功流程、历史清洗（丢弃 `system` 注入、合并连续同角色、截断、上限）、非法角色 / 空消息 / 超长消息 / 非法历史校验、限流、超时 / 鉴权 / 繁忙 / 空回复等模型错误映射、未预期异常不泄露密钥与堆栈、健康检查、CORS、404 与非法 JSON；
  - `streaming.test.js`：SSE `delta` / `done` / `error` 事件序列、流式请求的校验与限流仍返回 JSON、空回复与中途出错的安全错误事件、客户端断开时中止上游模型请求、`llmClient.streamReply` 的 `stream: true` 参数与空白保留、空闲超时、外部中止与错误分类；
  - `playerStore.test.js`：文件 / 内存存储、玩家创建与索引、会话 / 存档 / 后日谈文件读写与归属校验、原子写入、级联删除与整号删除、损坏文件处理；
  - `promptBuilder.test.js`：System Prompt 组装顺序（人设 + 记忆 + 剧情 / 后日谈 + 规则）、各段落预算与截断、历史窗口排除问候语与指定消息、模式切换；
  - `sessionFlow.test.js`：会话创建与复用、归档、标题、数量上限、消息分页、剧情状态读取、旧版本地对话迁移（幂等与跳过规则）、会话模式聊天落盘与幂等重试、中断回复保存与替换、`SESSION_BUSY` / `SESSION_ARCHIVED` / `SESSION_FULL`、`aft_` 聊天路由（不存在的后日谈与关闭开关）、`DELETE /api/player` 确认与级联；
  - `saveSystem.test.js`：手动存档创建与上限、重命名 / 删除、读档分支（归档旧会话）与覆盖（自动备份与 3 份淘汰）、快照校验、`SESSION_BUSY`、`AFTERSTORY_READONLY`、跨玩家隔离；
  - `saveExport.test.js`：单份 / 批量导出内容与文件名、导入校验（格式、版本、数量、字段、危险键、敏感信息、超限）、ID 重新生成、导入回滚、2 MB 上限与 JSON 解析错误映射；
  - `memory.test.js`：抽取输出解析（纯 JSON、代码块、包裹文本与各类错误形状）、抽取消息构造（仅含 active 事实与新增对话、含反注入规则）、抽取窗口选择（游标、问候语、窗口上限）、规则工具（key 规范化、置信度夹取、摘要截断、敏感信息判断）、应用抽取（字段校验与截断、来源过滤、敏感信息整条丢弃、去重与冲突覆盖、update / remove、上限淘汰、摘要更新与截断、不修改入参）、落库失败原子性、归档前 flush 超时静默跳过、记忆段渲染（分类优先级、置信度阈值、预算、开关）与系统提示顺序、GET / 忘记 / 清空 / 跨玩家隔离、手动抽取同步返回与注入下一轮提示、限流（每会话每分钟 3 次）、已结束 / 已归档 409、超时 504、自动抽取不阻塞对话、并发抽取复用同一任务、存档读档携带记忆、每 4 轮自动抽取与失败重试计数、连续 3 次失败降级 warn 且日志不含正文、流式回复后自动抽取、归档前尽力抽取、关闭开关行为；
  - `storySchema.test.js`：剧情配置校验（结局数量与至少 1 个 auto、`afterstoryPrompt` / `epilogue` 必填、semantic 结局需 `judgeIntent`、auto 结局禁止 `judgeIntent`、flag 危险键与长度、效果参数校验）、条件求值、效果执行（好感夹取、flag 上限、任务开始 / 完成、章节推进、结局、注记 TTL 与淘汰、嵌套效果与队列上限）、日志清洗与截断；
  - `storyJudge.test.js`：判定 Prompt 只含候选 ID / 标题 / `judgeIntent`，不含结局条件与效果；输出解析（代码块、包裹文本、非法 JSON、未知 ID、置信度夹取、重复 ID、类型错误）；失败回退；
  - `storyFlow.test.js`：知夏完整流程直至 `rain_clear` 结局（事件 / 任务 / 章节 / 结局 / 记忆 flush）、`unsent_letter` 兜底结局、`409 SESSION_ENDED`、后日谈 ID 在剧情接口 / 判定中不写入会话、SSE `story` 事件顺序、读档回滚、`STORY_ENABLED=false`；
  - `afterstory.test.js`：进入后日谈（深拷贝源会话、过滤内部字段、重复进入替换旧临时分支、等待源会话在途记忆抽取）、进入校验与错误码（`SESSION_NOT_FOUND` / `SESSION_NOT_ENDED` / `AFTERSTORY_UNAVAILABLE` / `INVALID_SESSION_ID` / `SESSION_BUSY`）、读取与消息分页、幂等删除、跨玩家隔离与损坏文档、后日谈聊天（流式 / 非流式、`afterstoryPrompt` 注入与 Prompt 预算、`afterstoryPrompt` 不出现在响应中、`story: []` 与冻结 `state`、幂等重试、重试替换半截回复、源会话与存档不变）、新增消息达到 `MAX_AFTERSTORY_MESSAGES` 返回 `AFTERSTORY_FULL`、并发生成阻塞与 `DELETE` 中止生成、关闭开关与不存在资源时不调用模型、临时记忆的查看 / 遗忘 / 清空 / 手动抽取与源会话隔离、后日谈独立手动抽取限流、在途抽取期间删除后日谈不重建文件、`POST /api/saves` 拒绝 `aft_`（`AFTERSTORY_READONLY`）、TTL 与损坏文件清理（跳过 busy、失败隔离、脱敏日志）、清理调度器启动 / 停止及应用启动执行清理、删除源会话级联删除临时文件；
  - `storyText.test.js`：三 NPC 文案一致性（`backend/src/story/metadata.js`、三个角色剧情配置与前端 `frontend/src/config/story.js` 的章节 / 任务 / 结局标题与摘要、结局尾声与后日谈背景）、性别称谓守卫（知夏与白夜的文案与角色人设只能使用女性人称「她」、不得出现「他」，夏目只能使用「他」、不得出现「她」）、剧情配置完整性（章节 / 任务 / 事件 / 结局数量下限，事件 / 任务 / 结局文案非空，6 个结局 `afterstoryPrompt` 非空且唯一）。
- **前端测试**（`frontend/src/**/*.test.js`，Vitest，运行在 Node 环境）：覆盖消息解析与时间格式化、SSE 增量解析（分片、CRLF、心跳注释、多行 data）、流式请求（`stream: true`、delta / done / error 事件、空闲超时、中止、旧版 JSON 回退、断流与网络错误）、流式显示队列（长 delta、不均匀间隔、中文 / 换行 / emoji 字素完整、逐字节奏、标点停顿、积压加速、done 后继续排空、停止仅保留已展示内容、资源清理、长文本性能）、`localStorage` 读写与损坏数据降级、玩家标识生成 / 读取 / 校验、Axios 请求封装与错误映射（`X-Player-Id` 注入、429 / 5xx / 超时 / 断网 / 未知错误）、会话、存档与记忆 API 封装（参数、分页、导出文件名解析、记忆查看 / 忘记 / 清空 / 抽取）、对话 store（角色隔离、重复提交拦截、失败重试不重复用户消息、停止生成仅保留已展示内容、清空 / 新对话、刷新恢复、200 条缓存上限、存储失败降级、草稿隔离）、对话 store 服务端模式（连接与恢复、本地模式降级、旧数据迁移、会话模式发送与幂等重试、只读会话、读档替换）、故事档案 store（并行加载、读档分支 / 覆盖、重命名、删除、导出、导入预览与合并）、Toast store、导入预览解析、存档格式化、记忆工具（分类分组 / 排序、空态与错误文案、时间格式化）、剧情 store（水合、`done.story` 与 SSE 事件、卡片去重与日志上限、结局状态）、剧情展示配置（标题查表、效果文案、剧情卡片合并、白夜 / 知夏展示文案女性人称守卫与夏目无「她」守卫）、角色主题与剧情文案配置（含记忆分类顺序）、后日谈 API 封装（进入 / 读取 / 消息分页 / 退出 / 临时记忆的参数与返回值）、后日谈 store（进入并写入返回线索、刷新恢复与 404 / 网络错误映射、流式发送与冻结状态合并、达到上限回滚乐观消息并锁定输入、发送前停止保留可重试失败、退出删除临时文件并清除线索 / 忽略 404、加载更早消息、临时记忆操作、返回线索读写与回退判定）、后日谈页面源码契约（`AfterstoryView.vue` 的横幅「本次对话与记忆不会保留」、冻结侧栏「已定格」、临时记忆面板 `mode="afterstory"`、返回结局确认与路由守卫、达到上限锁定文案、缺失 / 失败文案、不暴露存档 / 导出 / 新故事入口；`router/index.js` 的 `/afterstory/:afterstoryId` 路由及 `ChatView.vue` 的结局入口与会话查询恢复）等。前端测试通过 `vi.mock` 模拟接口，不访问真实模型服务；项目未引入 DOM 测试环境与组件测试库，Vue 单文件组件通过 `vite build` 验证可正常编译打包，后日谈页面以读取 SFC 源码的契约测试守护关键文案与接线。

---

## 演示脚本

课程演示的完整流程见 [`docs/demo-script.md`](docs/demo-script.md)：包含演示前准备、三个 NPC 的逐回合主线台词与预期结果（事件卡片、好感变化、任务出现 / 完成、章节切换与结局）、另一种结局的分支触发方式、长期记忆演示、存档 / 归档 / 导出导入演示，以及后日谈 10 步验收流程、时间裁剪方案与异常降级说明。

---

## 常见问题与排查

### 1. 页面提示「AI 服务还没有配置好」或 `/api/health` 返回 `modelConfigured: false`

后端没有读到 `API_KEY`。确认已在 `backend/.env`（或项目根目录 `.env`）中填写 `API_KEY=...`，并且**重启了后端**。注意文件名是 `.env` 而不是 `.env.example`，且不要有多余的引号或空格。

### 2. 聊天总是失败，提示「AI 服务暂时无法使用」

对应 `MODEL_AUTH_FAILED`（上游返回 401/403）。请检查：

- `API_KEY` 是否有效、是否已过期或被禁用；
- `API_BASE_URL` 是否与 Key 所属服务商匹配（例如 DeepSeek 的 Key 不能配 OpenAI 的地址）。

具体分类可查看后端终端日志中的 `[chat] model call failed`（只包含错误分类与状态码，不会打印密钥）。

### 3. 提示「AI 服务暂时无法完成这次回应」或「AI 服务暂时出了点状况」

通常是 `MODEL_NAME` 拼写错误、该账号无权使用该模型，或接口地址缺少 `/v1`。核对服务商文档中的模型名与接口地址后重启后端。

### 4. 提示「回应等得有点久」或「暂时连接不上 AI 服务」

- 后端所在网络无法访问模型服务：检查网络、代理或防火墙；
- 模型响应较慢：可适当调大 `MODEL_TIMEOUT_MS`（最大 120000）；
- 本地有代理时，确认终端环境变量（如 `HTTPS_PROXY`）对 Node 进程生效。

### 5. 提示「现在对话的人有点多」或「消息发得太快了」

- 「现在对话的人有点多」：模型服务商返回 429（额度不足或请求过于频繁），稍后重试或检查服务商配额；
- 「消息发得太快了，休息 N 秒再继续吧」：触发了本服务的限流。等待提示的秒数，或在 `backend/.env` 中调大 `RATE_LIMIT_MAX_REQUESTS` / `PLAYER_CHAT_RATE_LIMIT_MAX` / 调小 `RATE_LIMIT_WINDOW_MS` 后重启后端。限流计数保存在内存中，重启后端会清零。

### 6. 启动报错 `EADDRINUSE`（端口被占用）

- 后端默认端口 3001 被占用：关闭占用该端口的程序，或修改 `backend/.env` 中的 `PORT`，并用 `VITE_PROXY_TARGET=http://localhost:<新端口> npm run dev:frontend` 启动前端；
- 前端端口 5173 被占用：Vite 配置了 `strictPort`，会直接报错退出。请关闭占用 5173 的程序后重试。

### 7. 前端能打开，但页面显示「故事暂时打不开」或「连接不上服务」

前端通过 `/api` 代理访问后端，请确认后端已经启动（`npm run dev:backend`），且终端中没有后端报错。可以直接访问 <http://localhost:3001/api/health> 验证后端是否存活。

如果修改了前端端口或来源，并采用跨域方式直接访问后端，需要把新的来源加入 `CORS_ORIGINS`。

### 8. 修改了 `backend/.env` 但似乎没有生效

- `node --watch` 只监听源码文件，不会因为 `.env` 变化而重启，请手动重启后端；
- 如果同时在 `backend/.env` 与根目录 `.env` 中配置了同名变量，`backend/.env` 优先。

### 9. 清除浏览器数据 / 换浏览器后，之前的会话、存档和记忆都不见了

玩家身份保存在浏览器的 `localStorage["echoes.playerId.v1"]` 中。清除站点数据、使用无痕模式、换浏览器或换设备后，前端会生成一个新的玩家标识，后端会把它当作新玩家，因此看不到旧数据（包括随会话保存的长期记忆）；旧数据仍保存在服务器的 `backend/data/players/<旧 playerId>/` 目录下。当前版本没有账号登录或玩家标识导入功能，这是演示级设计的已知限制。若要在同一浏览器中恢复访问，可在清除数据前记录下 `localStorage` 中的 `echoes.playerId.v1` 值，并手动写回；若只是更换浏览器，也可以用同样方式复制该值。

### 10. 提示「会话正在生成回复，请稍后再试」或「上一条回复还在生成中」

同一会话同时只允许一个生成请求。等待当前回复生成完毕（或点击「停止」）后再发送消息、存档或读档。如果后端进程异常退出导致占用没有释放，重启后端即可（占用标记只保存在内存中）。

### 11. 存档 / 导入失败

- 「手动存档数量已达上限」：每位玩家最多 20 份手动存档，请先在故事档案中删除不需要的存档（自动备份不计入该上限，最多保留 3 份）；
- 「导入的存档校验失败」或「不是有效的存档导出文件」：请确认导入的是本应用导出的 `echoes.save` / `echoes.saves` 文件，且未被手动修改；单次最多导入 20 份，文件不超过 2 MB；
- 「会话数量已达上限」：每位玩家最多 20 个会话（含已归档 / 已结束），可在故事档案的「历史会话」中删除旧会话后重试；
- 「会话已归档」：已归档的会话只能回顾，点击「开始新故事」或在故事档案中读档即可继续。

### 12. 页面提示「当前为本地模式，剧情与云端存档不可用」

说明前端连接后端失败（后端未启动、网络错误、后端版本过旧没有 `/api/sessions` 等接口，或旧对话迁移失败），应用已回退到浏览器本地模式。此时对话仍可使用，但不会保存到服务端，也无法存档 / 读档 / 查看故事档案，「TA 记得的你」记忆面板不可用。请启动或升级后端后刷新页面；若提示「旧对话迁移失败」，刷新页面会自动重试迁移。

### 13. 旧版保存在浏览器里的对话去哪了

首次连接服务端时，前端会自动把旧版 `localStorage["echoes.conversations.v1"]` 中的对话迁移为服务端会话（`source: 'local-import'`），可在故事档案的「历史会话」中查看。每个玩家只迁移一次；如果该角色在服务端已有进行中的会话、或会话数量已达上限，该角色的旧对话会被跳过。

### 14. 对话记录没有保存 / 提示「浏览器本地存储不可用」

浏览器 `localStorage` 不可用（无痕模式、禁用站点数据、存储空间已满或隐私设置）时，应用会降级为仅当前页面有效的内存会话，并在每次刷新时生成新的玩家标识，因此无法在刷新后访问服务端上属于旧标识的数据。如需长期保存，请使用允许站点数据的普通浏览器窗口。

### 15. 想更换模型服务商

编辑 `backend/.env` 中的 `API_BASE_URL` 与 `MODEL_NAME` 为服务商文档给出的 OpenAI 兼容地址与模型名，`API_KEY` 换成对应的 Key，重启后端即可，无需修改任何代码。

### 16. 「TA 记得的你」里没有记忆 / 记忆没有及时更新

- 记忆不是逐句记录，而是每 4 个用户回合（`MEMORY_EXTRACT_EVERY_TURNS`）在回复完成后由模型异步整理一次，因此刚聊的内容可能要等几轮后才会出现；也可以随时点击面板里的「让 TA 回想一下」立即抽取；
- 抽取需要后端已配置 `API_KEY`；如果模型调用失败或输出无法解析，本轮抽取会整体跳过并保留回合计数，下一轮对话结束后自动重试，连续失败会在后端日志中记录 `[memory] extraction failed`（只含错误分类，不含正文）；
- 如果提示「记忆抽取超时了，请稍后再试」（`MEMORY_TIMEOUT`）：抽取是**非流式**请求，需要等模型把整段 JSON 生成完才返回，通常比流式聊天慢很多（部分推理型模型或代理可能需要 10–20 秒以上），而默认超时只有 8000ms。请在 `backend/.env` 中调大 `MEMORY_EXTRACT_TIMEOUT_MS`（例如 `30000`，最大 `60000`）并重启后端；也可以把 `MEMORY_MODEL_NAME` 设为更快的模型专用于抽取。注意自动抽取与手动抽取共用该超时，归档前 flush 最多只等 2 秒，慢模型下可能被静默跳过；
- 只收录模型判断值得长期记住的内容（称呼、边界、经历、关系、目标、偏好等），敏感信息（证件号、银行卡号、密码、验证码、住址等）会被服务端主动丢弃；
- 如果提示「让 TA 回想的次数太频繁了」，说明触发了手动抽取限流（每会话或每后日谈每分钟最多 3 次），等待提示秒数后再试；
- 如果提示「这段故事已经结束或归档，不能再让 TA 回想」或抽取返回 409，说明当前会话已不是进行中状态：已结束 / 已归档的会话只能查看、忘记或清空记忆；读档后恢复的快照会带回当时的记忆；
- 想删除某条记忆可点击对应事实的「忘记」，想全部重来可点「清空记忆」（只清空记忆，不影响对话记录）；记忆内容只保存在服务端会话文件中，关闭 `MEMORY_ENABLED=false` 后不再抽取也不再注入。

### 17. 剧情没有推进 / 结局没有触发

- 剧情在每条助手回复写入后由剧情引擎判定，不是由聊天模型自行宣布；若 `STORY_ENABLED=false`，不会注入剧情段落、不会判定，也不会产生任何剧情事件或结局；
- semantic 事件与结局由判定模型按 `judgeIntent` 判断，默认超时 3000ms、最低置信度 0.65；判定失败或置信度不足时，事件会回退到关键词匹配，semantic 结局不会触发。可适当调大 `STORY_JUDGE_TIMEOUT_MS`、调低 `STORY_JUDGE_MIN_CONFIDENCE`，或通过 `STORY_MODEL_NAME` 换用更稳定的模型；
- 每位角色至少配置了 1 个 auto 结局，确保条件满足时一定能触发；
- 会话进入 `ended` 后为只读状态，继续发送消息会返回 `409 SESSION_ENDED`；可点击结局画面的「读取存档」或「新故事」重新开始；
- 结局画面的「后日谈」按钮会进入该结局对应的临时后日谈分支（`/afterstory/:afterstoryId`）：页面顶部固定提示「本次对话与记忆不会保留」，侧栏显示「已定格」的剧情状态，可继续对话与查看临时记忆，但不能手动存档、导出存档或查看档案，也不会改动源会话与已有存档；返回结局时确认后会删除本次后日谈的对话与记忆；若结局配置缺少 `afterstoryPrompt`，按钮会提示无法进入，`AFTERSTORY_ENABLED=false` 时前端不显示「后日谈」入口。

### 18. 后日谈打不开 / 提示「后日谈已结束」 / 无法继续发送

- 后日谈是临时分支：点击「返回结局」确认后会立即删除该分支的对话与临时记忆；若页面仍停留在原地址或刷新时分支已不存在，会显示「后日谈已结束」并提示返回结局，重新从结局画面进入会创建全新分支；
- 进入后日谈需要源会话处于 `ended` 状态且对应结局配置了 `afterstoryPrompt`，否则分别返回 `SESSION_NOT_ENDED` / `AFTERSTORY_UNAVAILABLE`；`AFTERSTORY_ENABLED=false` 时相关接口与聊天请求统一返回 `AFTERSTORY_DISABLED`；
- 每个源会话只保留一个后日谈分支：再次从同一结局进入会替换旧分支；若源会话或后日谈正在生成中，进入或发送会返回 `SESSION_BUSY`，等待当前回复结束后重试；
- 后日谈新增消息达到 `MAX_AFTERSTORY_MESSAGES`（默认 200）后会返回 `409 AFTERSTORY_FULL` 并锁定输入框，提示「本次后日谈已达上限，请返回结局。」；返回后重新进入即可从结局快照重新开始；
- 长期未访问的后日谈临时文件会按 `AFTERSTORY_TTL_HOURS`（默认 24 小时）在启动时及每 `AFTERSTORY_CLEANUP_INTERVAL_MINUTES`（默认 60 分钟）的清理任务中删除，之后访问会提示「后日谈已结束」；刷新当前页面可凭 `sessionStorage` 中保存的线索自动恢复，若浏览器标签页关闭或临时文件已被清理，则返回结局重新进入；
- 后日谈的临时记忆与源会话记忆相互独立，每 4 个回合自动整理一次，也可点击「让 TA 回想一下」手动抽取；手动抽取限流按后日谈独立计数（每个后日谈每分钟 3 次）。

---

## 自定义与扩展

### 修改角色人设

- 通用规则：`backend/src/characters/common.js`
- 单个角色：`backend/src/characters/zhixia.js`、`baiye.js`、`natsume.js`
- 修改后重启后端（开发模式下 `--watch` 会自动重启）即可生效；前端角色选择页与对话页展示的姓名、年龄、标签、简介、台词、开场白与话题引导都来自这些配置。

### 修改剧情配置与元数据

- 每个角色的剧情配置（章节顺序、任务、事件触发条件与效果、结局条件）位于 `backend/src/story/<characterId>.js`（`zhixia.js`、`baiye.js`、`natsume.js`），由 `backend/src/story/index.js` 注册并在后端启动时统一校验；
- `backend/src/story/metadata.js` 提供章节、任务、结局的展示元数据（标题、简介、`epilogue` 与 `afterstoryPrompt`）及好感区间，接口返回与 Prompt 使用；
- 前端展示用的标题文案在 `frontend/src/config/story.js`，需与后端 ID 保持一致；
- 剧情配置是服务端代码，不是可上传的 JSON，修改后重启后端生效；校验失败时后端会拒绝启动并列出错误。

### 替换角色立绘

当前三张立绘为透明背景 PNG（1024×1536），位于 `frontend/public/characters/`：

| 角色 | 文件 |
| --- | --- |
| 林知夏 | `linzhixia.png` |
| 白夜 | `baiye.png` |
| 夏目 | `xiamu.png` |
| 占位图 | `placeholder.svg` |

替换方式：保持文件名不变直接覆盖，或修改 `backend/src/characters/*.js` 中的 `avatar` 字段指向新文件；建议使用透明背景 PNG/WebP。详见 `frontend/public/characters/README.md`。若立绘加载失败会自动显示占位图，不会影响功能。

### 主题色

每位角色的界面主题色定义在 `frontend/src/config/characterThemes.js`，通过 CSS 变量应用到选角页文字、按钮、选中标记、角色舞台、气泡与背景光晕；选角页的三套深色氛围（`CHARACTER_ATMOSPHERES`）同样在此维护，仅作用于首页，不影响对话页。

### 调整数量与预算限制

- 运行时可配置的限制见「[环境变量说明](#环境变量说明)」（会话 / 存档数量、单会话消息数、标题长度、玩家限流、`MEMORY_*` 记忆抽取频率 / 上限 / 预算 / 阈值 / 超时 / 模型 / 温度、`STORY_*` 剧情判定与预算、`AFTERSTORY_*` 后日谈开关 / 消息上限 / TTL / 清理间隔 / Prompt 预算等）；
- 固定限制集中在 `backend/src/config/limits.js`（含记忆抽取窗口、手动抽取限流、归档前 flush 等待、事实字段长度、剧情效果 / 日志 / 注记 / flag 上限等常量），前端对应的展示常量在 `frontend/src/config/constants.js` 与 `frontend/src/config/story.js`，修改时请保持两端一致。

---

## 已知说明

- **开发阶段**：Phase 0（会话底座）、Phase 1（存档系统）、Phase 2（长期记忆）、Phase 3（剧情引擎）、Phase 3.5（后日谈）与 Phase 4（联调打磨）均已完成；Phase 4 完成了三位 NPC 剧情与后日谈文案校对（统一白夜女性人称「她」等）、四方文案一致性守卫测试、演示脚本与 README 收尾；后日谈作为结局后的临时分支，支持从结局深拷贝源会话快照进入、冻结剧情状态续聊、独立临时记忆、单次消息上限、返回结局即删除与过期清理，且不会写入源会话、存档或档案；每个源会话仅保留一个后日谈分支，不提供保存 / 导出 / 回顾；自动化测试已覆盖后日谈接口、聊天链路、临时记忆隔离、清理调度与前端 store / 页面源码契约（后端 197 项、前端 349 项 / 24 个测试文件全部通过，前端 `vite build` 通过），`docs/04-afterstory.md` 第 13.4 节的 10 步手工浏览器走查已于 2026-12-22 在隔离环境全部通过；
- 回复采用 SSE 流式返回：模型开启 `stream: true`，后端逐段转发模型接口推送的增量，前端通过显示队列逐字弹出展示（标点后短暂停顿），支持随时停止生成并保留已展示内容；等待首段回复时显示「正在组织语言…」；
- 限流、会话「生成中」占用标记均为单进程内存实现，适用于单实例部署；多实例部署时应替换为共享存储（如 Redis）；
- 玩家数据以本地 JSON 文件保存在后端 `DATA_DIR` 中，按 `X-Player-Id` 隔离；`X-Player-Id` 不是登录鉴权，清除浏览器数据会丢失访问旧数据的凭据。本项目的玩家身份是浏览器本地生成的匿名 ID，清除浏览器数据将无法再访问服务端故事。长期记忆属于玩家数据的一部分，同样按玩家与会话隔离保存，不出现在日志或错误响应中，并可通过记忆面板或 `DELETE /api/player` 删除；
- 若 `API_KEY` 未配置，服务仍可正常启动与浏览界面、使用会话与存档功能，但发送消息会得到 `MODEL_NOT_CONFIGURED` 的友好提示（长期记忆的自动 / 手动抽取也会静默跳过或返回 `MEMORY_EXTRACT_FAILED`；剧情判定同样跳过，semantic 事件回退到关键词匹配，auto 事件与结局仍按条件触发）；
- 设计文档与实现备注位于 `docs/`：`docs/architecture-foundation.md`（Phase 0）、`docs/03-save-system.md`（Phase 1）、`docs/01-long-term-memory.md`（Phase 2，实现备注见第 17–19 节）、`docs/02-story-engine.md`（Phase 3，实现备注见第 14–15 节）、`docs/04-afterstory.md`（Phase 3.5，实现备注见第 16–17 节）、`docs/demo-script.md`（演示脚本）；文档总览与进度见 `docs/README.md`。

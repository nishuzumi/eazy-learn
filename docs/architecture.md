# 总体结构

## 三个版本

| | 本地版 | 网站版 | 云端版 |
|---|---|---|---|
| 打开方式 | 在自己电脑上启动 | https://learn.bytemahou.com | claude.ai 上的 artifact，一个 HTML |
| 界面的数据层 | `src/api.ts` | `src/web.ts` | `src/cloud.ts` |
| 后端 | `server/`（Node） | `site/`（登录和存储） | 无 |
| 谁来生成 | 本机 agent，见 [local-engines](modules/local-engines.md) | 浏览器直连用户自己的模型，见 [site](modules/site.md#模型直连) | 打开网页的人自己的 Claude 额度 |
| 流程跑在哪 | Node | 浏览器 | 浏览器 |
| 数据 | 本机 `data/`，SQLite | Postgres | artifact 自带的数据库 |
| 构建 | `vite build` | `--mode site`，输出 `dist-site/` | `--mode cloud`，输出 `dist-cloud/` |

- 以本地版为主，云端版仍可用，但不是重点。
- 三个版本共用 `src/` 的界面和 `shared/` 的流程、格式、提示词。Vite 按 mode 把 `./api.ts` 换成 `web.ts` 或 `cloud.ts`（`vite.config.ts`）。
- **三份数据层的导出类型必须一致**，由测试里的类型断言把关，只有 `npx tsc --noEmit` 才会报出来，`npm test` 不查类型。
- 网站版和云端版共用 `src/browser.ts`，各自只提供登录、数据库和模型。
- 某个版本没有的功能，由 `Status`（`src/api.ts`）的字段告诉界面不显示入口，数据层里放一个会报错的同名函数。

```mermaid
flowchart LR
  UI["src/ 界面"] --> API["src/api.ts"] --> S["server/ 本机 Node"] --> A["本机 agent 或自定义接口"]
  UI --> WEB["src/web.ts"] --> B["src/browser.ts"]
  UI --> CLOUD["src/cloud.ts"] --> B
  S --> T["shared/tutor.ts 流程"]
  B --> T
  WEB --> SITE["site/ 登录和存储"]
  WEB --> M["用户自己的模型接口"]
  CLOUD --> C["Claude 和 artifact 数据库"]
```

## 从对话到课程

1. 用户说的话交给 `shared/tutor.ts` 的 `turn`，模型决定 `reply`（答疑或追问）、`outline`（画图或改图）还是 `remake`（改编成子本）。
2. `redraw` 产出大纲，存盘，再[比对以前学过的知识点](modules/learning.md#认出学过的知识点)。
3. 用户确认大纲后，`startBuild` 并行出各知识点第 1 级的题，每完成一节就存盘。中断后再次调用，从缺的地方继续。同时出几节：本地版默认 3，另外两版固定 2。
4. 第 2、3 级和重考的题在学习时才出，见 [generation](modules/generation.md)。

`createTutor(host)` 不关心跑在哪里：读写、生成、插件等都由 `Host` 提供。新增能力时先加到 `Host`，做不到的版本不提供即可。

## 目录

| 目录 | 内容 |
|---|---|
| `shared/` | 各版本共用，不依赖 Node 或浏览器界面 |
| `src/` | 界面和三份数据层；`src/ui/` 是统一组件，`src/python/` 是代码运行 |
| `server/` | 本地版服务：接口、存储、agent、抓网页；`docs.ts` 是和网站版共用的读写 |
| `site/` | 网站版后端；`server.ts` 是线上入口，`dev.ts` 是本机试用 |
| `public/` | 运行代码的隔离页 `python.html` |
| `examples/` | 示例课 |
| `test/` | 测试 |

`shared/` 里的主要文件：

| 文件 | 内容 |
|---|---|
| `course.ts` | 课程格式、六种题型（选择、判断、填空、配对、排序、滑块）及校验、等级、及格线、分享时去掉什么 |
| `tutor.ts` | 对话、大纲、出题、改编的流程和提示词 |
| `crew.ts`、`figure.ts` | 画图和审校；示意图的白名单和排版检查 |
| `coach.ts` | 上课时的助教 |
| `library.ts` | 知识库和跨课程比对 |
| `source.ts`、`pages.ts`、`prior.ts` | 资料；PDF 页的文字；前置摸底 |
| `settings.ts`、`detect.ts` | 引擎、模型、思考等级；识别接口协议 |
| `plugins.ts`、`share.ts`、`backup.ts` | 插件、分享码、整份备份 |
| `i18n/` | 界面译文 |

## 数据格式

**`shixue*` 标识不要改名。** 它们来自早期的名字「柿学」，改了旧课程和进度就读不出来：

- 课程的 `format`：`shixue-course@1`；文件扩展名 `.shixue.json`；整份备份的 `shixue: 'backup'`。
- 浏览器存储：`shixue:progress:v1`（进度，另有 `-owner` 后缀记属于谁）、`shixue:model`（网站版的模型和密钥）、`shixue:spots:<课程 id>`（知识图里拖过的位置）、`shixue:plugins`（在哪门课选过暂不安装）、`shixue:motion`、`shixue:lang`。

课程文件是自包含的 JSON（`shared/course.ts` 的 `Course`），不含进度和对话。第 1 级的题在知识点的 `lesson` 里；第 2、3 级和重考的题按学习者另存（`MoreLevels`），带 `of` 记着出题时知识点的样子，知识点改过就作废重出。

**不做旧数据兼容。** 改格式时直接改，内置示例跟着改，不写兼容代码。

### 存在哪里

本地版的 `data/`（可用 `DATA_DIR` 改），不进 Git：

| 路径 | 内容 |
|---|---|
| `learn.db` | SQLite 数据库：课程、对话、题目、资料、进度和已安装的插件 |
| `settings.json` | 设置和密钥，明文，权限 0600。单独放，复制数据库时不会带出密钥；把 `data/` 给别人前先删掉 |
| `site/` | 本机试用网站版的数据库和签名密钥 |

备份或换电脑时，先停掉本地版，再复制整个文件夹。

**本地版就是只有一个账户的网站版。** 两边都用 Kysely，共用 `server/docs.ts` 的读写和同样的 `docs`、`plugins` 表；本地版的 `user_id` 固定是 `local`。`docs` 按 `kind` 分类：

| kind | id | 内容 |
|---|---|---|
| `courses` | 课程 id | `{ course }` |
| `chats` | 课程 id | `{ messages }`，和课程分开，导出时不会带上 |
| `levels` | `levelId(课程, 知识点)` | 第 2、3 级和重考的题；`~needs` 是[难点](modules/learning.md#难点) |
| `progress` | `mine` | 进度 |
| `sources` | 课程 id | [资料](modules/sources.md)原文，只有本地版有 |

- `server/docs.ts` 只用两种数据库都认的写法，`test/docs.test.ts` 用同一组检查跑两边。建表和用到时间的语句各写各的（`server/sqlite.ts`、`site/app.ts`）。
- 用 Node 自带的 SQLite（`node:sqlite`）。不用 PGlite：两个程序同时打开同一份数据时，它不报错但会丢数据，而同时开着 `npm run dev` 和 `npm start` 很常见。
- 要先读再写的（如往对话里加一句）带上版本号，被别人写过就重读重写。
- `settings.json` 或进度损坏时直接报错，不当成空的，否则会被覆盖。

网站版的表见 [site](modules/site.md#存储)，云端版和网站版的路径见 `src/browser.ts` 开头。

## 安全边界

课程、资料、模型的回复和课程里的代码都不可信。以下限制不要放宽，原因在各模块文档里：

| 边界 | 位置 |
|---|---|
| agent 没有任何工具 | [local-engines](modules/local-engines.md#没有工具) |
| 主人身份按 IP 判断，设置接口还要求地址是 localhost | [local-engines](modules/local-engines.md#主人和访客) |
| 抓网址只连公网，每次跳转都重查 | [sources](modules/sources.md#抓网址) |
| 示意图按白名单解析成节点，不当 HTML 插入 | [generation](modules/generation.md#示意图的格式) |
| 课程代码在隔离的 iframe 和 Worker 里运行 | [code-and-plugins](modules/code-and-plugins.md#隔离) |
| 分享内容只从 `outlineOf`、`masterOf` 出去 | [sharing](modules/sharing.md#分享什么) |
| 网站版的用户 id 只取自登录状态 | [site](modules/site.md#登录) |
| 密钥只发给原来的服务器，换地址要重填 | [local-engines](modules/local-engines.md#自定义接口) |

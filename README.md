# 轻松学

一个学习 agent，适用于任何领域。打开时是空的：告诉它你想学什么、现在什么基础，它会和你商量着画出一张知识图，再为每个知识点出一节多邻国式的闯关小课。

- **对话**：左边随时可以提问，或者让它改知识图（「再浅一点」「加一章讲排障」）。
- **知识图**：像 Figma 的自由画布，每章一种颜色，箭头表示前置知识，可以跨章节。节点能拖动，线会自己绕开别的节点。每个知识点或整章都可以跳过。
- **等级**：每个知识点分三级（认识、会用、精通），首次答对率到 80% 才过级、解锁下一级，没到就换一套新题重考，重点考答错的地方；题目越来越难；三级都过才算通关，才解锁下一关。主动跳过也能放行，但不涨等级。做这一级时后台就在准备下一级和下一关；还没出好的关也能点开，会插队先出，好了自动开始。第 2、3 级的题全部学完后才随课程分享。
- **助教**：上课时旁边随时可以问。提交答案前它只给提示、不说答案；提交后再完整讲解。觉得太难时，可以先做 1–2 道不计分的铺垫题，也可以让后面的题照顾到这个难点；及格线和各级的考核标准不变。对话只留在这一节。
- **运行代码**：课程里的 Python 代码可以在浏览器里运行：点行首的按钮运行到这里，也可以逐行或全部运行，结果显示在代码下面，能接着用同一节前面的变量。题目里的代码答完才能运行。云端版不支持。
- **插件**：课程代码默认只用 Python 标准库。NumPy 由管理员在「设置」里安装，对所有用户生效；装好后，需要它的课程会自动使用。本地版的管理员就是你自己，网站版由 `ADMIN_EMAILS` 指定。
- **复习**：每个知识点记着多久会快忘，到时候提醒你做一组 5-8 题的混合复习，每次都是新题。答得出就隔更久，忘了就早点再来；当天学的不催，等级不受影响。
- **闯关地图**：所有知识点排成一条路，一关一关往下走，也能跳关：可以先做跳关测试，每关答对 80% 就放行并给第 1 级；直接跳过只放行，不涨等级。每关里可以翻看讲解、题目和答案。带进度和评级（按首次答对率分 S / A / B / C），「全部课程」页汇总所有课。
- **先看图，再出题**：图画好后先给你过目，点「开始出题」才会生成题目。

接手开发先看 [HANDOFF.md](HANDOFF.md)。

## 两种用法

| | 云端版 | 本地版 |
| --- | --- | --- |
| 打开方式 | claude.ai 上的一个网页，不用安装 | 在自己电脑上启动 |
| 谁来生成 | 打开网页的人自己的 Claude 额度 | 本机的 agent（Vercel AI SDK harness） |
| DeepTutor | 不支持 | 可选，负责排大纲 |
| 数据 | 网页自带的数据库，课程、对话、进度只有本人能读 | 本机 `data/` |
| 分享 | 放进课程库，或导出文件 | 导出文件（学完前只有大纲） |

云端版：`npm run build:cloud` 打包出 `dist-cloud/index.html`，更新到 claude.ai 的 artifact。它需要声明 `sample`、`db`、`user`、`downloads` 四项能力，其中 `library` 路径只允许编辑者写。生成时要保持网页打开；中途关掉，下次点「继续出题」会接着做。

## 运行本地版

需要 Node 24（用 fnm 或 nvm 时，版本见 `.node-version`）。默认用 Claude Code，要先登录（`claude auth login`）；也可以启动后在「设置」里换成别的。

```bash
npm install
```

```bash
npm start
```

浏览器会自动打开，默认是 http://localhost:8787 ，被占用时会换下一个端口。课程、对话和学习进度都存在 `data/`，备份或换电脑时复制这个文件夹就行。改代码时用 `npm run dev`，界面会热更新。

## 用谁来生成

点侧栏的「设置」选择，保存后马上生效。「测试」会用眼前填的内容真问一句。

| 选项 | 说明 |
| --- | --- |
| Claude Code | 默认。用命令行 `claude` 的登录，它和 Claude 桌面应用的登录是分开的 |
| Codex | 用 `codex login` 的登录，或 `OPENAI_API_KEY` |
| OpenCode | 用 `opencode auth login` 的登录，或各家的 API Key 环境变量 |
| Pi | 用 `pi` 里 `/login` 的登录，或各家的 API Key 环境变量 |
| 自定义 | 填接口地址，自动识别 OpenAI 或 Anthropic 协议并列出模型；不需要密钥的接口可以不填。DeepSeek、Kimi、GLM、Ollama 等都走这里 |

每一项都能单独选思考等级，默认是低；自定义接口默认不指定。

全部通过 Vercel AI SDK 的 `HarnessAgent` 驱动，都不给工具。第一次用 Claude Code 或 Codex 时，harness 会把它们各自的程序下载到 `~/.ai-sdk-harness`。

设置存在 `data/settings.json`，密钥也在里面（明文，只有你的系统账号能读）。把 `data/` 复制给别人前先删掉这个文件。

## 接入 DeepTutor

不配置也能用，那时大纲由本机 agent 规划。要让 [DeepTutor](https://github.com/HKUDS/DeepTutor) 负责大纲，先按它的文档配好模型并启动（`deeptutor serve --port 8001`），再运行：

```bash
DEEPTUTOR_URL=http://127.0.0.1:8001 npm start
```

DeepTutor 连不上时会自动退回本机 agent，课程文件的 `outlineBy` 字段记录了实际是谁规划的。

## 怎么工作

```
你说的话 ─→ 本机 agent 判断意图 ─┬→ 追问 / 答疑
                                └→ 画图或改图（首次可由 DeepTutor 排大纲）─→ 你确认 ─→ 逐个知识点出题 ─→ data/courses/<id>.json
                                   /api/mastery-paths/topics/draft                 3 个并行，丢弃无解的题
```

- `server/agent.ts`：按设置选 agent，并校验回复符合 schema。
- `server/engines.ts`：每个选项对应哪个 harness、用什么登录。自定义接口借 Pi 来跑。
- `server/relay.ts`：Codex 适配器只肯把真密钥交给沙箱的网络代理，这个文件在本机顶替那个代理。
- `server/settings.ts`、`shared/settings.ts`：设置的读写和格式。
- `server/local-session.ts`：官方适配器默认跑在云端沙箱里，这个文件让它们跑在本机，并沿用你自己的 `claude` 登录态。
- `shared/tutor.ts`：对话、画图、改图和出题的流程与提示词，两个版本共用。改图时没变的知识点会保留已经出好的题；中断后点「继续出题」会从缺的地方接着做。
- `shared/course.ts`：课程文件格式，以及六种题型（选择、判断、填空、配对、排序、滑块估算）的定义和校验。
- `src/ui/`：统一的界面组件，按 shadcn/ui 的写法（Radix + Tailwind），颜色在 `src/styles.css` 的 `@theme` 里接到轻松学自己的配色。题目和关卡按钮是游戏元素，单独画。
- `src/Settings.tsx`：设置窗口。
- `src/Canvas.tsx`、`src/layout.ts`：知识图画布（React Flow）和排版。
- `src/api.ts` / `src/cloud.ts`：本地版和云端版的数据层，接口相同。
- `data/`：你的课程和对话，只留在本机，不进 Git。学习进度也在里面（`progress.json`）。

## 网站版

线上地址：https://web-production-eecf3a5c.up.railway.app

不登录也能直接学示例课，但不能生成课程，进度只在内存里，刷新就没了。登录后可以生成课程，课程和进度存在数据库里，换设备接着学；出题由浏览器直接连你在「设置」里填的模型接口，`http://localhost` 上的也行，密钥只留在浏览器里。

在本机试：`npm run site`，打开 http://localhost:8788。数据库是内嵌的 Postgres，存在 `data/site`，不用另外安装；没配发信时，登录链接显示在终端里。

| 环境变量 | 用途 |
|---|---|
| `ADMIN_EMAILS` | 选填。管理员的登录邮箱，多个用逗号分开。只有管理员能安装插件 |
| `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET` | GitHub 登录。回调地址填 `<网站地址>/api/auth/callback/github` |
| `RESEND_API_KEY`、`MAIL_FROM` | 用 Resend 发登录链接，`MAIL_FROM` 的域名要先在 Resend 验证 |

### 部署到 Railway

启动时自动建表。

1. 新建项目，添加 Postgres，再从 GitHub 仓库添加一个服务。
2. 在服务的 Settings 里填写构建和启动设置，并在 Networking 里生成域名。
3. 填写下面的变量并部署。缺少或写错时服务不会启动，日志里会列出原因。

| 设置 | 值 |
|---|---|
| Build Command | `npm run build:site` |
| Start Command | `npm run start:site`。必填，否则会启动本地版 |
| Healthcheck Path | `/api/health` |

| 变量 | 值 |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `AUTH_SECRET` | `openssl rand -base64 32` 的结果。更换后所有人需重新登录 |
| `SITE_URL` | 网站地址，如 `https://example.com`。使用 Railway 域名时可不填 |
| GitHub 或邮箱登录 | 见上表，至少配置一种 |

本地版的数据搬过去：本地版「设置」里点「导出全部数据」，再到网站版点「导入课程」选这个文件。

## 分享课程

分享出去的内容由学习进度决定，几种方式都一样：

- **没学完**：只有大纲，不含题目。对方用自己的模型出题。
- **全部学完**（每个知识点三级都过，跳过的不算）：完整课程，含第 1–3 级题目，可以作为**母本**。
- 都不含对话、学习进度和你的个人情况。

别人可以把课程**改编**成适合自己的**子本**，例如把写给程序员的量子课改成写给美术生的：在上课时的助教或课程的对话里聊，助教会判断是这一步难，还是课程的背景不适合，需要时自己决定怎么改，改完说明改了什么。改出的版本另存为子本并注明来源，原课不变；还能接着提意见。确认大纲后，参考原课重新出题。

- **发分享码**（网站版）：点「分享」生成 `K7QM-4XRP` 这样的码。对方打开链接或输入码就能看，不用登录。课程改过或学完后可以更新，码不变；停用后码和链接就打不开了。
- **发文件**：点「分享」保存 `.shixue.json`，对方点侧栏的「导入课程」。创建提示词保存前可以改。
- **发链接**：用 `HOST=0.0.0.0 npm start` 启动，同一网络的人就能打开 `http://你的IP:8787`。访客看到的内容规则同上，只能学习，不能对话、生成或导入课程，也看不到你的对话。不要在它前面加反向代理，否则所有访客都会被当成本机。

## 环境变量

| 变量 | 默认 | 作用 |
| --- | --- | --- |
| `PORT` | `8787` | 端口；指定后不会自动换 |
| `DEEPTUTOR_URL` | 无 | DeepTutor 后端地址 |
| `DEEPTUTOR_TOKEN` | 无 | DeepTutor 开了登录时用的 Bearer token |
| `AGENT_MODEL` | `claude-sonnet-5-6` | 没在设置里改过时，Claude Code 用的模型 |
| `BUILD_CONCURRENCY` | `3` | 同时出几个知识点的题 |
| `DATA_DIR` | `data` | 课程和对话存在哪 |
| `HOST` / `PORT` | `127.0.0.1` / `8787` | 服务地址 |

## 测试

`npm test` 检查示例课程的每道题都有解，以及知识图排版、改图等逻辑。

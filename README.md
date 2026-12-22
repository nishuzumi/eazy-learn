# 柿学

一个学习 agent，适用于任何领域。打开时是空的：告诉它你想学什么、现在什么基础，它会和你商量着画出一张知识图，再为每个知识点出一节多邻国式的闯关小课。

- **对话**：左边随时可以提问，或者让它改知识图（「再浅一点」「加一章讲排障」）。
- **知识图**：像 Figma 的自由画布，每章一种颜色，箭头表示前置知识，可以跨章节。节点能拖动，线会自己绕开别的节点。每个知识点或整章都可以跳过。
- **等级**：每个知识点分三级（认识、会用、精通），学完一级解锁下一级，题目越来越难；三级都过才算通关，才解锁下一关。主动跳过也能放行，但不涨等级。做这一级时后台就在准备下一级和下一关；还没出好的关也能点开，会插队先出，好了自动开始。各人存各人的，不随课程分享。
- **助教**：上课时旁边随时可以问。提交答案前它只给提示、不说答案；提交后再完整讲解。对话只留在这一节。
- **闯关地图**：所有知识点排成一条路，一关一关往下走，也能跳关；跳过只放行，不涨等级。每关里可以翻看讲解、题目和答案。带进度和评级（按首次答对率分 S / A / B / C），「全部课程」页汇总所有课。
- **先看图，再出题**：图画好后先给你过目，点「开始出题」才会生成题目。

接手开发先看 [HANDOFF.md](HANDOFF.md)。

## 两种用法

| | 云端版 | 本地版 |
| --- | --- | --- |
| 打开方式 | claude.ai 上的一个网页，不用安装 | 在自己电脑上启动 |
| 谁来生成 | 打开网页的人自己的 Claude 额度 | 本机 Claude Code（Vercel harness） |
| DeepTutor | 不支持 | 可选，负责排大纲 |
| 数据 | 网页自带的数据库，课程、对话、进度只有本人能读 | 本机 `data/` |
| 分享 | 放进课程库，或导出文件 | 导出文件，或局域网链接 |

云端版：`npm run build:cloud` 打包出 `dist-cloud/index.html`，更新到 claude.ai 的 artifact。它需要声明 `sample`、`db`、`user`、`downloads` 四项能力，其中 `library` 路径只允许编辑者写。生成时要保持网页打开；中途关掉，下次点「继续出题」会接着做。

## 运行本地版

需要 Node 22+，并且本机的 `claude` 已经登录（或设置了 `ANTHROPIC_API_KEY`）。

```bash
npm install
```

```bash
npm start
```

浏览器会自动打开，默认是 http://localhost:8787 ，被占用时会换下一个端口。课程、对话和学习进度都存在 `data/`，备份或换电脑时复制这个文件夹就行。改代码时用 `npm run dev`，界面会热更新。

第一次生成课程时，AI SDK 会把配套版本的 Claude Code 装到 `~/.ai-sdk-harness`，会多等一会儿。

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

- `server/agent.ts`：用 Vercel AI SDK 的 `HarnessAgent` 驱动 Claude Code。所有内置工具都关掉了，它只能输出符合 schema 的数据，不能读写你的文件或执行命令。
- `server/local-session.ts`：官方适配器默认跑在云端沙箱里，这个文件让它跑在本机，并沿用你自己的 `claude` 登录态。换 agent 或换成 Vercel Sandbox，只需要改这两个文件。
- `shared/tutor.ts`：对话、画图、改图和出题的流程与提示词，两个版本共用。改图时没变的知识点会保留已经出好的题；中断后点「继续出题」会从缺的地方接着做。
- `shared/course.ts`：课程文件格式，以及六种题型（选择、判断、填空、配对、排序、滑块估算）的定义和校验。
- `src/ui/`：统一的界面组件，按 shadcn/ui 的写法（Radix + Tailwind），颜色在 `src/styles.css` 的 `@theme` 里接到柿学自己的配色。题目和关卡按钮是游戏元素，单独画。
- `src/Scene.tsx`：柿子园的风景，七种地貌，浅色是白天，深色是夜晚。
- `src/Canvas.tsx`、`src/layout.ts`：知识图画布（React Flow）和排版。
- `src/api.ts` / `src/cloud.ts`：本地版和云端版的数据层，接口相同。
- `data/`：你的课程和对话，只留在本机，不进 Git。学习进度也在里面（`progress.json`）。

## 分享课程

- **发文件**：出完题后点「分享」保存 `.shixue.json`，对方点侧栏的「导入课程」。文件不含你的对话和进度。
- **发链接**：用 `HOST=0.0.0.0 npm start` 启动，同一网络的人就能打开 `http://你的IP:8787`。访客只能学习，不能对话、生成或导入课程，也看不到你的对话。不要在它前面加反向代理，否则所有访客都会被当成本机。

## 环境变量

| 变量 | 默认 | 作用 |
| --- | --- | --- |
| `PORT` | `8787` | 端口；指定后不会自动换 |
| `DEEPTUTOR_URL` | 无 | DeepTutor 后端地址 |
| `DEEPTUTOR_TOKEN` | 无 | DeepTutor 开了登录时用的 Bearer token |
| `AGENT_MODEL` | `claude-sonnet-5-6` | 对话和出题用的模型 |
| `BUILD_CONCURRENCY` | `3` | 同时出几个知识点的题 |
| `DATA_DIR` | `data` | 课程和对话存在哪 |
| `HOST` / `PORT` | `127.0.0.1` / `8787` | 服务地址 |

## 测试

`npm test` 检查示例课程的每道题都有解，以及知识图排版、改图等逻辑。

# 柿学

一个跑在你自己电脑上的学习 agent，适用于任何领域。打开时是空的：告诉它你想学什么、现在什么基础，它会和你商量着画出一棵知识树，再为每个知识点出一节多邻国式的闯关小课。

- **对话**：左边随时可以提问，或者让它改知识树（「再浅一点」「加一章讲排障」）。
- **画布**：右边是可拖动、缩放的节点图，模块 → 知识点 → 关键词逐级展开。每个知识点或整个模块都可以跳过。
- **先看树，再出题**：树画好后先给你过目，点「开始出题」才会生成题目。

## 运行

需要 Node 22+，并且本机的 `claude` 已经登录（或设置了 `ANTHROPIC_API_KEY`）。

```bash
npm install
```

```bash
npm run dev
```

打开 http://localhost:5173 。想先看看成品，点首页的「打开示例：量子计算入门」。

第一次生成课程时，AI SDK 会把配套版本的 Claude Code 装到 `~/.ai-sdk-harness`，会多等一会儿。

## 接入 DeepTutor

不配置也能用，那时大纲由本机 agent 规划。要让 [DeepTutor](https://github.com/HKUDS/DeepTutor) 负责大纲，先按它的文档配好模型并启动（`deeptutor serve --port 8001`），再运行：

```bash
DEEPTUTOR_URL=http://127.0.0.1:8001 npm run dev
```

DeepTutor 连不上时会自动退回本机 agent，课程文件的 `outlineBy` 字段记录了实际是谁规划的。

## 怎么工作

```
你说的话 ─→ 本机 agent 判断意图 ─┬→ 追问 / 答疑
                                └→ 画树或改树（首次可由 DeepTutor 排大纲）─→ 你确认 ─→ 逐个知识点出题 ─→ data/courses/<id>.json
                                   /api/mastery-paths/topics/draft                 3 个并行，丢弃无解的题
```

- `server/agent.ts`：用 Vercel AI SDK 的 `HarnessAgent` 驱动 Claude Code。所有内置工具都关掉了，它只能输出符合 schema 的数据，不能读写你的文件或执行命令。
- `server/local-session.ts`：官方适配器默认跑在云端沙箱里，这个文件让它跑在本机，并沿用你自己的 `claude` 登录态。换 agent 或换成 Vercel Sandbox，只需要改这两个文件。
- `server/tutor.ts`：对话、画树和改树。改树时没变的知识点会保留已经出好的题。
- `server/build.ts`：出题流程和提示词。中断后点「继续出题」会从缺的地方接着做。
- `shared/course.ts`：课程文件格式，以及六种题型（选择、判断、填空、配对、排序、滑块估算）的定义和校验。
- `src/Canvas.tsx`、`src/layout.ts`：知识树画布（React Flow）和排版。
- `data/`：你的课程和对话，只留在本机，不进 Git。学习进度只存在浏览器里。

## 分享课程

- **发文件**：出完题后点「分享」保存 `.shixue.json`，对方点侧栏的「导入课程」。文件不含你的对话和进度。
- **发链接**：`npm run build`，再用 `HOST=0.0.0.0 npm start` 启动，同一网络的人就能打开 `http://你的IP:8787`。访客只能学习，不能对话、生成或导入课程，也看不到你的对话。不要在它前面加反向代理，否则所有访客都会被当成本机。

## 环境变量

| 变量 | 默认 | 作用 |
| --- | --- | --- |
| `DEEPTUTOR_URL` | 无 | DeepTutor 后端地址 |
| `DEEPTUTOR_TOKEN` | 无 | DeepTutor 开了登录时用的 Bearer token |
| `AGENT_MODEL` | `claude-sonnet-5-6` | 对话和出题用的模型 |
| `BUILD_CONCURRENCY` | `3` | 同时出几个知识点的题 |
| `DATA_DIR` | `data` | 课程和对话存在哪 |
| `HOST` / `PORT` | `127.0.0.1` / `8787` | 服务地址 |

## 测试

`npm test` 检查示例课程的每道题都有解，以及知识树排版、改树等逻辑。

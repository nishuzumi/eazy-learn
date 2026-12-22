# 柿学

多邻国式的闯关学习 agent，适用于任何领域。写下想学的主题，它会种出一棵知识树：树枝是模块，果子是知识点。每颗果子是一节 5 分钟的小课，做题学会，已经会的可以直接跳过。

## 运行

需要 Node 22+，并且本机的 `claude` 已经登录（或设置了 `ANTHROPIC_API_KEY`）。

```bash
npm install
```

```bash
npm run dev
```

打开 http://localhost:5173 。自带两门课：「量子计算入门」（面向普通程序员）和「手冲咖啡稳定上手」。

第一次生成课程时，AI SDK 会把配套版本的 Claude Code 装到 `~/.ai-sdk-harness`，会多等一会儿。

## 接入 DeepTutor

不配置也能用，那时大纲由本机 agent 规划。要让 [DeepTutor](https://github.com/HKUDS/DeepTutor) 负责大纲，先按它的文档配好模型并启动（`deeptutor serve --port 8001`），再运行：

```bash
DEEPTUTOR_URL=http://127.0.0.1:8001 npm run dev
```

DeepTutor 连不上时会自动退回本机 agent，课程文件的 `outlineBy` 字段记录了实际是谁规划的。

## 怎么工作

```
主题 + 背景 ─→ DeepTutor 排大纲 ─→ 本机 agent 补全成知识树 ─→ 逐个知识点出题（3 个并行）─→ data/courses/<id>.json
              /api/mastery-paths    关键词、摘要、先修关系       丢弃无解的题，每完成一个就存盘
              /topics/draft
```

- `server/agent.ts`：用 Vercel AI SDK 的 `HarnessAgent` 驱动 Claude Code。所有内置工具都关掉了，它只能输出符合 schema 的数据，不能读写你的文件或执行命令。
- `server/local-session.ts`：官方适配器默认跑在云端沙箱里，这个文件让它跑在本机，并沿用你自己的 `claude` 登录态。换 agent 或换成 Vercel Sandbox，只需要改这两个文件。
- `server/build.ts`：生成流程和提示词。中断后点「继续生成」会从缺的地方接着做。
- `shared/course.ts`：课程文件格式，以及六种题型（选择、判断、填空、配对、排序、滑块估算）的定义和校验。
- `src/`：界面。学习进度只存在浏览器里。

## 分享课程

- **发文件**：课程页点「分享」保存 `.shixue.json`，对方在果园里导入。文件不含你的进度。
- **发链接**：`npm run build`，再用 `HOST=0.0.0.0 npm start` 启动，同一网络的人就能打开 `http://你的IP:8787`。访客只能学习，不能生成或导入课程。不要在它前面加反向代理，否则所有访客都会被当成本机。

## 环境变量

| 变量 | 默认 | 作用 |
| --- | --- | --- |
| `DEEPTUTOR_URL` | 无 | DeepTutor 后端地址 |
| `DEEPTUTOR_TOKEN` | 无 | DeepTutor 开了登录时用的 Bearer token |
| `AGENT_MODEL` | `claude-sonnet-5-6` | 出题用的模型 |
| `BUILD_CONCURRENCY` | `3` | 同时出几个知识点的题 |
| `HOST` / `PORT` | `127.0.0.1` / `8787` | 服务地址 |

## 其他命令

`npm test` 检查内置课程的每道题都有解；`npm run build:demo` 打包成一个不需要后端的 HTML（`dist-demo/index.html`）。

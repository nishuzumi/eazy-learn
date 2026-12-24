# 本地版的 agent

本地版通过 Vercel AI SDK 的 `HarnessAgent` 驱动本机 agent。可选 Claude Code、Codex、OpenCode、Pi 或自定义接口。增加一个 agent 只改 `server/engines.ts` 和 `shared/settings.ts`。

| 文件 | 内容 |
|---|---|
| `server/agent.ts` | 按设置生成，校验回复符合 schema。每次调用是独立会话，每次重读设置 |
| `server/engines.ts` | 每个选项对应哪个 harness、用什么登录 |
| `server/local-session.ts` | 官方适配器默认跑在云端沙箱，这里让它们跑在本机，并沿用用户自己的登录 |
| `server/relay.ts` | Codex 适配器只把真密钥交给沙箱的网络代理，这里在 127.0.0.1 顶替那个代理，只认占位密钥，只转到规则里的地址 |
| `server/settings.ts` | 设置的读写 |

- 不是每个 harness 都支持结构化输出，所以统一把 JSON Schema 写进提示词，回来再校验。
- harness 的程序和状态放在 `~/.ai-sdk-harness`，第一次用 Claude Code 或 Codex 时下载。agent 的工作目录在 `.agent-workspace` 下，每次一个空文件夹，用完即删。
- 云端版不能用 harness，因为浏览器里跑不了进程。

## 没有工具

`server/agent.ts` 里 `activeTools: []` 是安全边界：**本机没有沙箱，不要打开。** 测试检查 OpenCode、Pi 和自定义接口的请求里没有工具。

- Codex 不支持隐藏工具，模型看得到，但一调用就被拒绝。
- **`package.json` 的 `overrides` 不要删。** 没有它，`@opencode/core` 会装成多份，适配器对文件系统的替换就不生效，OpenCode 会直接看本机文件。有测试把关。
- 没接 ACP：它要开网络端口，也不能关掉 agent 自带的工具，在没有沙箱的本机上不安全。

## 自定义接口

借 Pi 来跑，把用户填的地址登记成它的一个模型来源。协议由 `shared/detect.ts` 识别。

- **模型名要带 `custom/` 前缀**，否则和官方模型同名时会匹配到官方的，把密钥发到官方地址。
- 已存的密钥只发给原来的服务器，换了地址要重填（`keyFor`）。界面只知道有没有密钥，拿不到密钥本身。
- 没填密钥就什么都不带：有的接口不带能用，带错反而拒绝。

## 主人和访客

来自本机 IP 的请求就是主人（`server/index.ts` 的 `isOwner`），其余是访客。访客只能学习，看到的和分享出去的一样，看不到对话。

- **不要在前面加反向代理，也不要直接放到公网**：经过代理的请求都来自本机，所有访客都会变成主人。Vite 开发服务器也会转发请求，不要对外开放。
- 设置接口（`/api/settings`）和抓网址接口还检查 Host 头，**只认 localhost**。设置能改把内容和密钥发到哪里，这一步防止别的网站借 DNS 重绑定冒充主人，不要去掉。
- 写操作必须是 `application/json`，会触发浏览器的跨域预检，挡住其他网站代为发起。

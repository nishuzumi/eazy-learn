# 开发与运维

## 本地开发

直接运行 npm 命令需要 Node 24（`.node-version`）。Docker 镜像自带 Node。

| 命令 | 作用 |
|---|---|
| `npm start` | 构建并启动本地版，自动打开浏览器，默认 http://localhost:8787 ，被占用时往后找 |
| `npm run dev` | 开发模式，界面热更新 |
| `docker compose up -d --build` | 构建并启动本地版，http://127.0.0.1:8787 |
| `npm run build:cloud` | 打包云端版到 `dist-cloud/index.html` |

- 默认用 Claude Code，要先登录（`claude auth login`），它和 Claude 桌面应用的登录是分开的。
- Docker 使用宿主机网络，保留本地版按回环地址判断主人的逻辑。适用于 Linux，Docker Desktop 4.34 及以上需手动打开 host networking。端口冲突可用 `PORT=18787 docker compose up -d --build`。
- 容器以 `node` 用户运行，命名卷 `data` 挂载到 `/app/data`。备份时先停服务，保护好含密钥的 `settings.json`。`docker compose down` 保留卷，`docker compose down -v` 会删除卷。模型配置见[本地版说明](../README.zh.md#用-docker-运行本地版)。
- 云端版更新到 claude.ai 的 artifact，要声明 `sample`、`db`、`user`、`downloads` 四项能力，其中 `library` 路径只允许编辑者写。
- 改动直接提交到 `main`，不开 PR。推送后线上网站会自动更新，所以先跑完检查。

## 检查

```bash
npm test
npx tsc --noEmit
```

两个都要跑：测试不查类型，而三份数据层是否一致只有类型检查才知道。

- 仓库里没有浏览器自动化测试，界面改动要自己打开看。
- 要用真的 Postgres 测时，用 Docker 临时容器，只绑 127.0.0.1，用完停掉，不装在本机。
- 登录邮件能否送达、GitHub 授权后能否跳回，依赖 Better Auth，不作为待验证项；测登录后的功能和数据读写即可。
- 改了提示词或检查，要[用几个差别大的领域实际生成](product.md#生成)。

## 部署到 Railway

用 Railway 和它自带的 Postgres，不用 Vercel 和 Neon。入口是 `site/server.ts`，启动时自动建表；`site/config.ts` 检查配置，缺少或写错时不启动，日志里列出原因。

1. 新建项目，添加 Postgres，再从 GitHub 仓库添加一个服务。
2. 填写下面的服务设置，在 Networking 里生成域名。
3. 填写[环境变量](#网站版)并部署。

| 服务设置 | 值 |
|---|---|
| Build Command | `npm run build:site` |
| Start Command | `npm run start:site`。**必填**，否则会跑 `npm start`，那是本地版 |
| Healthcheck Path | `/api/health` |

这些设置填在 Railway 里，不在仓库里。不要用 `railway.json`：已被 Railway 弃用，新服务不读它；替代品是 `.railway/railway.ts`，只有一个服务，暂时用不上。

换平台时要改[限流用的请求头](modules/site.md#限流)。

### 域名

`learn.bytemahou.com`，DNS 在 Cloudflare，用灰云（仅 DNS），不开代理：Railway 签证书和认访客 IP 都更稳。换域名时一起改 `SITE_URL` 和 Google、GitHub 的回调地址。

## 环境变量

### 本地版

| 变量 | 默认 | 作用 |
|---|---|---|
| `PORT` | `8787` | 端口。指定后不会自动换 |
| `HOST` | `127.0.0.1` | 监听地址。`0.0.0.0` 让同一网络的人能打开，先看[主人和访客](modules/local-engines.md#主人和访客) |
| `DATA_DIR` | `data` | 本地版数据目录 |
| `BUILD_CONCURRENCY` | `3` | 同时出几个知识点的题 |
| `AGENT_MODEL` | 无 | 没在设置里保存过时，Claude Code 的出题和审核都用它 |
| `AGENT_WORKSPACE` | `.agent-workspace` | agent 的工作目录 |
| `DEEPTUTOR_URL` | 无 | [DeepTutor](https://github.com/HKUDS/DeepTutor) 后端地址，如 `http://127.0.0.1:8001` |
| `DEEPTUTOR_TOKEN` | 无 | DeepTutor 开了登录时用的 Bearer token |

各 agent 自己的密钥变量（如 `OPENAI_API_KEY`）也会生效。

### 网站版

| 变量 | 线上 | 作用 |
|---|---|---|
| `DATABASE_URL` | 必填 | `${{Postgres.DATABASE_URL}}` |
| `AUTH_SECRET` | 必填 | 至少 32 个字符，用 `openssl rand -base64 32` 生成。更换后所有人要重新登录 |
| `SITE_URL` | 用自己的域名时必填 | 须以 `https://` 开头。不填就用 Railway 的域名 |
| `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` | 三种登录至少一种 | 回调地址 `<网站地址>/api/auth/callback/google` |
| `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET` | 同上 | 回调地址 `<网站地址>/api/auth/callback/github` |
| `RESEND_API_KEY`、`MAIL_FROM` | 同上 | 用 Resend 发登录链接，`MAIL_FROM` 的域名要先验证 |
| `ADMIN_EMAILS` | 选填 | 管理员的登录邮箱，逗号分隔。不填就没有人能安装插件 |
| `PORT` | 平台提供 | 默认 8080 |

## 隐私说明

内容在 `site/privacy.ts`，网址是 `/privacy`。

**多存一种数据、换服务商或改保留时间，都要同步改隐私说明和里面的更新日期。** 同时确认：

- 新加的用户数据表带 `on delete cascade`，注销时一起删除。
- 含 IP 等信息的记录由 `sweep` 定期清理，期限和隐私说明一致。

用自己的域名部署时，按实际用到的服务修改。

## 增加示例课

示例课全部由系统生成，内容和图[不手工改](product.md#生成)：有错先改规则，再清空那一节重出。

1. 用系统生成课程，确认不含对话、资料和个人情况。
2. 把 JSON 放进 `examples/`，在 `src/samples.ts` 里登记。本地版直接读 `examples/`，另外两版靠登记，漏了测试会报。
3. 医疗、法规类课程，发布前对照现行原文核一遍。

## 已知问题

- **Windows 没试过。** 风险最大的是 `server/local-session.ts`：它用 `shell: true` 执行 harness 适配器给的命令，在 Windows 上会交给 `cmd.exe`。失败时先看这里。
- 运行时有两条警告，目前不影响使用：Claude Agent SDK 提示以后要设置 `settingsDelivery`；harness 提示没有设置 `WORKFLOW_ENCRYPTION_SECRET`，会话数据未加密。升级 `@ai-sdk/harness*` 时留意第一条。
- 导出的课程文件不带进度，云端版也没有整份导出，所以云端版的进度带不到本地版。
- DeepTutor 只在早期原型接过真实服务，之后流程改动很大，没有再测过。
- 运行代码[只在 Chromium 里试过](modules/code-and-plugins.md#运行-python)；部分[识图](modules/sources.md#实测)没有用真实模型试过。

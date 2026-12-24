# 网站版

后端 `site/app.ts` 只管登录和按用户存数据，**出题不经过服务器**。部署见 [operations](../operations.md#部署到-railway)。

## 登录

Better Auth，邮箱用 magic link，另有 Google 和 GitHub；没配置的不显示。

- **用户 id 只从登录状态取**，不要改成从请求里读。`src/browser.ts` 路径里的 id 不会发给服务器。
- 邮件里的链接先打开登录窗口，点了才用掉，因为邮箱的安全扫描会抢先打开链接。令牌放在 `#` 后面，不进服务器日志和 Referer。有效 15 分钟。
- 登录前在看的课，登录后回到那里（`open` 参数）。
- 退出登录会清掉浏览器里的进度和密钥，换人登录也会清掉进度（`belongTo`），避免并进别人的账号。

## 三种状态

| 状态 | `Status` | 能做什么 |
|---|---|---|
| 没登录 | `guest` | 学示例课和分享课的第 1 级，不能生成；进度只在内存里，不写 localStorage |
| 登录了，没填模型 | `needModel` | 学习、导入；不能新建、改编或另存副本 |
| 都有了 | `canCreate` | 全部 |

没填模型时 `canAsk` 仍为真：模型只存在浏览器里，换了设备没填，已出好的各级题仍要能学。

## 模型直连

`src/model.ts`。浏览器直接连用户填的接口，密钥只留在浏览器里，`http://localhost` 上的也能连。

- 浏览器不说明连不上的原因，`whyUnreachable` 按地址推测：本机模型没允许跨域，或 https 页面不能访问 http 地址。
- 因为要连任意接口，CSP 的 `connect-src` 不能收紧；脚本只许跑自己的（`vite.config.ts` 的 `guard`），以保护密钥。

## 存储

表由 `migrate` 在启动时建好，可重复运行：

| 表 | 内容 |
|---|---|
| `docs` | 和本地版[共用读写](../architecture.md#存在哪里)。每人的课程、对话、题目、进度和打开过的分享课，一份最多 2 MB，每人共 50 MB |
| `shares` | 分享码和分享内容 |
| `misses` | 输错分享码的次数 |
| `plugins` | 已安装的插件，全站共用 |

另有 Better Auth 自己的表。

- 进度带版本号（`rev`）：撞上就回 409 和最新的一份，浏览器合并后再写，不盖掉别的设备。
- 用户的数据靠外键 `on delete cascade` 随账号删除（`DELETE /api/account`）。**新加的用户数据表也要带上。**
- `sweep` 每小时清掉过期的登录状态和 IP 记录：限流的留 1 天，输错分享码的留 1 小时。

## 限流

按 `X-Real-IP` 认访客，这是 Railway 自己写的请求头，访客改不了。换平台时要改 `site/server.ts` 的 `ipHeader`，否则限流不准，或能被伪造的请求头绕过。次数记在数据库里，因为服务可能同时有几份在跑。

## 页面和响应头

`site/pages.ts`。禁止被任何网页嵌入，唯一例外见[代码隔离](code-and-plugins.md#隔离)。隐私说明在 `/privacy`，不运行脚本也能读，同步要求见 [operations](../operations.md#隐私说明)。

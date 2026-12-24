# 运行代码与插件

## 运行 Python

用 Pyodide，界面在 `src/Code.tsx`，运行在 `src/python/`。只在 Chromium 里试过。

- Python 本体由自己的网站提供，第一次运行时才下载；NumPy 等库从 jsDelivr 下载。qiskit 没有浏览器版。
- 点行首按钮是运行到那一步。点已经跑过的，会清空这段代码的变量，从头跑到那里。
- 同一节前面的代码先悄悄跑一遍，变量可以接着用。
- 题目里的代码答完才能运行，否则能直接看到答案。
- 语法高亮是自己写的（`src/python/paint.ts`），只管颜色，不改内容。
- 云端版打包成一个 HTML，放不下 Python，由 `src/python/none.ts` 顶替，代码只显示不能运行。

### 隔离

课程可能是别人分享的，代码不可信，所以跑在 `sandbox="allow-scripts"` 的 iframe（`public/python.html`）里的 Worker 中，碰不到密钥和登录状态，死循环也能停。

- 不要加 `allow-same-origin`，也不要放宽那一页的 CSP。
- sandbox 里开不了 module Worker，所以用 classic 的。`worker.js` 去掉 `importScripts`，否则 Pyodide 会拒绝运行。
- 线上的响应头禁止任何网页嵌入，只给 `/python.html` 放宽到同源（`site/pages.ts`），去掉就运行不了。

## 插件

给课程代码增加能用的库，列表在 `shared/plugins.ts`，目前只有 NumPy。只收官方内置的，不要让模型或课程文件带来列表外的库。

- 标准库以外的库都由插件提供，没装就不下载。「安装」只是允许使用，首次运行时才在各自浏览器里下载。
- **谁能装**：本地版是主人，存在 `data/plugins.json`；网站版是 `ADMIN_EMAILS` 里验证过的邮箱，存在 `plugins` 表。
- 卸载后，已载入的库卸不掉，所以整个运行环境重开。

### 出题时用不用

记在课程的 `plugins` 里，`use` 没有值是还没问过。

- 画大纲时告诉模型已安装哪些，由它建议。云端版不提供 `installedPlugins`，就不会建议。
- 装了的直接用；没装的，出题前问管理员一次。选了不用的课，之后装上，新出的题就会用。
- 出题要求在 `shared/tutor.ts` 的 `codeRule`。没用插件就只让用标准库；和写代码无关的课不放代码。
- 导出的课程只带插件名。对方是管理员又没装时，生成题目前会再问。

### 运行时没装

管理员会被问。选「暂不安装」后，这门课不再弹窗（记在浏览器里）。其他人看到「请联系管理员安装」。

/** 隐私说明。单独一个网页，不用运行脚本就能读。改了存储的内容、期限或用到的服务，这里要跟着改。 */
const UPDATED = '2026 年 12 月 24 日';

const PARTS: [title: string, items: string[]][] = [
  ['未登录时', [
    '可直接学习示例课程和他人分享的课程。学习进度只保留在当前页面，刷新后清除。',
  ]],
  ['登录后保存的数据', [
    '<b>账号</b>：邮箱；使用 Google 或 GitHub 登录时，还包括对方提供的名称、头像地址、账号标识和登录凭证，仅用于登录。',
    '<b>学习内容</b>：课程、对话、题目、学习进度，以及打开过的分享课程。',
    '<b>登录状态</b>：登录时间、IP 地址和浏览器信息。连续 30 天未使用后失效并清除。',
  ]],
  ['AI 模型', [
    '模型接口地址和密钥只保存在当前浏览器，不会发送到本站服务器。',
    '生成课程和提问时，相关内容由浏览器直接发送给所填写的模型服务，其处理方式以该服务的规定为准。',
  ]],
  ['分享课程', [
    '生成分享码后，持有分享码的人都能查看该课程。分享内容不包含对话和学习进度。',
    '停用分享码、删除课程或注销账号后，分享码立即失效。他人已另存的副本不受影响。',
  ]],
  ['Cookie 与访问记录', [
    'Cookie 仅用于保持登录。本站不使用广告或访问统计工具，也不出售数据。',
    '为防止滥用，登录和分享码接口会记录访问者的 IP 地址和次数，约 1 天后清除。',
  ]],
  ['使用的第三方服务', [
    '<b>Railway</b>：托管网站和数据库，服务器位于美国。',
    '<b>Resend</b>：发送登录邮件，会收到邮箱地址。',
    '<b>Google、GitHub</b>：仅在选择对应方式登录时使用。',
    '<b>jsDelivr</b>：运行需要扩展库的代码时，浏览器从该服务下载文件。',
  ]],
  ['删除数据', [
    '删除课程会同时删除其对话和题目。',
    '在「设置 → 账号」中可注销账号，账号、课程、学习进度和登录状态会立即从数据库中永久删除，无法恢复。',
    '维护网站和排查故障时，维护者可能接触到数据库中的数据。',
  ]],
];

export const PRIVACY = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>隐私说明 · 轻松学</title>
<style>
:root { color-scheme: light dark; --paper: light-dark(#ffffff, #1d1b1a); --ink: light-dark(#272220, #f1ece8); --soft: light-dark(#68605b, #b3aaa3); --act: light-dark(#cf4a0a, #f27a2e); }
* { box-sizing: border-box; }
body { margin: 0; background: var(--paper); color: var(--ink); font: 500 16px/1.75 'PingFang SC', 'HarmonyOS Sans SC', 'MiSans', 'Noto Sans SC', 'Microsoft YaHei', sans-serif; }
main { max-width: 680px; margin: 0 auto; padding: 40px 20px 64px; }
h1 { margin: 20px 0 4px; font-size: 32px; line-height: 1.2; }
h2 { margin: 32px 0 8px; font-size: 20px; line-height: 1.3; }
p { margin: 0; color: var(--soft); font-size: 14px; }
ul { margin: 0; padding-left: 20px; } li { margin: 6px 0; } li::marker { color: var(--soft); }
a { color: var(--act); font-weight: 700; text-underline-offset: 4px; } a:focus-visible { outline: 3px solid var(--act); outline-offset: 3px; }
</style>
</head>
<body><main>
<a href="/">轻松学</a>
<h1>隐私说明</h1>
<p>更新于 ${UPDATED}</p>
${PARTS.map(([title, items]) => `<h2>${title}</h2>\n<ul>\n${items.map(i => `<li>${i}</li>`).join('\n')}\n</ul>`).join('\n')}
</main></body>
</html>
`;

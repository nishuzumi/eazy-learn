/** 用 Resend 发登录链接。from 要用在 Resend 验证过的域名。 */
export const resend = (key: string, from: string) => async (email: string, link: string) => {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from, to: email, subject: '登录柿学',
      text: `打开这个链接登录柿学，15 分钟内有效，只能用一次：\n\n${link}\n\n不是你本人操作的话，不用理会这封邮件。`,
      html: `<p>点下面的按钮登录柿学，15 分钟内有效，只能用一次。</p><p><a href="${link}" style="display:inline-block;padding:12px 24px;border-radius:12px;background:#cf4a0a;color:#fff;font-weight:700;text-decoration:none">登录柿学</a></p><p style="color:#68605b">按钮打不开就复制这个地址：<br>${link}</p><p style="color:#68605b">不是你本人操作的话，不用理会这封邮件。</p>`,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  // 不把收件人写进日志
  if (!res.ok) throw new Error(`登录邮件没有发出去（${res.status}）`);
};

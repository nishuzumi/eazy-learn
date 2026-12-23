/** 用 Resend 发登录链接。from 要用在 Resend 验证过的域名。 */
export const resend = (key: string, from: string) => async (email: string, link: string) => {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from, to: email, subject: '登录轻松学',
      text: `请打开以下链接登录轻松学。链接 15 分钟内有效，仅可使用一次。\n\n${link}\n\n如非本人操作，请忽略此邮件。`,
      html: `<p>请点击下方按钮登录轻松学。链接 15 分钟内有效，仅可使用一次。</p><p><a href="${link}" style="display:inline-block;padding:12px 24px;border-radius:12px;background:#cf4a0a;color:#fff;font-weight:700;text-decoration:none">登录轻松学</a></p><p style="color:#68605b">如按钮无法打开，请复制以下链接：<br>${link}</p><p style="color:#68605b">如非本人操作，请忽略此邮件。</p>`,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  // 不把收件人写进日志
  if (!res.ok) throw new Error(`登录邮件发送失败（${res.status}）`);
};

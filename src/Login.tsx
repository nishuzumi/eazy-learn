import { useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { lang, t } from '../shared/i18n/index.ts';
import { Button } from './ui/button.tsx';
import { Dialog } from './ui/dialog.tsx';
import { Input } from './ui/surface.tsx';
import { loggedIn, loginWays, loginWith, sendLink, useLink as spend } from './web.ts';

type Props = { problem: string; /** 从邮件里的链接打开的。 */ token?: string };

/** 网站版的登录窗口。邮箱收登录链接，第一次登录就是注册，不设密码。 */
function Login({ problem, token, onClose }: Props & { onClose: () => void }) {
  const [ways, setWays] = useState<{ google: boolean; github: boolean; email: boolean } | null>(null);
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(problem);
  useEffect(() => { if (!token) loginWays().then(setWays, e => setError(e.message)); }, []);
  // 在同一个浏览器里点了邮件链接，回到这个页面就刷新成登录后的样子
  useEffect(() => {
    if (!sent) return;
    const look = () => { if (document.visibilityState === 'visible') void loggedIn().then(yes => { if (yes) location.reload(); }); };
    document.addEventListener('visibilitychange', look);
    addEventListener('focus', look);
    return () => { document.removeEventListener('visibilitychange', look); removeEventListener('focus', look); };
  }, [sent]);

  const run = async (job: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    await job().catch(e => setError(e.message));
    setBusy(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => sendLink(email.trim()).then(() => setSent(true)));
  };

  return (
    <Dialog title={t`登录`} onClose={onClose}>
    <div className="login">
      {token ? <>
        <p>{t`点击下方按钮完成登录。`}</p>
        <Button autoFocus disabled={busy} onClick={() => { setBusy(true); spend(token); }}>{t`登录`}</Button>
      </> : sent ? <>
        <p role="status">{t`登录链接已发到 `}<b>{email.trim()}</b>{t`，15 分钟内有效。`}</p>
        <p className="note">{t`未收到邮件？请检查垃圾邮件箱，或重新发送。`}</p>
        <Button variant="secondary" disabled={busy} onClick={() => run(() => sendLink(email.trim()))}>{t`重新发送`}</Button>
        <Button variant="link" onClick={() => { setSent(false); setError(''); }}>{t`更换邮箱`}</Button>
      </> : <>
        <p>{t`登录可创建课程、保存进度，并在多设备间同步。未登录时的进度不会同步到账号。`}</p>
        {ways?.email && (
          <form onSubmit={submit}>
            <label className="field"><b>{t`邮箱`}</b><Input type="email" required autoFocus autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
            <Button type="submit" disabled={busy}>{t`发送登录链接`}</Button>
          </form>
        )}
        {ways?.google && <Button variant="secondary" disabled={busy} onClick={() => run(() => loginWith('google'))}>{t`使用 Google 登录`}</Button>}
        {ways?.github && <Button variant="secondary" disabled={busy} onClick={() => run(() => loginWith('github'))}>{t`使用 GitHub 登录`}</Button>}
      </>}
      <p className="error" role="alert">{error}</p>
      <a className="textlink" href={`/privacy?lang=${lang()}`} target="_blank">{t`隐私说明`}</a>
    </div>
    </Dialog>
  );
}

let close: (() => void) | undefined;
export function showLogin(props: Props) {
  close?.();
  const box = document.body.appendChild(document.createElement('div'));
  const root = createRoot(box);
  close = () => { close = undefined; root.unmount(); box.remove(); };
  root.render(<Login {...props} onClose={() => close?.()} />);
}

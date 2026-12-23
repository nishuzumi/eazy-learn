import { useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from './ui/button.tsx';
import { Dialog } from './ui/dialog.tsx';
import { Input } from './ui/surface.tsx';
import { loggedIn, loginWays, loginWithGithub, sendLink, useLink as spend } from './web.ts';

type Props = { problem: string; /** 从邮件里的链接打开的。 */ token?: string };

/** 网站版的登录窗口。邮箱收登录链接，第一次登录就是注册，不设密码。 */
function Login({ problem, token, onClose }: Props & { onClose: () => void }) {
  const [ways, setWays] = useState<{ github: boolean; email: boolean } | null>(null);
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
    <Dialog title="登录" onClose={onClose}>
    <div className="login">
      {token ? <>
        <p>点下面的按钮完成登录。</p>
        <Button autoFocus disabled={busy} onClick={() => { setBusy(true); spend(token); }}>登录</Button>
      </> : sent ? <>
        <p role="status">登录链接已发到 <b>{email.trim()}</b>。打开邮件点链接就能登录，15 分钟内有效。</p>
        <p className="note">没收到的话，看看垃圾邮件，或者重新发送。</p>
        <Button variant="secondary" disabled={busy} onClick={() => run(() => sendLink(email.trim()))}>重新发送</Button>
        <Button variant="link" onClick={() => { setSent(false); setError(''); }}>换个邮箱</Button>
      </> : <>
        <p>登录后可以生成自己的课程，课程和进度都会保存，换设备也能接着学。登录前学的进度不会带过来。</p>
        {ways?.email && (
          <form onSubmit={submit}>
            <label className="field"><b>邮箱</b><Input type="email" required autoFocus autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
            <Button type="submit" disabled={busy}>发送登录链接</Button>
          </form>
        )}
        {ways?.github && <Button variant="secondary" disabled={busy} onClick={() => run(loginWithGithub)}>用 GitHub 登录</Button>}
      </>}
      <p className="error" role="alert">{error}</p>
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

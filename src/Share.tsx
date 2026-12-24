import { Link2, Lock } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { t } from '../shared/i18n/index.ts';
import { finished, promptOf, type Session } from '../shared/course.ts';
import { codeOf, showCode } from '../shared/share.ts';
import { counts, useProgress } from './progress.ts';
import { exportCourse, getShare, openCode, publish, saveFile, share, stopShare, type ShareState, type Status } from './api.ts';
import { Button } from './ui/button.tsx';
import { Dialog } from './ui/dialog.tsx';
import { Input, Textarea } from './ui/surface.tsx';

export function Share({ session: { course, mine, published, chat }, status, onChanged, onClose }: { session: Session; status: Status | null; onChanged: () => void; onClose: () => void }) {
  const [said, setSaid] = useState('');
  const act = (job: Promise<unknown>, done: string) => job.then(() => setSaid(done), e => setSaid(e.message));
  const [prompt, setPrompt] = useState(() => (mine ? promptOf(course, chat) : ''));
  const online = !!(status?.codes || (mine && status?.canPublish));
  const progress = useProgress();
  const full = finished(course, progress.marks[course.id]);
  const { done, total } = counts(progress, course);
  const theirs = codeOf(course.id);
  const coded = mine && !!status?.codes;
  const [now, setNow] = useState<ShareState | null>(null);
  useEffect(() => { if (coded) getShare(course.id).then(setNow, e => setSaid(e.message)); }, []);
  return (
    <Dialog title={t`分享课程`} onClose={onClose}>
        {now && <p className="seen" role="status">{now.code ? <><Link2 />{t`持有分享码的人可见`}</> : <><Lock />{t`仅自己可见`}</>}</p>}
        <p>{full ? t`已学完全部内容，将分享完整课程和各级题目，可作为母本供他人改编。` : t`目前只能分享大纲，对方使用自己的模型生成题目。全部通关后可分享完整课程。`}</p>
        <p className="note">{full ? t`不含对话和学习进度。` : t`已通关 ${done} / ${total}，跳过的不计入。不含对话和学习进度。`}</p>
        {coded && now && <MyCode id={course.id} now={now} act={act} onNow={s => { setNow(s); onChanged(); }} />}
        {status?.codes && !mine && theirs && <Code code={theirs} act={act} />}
        {mine && status?.canPublish && (published
          ? <>
              <p>{t`已发布到课程库，所有可访问本页面的用户均可学习。`}</p>
              <Button autoFocus onClick={() => act(publish(course.id, true).then(onChanged), t`已更新`)}>{t`更新课程库版本`}</Button>
              <Button variant="secondary" onClick={() => act(publish(course.id, false).then(onChanged), t`已取消发布`)}>{t`取消发布`}</Button>
            </>
          : <>
              <p>{t`发布后，可访问本页面的用户均可学习。页面默认仅自己可见，需在 Claude 的分享菜单中开放访问权限。`}</p>
              <Button autoFocus onClick={() => act(publish(course.id, true).then(onChanged), t`已发布到课程库`)}>{t`发布到课程库`}</Button>
            </>)}
        {mine && <label className="field"><b>{t`创建提示词`}</b>
          <Textarea className="rounded-xl border-2 border-border bg-card px-3.5 py-2.5 focus:border-primary" rows={3} maxLength={4000} value={prompt} onChange={e => { setSaid(''); setPrompt(e.target.value); }} />
          <small className="note">{t`可修改，仅影响导出的文件`}</small>
        </label>}
        <Button autoFocus={!online} variant={online ? 'secondary' : undefined} onClick={() => act(exportCourse(course.id, prompt).then(c => saveFile(`${course.title}.shixue.json`, JSON.stringify(c, null, 2))), t`已保存，可通过「导入课程」打开`)}>{t`导出课程文件`}</Button>
        <p role="status" className="note">{said}</p>
    </Dialog>
  );
}

type Act = (job: Promise<unknown>, done: string) => Promise<void>;

function Code({ code, act }: { code: string; act: Act }) {
  const link = `${location.origin}/#read-s-${code.toLowerCase()}`;
  return (
    <>
      <p className="code" aria-label={t`分享码`}>{showCode(code)}</p>
      <Button autoFocus onClick={() => act(navigator.clipboard.writeText(link), t`链接已复制，无需登录即可打开`)}>{t`复制链接`}</Button>
      <Button variant="secondary" onClick={() => act(navigator.clipboard.writeText(showCode(code)), t`分享码已复制`)}>{t`复制分享码`}</Button>
    </>
  );
}

/** 自己的课：生成、更新、停用。 */
function MyCode({ id, now, act, onNow }: { id: string; now: ShareState; act: Act; onNow: (s: ShareState) => void }) {
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const run = (job: Promise<ShareState>, done: string) => {
    setBusy(true);
    setStopping(false);
    void act(job.then(onNow), done).then(() => setBusy(false));
  };
  if (!now.code) return <Button autoFocus disabled={busy} onClick={() => run(share(id), '')}>{t`生成分享码`}</Button>;
  return (
    <>
      <Code code={now.code} act={act} />
      {now.stale && <>
        <p className="note">{t`分享内容有更新。`}</p>
        <Button variant="secondary" disabled={busy} onClick={() => run(share(id), t`已更新，分享码不变`)}>{t`同步更新`}</Button>
      </>}
      {stopping
        ? <><p>{t`停用后，该分享码和链接将永久失效。`}</p><div className="acts"><Button variant="destructive" size="sm" disabled={busy} onClick={() => run(stopShare(id), t`已停用`)}>{t`停用`}</Button><Button variant="outline" size="sm" autoFocus onClick={() => setStopping(false)}>{t`取消`}</Button></div></>
        : <Button variant="link" disabled={busy} onClick={() => setStopping(true)}>{t`停用分享码`}</Button>}
    </>
  );
}

/** 输入别人给的分享码，也认整条链接。 */
export function EnterCode({ onOpen, onClose }: { onOpen: (id: string) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    await openCode(text).then(r => onOpen(r.id), e => setError(e.message));
    setBusy(false);
  };
  return (
    <Dialog title={t`输入分享码`} onClose={onClose}>
      <form className="login" onSubmit={submit}>
        <Input aria-label={t`分享码`} required autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="K7QM-4XRP" value={text} onChange={e => setText(e.target.value)} />
        <Button type="submit" disabled={busy}>{t`打开课程`}</Button>
      </form>
      <p className="error" role="alert">{error}</p>
    </Dialog>
  );
}

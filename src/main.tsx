import '@fontsource-variable/nunito/index.css';
import './styles.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Listed } from '../shared/course.ts';
import { boot, getStatus, importCourse, listCourses, listExamples, openExample, removeCourse, startSession, type Example, type Status } from './api.ts';
import { Composer } from './Chat.tsx';
import { Fruit } from './Fruit.tsx';
import { counts, streak, useProgress } from './progress.ts';
import { Study } from './Study.tsx';

/** 路由只有两种：空地址是新对话，#c-<课程 id> 是一次学习。 */
const fromHash = () => /^#c-([a-z0-9-]+)$/.exec(location.hash)?.[1] ?? null;
const go = (id: string | null) => { location.hash = id ? `c-${id}` : ''; };

function App() {
  const progress = useProgress();
  const [id, setId] = useState(fromHash);
  const [courses, setCourses] = useState<Listed[] | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [menu, setMenu] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const reload = useCallback(() => listCourses().then(c => { setCourses(c); setError(''); }, e => setError(e.message)), []);
  useEffect(() => {
    void reload();
    getStatus().then(setStatus, () => {});
    const on = () => { setId(fromHash()); setMenu(false); void reload(); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);

  const owner = status?.canCreate ?? true;
  const open = (job: Promise<{ id: string }>) => job.then(r => go(r.id), e => setError(e.message));
  const drop = async (cid: string) => {
    setRemoving(null);
    await removeCourse(cid).then(() => { if (cid === id) go(null); return reload(); }, e => setError(e.message));
  };

  const mine = (courses ?? []).filter(c => c.mine);
  const others = (courses ?? []).filter(c => !c.mine);
  const row = (c: Listed) => {
    const n = counts(progress, c);
    return (
      <li key={c.id}>
        {removing === c.id ? (
          <div className="sure"><span>删除「{c.title}」？</span><button onClick={() => drop(c.id)}>删除</button><button autoFocus onClick={() => setRemoving(null)}>保留</button></div>
        ) : (
          <>
            <button className="go" aria-current={c.id === id} onClick={() => go(c.id)}><span>{c.title}</span>{n.total > 0 && <small>{n.done}/{n.total}</small>}</button>
            {c.mine && <button className="del" aria-label={`删除${c.title}`} onClick={() => setRemoving(c.id)}><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg></button>}
          </>
        )}
      </li>
    );
  };

  return (
    <div className={`app ${menu ? 'menu' : ''}`}>
      <button className="icon burger" aria-label="菜单" aria-expanded={menu} onClick={() => setMenu(!menu)}><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16" /></svg></button>
      <nav className="side">
        <button className="logo" onClick={() => go(null)}><Fruit state="done" mood="happy" size={30} />柿学</button>
        {owner && <button className="new" aria-current={!id} onClick={() => go(null)}>新的学习</button>}
        <h2>我的课程</h2>
        <ul>{mine.map(row)}</ul>
        {!mine.length && !error && <p className="note">{courses ? '还没有课程' : '正在读取…'}</p>}
        {others.length > 0 && <><h2>课程库</h2><ul>{others.map(row)}</ul></>}
        {error && <p className="error" role="alert">{error}</p>}
        <footer>
          {owner && <button onClick={() => file.current!.click()}>导入课程</button>}
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={e => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void open(f.text().then(JSON.parse).catch(() => { throw new Error('这不是有效的课程文件'); }).then(importCourse));
          }} />
          <p className="note">连续 {streak(progress.days)} 天，{progress.xp} 经验</p>
          {status?.planner && <p className="note">大纲：{status.planner}</p>}
        </footer>
      </nav>
      <main className="main">{id ? <Study key={id} id={id} status={status} onChanged={reload} /> : <Start owner={owner} onOpen={open} />}</main>
    </div>
  );
}

function Start({ owner, onOpen }: { owner: boolean; onOpen: (job: Promise<{ id: string }>) => void }) {
  const [examples, setExamples] = useState<Example[]>([]);
  useEffect(() => { listExamples().then(setExamples, () => {}); }, []);
  return (
    <div className="center">
      <h1><Fruit state="done" mood="happy" size={52} />{owner ? '想学点什么？' : '从侧栏选一门课'}</h1>
      {owner && <Composer autoFocus placeholder="说说你想学的东西，以及你现在的基础" onSend={text => startSession(text).then(r => go(r.id))} />}
      {examples.map(e => <p className="note" key={e.id}>想先看看成品？<button className="link" onClick={() => onOpen(openExample(e.id))}>打开示例：{e.title}</button></p>)}
    </div>
  );
}

boot(() => createRoot(document.getElementById('root')!).render(<App />));

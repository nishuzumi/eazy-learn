import '@fontsource-variable/nunito/index.css';
import './styles.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Course } from '../shared/course.ts';
import { getStatus, importCourse, listCourses, listExamples, openExample, removeCourse, startSession, type Example, type Status } from './api.ts';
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
  const [courses, setCourses] = useState<Course[]>([]);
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
    await removeCourse(cid).then(() => { if (cid === id) go(null); }, e => setError(e.message));
    void listCourses().then(setCourses);
  };

  return (
    <div className={`app ${menu ? 'menu' : ''}`}>
      <button className="icon burger" aria-label="菜单" aria-expanded={menu} onClick={() => setMenu(!menu)}><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16" /></svg></button>
      <nav className="side">
        <button className="logo" onClick={() => go(null)}><Fruit state="done" mood="happy" size={30} />柿学</button>
        {owner && <button className="new" aria-current={!id} onClick={() => go(null)}>新的学习</button>}
        <h2>我的课程</h2>
        <ul>
          {courses.map(c => {
            const n = counts(progress, c);
            return (
              <li key={c.id}>
                {removing === c.id ? (
                  <div className="sure"><span>删除「{c.title}」？</span><button onClick={() => drop(c.id)}>删除</button><button autoFocus onClick={() => setRemoving(null)}>保留</button></div>
                ) : (
                  <>
                    <button className="go" aria-current={c.id === id} onClick={() => go(c.id)}><span>{c.title}</span>{n.total > 0 && <small>{n.done}/{n.total}</small>}</button>
                    {owner && <button className="del" aria-label={`删除${c.title}`} onClick={() => setRemoving(c.id)}><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg></button>}
                  </>
                )}
              </li>
            );
          })}
        </ul>
        {!courses.length && !error && <p className="note">还没有课程</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <footer>
          {owner && <button onClick={() => file.current!.click()}>导入课程</button>}
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={e => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void open(f.text().then(JSON.parse).catch(() => { throw new Error('这不是有效的课程文件'); }).then(importCourse));
          }} />
          <p className="note">连续 {streak(progress.days)} 天，{progress.xp} 经验</p>
          {status && <p className="note">大纲：{status.deeptutor ? 'DeepTutor' : '本机 agent'}</p>}
        </footer>
      </nav>
      <main className="main">{id ? <Study key={id} id={id} owner={owner} onChanged={reload} /> : <Start owner={owner} onOpen={open} />}</main>
    </div>
  );
}

function Start({ owner, onOpen }: { owner: boolean; onOpen: (job: Promise<{ id: string }>) => void }) {
  const [examples, setExamples] = useState<Example[]>([]);
  useEffect(() => { if (owner) listExamples().then(setExamples, () => {}); }, [owner]);
  if (!owner) return <div className="center"><h1>从左侧选一门课开始学</h1></div>;
  return (
    <div className="center">
      <h1><Fruit state="done" mood="happy" size={52} />想学点什么？</h1>
      <Composer autoFocus placeholder="说说你想学的东西，以及你现在的基础" onSend={text => startSession(text).then(r => go(r.id))} />
      {examples.map(e => <p className="note" key={e.id}>想先看看成品？<button className="link" onClick={() => onOpen(openExample(e.id))}>打开示例：{e.title}</button></p>)}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);

import '@fontsource-variable/nunito/index.css';
import 'katex/dist/katex.min.css';
import './styles.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Listed } from '../shared/course.ts';
import { boot, getStatus, importCourse, listCourses, listExamples, openExample, removeCourse, startSession, type Example, type Status } from './api.ts';
import { Composer } from './Chat.tsx';
import { Fruit } from './Fruit.tsx';
import { counts, streak, useProgress } from './progress.ts';
import { Courses } from './Outline.tsx';
import { Study, type View } from './Study.tsx';

/** 路由：空地址是新对话，#courses 是全部课程，#c-<id> 是一门课的知识图，#read-<id> 是它的闯关地图。 */
type Route = { page: 'new' | 'courses' } | { page: 'course'; id: string; view: View };
function fromHash(): Route {
  if (location.hash === '#courses') return { page: 'courses' };
  const m = /^#(c|read)-([a-z0-9-]+)$/.exec(location.hash);
  return m ? { page: 'course', id: m[2], view: m[1] === 'c' ? 'graph' : 'read' } : { page: 'new' };
}
const go = (hash: string) => { location.hash = hash; };
const goCourse = (id: string, view: View = 'graph') => go(`${view === 'graph' ? 'c' : 'read'}-${id}`);

function App() {
  const progress = useProgress();
  const [route, setRoute] = useState(fromHash);
  const id = route.page === 'course' ? route.id : null;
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
    const on = () => { setRoute(fromHash()); setMenu(false); void reload(); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);

  const owner = status?.canCreate ?? true;
  const open = (job: Promise<{ id: string }>) => job.then(r => goCourse(r.id), e => setError(e.message));
  const drop = async (cid: string) => {
    setRemoving(null);
    await removeCourse(cid).then(() => { if (cid === id) go(''); return reload(); }, e => setError(e.message));
  };

  const mine = (courses ?? []).filter(c => c.mine);
  const row = (c: Listed) => {
    const n = counts(progress, c);
    return (
      <li key={c.id}>
        {removing === c.id ? (
          <div className="sure"><span>删除「{c.title}」？</span><button onClick={() => drop(c.id)}>删除</button><button autoFocus onClick={() => setRemoving(null)}>保留</button></div>
        ) : (
          <>
            <button className="go" aria-current={c.id === id} onClick={() => goCourse(c.id, c.build.phase === 'ready' ? 'read' : 'graph')}><span>{c.title}</span>{n.total > 0 && <small>{n.done}/{n.total}</small>}</button>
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
        <button className="logo" onClick={() => go('')}><Fruit state="done" mood="happy" size={30} />柿学</button>
        {owner && <button className="new" aria-current={route.page === 'new'} onClick={() => go('')}>新的学习</button>}
        <button aria-current={route.page === 'courses'} onClick={() => go('courses')}>全部课程</button>
        <h2>学习对话</h2>
        <ul>{mine.map(row)}</ul>
        {!mine.length && !error && <p className="note">{courses ? '还没有对话' : '正在读取…'}</p>}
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
      <main className="main">
        {route.page === 'course' ? <Study key={route.id} id={route.id} view={route.view} onView={v => goCourse(route.id, v)} status={status} onChanged={reload} />
          : route.page === 'courses' || !owner ? <Courses courses={courses} onOpen={cid => goCourse(cid, 'read')}><Examples have={courses} onOpen={open} /></Courses>
          : <Start onOpen={open} />}
      </main>
    </div>
  );
}

type Open = (job: Promise<{ id: string }>) => void;

function Start({ onOpen }: { onOpen: Open }) {
  return (
    <div className="center">
      <h1><Fruit state="done" mood="happy" size={52} />想学点什么？</h1>
      <Composer autoFocus placeholder="说说你想学的东西，以及你现在的基础" onSend={text => startSession(text).then(r => goCourse(r.id))} />
      <Examples onOpen={onOpen} />
    </div>
  );
}

/** 示例课入口；已经在列表里的不再重复。 */
function Examples({ have, onOpen }: { have?: Listed[] | null; onOpen: Open }) {
  const [examples, setExamples] = useState<Example[]>([]);
  useEffect(() => { listExamples().then(setExamples, () => {}); }, []);
  return examples.filter(e => !have?.some(c => c.id === e.id)).map(e => (
    <p className="note" key={e.id}>想先看看成品？<button className="link" onClick={() => onOpen(openExample(e.id))}>打开示例：{e.title}</button></p>
  ));
}

boot(() => createRoot(document.getElementById('root')!).render(<App />));

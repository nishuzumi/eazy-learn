import '@fontsource-variable/nunito/index.css';
import 'katex/dist/katex.min.css';
import './styles.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LEVELS, type Listed } from '../shared/course.ts';
import { boot, getStatus, importCourse, listCourses, listExamples, openExample, removeCourse, startSession, type Example, type Status } from './api.ts';
import { Composer } from './Chat.tsx';
import { Fruit } from './Fruit.tsx';
import { counts, setNeed, streak, useProgress } from './progress.ts';
import { Courses } from './Outline.tsx';
import { Scenery } from './Scene.tsx';
import { Study, type View } from './Study.tsx';
import { BookOpen, FileUp, Menu, Plus, X } from 'lucide-react';
import { Button } from './ui/button.tsx';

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
    getStatus().then(s => { setNeed(s.canAsk ? LEVELS.length : 1); setStatus(s); }, () => {});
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
          <div className="sure"><span>删除「{c.title}」？</span><Button variant="destructive" size="sm" onClick={() => drop(c.id)}>删除</Button><Button variant="outline" size="sm" autoFocus onClick={() => setRemoving(null)}>保留</Button></div>
        ) : (
          <>
            <Button variant="ghost" size="sm" className="go" aria-current={c.id === id} onClick={() => goCourse(c.id, c.build.phase === 'ready' ? 'read' : 'graph')}><span>{c.title}</span>{n.total > 0 && <small>{n.done}/{n.total}</small>}</Button>
            {c.mine && <Button variant="ghost" size="icon" className="del" aria-label={`删除${c.title}`} onClick={() => setRemoving(c.id)}><X /></Button>}
          </>
        )}
      </li>
    );
  };

  return (
    <div className={`app ${menu ? 'menu' : ''}`}>
      <Button variant="ghost" size="icon" className="burger hidden max-[760px]:inline-flex" aria-label="菜单" aria-expanded={menu} onClick={() => setMenu(!menu)}><Menu /></Button>
      <nav className="side">
        <button className="logo" onClick={() => go('')}><Fruit state="done" mood="happy" size={30} />柿学</button>
        {owner && <Button variant="outline" size="sm" className="mt-2.5 justify-start" aria-current={route.page === 'new'} onClick={() => go('')}><Plus />新的学习</Button>}
        <Button variant="ghost" size="sm" className="mt-1.5 justify-start" aria-current={route.page === 'courses'} onClick={() => go('courses')}><BookOpen />全部课程</Button>
        <h2>学习对话</h2>
        <ul>{mine.map(row)}</ul>
        {!mine.length && !error && <p className="note">{courses ? '还没有对话' : '正在读取…'}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <footer>
          {owner && <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => file.current!.click()}><FileUp />导入课程</Button>}
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={e => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void open(f.text().then(JSON.parse).catch(() => { throw new Error('这不是有效的课程文件'); }).then(importCourse));
          }} />
          <p className="score">
            <span><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#f0661a" d="M13 1c1 5 7 7 7 14a8 8 0 0 1-16 0c0-4 2-6 4-9 1 2 2 3 3 3 1-3 1-5 2-8Z" /><path fill="#ffc24a" d="M12 12c1 3 4 4 4 7a4 4 0 0 1-8 0c0-3 3-4 4-7Z" /></svg>{streak(progress.days)} 天连续</span>
            <span><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#f2b01e" d="M12 1l3.2 7 7.6.8-5.7 5.1 1.6 7.5L12 17.6 5.3 21.4l1.6-7.5L1.2 8.8 8.8 8Z" /></svg>{progress.xp} 经验</span>
          </p>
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
    <div className="center start">
      <Scenery />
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
    <p className="note" key={e.id}>想先看看成品？<Button variant="link" onClick={() => onOpen(openExample(e.id))}>打开示例：{e.title}</Button></p>
  ));
}

boot(() => createRoot(document.getElementById('root')!).render(<App />));

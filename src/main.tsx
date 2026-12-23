import '@fontsource-variable/nunito/index.css';
import 'katex/dist/katex.min.css';
import './styles.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LEVELS, type Listed } from '../shared/course.ts';
import { boot, getStatus, importCourse, listCourses, listExamples, login, openExample, removeCourse, startSession, type Example, type Status } from './api.ts';
import { Composer } from './Chat.tsx';
import { Fruit } from './Fruit.tsx';
import { counts, due, setNeed, useProgress } from './progress.ts';
import { Courses } from './Outline.tsx';
import { CourseId } from './plugins.ts';
import { SettingsDialog } from './Settings.tsx';
import { Study, type View } from './Study.tsx';
import { BookOpen, FileUp, Menu, Plus, Settings, X } from 'lucide-react';
import { Score } from './Score.tsx';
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
  const [setting, setSetting] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const reload = useCallback(() => listCourses().then(c => { setCourses(c); setError(''); }, e => setError(e.message)), []);
  const readStatus = () => getStatus().then(s => { setNeed(s.canAsk ? LEVELS.length : 1); setStatus(s); }, () => {});
  useEffect(() => {
    void reload();
    void readStatus();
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
    const stale = status?.canAsk ? due(progress, c).length : 0;
    return (
      <li key={c.id}>
        {removing === c.id ? (
          <div className="sure"><span>删除「{c.title}」？</span><Button variant="destructive" size="sm" onClick={() => drop(c.id)}>删除</Button><Button variant="outline" size="sm" autoFocus onClick={() => setRemoving(null)}>保留</Button></div>
        ) : (
          <>
            <Button variant="ghost" size="sm" className="go" aria-current={c.id === id} onClick={() => goCourse(c.id, c.build.phase === 'ready' ? 'read' : 'graph')}><span>{c.title}</span>{stale > 0 ? <small className="stale">复习 {stale}</small> : n.total > 0 && <small>{n.done}/{n.total}</small>}</Button>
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
        <button className="logo" onClick={() => go('')}><Fruit state="done" size={28} />柿学</button>
        {owner && <Button variant="outline" size="sm" className="mt-2.5 justify-start" aria-current={route.page === 'new'} onClick={() => go('')}><Plus />新的学习</Button>}
        <Button variant="ghost" size="sm" className="mt-1.5 justify-start" aria-current={route.page === 'courses'} onClick={() => go('courses')}><BookOpen />全部课程</Button>
        {!status?.guest && <h2>学习对话</h2>}
        <ul>{mine.map(row)}</ul>
        {!mine.length && !status?.guest && !error && <p className="note">{courses ? '还没有对话' : '正在读取…'}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <footer>
          {owner && <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => file.current!.click()}><FileUp />导入课程</Button>}
          {status?.guest && <div className="guest">
            <p className="note">没有登录，进度不会保存，刷新或关掉页面就没了。</p>
            <Button size="md" onClick={() => login()}>登录</Button>
          </div>}
          {status?.engine && <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => setSetting(true)}><Settings />设置</Button>}
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={e => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void open(f.text().then(JSON.parse).catch(() => { throw new Error('这不是有效的课程文件'); }).then(importCourse));
          }} />
          {route.page !== 'course' && <Score />}
        </footer>
      </nav>
      <main className="main">
        {route.page === 'course' ? <CourseId value={route.id}><Study key={route.id} id={route.id} view={route.view} onView={v => goCourse(route.id, v)} status={status} onChanged={reload} /></CourseId>
          : route.page === 'courses' || !owner ? <Courses courses={courses} guest={status?.guest} onOpen={cid => goCourse(cid, 'read')}>
              {status?.guest ? <p className="note">这是示例课。想学别的，<Button variant="link" onClick={() => login()}>登录</Button>后说说想学什么，就能生成自己的课程。</p> : <Examples have={courses} onOpen={open} />}
            </Courses>
          : <Start onOpen={open} />}
      </main>
      {setting && <SettingsDialog onClose={() => setSetting(false)} onSaved={readStatus} />}
    </div>
  );
}

type Open = (job: Promise<{ id: string }>) => void;

function Start({ onOpen }: { onOpen: Open }) {
  return (
    <div className="center start">
      <h1>想学点什么？</h1>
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

import './lang.ts';
import '@fontsource-variable/nunito/index.css';
import 'katex/dist/katex.min.css';
import './styles.css';
import './motion.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LEVELS, type Listed } from '../shared/course.ts';
import { boot, getStatus, importCourse, listCourses, listExamples, login, openExample, removeCourse, startSession, type Example, type Status } from './api.ts';
import { Attached, AttachButton, useAttach } from './Attach.tsx';
import { Composer } from './Chat.tsx';
import { Fruit } from './Fruit.tsx';
import { counts, due, setNeed, useProgress } from './progress.ts';
import { LANGS, switchLang } from './lang.ts';
import { retry } from './retry.ts';
import { lang, t } from '../shared/i18n/index.ts';
import { Library } from './Library.tsx';
import { Courses } from './Outline.tsx';
import { applyPlugins, CourseId } from './plugins.ts';
import { SettingsDialog } from './Settings.tsx';
import { Study, type View } from './Study.tsx';
import { BookOpen, FileUp, Languages, LibraryBig, Link2, Menu, Ticket, Plus, Settings, X } from 'lucide-react';
import { Score } from './Score.tsx';
import { EnterCode } from './Share.tsx';
import { Button } from './ui/button.tsx';

/** 路由：空地址是新对话，还不能建课的人看到的是全部课程；#new 总是新对话，#courses 是全部课程，#c-<id> 是一门课的知识图，#read-<id> 是它的闯关地图，后面可以带 /<知识点 id>。#library 是知识库，后面可以带 /<词条>。 */
type Route = { page: 'home' | 'new' | 'courses' } | { page: 'library'; at?: string } | { page: 'course'; id: string; view: View; at?: string };
const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return undefined; } };
function fromHash(): Route {
  if (location.hash === '#new') return { page: 'new' };
  if (location.hash === '#courses') return { page: 'courses' };
  const word = /^#library(?:\/(.+))?$/.exec(location.hash);
  if (word) return { page: 'library', at: word[1] && decode(word[1]) };
  const m = /^#(c|read)-([a-z0-9-]+)(?:\/([\w%.~-]+))?$/.exec(location.hash);
  return m ? { page: 'course', id: m[2], view: m[1] === 'c' ? 'graph' : 'read', at: m[3] && decode(m[3]) } : { page: 'home' };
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
  const [entering, setEntering] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const showCourses = (c: Listed[]) => { setCourses(c); setError(''); };
  const showStatus = (s: Status) => { setNeed(s.canAsk ? LEVELS.length : 1); applyPlugins(s); setStatus(s); };
  const reload = useCallback(() => listCourses().then(showCourses, e => setError(e.message)), []);
  const readStatus = () => getStatus().then(showStatus, () => {});
  useEffect(() => {
    const stop = [retry(listCourses, showCourses, e => setError(e.message)), retry(getStatus, showStatus)];
    const on = () => { setRoute(fromHash()); setMenu(false); if (!location.hash.startsWith('#library/')) void reload(); };
    addEventListener('hashchange', on);
    return () => { removeEventListener('hashchange', on); stop.forEach(f => f()); };
  }, []);

  // 权限没读到之前什么都不显示，免得先闪出建课页
  const owner = !!status?.canCreate;
  /** 网站版建课前还差哪一步。入口照样给，进去再提示。 */
  const need = status?.guest ? { text: t`创建课程需登录并配置模型`, action: t`登录`, go: () => login() }
    : status?.needModel ? { text: t`创建课程需配置模型`, action: t`配置模型`, go: () => setSetting(true) } : undefined;
  const making = route.page === 'new' && (owner || !!need) || route.page === 'home' && owner;
  const open = (job: Promise<{ id: string }>) => job.then(r => goCourse(r.id), e => setError(e.message));
  const drop = async (cid: string) => {
    setRemoving(null);
    await removeCourse(cid).then(() => { if (cid === id) go(''); return reload(); }, e => setError(e.message));
  };

  const levels = (c: Listed) => counts(progress, c).levels;
  const mine = (courses ?? []).filter(c => c.mine || c.joined);
  const other = lang() === 'zh' ? 'en' : 'zh';
  const row = (c: Listed) => {
    const n = counts(progress, c);
    const stale = status?.canAsk ? due(progress, c).length : 0;
    return (
      <li key={c.id}>
        {removing === c.id ? (
          <div className="sure"><span>{c.joined ? t`从列表移除「${c.title}」？` : t`删除「${c.title}」？`}{levels(c) > 0 && t`知识库中来自本课程的内容将同步移除。`}</span><Button variant="destructive" size="sm" onClick={() => drop(c.id)}>{c.joined ? t`移除` : t`删除`}</Button><Button variant="outline" size="sm" autoFocus onClick={() => setRemoving(null)}>{t`取消`}</Button></div>
        ) : (
          <>
            <Button variant="ghost" size="sm" className="go" aria-current={c.id === id} onClick={() => goCourse(c.id, c.build.phase === 'ready' ? 'read' : 'graph')}><span>{c.title}</span>{c.shared && <Link2 className="size-4 text-muted-foreground" role="img" aria-label={t`分享中`} />}{stale > 0 ? <small className="stale">{t`复习 ${stale}`}</small> : n.total > 0 && <small>{n.done}/{n.total}</small>}</Button>
            {(c.mine || c.joined) && <Button variant="ghost" size="icon" className="del" aria-label={c.joined ? t`移除${c.title}` : t`删除${c.title}`} onClick={() => setRemoving(c.id)}><X /></Button>}
          </>
        )}
      </li>
    );
  };

  return (
    <div className={`app ${menu ? 'menu' : ''}`}>
      <Button variant="ghost" size="icon" className="burger hidden max-[760px]:inline-flex" aria-label={t`菜单`} aria-expanded={menu} onClick={() => setMenu(!menu)}><Menu /></Button>
      <nav className="side">
        <button className="logo" onClick={() => go('')}><Fruit state="done" size={28} />{t`轻松学`}</button>
        {(owner || need) && <Button variant="outline" size="sm" className="mt-2.5 justify-start" aria-current={making} onClick={() => go('new')}><Plus />{t`新建课程`}</Button>}
        <Button variant="ghost" size="sm" className="mt-1.5 justify-start" aria-current={route.page === 'courses' || route.page === 'home' && !!status && !owner} onClick={() => go('courses')}><BookOpen />{t`全部课程`}</Button>
        {status && !status.guest && <Button variant="ghost" size="sm" className="mt-1.5 justify-start" aria-current={route.page === 'library'} onClick={() => go('library')}><LibraryBig />{t`知识库`}</Button>}
        {status && (!status.guest || mine.length > 0) && <h2>{status.guest ? t`最近打开` : t`我的课程`}</h2>}
        <ul>{mine.map(row)}</ul>
        {!mine.length && status && !status.guest && !error && <p className="note">{courses ? t`暂无课程` : t`加载中…`}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <footer>
          {status?.codes && <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => setEntering(true)}><Ticket />{t`输入分享码`}</Button>}
          {(owner || status?.needModel) && <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => file.current!.click()}><FileUp />{t`导入课程`}</Button>}
          {status?.guest && <div className="guest">
            <p className="note">{t`登录可保存进度、创建课程`}</p>
            <Button size="md" onClick={() => login()}>{t`登录`}</Button>
          </div>}
          {status?.engine && <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => setSetting(true)}><Settings />{t`设置`}{status.updateAvailable && <span className="update-dot" aria-label={t`有可用更新`} />}</Button>}
          <Button variant="ghost" size="sm" className="w-full justify-start" lang={other} onClick={switchLang}><Languages />{LANGS[other]}</Button>
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={e => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void open(f.text().then(JSON.parse).catch(() => { throw new Error(t`课程文件无效`); }).then(importCourse));
          }} />
          {route.page !== 'course' && <Score />}
        </footer>
      </nav>
      <main className="main">
        {route.page === 'course' ? <CourseId value={route.id}><Study key={route.id} id={route.id} at={route.at} courses={courses} view={route.view} onView={v => goCourse(route.id, v)} status={status} onChanged={reload} /></CourseId>
          : route.page === 'library' ? <Library courses={courses} at={route.at} canReview={!!status?.canAsk} onPick={key => go(key ? `library/${encodeURIComponent(key)}` : 'library')} onOpen={(cid, concept) => go(`read-${cid}/${encodeURIComponent(concept)}`)} />
          : !status ? null
          : !making ? <Courses courses={courses} samples={status.guest || status.needModel} onOpen={cid => goCourse(cid, 'read')}>
              {need ? <p className="note"><Button variant="link" onClick={() => go('new')}>{t`新建课程`}</Button></p> : <Examples have={courses} onOpen={open} />}
            </Courses>
          : <Start need={need} canAttach={!!status.canAttach} onOpen={open} />}
      </main>
      {entering && <EnterCode onClose={() => setEntering(false)} onOpen={cid => { setEntering(false); goCourse(cid, 'read'); void reload(); }} />}
      {setting && <SettingsDialog canUpdate={!!status?.canUpdate} updateAvailable={!!status?.updateAvailable} onClose={() => setSetting(false)} onSaved={() => { void readStatus(); void reload(); }} />}
    </div>
  );
}

type Open = (job: Promise<{ id: string }>) => void;

function Start({ need, canAttach, onOpen }: { need?: { text: string; action: string; go: () => void }; canAttach: boolean; onOpen: Open }) {
  const at = useAttach(canAttach);
  return (
    <div className={`center start${at.over ? ' over' : ''}`} {...at.drop}>
      <h1>{t`想学什么？`}</h1>
      {/* 换 key：能用了就重新聚焦 */}
      <Composer key={need ? 'locked' : 'open'} locked={!!need} autoFocus={!need} placeholder={at.docs.length ? t`输入现有基础和学习目标，可不填` : canAttach ? t`输入学习主题和现有基础，可粘贴网址、PDF 或图片` : t`输入学习主题和现有基础`}
        tag={<Attached {...at} />} tools={canAttach && <AttachButton {...at} />} onPaste={at.onPaste} disabled={!!at.reading} ready={at.docs.length > 0}
        onSend={async text => {
          goCourse((await startSession(text || t`学习附上的资料`, await at.withLinks(text))).id);
        }} />
      {need && <p className="note">{need.text}<Button variant="link" className="ml-2" onClick={need.go}>{need.action}</Button></p>}
      <Examples onOpen={onOpen} />
    </div>
  );
}

/** 示例课入口；已经在列表里的不再重复。 */
function Examples({ have, onOpen }: { have?: Listed[] | null; onOpen: Open }) {
  const [examples, setExamples] = useState<Example[]>([]);
  useEffect(() => { listExamples().then(setExamples, () => {}); }, []);
  const rest = examples.filter(e => !have?.some(c => c.id === e.id));
  return rest.length > 0 && (
    <p className="note samples">{t`示例课程`}{rest.map(e => <Button key={e.id} variant="link" onClick={() => onOpen(openExample(e.id))}>{e.title}</Button>)}</p>
  );
}

boot(() => createRoot(document.getElementById('root')!).render(<App />));

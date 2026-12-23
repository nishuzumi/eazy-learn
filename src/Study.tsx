import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { allConcepts, EXAM_MAX, LEVELS, PASS, REVIEW_MAX, type Concept, type Course, type Session, type Again } from '../shared/course.ts';
import { pending, type Plugin } from '../shared/plugins.ts';
import { build, choosePlugins, getSession, importCourse, publish, saveFile, say, type Status } from './api.ts';
import { Canvas } from './Canvas.tsx';
import { Composer, Messages } from './Chat.tsx';
import { moduleDeps } from './layout.ts';
import { Levels } from './Levels.tsx';
import { Placement, Play } from './Lesson.tsx';
import { Trail } from './Outline.tsx';
import { install, installed } from './plugins.ts';
import { available } from './python/kernel.ts';
import { Rich } from './Rich.tsx';
import { againOf, counts, due, fruitState, gradeOf, levelsOf, nextConcept, nextStep, skip, unskip, useProgress } from './progress.ts';
import { Lock, MessageCircle, Network, Route, Share2, X } from 'lucide-react';
import { Score } from './Score.tsx';
import { Button } from './ui/button.tsx';
import { Dialog } from './ui/dialog.tsx';
import { Card } from './ui/surface.tsx';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs.tsx';

/** 够宽时对话和地图并排，不需要「对话」标签。跟 styles.css 里的 1080px 是同一个断点。 */
const WIDE = matchMedia('(min-width: 1081px)');
const onWide = (f: () => void) => { WIDE.addEventListener('change', f); return () => WIDE.removeEventListener('change', f); };

export type View = 'graph' | 'read';

export function Study({ id, view, onView, status, onChanged }: { id: string; view: View; onView: (v: View) => void; status: Status | null; onChanged: () => void }) {
  const progress = useProgress();
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [playing, setPlaying] = useState<{ id: string; level: number; again?: Again } | null>(null);
  const [skipping, setSkipping] = useState<string[] | null>(null); // 问要不要先测
  const [exam, setExam] = useState<{ ids: string[]; proven: string[]; review?: number[]; n: number } | null>(null);
  const [later, setLater] = useState(false); // 这次打开先不复习
  const [talking, setTalking] = useState(false); // 只在窄屏起作用：盖住右边，显示对话
  const wide = useSyncExternalStore(onWide, () => WIDE.matches);
  const [sharing, setSharing] = useState(false);
  const [asking, setAsking] = useState<{ plugins: Plugin[]; then: () => void } | null>(null); // 课程建议的插件装不装

  const refresh = useCallback(() => getSession(id).then(s => { setSession(s); setError(''); }, e => setError(e.message)), [id]);
  const working = !session || session.thinking !== null || session.course.build.phase === 'lessons';
  useEffect(() => {
    void refresh();
    if (!working) return;
    const t = setInterval(refresh, 1200);
    return () => clearInterval(t);
  }, [refresh, working]);

  const title = session?.course.title;
  const phase = session?.course.build.phase;
  useEffect(() => { if (title) onChanged(); }, [title, phase]);

  if (!session) return <div className="center">{error && <p className="error" role="alert">{error}</p>}</div>;

  const { course, chat, thinking, mine: owner } = session;
  const active = allConcepts(course).find(c => c.id === playing?.id);
  const canAsk = !!status?.canAsk;
  // 该不该换题重考在开始时就定下来：做完那一刻进度会变，不能把结束页冲掉
  const open = (concept: string, level = 1) => setPlaying({ id: concept, level, again: againOf(progress, id, concept, level) });
  // 自己的课，没出好的关点开就能现出
  const canMake = owner && canAsk;
  /** 要出题了：课程建议的插件没问过就先问，已安装的直接用。 */
  const prepare = (then: () => void) => {
    const { turnOn, ask } = pending(course.plugins, installed());
    if (!owner || !available || !(turnOn.length || ask.length)) return then();
    const go = () => (ask.length ? setAsking({ plugins: ask, then }) : then());
    if (!turnOn.length) return go();
    // 没记上只是这次先不用，不拦着出题
    choosePlugins(id, Object.fromEntries(turnOn.map(p => [p.id, true]))).then(go, go);
  };
  const answer = (yes: boolean) => {
    const { plugins, then } = asking!;
    setAsking(null);
    if (yes) install(plugins.map(p => p.id));
    choosePlugins(id, Object.fromEntries(plugins.map(p => [p.id, yes]))).then(() => { void refresh(); then(); }, e => setError(e.message));
  };
  // 第 1 级已经出好的直接开始，不为插件等
  const start = (concept: string, level = 1) => {
    const has = level === 1 && allConcepts(course).find(c => c.id === concept)?.lesson;
    if (has) open(concept, level); else prepare(() => open(concept, level));
  };
  if (playing && active) return <Play key={`${active.id}/${playing.level}/${playing.again?.n ?? 0}`} course={course} concept={active} level={playing.level} again={canAsk ? playing.again : undefined} canAsk={canAsk} canMake={canMake} onExit={() => { setSelected(active.id); setPlaying(null); void refresh(); }} onOpen={start} />;

  const levelAt = (cid: string) => levelsOf(progress.marks[course.id]?.[cid]).length;
  // 快忘的，从最容易忘的开始，一次一组
  const stale = canAsk ? due(progress, course) : [];
  const review = () => {
    const ids = stale.slice(0, REVIEW_MAX).map(c => c.id);
    setExam({ ids, proven: [], review: ids.map(levelAt), n: (exam?.n ?? 0) + 1 });
  };
  if (exam?.review) return <Placement key={exam.n} course={course} ids={exam.ids} proven={[]} review={exam.review} onExit={() => { setExam(null); void refresh(); }} onAgain={stale.length ? review : undefined} />;
  if (exam) return <Placement key={exam.n} course={course} ids={exam.ids} proven={exam.proven} onExit={() => { setExam(null); void refresh(); }} onAgain={ids => setExam({ ids, proven: [], n: exam.n + 1 })} />;

  // 想跳的关里，第 1 级都没过的要先测；学过一些的已经证明过了，不用再测
  const onSkip = (ids: string[]) => {
    const left = ids.filter(cid => ['open', 'far'].includes(fruitState(progress, course, allConcepts(course).find(c => c.id === cid)!)));
    if (canAsk && left.some(cid => !levelAt(cid))) setSkipping(left);
    else skip(course.id, left);
  };
  const toTest = (skipping ?? []).filter(cid => !levelAt(cid)).slice(0, EXAM_MAX);

  const concept = allConcepts(course).find(c => c.id === selected);
  const module = course.modules.find(m => m.id === selected);
  const n = counts(progress, course);
  const next = nextStep(progress, course);
  const grown = course.modules.length > 0;
  const act = (job: Promise<unknown>) => job.then(refresh, e => setError(e.message));

  return (
    <div className={`study ${grown ? `split show-${owner && talking ? 'chat' : 'work'}` : ''}`}>
      {grown && (
        <header className="bar-top">
          <div><h1>{course.title}</h1><p>{course.subtitle}</p></div>
          <Score course={course} />
          <Tabs className="tabs" value={talking && owner && !wide ? 'chat' : view} onValueChange={v => { setTalking(v === 'chat'); if (v !== 'chat') onView(v as View); }}>
            <TabsList>
              {owner && !wide && <TabsTrigger value="chat"><MessageCircle />对话</TabsTrigger>}
              <TabsTrigger value="read"><Route />闯关地图</TabsTrigger>
              <TabsTrigger value="graph"><Network />知识图</TabsTrigger>
            </TabsList>
          </Tabs>
          {!owner && status?.canCreate && <Button variant="secondary" onClick={() => importCourse(course).then(r => { location.hash = `c-${r.id}`; }, e => setError(e.message))}>存为我的副本</Button>}
          {phase === 'ready' && <Button variant="secondary" onClick={() => setSharing(true)}><Share2 />分享</Button>}
        </header>
      )}

      {owner && (
        <section className="chat" aria-label="和 agent 对话">
          <Messages chat={chat} thinking={thinking} nameOf={cid => allConcepts(course).find(c => c.id === cid)?.name} />
          <Composer disabled={thinking !== null} autoFocus={!grown}
            placeholder={concept ? `问问「${concept.name}」，或让我改知识图` : grown ? '提问，或告诉我怎么改知识图' : '继续说'}
            tag={concept && <button type="button" className="focus" onClick={() => setSelected(null)}>正在看：{concept.name}<span aria-label="取消">×</span></button>}
            onSend={text => say(id, text, concept?.id).then(refresh)} />
        </section>
      )}

      {grown && (
        <section className="canvas" aria-label={view === 'graph' ? '知识图' : '闯关地图'}>
          {view === 'graph'
            ? <Canvas course={course} selected={selected} onSelect={setSelected} />
            : <Trail course={course} from={selected} canMore={canAsk} canMake={canMake} onStart={start} onSkip={onSkip} onFocus={setSelected} />}
          <div className="cta" role="status">
            {error ? <span className="error">{error}</span>
              : thinking && phase === 'draft' ? <span>{thinking}…</span>
              : phase === 'draft' ? <><span>{course.outlineBy === 'deeptutor' ? '大纲来自 DeepTutor。' : ''}先看看结构，想改就在对话里说。</span>{owner && <Button onClick={() => prepare(() => void act(build(id)))}>就这样，开始出题</Button>}</>
              : selected ? null // 关卡或详情展开着，别挡住它的按钮
              : phase === 'lessons' ? <span>{course.build.message}，现在就可以开始闯关</span>
              : phase === 'error' || phase === 'paused' ? <><span>{course.build.message}</span>{owner && <Button onClick={() => prepare(() => void act(build(id)))}>继续出题</Button>}</>
              : stale.length && !later ? <><span>{stale.length} 个知识点快忘了</span><div className="acts"><Button variant="ghost" onClick={() => setLater(true)}>先不</Button><Button onClick={review}>复习一下</Button></div></>
              : view === 'read' || !next || !(next.concept.lesson || canMake) ? null
              : <Button onClick={() => start(next.concept.id, next.level)}>{againOf(progress, course.id, next.concept.id, next.level) ? (canAsk ? '换题重考' : '再考一次') : n.levels ? '继续闯' : '开始学'}：{next.concept.name}</Button>}
          </div>
          {view === 'graph' && (concept || module) && (
            <Card asChild><aside className="detail">
              <Button variant="ghost" size="icon" aria-label="关闭详情" onClick={() => setSelected(null)}><X /></Button>
              {concept && <ConceptDetail course={course} concept={concept} onSelect={setSelected} canMore={canAsk} canMake={canMake} onStart={level => start(concept.id, level)} onSkip={onSkip} />}
              {module && <ModuleDetail course={course} module={module} onSelect={setSelected} onSkip={onSkip} />}
            </aside></Card>
          )}
        </section>
      )}
      {skipping && (
        <Dialog title={`跳过 ${skipping.length} 关`} onClose={() => setSkipping(null)}>
          <p>先做几道题，每关答对 {PASS}% 就放行，并拿到第 1 级。没过的关留着学。</p>
          {skipping.filter(cid => !levelAt(cid)).length > EXAM_MAX && <p className="note">一次最多测 {EXAM_MAX} 关，这次先测前面的。</p>}
          <Button autoFocus onClick={() => { setExam({ ids: toTest, proven: skipping.filter(levelAt), n: 0 }); setSkipping(null); }}>先测一下</Button>
          <Button variant="secondary" onClick={() => { skip(course.id, skipping); setSkipping(null); }}>直接跳过，不涨等级</Button>
        </Dialog>
      )}
      {asking && (
        <Dialog title={`安装 ${asking.plugins.map(p => p.name).join('、')} 插件`} onClose={() => setAsking(null)}>
          <p>本课程建议安装，用于{asking.plugins.map(p => p.about).join('、')}。</p>
          <p className="note">不安装时，课程代码仅使用 Python 标准库。</p>
          <Button autoFocus onClick={() => answer(true)}>安装并出题</Button>
          <Button variant="secondary" onClick={() => answer(false)}>不安装，直接出题</Button>
        </Dialog>
      )}
      {sharing && <Share session={session} status={status} onChanged={() => { void refresh(); onChanged(); }} onClose={() => setSharing(false)} />}
    </div>
  );
}

const STATE = { done: '已通关', skipped: '已跳过', open: '正在闯', far: '还没解锁' };

function ConceptDetail({ course, concept: c, canMore, canMake, onSelect, onStart, onSkip }: { course: Course; concept: Concept; canMore: boolean; canMake: boolean; onSkip: (ids: string[]) => void; onSelect: (id: string) => void; onStart: (level: number) => void }) {
  const progress = useProgress();
  const state = fruitState(progress, course, c);
  const mark = progress.marks[course.id]?.[c.id];
  const level = levelsOf(mark).length;
  const blocker = state === 'far' ? nextConcept(progress, course) : undefined;
  const goal = !blocker && level < LEVELS.length && (level === 0 || canMore) ? level + 1 : null;
  const prereqs = allConcepts(course).filter(x => c.prereqs.includes(x.id));
  const unlocks = allConcepts(course).filter(x => x.prereqs.includes(c.id));
  return (
    <>
      <p className={`state ${state}`}>{level ? `第 ${level} 级，${LEVELS[level - 1].name}。评级 ${gradeOf(mark!.accuracy)}` : STATE[state]}</p>
      <h2>{c.name}</h2>
      <p><Rich text={c.summary} /></p>
      {blocker && <p className="lockd"><Lock />先通关「{blocker.name}」，这一关才会解锁</p>}
      <Levels course={course.id} concept={c} canMore={canMore} canMake={canMake} locked={!!blocker} onStart={onStart} />
      <div className="acts">
        {blocker && <Button onClick={() => onSelect(blocker.id)}>去闯「{blocker.name}」</Button>}
        {goal && <Button disabled={!c.lesson && !canMake} onClick={() => onStart(goal)}>{!c.lesson && !canMake ? '还没出题' : againOf(progress, course.id, c.id, goal) ? (canMore ? '换题重考' : '再考一次') : goal === 1 ? '开始学' : `升到第 ${goal} 级`}</Button>}
        {state === 'skipped'
          ? <Button variant="secondary" onClick={() => unskip(course.id, [c.id])}>取消跳过</Button>
          : state !== 'done' && <Button variant="secondary" onClick={() => onSkip([c.id])}>我会了，跳过</Button>}
      </div>
      <h3>关键词</h3>
      <dl>{c.keywords.map(k => <div key={k.term}><dt><Rich text={k.term} /></dt><dd><Rich text={k.def} /></dd></div>)}</dl>
      {prereqs.length > 0 && <><h3>前置知识</h3><div className="acts">{prereqs.map(p => <Button variant="secondary" key={p.id} onClick={() => onSelect(p.id)}>{p.name}</Button>)}</div></>}
      {unlocks.length > 0 && <><h3>学会后能接着学</h3><div className="acts">{unlocks.map(p => <Button variant="secondary" key={p.id} onClick={() => onSelect(p.id)}>{p.name}</Button>)}</div></>}
    </>
  );
}

function ModuleDetail({ course, module: m, onSelect, onSkip }: { course: Course; onSkip: (ids: string[]) => void; module: Course['modules'][number]; onSelect: (id: string) => void }) {
  const needs = moduleDeps(course).get(m.id)!.map(id => course.modules.find(x => x.id === id)!);
  const progress = useProgress();
  const states = m.concepts.map(c => fruitState(progress, course, c));
  const ids = m.concepts.map(c => c.id);
  const left = states.filter(s => s === 'open' || s === 'far').length;
  return (
    <>
      <p className="state">章节，{m.concepts.length} 个知识点</p>
      <h2>{m.name}</h2>
      <p><Rich text={m.objective} /></p>
      <div className="acts">
        {left > 0 && <Button variant="secondary" onClick={() => onSkip(ids)}>这些我都会，跳过 {left} 个</Button>}
        {states.includes('skipped') && <Button variant="secondary" onClick={() => unskip(course.id, ids)}>取消跳过</Button>}
      </div>
      {needs.length > 0 && <><h3>前置章节</h3><div className="acts">{needs.map(x => <Button variant="secondary" key={x.id} onClick={() => onSelect(x.id)}>{x.name}</Button>)}</div></>}
    </>
  );
}

function Share({ session: { course, mine, published }, status, onChanged, onClose }: { session: Session; status: Status | null; onChanged: () => void; onClose: () => void }) {
  const [said, setSaid] = useState('');
  const act = (job: Promise<unknown>, done: string) => job.then(() => setSaid(done), e => setSaid(e.message));
  const lan = !status?.canPublish && location.port !== '' && !['localhost', '127.0.0.1'].includes(location.hostname);
  return (
    <Dialog title="分享这门课" onClose={onClose}>
        <p>分享的是知识图和题目，不含你的对话和学习进度。</p>
        {mine && status?.canPublish && (published
          ? <>
              <p>已经放进课程库。能打开这个网页的人，都能在侧栏看到它。</p>
              <Button autoFocus onClick={() => act(publish(course.id, true).then(onChanged), '课程库里已是最新版')}>更新课程库里的版本</Button>
              <Button variant="secondary" onClick={() => act(publish(course.id, false).then(onChanged), '已从课程库撤下')}>从课程库撤下</Button>
            </>
          : <>
              <p>放进课程库后，能打开这个网页的人都能学。网页本身默认只有你能打开，要在 Claude 的分享菜单里开放给对方。</p>
              <Button autoFocus onClick={() => act(publish(course.id, true).then(onChanged), '已放进课程库')}>放进课程库</Button>
            </>)}
        <Button variant="secondary" onClick={() => act(saveFile(`${course.title}.shixue.json`, JSON.stringify(course, null, 2)), '已保存，对方点侧栏的「导入课程」就能学')}>保存课程文件</Button>
        {lan && <Button variant="secondary" onClick={() => act(navigator.clipboard.writeText(location.href), '链接已复制')}>复制链接</Button>}
        <p role="status" className="note">{said}</p>
    </Dialog>
  );
}

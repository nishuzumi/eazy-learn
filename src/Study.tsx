import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { lang, t } from '../shared/i18n/index.ts';
import { allConcepts, EXAM_MAX, levelName, LEVELS, PASS, REVIEW_MAX, type Concept, type Message, type Course, type Session, type Again, type Listed } from '../shared/course.ts';
import { toProbe } from '../shared/prior.ts';
import { cited } from '../shared/source.ts';
import { pending, type Plugin } from '../shared/plugins.ts';
import { build, choosePlugins, getSession, importCourse, login, say, type Status } from './api.ts';
import { Canvas } from './Canvas.tsx';
import { Composer, CourseTalk, draft, History, Messages } from './Chat.tsx';
import { moduleDeps } from './layout.ts';
import { Learned, useLearned } from './Library.tsx';
import { Levels } from './Levels.tsx';
import { Placement, Play } from './Lesson.tsx';
import { Trail } from './Outline.tsx';
import { Probe } from './Probe.tsx';
import { canInstall, install, installed } from './plugins.ts';
import { available } from './python/kernel.ts';
import { courseLang, QUICK } from './quick.ts';
import { Rich } from './Rich.tsx';
import { againOf, counts, due, fruitState, gradeOf, levelsOf, nextConcept, nextStep, skip, unskip, useProgress } from './progress.ts';
import { Lock, MessageCircle, Network, Route, Share2, X } from 'lucide-react';
import { Score } from './Score.tsx';
import { Share } from './Share.tsx';
import { Button } from './ui/button.tsx';
import { Dialog } from './ui/dialog.tsx';
import { Badge, Card } from './ui/surface.tsx';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs.tsx';

/** 够宽时对话和地图并排，不需要「对话」标签。跟 styles.css 里的 1080px 是同一个断点。 */
const WIDE = matchMedia('(min-width: 1081px)');
const onWide = (f: () => void) => { WIDE.addEventListener('change', f); return () => WIDE.removeEventListener('change', f); };

/** 列举时的分隔。 */
const COMMA = t`、`;

export type View = 'graph' | 'read';

export function Study({ id, at, courses, view, onView, status, onChanged }: { id: string; /** 从知识库点进来的，直接展开这一关。 */ at?: string; courses: Listed[] | null; view: View; onView: (v: View) => void; status: Status | null; onChanged: () => void }) {
  const progress = useProgress();
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string | null>(at ?? null);
  const [playing, setPlaying] = useState<{ id: string; level: number; again?: Again } | null>(null);
  const [skipping, setSkipping] = useState<string[] | null>(null); // 问要不要先测
  const [exam, setExam] = useState<{ ids: string[]; proven: string[]; review?: number[]; /** 以前在别的课学过，复习通过就放行。 */ learned?: boolean; n: number } | null>(null);
  const [later, setLater] = useState(false); // 这次打开先不复习
  const [talking, setTalking] = useState(false); // 只在窄屏起作用：盖住右边，显示对话
  const wide = useSyncExternalStore(onWide, () => WIDE.matches);
  const [filled, setFilled] = useState(0); // 点了快捷要求，输入框要换上新的草稿
  const [sharing, setSharing] = useState(false);
  const [probing, setProbing] = useState<'ask' | 'on' | null>(null); // 前置摸底：先问，再测
  const [plain, setPlain] = useState(false); // 选了从头学，不再提摸底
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
  const versions = session?.chat.filter(m => m.course).length;
  useEffect(() => { if (title) onChanged(); }, [title, phase, versions]);

  const known = useLearned(courses, session, !!status?.canAsk, () => void refresh());
  if (!session) return <div className="center">{error && <p className="error" role="alert">{error}</p>}</div>;

  const { course, chat, thinking, mine: owner } = session;
  const active = allConcepts(course).find(c => c.id === playing?.id);
  const canAsk = !!status?.canAsk;
  // 该不该换题重考在开始时就定下来：做完那一刻进度会变，不能把结束页冲掉
  const open = (concept: string, level = 1) => setPlaying({ id: concept, level, again: againOf(progress, id, concept, level) });
  const busy = thinking !== null;
  // 自己的课，没出好的关点开就能现出；正在改图时先暂停现出
  const canMake = owner && canAsk && !busy;
  /** 要出题了：课程建议的插件没问过就先问，已安装的直接用。 */
  const prepare = (then: () => void) => {
    const { turnOn, ask: missing } = pending(course.plugins, installed());
    // 没装的只问能安装的人；其他人直接用标准库出题
    const ask = canInstall() ? missing : [];
    if (!owner || !available || !(turnOn.length || ask.length)) return then();
    const go = () => (ask.length ? setAsking({ plugins: ask, then }) : then());
    if (!turnOn.length) return go();
    // 没记上只是这次先不用，不拦着出题
    choosePlugins(id, Object.fromEntries(turnOn.map(p => [p.id, true]))).then(go, go);
  };
  const answer = async (yes: boolean) => {
    const { plugins, then } = asking!;
    setAsking(null);
    if (yes) {
      try { await install(plugins.map(p => p.id)); } catch (e) { return setError(e instanceof Error ? e.message : String(e)); }
    }
    choosePlugins(id, Object.fromEntries(plugins.map(p => [p.id, yes]))).then(() => { void refresh(); then(); }, e => setError(e.message));
  };
  // 学过的先复习，没通过再照常学
  const relearn = (concept: string) => { setPlaying(null); setExam({ ids: [concept], proven: [], learned: true, n: (exam?.n ?? 0) + 1 }); };
  // 第 1 级已经出好的直接开始，不为插件等
  const start = (concept: string, level = 1) => {
    if (level === 1 && known.from(concept)) return relearn(concept);
    const has = level === 1 && allConcepts(course).find(c => c.id === concept)?.lesson;
    if (has) open(concept, level); else void prepare(() => open(concept, level));
  };
  if (playing && active) return <Play key={`${active.id}/${playing.level}/${playing.again?.n ?? 0}`} course={course} concept={active} level={playing.level} again={canAsk ? playing.again : undefined} canAsk={canAsk} canMake={canMake} chat={owner ? chat : undefined} onAsked={() => void refresh()} onAdapted={status?.canCreate ? onChanged : undefined} onLoaded={() => void refresh()} onExit={() => { setSelected(active.id); setPlaying(null); void refresh(); }} onOpen={start} />;

  const levelAt = (cid: string) => levelsOf(progress.marks[course.id]?.[cid]).length;
  // 快忘的，从最容易忘的开始，一次一组
  const stale = canAsk ? due(progress, course) : [];
  const review = () => {
    const ids = stale.slice(0, REVIEW_MAX).map(c => c.id);
    setExam({ ids, proven: [], review: ids.map(levelAt), n: (exam?.n ?? 0) + 1 });
  };
  if (exam?.review) return <Placement key={exam.n} course={course} ids={exam.ids} proven={[]} review={exam.review} onGraded={known.graded} onExit={() => { setExam(null); void refresh(); }} onAgain={stale.length ? review : undefined} />;
  const learn = () => { setSelected(exam!.ids[0]); setExam(null); prepare(() => open(exam!.ids[0])); };
  if (exam) return <Placement key={exam.n} course={course} ids={exam.ids} proven={exam.proven} onGraded={known.graded} learned={exam.learned} onLearn={exam.learned && nextConcept(progress, course)?.id === exam.ids[0] ? learn : undefined} onExit={() => { setExam(null); void refresh(); }} onAgain={ids => setExam({ ids, proven: [], n: exam.n + 1 })} />;

  // 还没学也没放行的前置，难的在前
  const priors = canAsk ? toProbe(course, c => !levelAt(c.id) && ['open', 'far'].includes(fruitState(progress, course, c))) : [];
  const act = (job: Promise<unknown>) => job.then(refresh, e => setError(e.message));
  // 已经放行的先不出题，点开时再出
  const make = () => void prepare(() => void act(build(id, allConcepts(course).filter(c => !c.lesson && fruitState(progress, course, c) === 'skipped').map(c => c.id))));
  const drafted = owner && phase === 'draft';
  if (probing === 'on') return <Probe course={course} ids={priors} next={drafted ? t`生成题目` : t`继续`} onGraded={known.graded} onExit={() => { setProbing(null); void refresh(); }} onDone={() => { setProbing(null); setPlain(true); if (drafted) make(); }} />;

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
  const learnt = allConcepts(course).filter(c => known.from(c.id)).length;
  const learned = (c: Concept) => { const from = known.from(c.id); return from && <Learned from={from} name={c.name} onReview={() => relearn(c.id)} onDrop={() => known.drop(c.id).catch(e => setError(e.message))} />; };
  const grown = course.modules.length > 0;
  const copy = () => void importCourse(course).then(r => { location.hash = `c-${r.id}`; }, e => setError(e.message));
  // 大纲确认之前是在商量课程，之后就是助教
  const tutor = grown && phase !== 'draft';
  const nameOf = (cid: string) => allConcepts(course).find(c => c.id === cid)?.name;

  return (
    <div className={`study ${grown ? `split show-${owner && talking ? 'chat' : 'work'}` : ''}`}>
      {grown && (
        <header className="bar-top">
          <div><h1>{course.title}</h1><p>{course.master ? t`母本。` : course.from ? t`改编自「${course.from}」。` : ''}{course.source && t`资料：${course.source.map(s => s.name).join(COMMA)}。`}{course.subtitle}</p></div>
          <Score course={course} />
          <Tabs className="tabs" value={talking && owner && !wide ? 'chat' : view} onValueChange={v => { setTalking(v === 'chat'); if (v !== 'chat') onView(v as View); }}>
            {/* 英文标签长，手机上去掉图标才放得下 */}
            <TabsList className={lang() === 'en' ? 'max-[480px]:[&_svg]:hidden' : undefined}>
              {owner && !wide && <TabsTrigger value="chat"><MessageCircle />{tutor ? t`助教` : t`对话`}</TabsTrigger>}
              <TabsTrigger value="read"><Route />{t`闯关地图`}</TabsTrigger>
              <TabsTrigger value="graph"><Network />{t`知识图`}</TabsTrigger>
            </TabsList>
          </Tabs>
          {!owner && status?.canCreate && <Button variant="secondary" onClick={copy}>{t`保存为副本`}</Button>}
          {(owner ? !thinking : status?.canPublish || status?.codes) && <Button variant="secondary" onClick={() => setSharing(true)}><Share2 />{t`分享`}</Button>}
        </header>
      )}

      {owner && (
        <section className="chat" aria-label={tutor ? t`助教` : t`对话`}>
          {tutor && <header><div><h2>{t`助教`}</h2><p>{t`解答疑问，调整课程`}</p></div></header>}
          <Messages count={chat.length} thinking={thinking} empty={t`可提问，或调整课程。`}><CourseTalk chat={chat} nameOf={nameOf} /></Messages>
          {grown && <div className="quick">{QUICK[courseLang(course)].study.map(q => <Button key={q} variant="outline" size="sm" className="rounded-full" disabled={thinking !== null} onClick={() => { draft.text = [draft.text.trim(), q].filter(Boolean).join('\n'); setFilled(filled + 1); }}>{q}</Button>)}</div>}
          <Composer key={filled} disabled={thinking !== null} autoFocus={!grown || filled > 0}
            placeholder={concept ? t`针对「${concept.name}」提问，或调整课程` : grown ? t`提问，或调整课程` : t`输入消息`}
            tag={concept && <button type="button" className="focus" onClick={() => setSelected(null)}>{t`当前：${concept.name}`}<span aria-label={t`取消`}>×</span></button>}
            onSend={text => say(id, text, concept?.id).then(refresh)} />
        </section>
      )}

      {grown && (
        <section className="canvas" aria-label={view === 'graph' ? t`知识图` : t`闯关地图`}>
          {view === 'graph'
            ? <Canvas course={course} selected={selected} onSelect={setSelected} />
            : <Trail course={course} from={selected} show={at === selected ? at : undefined} learned={learned} canMore={canAsk} canMake={canMake} busy={busy} onStart={start} onSkip={onSkip} onFocus={setSelected} />}
          <div className="cta" role="status">
            {error ? <span className="error">{error}</span>
              : thinking && phase === 'draft' ? <span>{thinking}…</span>
              : phase === 'draft' && !owner ? <><span>{status?.canCreate ? t`本课程仅分享大纲，保存为副本后可生成题目。` : status?.guest ? t`本课程仅分享大纲，登录后可生成题目。` : status?.needModel ? t`本课程仅分享大纲，配置模型后可生成题目。` : t`本课程仅分享大纲。`}</span>
                  {status?.canCreate ? <Button onClick={copy}>{t`保存为副本`}</Button> : status?.guest && <Button onClick={() => login()}>{t`登录`}</Button>}</>
              : phase === 'draft' ? <><span>{course.outlineBy === 'deeptutor' ? t`大纲由 DeepTutor 生成。` : ''}{t`请确认课程结构，可在对话中调整。`}{learnt > 0 && t`${learnt} 个知识点已学过，可复习后放行。`}</span>{owner && <Button onClick={() => (priors.length && !plain ? setProbing('ask') : make())}>{t`确认并生成题目`}</Button>}</>
              : selected ? null // 关卡或详情展开着，别挡住它的按钮
              : priors.length > 0 && !plain && !n.levels && !n.skipped ? <><span>{t`${priors.length} 个前置知识点可先摸底`}</span><div className="acts"><Button variant="ghost" onClick={() => setPlain(true)}>{t`从头学习`}</Button><Button onClick={() => setProbing('on')}>{t`开始摸底`}</Button></div></>
              : phase === 'lessons' ? <span>{t`正在生成题目：${course.build.message}，可先开始学习`}</span>
              : phase === 'error' || phase === 'paused' ? <><span>{course.build.message}</span>{owner && <Button onClick={make}>{t`继续生成`}</Button>}</>
              : stale.length && !later ? <><span>{t`${stale.length} 个知识点待复习`}</span><div className="acts"><Button variant="ghost" onClick={() => setLater(true)}>{t`稍后`}</Button><Button onClick={review}>{t`开始复习`}</Button></div></>
              : view === 'read' || !next || !(next.concept.lesson || canMake) ? null
              : <Button disabled={busy} onClick={() => start(next.concept.id, next.level)}>{againOf(progress, course.id, next.concept.id, next.level) ? t`重考：${next.concept.name}` : n.levels ? t`继续学习：${next.concept.name}` : t`开始学习：${next.concept.name}`}</Button>}
          </div>
          {view === 'graph' && (concept || module) && (
            <Card asChild><aside className="detail">
              <Button variant="ghost" size="icon" aria-label={t`关闭详情`} onClick={() => setSelected(null)}><X /></Button>
              {concept && <ConceptDetail course={course} concept={concept} learned={learned(concept)} chat={chat} onSelect={setSelected} canMore={canAsk} canMake={canMake} busy={busy} onStart={level => start(concept.id, level)} onSkip={onSkip} />}
              {module && <ModuleDetail course={course} module={module} onSelect={setSelected} onSkip={onSkip} />}
            </aside></Card>
          )}
        </section>
      )}
      {skipping && (
        <Dialog title={t`跳过 ${skipping.length} 关`} onClose={() => setSkipping(null)}>
          <p>{t`通过测试即可跳过并获得${levelName(1)}，每关正确率需达到 ${PASS}%。未通过的关卡保留。`}</p>
          {skipping.filter(cid => !levelAt(cid)).length > EXAM_MAX && <p className="note">{t`每次最多测试 ${EXAM_MAX} 关，本次测试前 ${EXAM_MAX} 关。`}</p>}
          <Button autoFocus onClick={() => { setExam({ ids: toTest, proven: skipping.filter(levelAt), n: 0 }); setSkipping(null); }}>{t`开始测试`}</Button>
          <Button variant="secondary" onClick={() => { skip(course.id, skipping); setSkipping(null); }}>{t`直接跳过，不获得等级`}</Button>
        </Dialog>
      )}
      {probing === 'ask' && (
        <Dialog title={t`前置摸底`} onClose={() => setProbing(null)}>
          <p>{t`本课程包含 ${priors.length} 个前置知识点。摸底后，已掌握的自动跳过，其余保留。`}</p>
          <Button autoFocus onClick={() => setProbing('on')}>{t`开始摸底`}</Button>
          <Button variant="secondary" onClick={() => { setProbing(null); setPlain(true); make(); }}>{t`从头学习`}</Button>
        </Dialog>
      )}
      {asking && (
        <Dialog title={t`安装 ${asking.plugins.map(p => p.name).join(COMMA)} 插件`} onClose={() => setAsking(null)}>
          <p>{t`本课程建议安装，用于${asking.plugins.map(p => p.about).join(COMMA)}。`}</p>
          <p className="note">{t`不安装时，课程代码仅使用 Python 标准库。`}</p>
          <Button autoFocus onClick={() => answer(true)}>{t`安装并生成题目`}</Button>
          <Button variant="secondary" onClick={() => answer(false)}>{t`不安装，直接生成`}</Button>
        </Dialog>
      )}
      {sharing && <Share session={session} status={status} onChanged={() => { void refresh(); onChanged(); }} onClose={() => setSharing(false)} />}
    </div>
  );
}

const STATE = { done: t`已通关`, skipped: t`已跳过`, open: t`进行中`, far: t`未解锁` };

function ConceptDetail({ course, concept: c, learned, chat, canMore, canMake, busy, onSelect, onStart, onSkip }: { course: Course; concept: Concept; learned?: ReactNode; chat: Message[]; canMore: boolean; canMake: boolean; busy: boolean; onSkip: (ids: string[]) => void; onSelect: (id: string) => void; onStart: (level: number) => void }) {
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
      <p className={`state ${state}`}>{level ? t`${levelName(level)}。评级 ${gradeOf(mark!.accuracy)!}` : STATE[state]}</p>
      <h2>{c.name}</h2>
      {c.prior && <Badge variant="secondary">{t`前置知识点`}</Badge>}
      <p><Rich text={c.summary} /></p>
      {c.refs && <p className="note">{t`出处：${cited(c.refs)}`}</p>}
      {blocker && <p className="lockd"><Lock />{t`通关「${blocker.name}」后解锁`}</p>}
      {learned}
      <Levels course={course.id} concept={c} canMore={canMore} canMake={canMake} locked={!!blocker} busy={busy} onStart={onStart} />
      <div className="acts">
        {blocker && <Button onClick={() => onSelect(blocker.id)}>{t`前往「${blocker.name}」`}</Button>}
        {goal && <Button disabled={busy || (!c.lesson && !canMake)} onClick={() => onStart(goal)}>{!c.lesson && !canMake ? t`题目未生成` : againOf(progress, course.id, c.id, goal) ? t`重考` : goal === 1 ? t`开始学习` : t`学习${levelName(goal)}`}</Button>}
        {state === 'skipped'
          ? <Button variant="secondary" onClick={() => unskip(course.id, [c.id])}>{t`取消跳过`}</Button>
          : state !== 'done' && <Button variant="secondary" onClick={() => onSkip([c.id])}>{t`跳过本关`}</Button>}
      </div>
      <h3>{t`关键词`}</h3>
      <dl>{c.keywords.map(k => <div key={k.term}><dt><Rich text={k.term} /></dt><dd><Rich text={k.def} /></dd></div>)}</dl>
      <History key={c.id} chat={chat} concept={c.id} nameOf={id => allConcepts(course).find(x => x.id === id)?.name} />
      {prereqs.length > 0 && <><h3>{t`前置知识`}</h3><div className="acts">{prereqs.map(p => <Button variant="secondary" key={p.id} onClick={() => onSelect(p.id)}>{p.name}</Button>)}</div></>}
      {unlocks.length > 0 && <><h3>{t`后续知识`}</h3><div className="acts">{unlocks.map(p => <Button variant="secondary" key={p.id} onClick={() => onSelect(p.id)}>{p.name}</Button>)}</div></>}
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
      <p className="state">{t`章节，${m.concepts.length} 个知识点`}</p>
      <h2>{m.name}</h2>
      <p><Rich text={m.objective} /></p>
      <div className="acts">
        {left > 0 && <Button variant="secondary" onClick={() => onSkip(ids)}>{t`跳过 ${left} 个知识点`}</Button>}
        {states.includes('skipped') && <Button variant="secondary" onClick={() => unskip(course.id, ids)}>{t`取消跳过`}</Button>}
      </div>
      {needs.length > 0 && <><h3>{t`前置章节`}</h3><div className="acts">{needs.map(x => <Button variant="secondary" key={x.id} onClick={() => onSelect(x.id)}>{x.name}</Button>)}</div></>}
    </>
  );
}

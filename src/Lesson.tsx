import { useEffect, useMemo, useRef, useState } from 'react';
import { allConcepts, codeBefore, stepLabel, type Message, examName, levelName, PASS, type Again, type Exam, type Concept, type Course, type Exercise, type Step } from '../shared/course.ts';
import { adjust, getExam, getLead, getLevel, getMaking } from './api.ts';
import { cited } from '../shared/source.ts';
import type { Making } from '../shared/tutor.ts';
import { t } from '../shared/i18n/index.ts';
import { answerText, ExerciseView, shuffle } from './exercises.tsx';
import { Code } from './Code.tsx';
import { Figure } from './Figure.tsx';
import { Badge } from './Levels.tsx';
import { againOf, conceptAfter, finish, levelsNeeded, daysLeft, levelsOf, nextStep, passExam, retakeOf, reviewed, useProgress, gradeOf, type Store } from './progress.ts';
import { Rich } from './Rich.tsx';
import { Confetti, Count } from './Cheer.tsx';
import { courseLang } from './quick.ts';
import { Term } from './Term.tsx';
import { Tutor } from './Tutor.tsx';
import { CircleCheck, CircleMinus, CircleX, X } from 'lucide-react';
import { Button } from './ui/button.tsx';
import { Dialog, DialogClose } from './ui/dialog.tsx';
import { Progress } from './ui/surface.tsx';

// 助教开着还是收着，手动改过就一直照着。没改过时，宽屏默认开在旁边，窄屏点开才出现。
let tutorOpen: boolean | undefined;

const PRAISE = [t`回答正确`, t`完全正确`, t`很好`, t`做得好`];

/** again：这一级上次没过，这次考换过的题。 */
type Where = { course: Course; concept: Concept; level: number; again?: Again; canAsk: boolean; canMake: boolean; /** 这门课的对话；别人的课没有。 */ chat?: Message[]; onAsked?: () => void; /** 助教改编出子本后；不给就是不能另存。 */ onAdapted?: () => void; /** 取到题了：第 1 级可能换过一套，让外面重读课程。 */ onLoaded?: () => void; onExit: () => void; onOpen: (id: string, level?: number) => void };

/** 这一级还没过，也没考过：可以换一套题。 */
const untouched = (p: Store, course: string, concept: string, level: number) => levelsOf(p.marks[course]?.[concept]).length < level && !againOf(p, course, concept, level);

/** 上某一级的课。题还没出好就在这里看着进度等，好了自动开始。 */
export function Play(at: Where) {
  const { course, concept, level, again, canAsk, onLoaded, onExit } = at;
  const ready = level === 1 && !again ? concept.lesson : undefined;
  const progress = useProgress();
  const [renew] = useState(() => canAsk && untouched(progress, course.id, concept.id, level));
  // 提过难点的话，还没学的关可能要换一套题，所以先问一声
  const [steps, setSteps] = useState<Step[] | null>(renew ? null : ready ?? null);
  const [slow, setSlow] = useState(!ready);
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    getLevel(course.id, concept.id, level, again, renew).then(s => { setSteps(s); onLoaded?.(); }, e => (ready ? setSteps(ready) : setError(e.message)));
  };
  useEffect(() => {
    if (steps) return;
    load();
    // 多半马上就有，不闪一下等待画面
    const timer = setTimeout(() => setSlow(true), 300);
    return () => clearTimeout(timer);
  }, []);
  if (steps) return <Lesson {...at} steps={steps} />;
  if (!slow) return <div className="lesson" />;
  return (
    <div className="lesson making">
      <header><Button variant="ghost" size="icon" aria-label={t`退出`} onClick={onExit}><X /></Button></header>
      <main>
        <Badge level={level - 1} state={level > 1 ? 'done' : 'open'} size={120} />
        <h1>{t`${concept.name}，${levelName(level, again)}`}</h1>
        {error
          ? <><p className="error" role="alert">{error}</p><Button autoFocus onClick={load}>{t`重试`}</Button></>
          : <Wait course={course.id} concept={concept.id} level={level} again={again?.n ?? 0} />}
        {level === 1 && !again && concept.keywords.length > 0 && <ul className="recap">{concept.keywords.map(k => <li key={k.term}><b><Rich text={k.term} /></b> <Rich text={k.def} /></li>)}</ul>}
      </main>
    </div>
  );
}

/** 几个知识点合起来考，各算各的。跳关测试：考过的放行并给第 1 级，没考过的留着学。复习：只决定下次什么时候再复习。 */
export function Placement({ course, ids, proven, review, learned, onGraded, onLearn, onExit, onAgain }: { course: Course; ids: string[]; proven: string[]; /** 复习时，各知识点学到第几级。 */ review?: number[]; /** 交卷后各知识点的成绩，没出成题的不算。 */ onGraded?: (scores: { id: string; accuracy: number }[]) => void; /** 以前在别的课学过，先复习再放行。 */ learned?: boolean; /** 没通过时照常学；前面还有关没通就不给。 */ onLearn?: () => void; onExit: () => void; onAgain?: (ids: string[]) => void }) {
  const [paper, setPaper] = useState<Exam | null>(null);
  const [error, setError] = useState('');
  const [missed, setMissed] = useState<number[] | null>(null);
  const load = () => { setError(''); getExam(course.id, ids, review).then(setPaper, e => setError(e.message)); };
  useEffect(load, []);
  const progress = useProgress();
  const picked = ids.flatMap(id => allConcepts(course).find(c => c.id === id) ?? []);

  if (!paper) return (
    <div className="lesson making">
      <header><Button variant="ghost" size="icon" aria-label={t`退出`} onClick={onExit}><X /></Button></header>
      <main>
        <h1>{review || learned ? t`复习` : t`跳关测试`}</h1>
        <p>{picked.map(c => c.name).join(t`、`)}</p>
        {error
          ? <><p className="error" role="alert">{error}</p><Button autoFocus onClick={load}>{t`重试`}</Button></>
          : <Wait course={course.id} concept={examName(picked.map(c => c.id), !!review)} level={1} again={0} />}
      </main>
    </div>
  );

  const grade = (wrong: number[]) => picked.map(c => {
    const mine = paper.owners.flatMap((o, i) => (o === c.id ? [i] : []));
    const right = mine.filter(i => !wrong.includes(i)).length;
    return { id: c.id, name: c.name, right, total: mine.length, accuracy: mine.length ? Math.round((right / mine.length) * 100) : 0 };
  });
  if (!missed) return <Lesson course={course} concept={picked[0]} level={1} steps={paper.steps} canAsk={false} canMake={false} onExit={onExit} onOpen={() => {}}
    exam={{ review: !!review || !!learned, done: wrong => {
      const scores = grade(wrong);
      const right = scores.reduce((n, s) => n + s.right * 2, 0);
      if (review) reviewed(course.id, scores.filter(s => s.total), right);
      // 每答对一题 2 点，每过一关再加 10 点，和第 1 级一样
      else passExam(course.id, scores.filter(s => s.total), proven, right + scores.filter(s => s.accuracy >= PASS).length * 10);
      onGraded?.(scores.filter(s => s.total));
      setMissed(wrong);
    } }} />;

  const scores = grade(missed);
  const failed = scores.filter(s => s.accuracy < PASS);
  const when = (id: string) => { const n = daysLeft(progress, course.id, id) ?? 1; return n <= 1 ? t`明天复习` : t`${n} 天后复习`; };
  if (review) {
    const need = scores.filter(s => s.total && s.accuracy < PASS);
    return (
    <div className="lesson finish">
      <main>
        <Button variant="ghost" size="icon" className="leave" aria-label={t`退出`} onClick={onExit}><X /></Button>
        <h1>{need.length ? t`复习完成，${need.length} 个需要巩固` : t`复习完成，全部掌握`}</h1>
        <p><b>{t`已根据本次结果调整复习时间，等级不变`}</b></p>
        <ul className="recap marks">{scores.map(s => (
          <li key={s.id}>{!s.total ? <CircleMinus className="text-muted-foreground" /> : s.accuracy >= PASS ? <CircleCheck className="good" /> : <CircleX className="bad" />}<b>{s.name}</b><span>{s.total ? t`${s.right} / ${s.total}，${when(s.id)}` : t`题目生成失败，下次复习`}</span></li>
        ))}</ul>
      </main>
      <footer><div className="foot">
        {onAgain && <Button variant="secondary" onClick={() => onAgain([])}>{t`继续复习`}</Button>}
        <Button autoFocus onClick={onExit}>{t`继续`}</Button>
      </div></footer>
    </div>
    );
  }
  return (
    <div className="lesson finish">
      <main>
        <Button variant="ghost" size="icon" className="leave" aria-label={t`退出`} onClick={onExit}><X /></Button>
        <h1>{learned ? (failed.length ? t`复习未通过` : t`复习通过`) : !failed.length ? t`测试通过` : failed.length === scores.length ? t`测试未通过` : t`通过 ${scores.length - failed.length} 关，${failed.length} 关未通过`}</h1>
        <p><b>{learned ? t`正确率达到 ${PASS}% 即可放行，并获得${levelName(1)}` : t`每关正确率达到 ${PASS}% 即可跳过，并获得${levelName(1)}`}</b></p>
        <ul className="recap marks">{scores.map(s => (
          <li key={s.id}>{s.accuracy >= PASS ? <CircleCheck className="good" /> : <CircleX className="bad" />}<b>{s.name}</b><span>{s.total ? `${s.right} / ${s.total}` : t`题目生成失败，未测试`}</span></li>
        ))}</ul>
      </main>
      <footer><div className="foot">
        {failed.length > 0 && onLearn && <Button variant="secondary" onClick={onExit}>{t`返回地图`}</Button>}
        {failed.length > 0 && onAgain && !learned && <Button variant="secondary" onClick={() => onAgain(failed.map(s => s.id))}>{t`重新测试`}</Button>}
        <Button autoFocus onClick={failed.length && onLearn ? onLearn : onExit}>{failed.length && learned ? (onLearn ? t`开始学习` : t`返回地图`) : failed.length ? t`返回学习` : t`继续`}</Button>
      </div></footer>
    </div>
  );
}

/** 出题进度：一步一格，写完一步亮一格，数字来自 agent 正在写的内容。 */
export function Wait({ course, concept, level, again }: { course: string; concept: string; level: number; again: number }) {
  const [making, setMaking] = useState<Making | null>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const look = () => { setNow(Date.now()); getMaking(course, concept, level, again).then(m => { if (m) setMaking({ ...m }); }, () => {}); };
    look();
    const timer = setInterval(look, 500);
    return () => clearInterval(timer);
  }, []);
  const total = Math.max(making?.total ?? (again ? 7 : level === 1 ? 8 : 6), (making?.made ?? 0) + 1);
  const made = making?.made ?? 0;
  const seconds = making ? Math.max(0, Math.round((now - making.since) / 1000)) : 0;
  return (
    <div className="wait">
      <div className="steps" role="progressbar" aria-label={t`出题进度`} aria-valuenow={made} aria-valuemax={total}>
        {Array.from({ length: total }, (_, i) => <i key={i} className={i < made ? 'full' : i === made ? 'busy' : ''} />)}
      </div>
      <p><b role="status">{making?.writing ? t`正在生成第 ${made + 1} 题，共约 ${total} 题` : t`正在生成题目`}</b></p>
      <p className="note">{t`已用时 ${seconds} 秒，完成后自动开始`}</p>
    </div>
  );
}

export function Lesson({ course, concept, level, again, exam, steps, canAsk, canMake, chat, onAsked, onAdapted, onExit, onOpen }: Where & { steps: Step[]; /** 跳关测试或复习：做完交卷。测试答错不重做，复习会再来一次。 */ exam?: { review: boolean; /** 不叫「跳关测试」时的名字。 */ name?: string; /** 做完第 at 题后去第几题；不给就按顺序。 */ after?: (at: number, missed: number[]) => number; done: (missed: number[]) => void } }) {
  const total = steps.filter(s => s.kind !== 'card').length;
  // 答错的题会排到队尾，直到答对为止。
  const [queue, setQueue] = useState(() => steps.map((_, i) => i));
  // 铺垫题接在 steps 后面编号，插到队列里原题的前面；不计分，也不重做。
  const [leads, setLeads] = useState<Exercise[]>([]);
  const [led, setLed] = useState<number[]>([]); // 加过铺垫题的题，每题一次
  const [at, setAt] = useState(0);
  const [verdict, setVerdict] = useState<boolean | null>(null);
  const [checked, setChecked] = useState(false);
  const [missed, setMissed] = useState<Set<number>>(new Set());
  const [through, setThrough] = useState(false); // 配对题错得多，但已经当场配完了
  const [combo, setCombo] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [asking, setAsking] = useState(() => tutorOpen ?? matchMedia('(min-width: 1081px)').matches);
  const [visit] = useState(() => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);
  const top = useRef<HTMLDivElement>(null);

  const finished = at >= queue.length;
  const step = queue[at] < steps.length ? steps[queue[at]] : leads[queue[at] - steps.length];
  const isLead = queue[at] >= steps.length;
  // 选项次序放在这里，助教才知道学习者说的「第 2 个」是哪个
  const order = useMemo(() => (step?.kind === 'choice' ? shuffle(step.options.map((_, i) => i)) : []), [at, queue[at]]);
  const toggle = (open: boolean) => { tutorOpen = open; setAsking(open); };
  const retry = queue.indexOf(queue[at]) < at;
  const accuracy = Math.round(((total - missed.size) / total) * 100);
  const progress = useProgress();
  const [before] = useState(() => levelsOf(progress.marks[course.id]?.[concept.id]).length);
  const passed = accuracy >= PASS || level <= before;
  // 没过也算练习，答对的题照样有经验，只是没有过级的那 10 点
  const xp = ((passed ? 10 : 0) + (total - missed.size) * 2) * level;

  // 一进来就在后台同时出这一关的下一级和下一关，出好就存进数据库，刷新或换设备都不用重出。
  // 失败了不打扰：做下一级时会再试，真走到那里也会现出。
  const prepare = () => {
    if (exam) return;
    const renew = (id: string, n: number) => canAsk && untouched(progress, course.id, id, n);
    if (level < levelsNeeded()) getLevel(course.id, concept.id, level + 1, undefined, renew(concept.id, level + 1)).catch(() => {});
    const next = conceptAfter(progress, course, concept.id);
    if (canMake && next && (!next.lesson || renew(next.id, 1))) getLevel(course.id, next.id, 1, undefined, renew(next.id, 1)).catch(() => {});
  };
  useEffect(prepare, []);
  // 首次答错的题只增不减，一旦跌破及格线就一定要重考，马上在后台出题，不等他做完；做完时没出好会接着等同一套
  const failed = !exam && missed.size > 0 && !passed;
  useEffect(() => { if (failed && canAsk) getLevel(course.id, concept.id, level, retakeOf(progress, course.id, concept.id, level, [...missed])).catch(() => {}); }, [failed]);

  // 出铺垫题要等一会儿，回来时他可能已经往下做了，所以看最新的状态
  const now = useRef({ at, checked });
  now.current = { at, checked };
  const hurdle = (hard: string) => ({ concept: concept.id, level, again: again?.n ?? 0, step: queue[at], hard });
  const addLeads = async (hard: string) => {
    const made = await getLead(course.id, hurdle(hard));
    if (now.current.at !== at || now.current.checked) return false;
    setLeads([...leads, ...made]);
    setLed([...led, queue[at]]);
    setQueue([...queue.slice(0, at), ...made.map((_, i) => steps.length + leads.length + i), ...queue.slice(at)]);
    setVerdict(null);
    top.current?.scrollTo(0, 0);
    return true;
  };
  const adjustNext = async (hard: string) => {
    await adjust(course.id, hurdle(hard));
    // 后面已经出好的，在后台换掉
    prepare();
  };

  const settle = (right: boolean, complete = false) => {
    setThrough(!right && complete);
    setChecked(true);
    setVerdict(right);
    if (isLead) return;
    setCombo(right ? combo + 1 : 0);
    if (!right) {
      setMissed(new Set(missed).add(queue[at]));
      if (!complete && (!exam || exam.review)) setQueue([...queue, queue[at]]);
    }
  };
  const next = () => {
    const to = exam?.after?.(at, [...missed]) ?? at + 1;
    if (to >= queue.length && exam) return exam.done([...missed]);
    if (at + 1 >= queue.length) finish(course.id, concept.id, level, accuracy, xp, [...missed]);
    setAt(to);
    setVerdict(null);
    setChecked(false);
    setThrough(false);
    top.current?.scrollTo(0, 0);
  };
  const isCard = step?.kind === 'card';
  const primary = isCard || checked ? next : () => settle(verdict!);
  const ready = isCard || checked || verdict !== null;

  useEffect(() => {
    if (finished || leaving) return;
    const onKey = (e: KeyboardEvent) => {
      // 焦点在按钮上时，回车应当触发那个按钮本身。
      if (e.key !== 'Enter' || (e.target as HTMLElement).closest('button:not(.tile), .tutor, .pop')) return;
      if (ready) {
        e.preventDefault();
        primary();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  if (finished) return <Finish {...{ course, concept, level, up: level > before, passed, accuracy, xp, canAsk, canMake, onExit, onOpen }} />;

  // 测试和复习混着好几个知识点，前面的代码和这一题无关
  const earlier = exam ? [] : codeBefore([...(level > 1 || again ? concept.lesson ?? [] : []), ...steps], step);
  // 铺垫题上的提问，记在它铺垫的那道题名下
  const main = isLead ? queue.slice(at).find(i => i < steps.length)! : queue[at];
  // 同一套题以前的问答里可能讲过答案：做完那一题才给看
  const past = chat?.filter(m => m.lesson && m.focus === concept.id && m.lesson.visit !== visit);
  const open = new Set(queue.slice(0, at));
  if (isCard || checked) open.add(queue[at]); else open.delete(queue[at]);
  const shown = past?.filter(({ lesson: l }) => l!.level !== level || l!.again !== (again?.n ?? 0) || open.has(l!.step));
  const hidden = (past ?? []).filter(m => m.role === 'user' && !shown!.includes(m)).length;
  return (
    <div className={`class ${canAsk && asking ? 'asking' : ''}`}>
    {canAsk && (
      // 收起时只是藏起来，对话还在
      <div className="aside" hidden={!asking}>
        <Tutor lang={courseLang(course)} onClose={() => toggle(false)} earlier={shown} hidden={hidden} onSaved={() => onAsked?.()}
          canLead={!isCard && !isLead && !checked && !led.includes(queue[at])} onLead={addLeads} onAdjust={adjustNext} onAdapted={onAdapted}
          scene={{ visit, name: concept.name, label: stepLabel(steps, main), course: course.id, concept: concept.id, level, again: again?.n ?? 0, step: main, lead: isLead ? (step as Exercise) : undefined, order: isCard ? undefined : order, card: isCard, state: checked ? (verdict ? 'right' : 'wrong') : 'open' }} />
      </div>
    )}
    <div className="lesson">
      <header>
        <Button variant="ghost" size="icon" aria-label={t`退出本节`} onClick={() => (at || checked ? setLeaving(true) : onExit())}>
          <X />
        </Button>
        <Progress aria-label={t`本节进度`} value={at} max={queue.length} />
        <span key={combo > 1 ? combo : 0} className={`combo ${combo > 1 ? 'hot' : ''}`}>{combo > 1 ? t`连对 ${combo}` : exam ? exam.name ?? (exam.review ? t`复习` : t`跳关测试`) : t`${concept.name}，${levelName(level, again)}`}</span>
        {canAsk && !asking && <Button variant="secondary" onClick={() => toggle(true)}>{t`问助教`}</Button>}
      </header>

      <main ref={top}>
        <div className="stage" key={`${at}/${queue[at]}`}>
          {isLead && <p className="again lead">{t`铺垫题，不计入正确率`}</p>}
          {retry && <p className="again">{t`错题重做`}</p>}
          {step.kind === 'card' ? (
            <article className="card">
              <h1>{step.title}</h1>
              <p><Rich text={step.body} onTerm={term => <Term course={course} here={concept.id} term={term} />} /></p>
              {step.figure && <Figure svg={step.figure} />}
              {step.code && <Code code={step.code} lang={step.lang} before={earlier} />}
              {step.analogy && <aside><p><Rich text={step.analogy} /></p></aside>}
              {concept.refs && <p className="note">{t`出处：${cited(concept.refs)}`}</p>}
            </article>
          ) : (
            <ExerciseView step={step} before={earlier} order={order} locked={checked} onVerdict={(v, auto) => (auto ? settle(v!, true) : setVerdict(v))} />
          )}
        </div>
      </main>

      <footer className={checked ? (verdict || through ? 'good' : 'bad') : ''}>
        <div className="foot">
          {checked && !isCard ? (
            <div className="feedback" role="status">
              {verdict || through ? <CircleCheck className="mark" /> : <CircleX className="mark" />}
              <div>
                <strong>{verdict ? PRAISE[at % PRAISE.length] : through ? t`配对完成，错误较多，不计入首次答对` : t`回答错误`}</strong>
                {!verdict && !through && answerText(step) && <p>{t`正确答案：`}<Rich text={answerText(step)!} /></p>}
                <p><Rich text={(step as Exercise).explain} /></p>
              </div>
            </div>
          ) : (
            !isCard && <Button variant="secondary" onClick={() => settle(false)}>{t`查看答案`}</Button>
          )}
          <Button disabled={!ready} onClick={primary}>{isCard || checked ? t`继续` : t`检查`}</Button>
        </div>
      </footer>

      {leaving && (
        <Dialog title={!exam ? t`退出后，本节进度不会保存` : exam.review ? t`退出后，本次复习结果不会保存` : t`退出后，本次测试结果不会保存`} onClose={() => setLeaving(false)}>
          <DialogClose asChild><Button autoFocus>{exam && !exam.review ? t`继续测试` : t`继续学习`}</Button></DialogClose>
          <Button variant="secondary" onClick={onExit}>{t`退出`}</Button>
        </Dialog>
      )}
    </div>
    </div>
  );
}

/** 一级做完：没到及格线就换题重考，没通关就接着升级，三级都过了才走向下一关。主按钮只有一个，不用回地图。 */
function Finish({ course, concept, level, up, passed, accuracy, xp, canAsk, canMake, onExit, onOpen }: Where & { up: boolean; passed: boolean; accuracy: number; xp: number }) {
  const progress = useProgress();
  const found = nextStep(progress, course, concept);
  const next = found && (found.concept.lesson || canMake) ? found : null;
  const same = next?.concept.id === concept.id;
  const clear = up && level >= levelsNeeded();
  const retake = passed ? undefined : againOf(progress, course.id, concept.id, level);
  // 做题时就开始出重考的题了，这里是那次失败了再试；还失败也不打扰，点进去会再试
  useEffect(() => { if (retake && canAsk) getLevel(course.id, concept.id, level, retake).catch(() => {}); }, []);
  if (!passed) return (
    <div className="lesson finish">
      <main>
        <Button variant="ghost" size="icon" className="leave" aria-label={t`退出`} onClick={onExit}><X /></Button>
        <Badge level={level - 1} state="open" size={190} />
        <h1>{t`「${concept.name}」${levelName(level)}未通过`}</h1>
        <p><b>{canAsk ? t`首次正确率达到 ${PASS}% 即可通过。重考将更换题目，并侧重错题` : t`首次正确率达到 ${PASS}% 即可通过。可重新作答`}</b></p>
        <dl><div><dt>{t`首次正确率`}</dt><dd><Count to={accuracy} />%</dd></div><div><dt>{t`答错`}</dt><dd>{t`${retake?.missed.length ?? 0} 题`}</dd></div><div><dt>{t`经验`}</dt><dd>+<Count to={xp} /></dd></div></dl>
      </main>
      <footer><div className="foot">
        <Button variant="secondary" onClick={onExit}>{t`稍后再考`}</Button>
        <Button autoFocus onClick={() => onOpen(concept.id, level)}>{t`重考`}</Button>
      </div></footer>
    </div>
  );
  return (
    <div className="lesson finish">
      <main>
        <Button variant="ghost" size="icon" className="leave" aria-label={t`退出`} onClick={onExit}><X /></Button>
        <div className={up ? 'ripe' : ''}>{up && <Confetti />}<Badge level={level} state="done" size={190} /></div>
        <h1>{!up ? t`「${concept.name}」练习完成` : clear ? t`「${concept.name}」已通关` : t`「${concept.name}」${levelName(level)}已通过`}</h1>
        {same && <p><b>{t`再通过 ${levelsNeeded() - next.level + 1} 级即可通关并解锁下一关`}</b></p>}
        <dl><div><dt>{t`首次正确率`}</dt><dd><Count to={accuracy} />%</dd></div><div><dt>{t`评级`}</dt><dd>{gradeOf(accuracy)}</dd></div><div><dt>{t`经验`}</dt><dd>+<Count to={xp} /></dd></div></dl>
      </main>
      <footer><div className="foot">
        {next
          ? <Button autoFocus onClick={() => onOpen(next.concept.id, next.level)}>{same ? t`继续：${levelName(next.level)}` : t`下一关：${next.concept.name}`}</Button>
          : <Button autoFocus onClick={onExit}>{t`全部完成，返回地图`}</Button>}
      </div></footer>
    </div>
  );
}

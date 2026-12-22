import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { allConcepts, LEVELS, readable, type Concept, type Course, type Exercise, type Module } from '../shared/course.ts';
import { Fruit } from './Fruit.tsx';
import { Levels, Stop } from './Levels.tsx';
import { counts, courseGrade, fruitState, gradeOf, GRADES, levelsOf, nextConcept, skip, unskip, useProgress } from './progress.ts';
import { landOf, Prop, Ridge, Scenery } from './Scene.tsx';
import { Rich } from './Rich.tsx';
import { Lock } from 'lucide-react';
import { Button } from './ui/button.tsx';
import { Badge, Card } from './ui/surface.tsx';

/** 每个知识点一格的进度条，按章节分段。 */
export function Cells({ course }: { course: Course }) {
  const progress = useProgress();
  const n = counts(progress, course);
  return (
    <div className="cells" role="img" aria-label={`${n.total} 个知识点，学会 ${n.done} 个，跳过 ${n.skipped} 个`}>
      {course.modules.map(m => <span key={m.id} style={{ flex: m.concepts.length }}>{m.concepts.map(c => <i key={c.id} className={`${fruitState(progress, course, c)} l${levelsOf(progress.marks[course.id]?.[c.id]).length}`} />)}</span>)}
    </div>
  );
}

export function Grade({ course }: { course: Course }) {
  const progress = useProgress();
  const g = courseGrade(progress, course);
  return g
    ? <div className={`grade g${g.letter}`}><b>{g.letter}</b><small>{g.complete ? '掌握评级' : '暂评'}，答对 {g.accuracy}%</small></div>
    : <div className="grade none"><b>–</b><small>学完一节就有评级</small></div>;
}

/** 路线左右摆动的位置，一关一格，循环使用。 */
const SWAY = [0, 46, 72, 46, 0, -46, -72, -46];
const swayAt = (i: number) => SWAY[i % SWAY.length];

/** 闯关地图：所有知识点按学习顺序排成一条路，一关一关往下走。点开一关能选等级，也能翻看讲解。 */
export function Trail({ course, canMore, canMake, from, onStart, onFocus }: { course: Course; canMore: boolean; canMake: boolean; from: string | null; onStart: (id: string, level: number) => void; onFocus: (id: string | null) => void }) {
  const progress = useProgress();
  const [open, setOpen] = useState<string | null>(null);
  const n = counts(progress, course);
  const all = allConcepts(course);
  const now = nextConcept(progress, course)?.id;
  const here = useRef<HTMLLIElement>(null);
  const target = from ?? (n.done || n.skipped ? now : null);
  // 打开时直接走到上次学到的地方。花括号不能省，见 Chat.tsx。
  useEffect(() => { here.current?.scrollIntoView({ block: 'center' }); }, []);
  const toggle = (id: string) => { setOpen(open === id ? null : id); onFocus(open === id ? null : id); };

  return (
    <div className="journey">
      <div className="intro">
      <Scenery low />
      <Card className="sum">
        <div>
          <p><b>{n.done}</b> / {n.total} 关已通关{n.skipped > 0 && `，跳过 ${n.skipped} 关`}，等级 {n.levels} / {n.total * LEVELS.length}</p>
          <Cells course={course} />
          <details className="note"><summary>等级和评级怎么算</summary>每关三级，三级都过才算通关，才解锁下一关。主动跳过也能放行，但不涨等级，随时能回来补。评级看每一级第一次就答对的比例，重学取最好的一次，各级取平均：{GRADES.map(([l, min]) => (min ? `${l} ≥ ${min}%` : `${l} 更低`)).join('，')}。</details>
        </div>
        <Grade course={course} />
      </Card>
      </div>
      {course.modules.map((m, k) => {
        const left = m.concepts.filter(c => ['open', 'far'].includes(fruitState(progress, course, c))).map(c => c.id);
        return (
          <section key={m.id} className={landOf(k)}>
            {k > 0 && <Ridge n={k} />}
            <header className="chapter">
              <div><h2>{m.name}</h2><p><Rich text={m.objective} /></p></div>
              {left.length > 0 && <Button variant="clear" size="md" onClick={() => skip(course.id, left)}>跳过这章</Button>}
            </header>
            <ol className="trail">
              {m.concepts.map(c => {
                const i = all.indexOf(c);
                const state = fruitState(progress, course, c);
                const mark = progress.marks[course.id]?.[c.id];
                const level = levelsOf(mark).length;
                const x = swayAt(i);
                const end = i === all.length - 1;
                const turn = c === m.concepts.at(-1);
                const free = x < 0 ? 'l' : 'r';
                const ahead = state === 'far' ? all.slice(0, i).filter(p => ['open', 'far'].includes(fruitState(progress, course, p))) : [];
                return (
                  <li key={c.id} ref={c.id === target ? here : undefined}>
                    {c.id !== now && <Prop land={k} n={i} side={free} />}
                    <Prop land={k} n={i + 2} side={free === 'l' ? 'r' : 'l'} far />
                    <div className={`spot ${x < 0 ? 'flip' : ''}`} style={{ '--x': `${x}px` } as CSSProperties}>
                      <Stop level={level} state={state} now={c.id === now} open={open === c.id} name={c.name} onClick={() => toggle(c.id)} />
                      <div className="plate" onClick={() => toggle(c.id)}>
                        <b>{c.name}</b>
                        <small>{c.id === now ? (level ? `接着闯：${LEVELS[level].name}` : '从这里开始') : level ? `${LEVELS[level - 1].name}，评级 ${gradeOf(mark!.accuracy)}` : state === 'skipped' ? '跳过了，等级 0' : ''}</small>
                      </div>
                      {c.id === now && <span className="mate"><Fruit state="done" mood="happy" size={58} /></span>}
                    </div>
                    {open === c.id && <Station course={course} concept={c} canMore={canMore} canMake={canMake} ahead={ahead} onGo={toggle} onStart={level => onStart(c.id, level)} />}
                    {!end && <Road from={x} to={swayAt(i + 1)} walked={state === 'done' || state === 'skipped'} turn={turn} />}
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
      <footer className={`goal ${landOf(course.modules.length - 1)}`}>
        <Fruit state={n.done === n.total ? 'done' : 'far'} mood={n.done === n.total ? 'wow' : 'happy'} size={84} />
        <p><b>{n.done === n.total ? '这条路走完了' : '终点'}</b>{n.done < n.total && <><br />还有 {n.total - n.done} 关等你做题点亮</>}</p>
      </footer>
    </div>
  );
}

/** 两关之间的小路。turn 是一章的最后一段，要长一些，一直通到下一片地貌的坡后面。 */
function Road({ from, to, walked, turn }: { from: number; to: number; walked: boolean; turn: boolean }) {
  const h = turn ? 150 : 44;
  const d = `M${from},-44 V-8 C${from},${h / 2} ${to},${h / 2} ${to},${h + 8} V${h + 40}`;
  return (
    <svg className={`road ${walked ? 'walked' : ''} ${turn ? 'turn' : ''}`} style={{ height: h }} viewBox={`-100 0 200 ${h}`} aria-hidden="true">
      <path className="edge" d={d} /><path className="top" d={d} /><path className="step" d={d} />
    </svg>
  );
}

/** 点开的一关：选等级、跳关；讲解和题目收着，想看再展开。 */
function Station({ course, concept: c, canMore, canMake, ahead, onGo, onStart }: { course: Course; concept: Concept; canMore: boolean; canMake: boolean; ahead: Concept[]; onGo: (id: string) => void; onStart: (level: number) => void }) {
  const state = fruitState(useProgress(), course, c);
  const [answers, setAnswers] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // 上面一关收起时页面会变短，把刚点开的这一关带回视野。
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }); }, []);
  const cards = c.lesson?.filter(s => s.kind === 'card') ?? [];
  const asks = c.lesson?.filter((s): s is Exercise => s.kind !== 'card') ?? [];
  const needs = allConcepts(course).filter(x => c.prereqs.includes(x.id));
  return (
    <Card className="station" ref={box}>
      <p><Rich text={c.summary} /></p>
      {needs.length > 0 && <p className="note">前置知识：{needs.map(x => x.name).join('、')}</p>}
      {ahead.length > 0 && <p className="lockd"><Lock />先通关「{ahead[0].name}」，这一关才会解锁</p>}
      <Levels course={course.id} concept={c} canMore={canMore} canMake={canMake} locked={state === 'far'} onStart={onStart} />
      {state !== 'done' && (
        <div className="acts">
          {ahead.length > 0
            ? <>
                <Button onClick={() => onGo(ahead[0].id)}>去闯「{ahead[0].name}」</Button>
                <Button variant="secondary" onClick={() => skip(course.id, ahead.map(x => x.id))}>跳过前面 {ahead.length} 关</Button>
              </>
            : state === 'skipped'
              ? <Button variant="secondary" onClick={() => unskip(course.id, [c.id])}>取消跳过</Button>
              : <Button variant="secondary" onClick={() => skip(course.id, [c.id])}>跳过这一关</Button>}
        </div>
      )}
      {c.lesson && <details>
        <summary>翻看讲解和题目</summary>
        <div className="read">
          <dl>{c.keywords.map(k => <div key={k.term}><dt><Rich text={k.term} /></dt><dd><Rich text={k.def} /></dd></div>)}</dl>
          {cards.map((s, i) => (
            <div className="page" key={i}>
              <h3>{s.title}</h3>
              <p><Rich text={s.body} /></p>
              {s.code && <pre>{s.code}</pre>}
              {s.analogy && <p className="note"><Rich text={s.analogy} /></p>}
            </div>
          ))}
          {asks.length > 0 && (
            <div className="page">
              <h3>第 1 级的 {asks.length} 道题<Button variant="link" aria-pressed={answers} onClick={() => setAnswers(!answers)}>{answers ? '收起答案' : '显示答案'}</Button></h3>
              <ol>{asks.map((s, i) => <li key={i}><Question step={s} answers={answers} /></li>)}</ol>
            </div>
          )}
        </div>
      </details>}
    </Card>
  );
}

function Question({ step: s, answers }: { step: Exercise; answers: boolean }) {
  const { ask, options, answer } = readable(s);
  return (
    <>
      <p><Rich text={ask} /></p>
      {'code' in s && s.code && <pre>{s.code}</pre>}
      {options && <p className="note">{options.map((o, i) => <span key={i}>{i > 0 && '　/　'}<Rich text={o} /></span>)}</p>}
      {answers && <p className="answer"><b>答案：</b><Rich text={answer} />。<Rich text={s.explain} /></p>}
    </>
  );
}

/** 全部课程：自己的和课程库里的，一眼看到进度和评级。 */
export function Courses({ courses, onOpen, children }: { courses: (Course & { mine: boolean })[] | null; onOpen: (id: string) => void; children?: ReactNode }) {
  const built = (courses ?? []).filter(c => c.modules.length);
  const card = (c: Course) => <CourseCard key={c.id} course={c} onOpen={() => onOpen(c.id)} />;
  const mine = built.filter(c => c.mine);
  const others = built.filter(c => !c.mine);
  return (
    <div className="shelf">
      <h1>全部课程</h1>
      {!built.length && <p className="note">{courses ? '还没有建好的课程。点「新的学习」，说说想学什么。' : '正在读取…'}</p>}
      {mine.length > 0 && <div className="cards">{mine.map(card)}</div>}
      {others.length > 0 && <><h2>课程库</h2><p className="note">别人放进来的课，可以直接学。</p><div className="cards">{others.map(card)}</div></>}
      {children}
    </div>
  );
}

const PHASE: Record<Course['build']['phase'], string> = { empty: '', draft: '还没出题', lessons: '正在出题', ready: '', paused: '出题没做完', error: '出题没做完' };

function CourseCard({ course: c, onOpen }: { course: Course; onOpen: () => void }) {
  const n = counts(useProgress(), c);
  return (
    <Card asChild><button className="course" onClick={onOpen}>
      <span className="cover"><Scenery low land={[...c.id].reduce((a, x) => a + x.charCodeAt(0), 0) % 7} /></span>
      <span className="head"><span><b>{c.title}</b><small>{c.subtitle}</small></span><Grade course={c} /></span>
      <Cells course={c} />
      <small>{n.done} / {n.total} 已学会{n.skipped > 0 && `，跳过 ${n.skipped}`}</small>
      {PHASE[c.build.phase] && <Badge variant="secondary">{PHASE[c.build.phase]}</Badge>}
      <small>{c.modules.map((m: Module) => m.name).join('、')}</small>
    </button></Card>
  );
}

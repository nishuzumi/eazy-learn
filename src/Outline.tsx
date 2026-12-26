import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { allConcepts, codeBefore, levelName, readableHere, type Concept, type Course, type Exercise, type Listed } from '../shared/course.ts';
import { cited } from '../shared/source.ts';
import { t } from '../shared/i18n/index.ts';
import { Fruit } from './Fruit.tsx';
import { Levels, Stop } from './Levels.tsx';
import { counts, courseGrade, fruitState, gradeOf, levelsOf, nextConcept, unskip, useProgress } from './progress.ts';
import { Code } from './Code.tsx';
import { Figure } from './Figure.tsx';
import { Rich } from './Rich.tsx';
import { Link2, Lock } from 'lucide-react';
import { Button } from './ui/button.tsx';
import { Badge, Card } from './ui/surface.tsx';

/** 每个知识点一格的进度条，按章节分段。 */
export function Cells({ course }: { course: Course }) {
  const progress = useProgress();
  const n = counts(progress, course);
  return (
    <div className="cells" role="img" aria-label={t`${n.total} 个知识点，已掌握 ${n.done} 个，已跳过 ${n.skipped} 个`}>
      {course.modules.map(m => <span key={m.id} style={{ flex: m.concepts.length }}>{m.concepts.map(c => <i key={c.id} className={`${fruitState(progress, course, c)} l${levelsOf(progress.marks[course.id]?.[c.id]).length}`} />)}</span>)}
    </div>
  );
}

export function Grade({ course }: { course: Course }) {
  const progress = useProgress();
  const g = courseGrade(progress, course);
  return g
    ? <div className={`grade g${g.letter}`}><b>{g.letter}</b><small>{g.complete ? t`掌握评级，正确率 ${g.accuracy}%` : t`暂评，正确率 ${g.accuracy}%`}</small></div>
    : <div className="grade none"><b>–</b><small>{t`完成一关后显示评级`}</small></div>;
}

/** 章节的颜色，跟 styles.css 的 .k0 到 .k6 对应。 */
const colorOf = (i: number) => `k${i % 7}`;

/** 路线左右摆动的位置，一关一格，循环使用。 */
const SWAY = [0, 46, 72, 46, 0, -46, -72, -46];
const swayAt = (i: number) => SWAY[i % SWAY.length];

/** 闯关地图：所有知识点按学习顺序排成一条路，一关一关往下走。点开一关能选等级，也能翻看讲解。 */
export function Trail({ course, canMore, canMake, busy = false, from, show, learned: learnedAt, onStart, onSkip, onFocus }: { course: Course; /** 一开始就展开哪一关。 */ show?: string; /** 以前学过的，给出说明和复习入口。 */ learned: (c: Concept) => ReactNode; onSkip: (ids: string[]) => void; canMore: boolean; canMake: boolean; busy?: boolean; from: string | null; onStart: (id: string, level: number) => void; onFocus: (id: string | null) => void }) {
  const progress = useProgress();
  const [open, setOpen] = useState<string | null>(show ?? null);
  const [closing, setClosing] = useState<string | null>(null); // 正在收起的那一关
  const n = counts(progress, course);
  const all = allConcepts(course);
  const now = nextConcept(progress, course)?.id;
  const here = useRef<HTMLLIElement>(null);
  const target = from ?? (n.done || n.skipped ? now : null);
  const first = Math.max(0, all.findIndex(c => c.id === target)); // 从看得见的那关开始依次出现
  // 打开时直接走到上次学到的地方。花括号不能省，见 Chat.tsx。
  useEffect(() => { here.current?.scrollIntoView({ block: 'center' }); }, []);
  // 比 styles.css 里的收起动画（.22s）略长。不听动画结束事件：点得快时会和展开的混在一起
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => setClosing(null), 240);
    return () => clearTimeout(timer);
  }, [closing]);
  const toggle = (id: string) => { setClosing(open); setOpen(open === id ? null : id); onFocus(open === id ? null : id); };

  return (
    <div className="journey">
      {course.modules.map((m, k) => {
        const left = m.concepts.filter(c => ['open', 'far'].includes(fruitState(progress, course, c))).map(c => c.id);
        return (
          <section key={m.id} className={`unit ${colorOf(k)}`}>
            <header className="chapter">
              <div><h2>{m.name}</h2><p><Rich text={m.objective} /></p></div>
              {left.length > 0 && <Button variant="clear" size="md" onClick={() => onSkip(left)}>{t`跳过本章`}</Button>}
            </header>
            <ol className="trail">
              {m.concepts.map(c => {
                const i = all.indexOf(c);
                const state = fruitState(progress, course, c);
                const mark = progress.marks[course.id]?.[c.id];
                const level = levelsOf(mark).length;
                const x = swayAt(i);
                const learned = learnedAt(c);
                const end = i === all.length - 1;
                const ahead = state === 'far' ? all.slice(0, i).filter(p => ['open', 'far'].includes(fruitState(progress, course, p))) : [];
                return (
                  <li key={c.id} ref={c.id === target ? here : undefined}>
                    <div className={`spot ${x < 0 ? 'flip' : ''}`} style={{ '--x': `${x}px`, '--i': Math.min(9, Math.abs(i - first)) } as CSSProperties}>
                      <Stop level={level} state={state} now={c.id === now} open={open === c.id} name={c.name} onClick={() => toggle(c.id)} />
                      <div className="plate" onClick={() => toggle(c.id)}>
                        <b>{c.name}</b>
                        <small>{learned ? t`已学过，待复习` : c.id === now ? (level ? t`继续：${levelName(level + 1)}` : t`从这里开始`) : level ? t`${levelName(level)}，评级 ${gradeOf(mark!.accuracy)!}` : state === 'skipped' ? t`已跳过` : ''}</small>
                      </div>
                    </div>
                    {(open === c.id || closing === c.id) && (
                      <div className={`fold ${open === c.id ? '' : 'shut'}`} inert={open !== c.id} onAnimationEnd={e => {
                        if (e.target === e.currentTarget && open === c.id) e.currentTarget.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                      }}>
                        <Station course={course} concept={c} learned={learned} canMore={canMore} canMake={canMake} busy={busy} ahead={ahead} onGo={toggle} onStart={level => onStart(c.id, level)} onSkip={onSkip} />
                      </div>
                    )}
                    {!end && c !== m.concepts.at(-1) && <Road from={x} to={swayAt(i + 1)} walked={state === 'done' || state === 'skipped'} />}
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
      <footer className={"goal"}>
        <Fruit state={n.done === n.total ? 'done' : 'far'} size={64} />
        <p><b>{n.done === n.total ? t`已完成` : t`终点`}</b>{n.done < n.total && <><br />{t`剩余 ${n.total - n.done} 关`}</>}</p>
      </footer>
    </div>
  );
}

const names = (xs: { name: string }[]) => xs.map(x => x.name).join(t`、`);

/** 同一章里两关之间的连线。 */
function Road({ from, to, walked }: { from: number; to: number; walked: boolean }) {
  const h = 40;
  const d = `M${from},-6 C${from},${h / 2} ${to},${h / 2} ${to},${h + 6}`;
  return (
    <svg className={`road ${walked ? 'walked' : ''}`} style={{ height: h }} viewBox={`-100 0 200 ${h}`} aria-hidden="true">
      <path d={d} pathLength={1} />
    </svg>
  );
}

/** 点开的一关：选等级、跳关；讲解和题目收着，想看再展开。 */
function Station({ course, concept: c, learned, canMore, canMake, busy, ahead, onGo, onStart, onSkip }: { course: Course; onSkip: (ids: string[]) => void; concept: Concept; learned?: ReactNode; canMore: boolean; canMake: boolean; busy: boolean; ahead: Concept[]; onGo: (id: string) => void; onStart: (level: number) => void }) {
  const state = fruitState(useProgress(), course, c);
  const [answers, setAnswers] = useState(false);
  const cards = c.lesson?.filter(s => s.kind === 'card') ?? [];
  const asks = c.lesson?.filter((s): s is Exercise => s.kind !== 'card') ?? [];
  const needs = allConcepts(course).filter(x => c.prereqs.includes(x.id));
  return (
    <Card className="station">
      {c.prior && <Badge variant="secondary">{t`前置知识点`}</Badge>}
      <p><Rich text={c.summary} /></p>
      {c.refs && <p className="note">{t`出处：${cited(c.refs)}`}</p>}
      {needs.length > 0 && <p className="note">{t`前置知识：${names(needs)}`}</p>}
      {ahead.length > 0 && <p className="lockd"><Lock />{t`通关「${ahead[0].name}」后解锁`}</p>}
      {learned}
      <Levels course={course.id} concept={c} canMore={canMore} canMake={canMake} locked={state === 'far'} busy={busy} onStart={onStart} />
      {state !== 'done' && (
        <div className="acts">
          {ahead.length > 0
            ? <>
                <Button onClick={() => onGo(ahead[0].id)}>{t`前往「${ahead[0].name}」`}</Button>
                <Button variant="secondary" onClick={() => onSkip(ahead.map(x => x.id))}>{t`跳过前 ${ahead.length} 关`}</Button>
              </>
            : state === 'skipped'
              ? <Button variant="secondary" onClick={() => unskip(course.id, [c.id])}>{t`取消跳过`}</Button>
              : <Button variant="secondary" onClick={() => onSkip([c.id])}>{t`跳过本关`}</Button>}
        </div>
      )}
      {c.lesson && <details>
        <summary>{t`查看讲解和题目`}</summary>
        <div className="read">
          <dl>{c.keywords.map(k => <div key={k.term}><dt><Rich text={k.term} /></dt><dd><Rich text={k.def} /></dd></div>)}</dl>
          {cards.map((s, i) => (
            <div className="page" key={i}>
              <h3>{s.title}</h3>
              <p><Rich text={s.body} /></p>
              {s.figure && <Figure svg={s.figure} />}
              {s.code && <Code code={s.code} lang={s.lang} before={codeBefore(c.lesson!, s)} />}
              {s.analogy && <p className="note"><Rich text={s.analogy} /></p>}
            </div>
          ))}
          {asks.length > 0 && (
            <div className="page">
              <h3>{t`${levelName(1)}题目（${asks.length}）`}<Button variant="link" aria-pressed={answers} onClick={() => setAnswers(!answers)}>{answers ? t`隐藏答案` : t`显示答案`}</Button></h3>
              <ol>{asks.map((s, i) => <li key={i}><Question step={s} answers={answers} before={codeBefore(c.lesson!, s)} /></li>)}</ol>
            </div>
          )}
        </div>
      </details>}
    </Card>
  );
}

function Question({ step: s, answers, before }: { step: Exercise; answers: boolean; before: string[] }) {
  const { ask, options, answer } = readableHere(s);
  return (
    <>
      <p><Rich text={ask} /></p>
      {'code' in s && s.code && <Code code={s.code} lang={s.lang} before={before} locked={!answers} />}
      {options && <p className="note">{options.map((o, i) => <span key={i}>{i > 0 && '　/　'}<Rich text={o} /></span>)}</p>}
      {answers && <p className="answer"><b>{t`答案：`}</b><Rich text={answer} />{t`。`}<Rich text={s.explain} /></p>}
    </>
  );
}

/** 全部课程：自己的和课程库里的，一眼看到进度和评级。 */
export function Courses({ courses, samples, onOpen, children }: { /** 网站版没登录或没填模型：别人的课只有示例课。 */ samples?: boolean; courses: Listed[] | null; onOpen: (id: string) => void; children?: ReactNode }) {
  const built = (courses ?? []).filter(c => c.modules.length);
  const card = (c: Listed) => <CourseCard key={c.id} course={c} onOpen={() => onOpen(c.id)} />;
  const mine = built.filter(c => c.mine);
  const joined = built.filter(c => c.joined);
  const others = built.filter(c => !c.mine && !c.joined);
  return (
    <div className="shelf">
      <h1>{t`全部课程`}</h1>
      {!built.length && <p className="note">{courses ? t`暂无课程，点击「新建课程」开始。` : t`加载中…`}</p>}
      {mine.length > 0 && <div className="cards">{mine.map(card)}</div>}
      {joined.length > 0 && <><h2>{t`收到的课程`}</h2><div className="cards">{joined.map(card)}</div></>}
      {others.length > 0 && <>{samples ? mine.length + joined.length > 0 && <h2>{t`示例课程`}</h2> : <><h2>{t`课程库`}</h2><p className="note">{t`来自其他用户的公开课程`}</p></>}<div className="cards">{others.map(card)}</div></>}
      {children}
    </div>
  );
}

const PHASE: Record<Course['build']['phase'], string> = { empty: '', draft: t`待生成题目`, lessons: t`题目生成中`, ready: '', paused: t`题目未完成`, error: t`题目未完成` };

function CourseCard({ course: c, onOpen }: { course: Listed; onOpen: () => void }) {
  const n = counts(useProgress(), c);
  return (
    <Card asChild><button className="course" onClick={onOpen}>
      <span className={`cover ${colorOf([...c.id].reduce((a, x) => a + x.charCodeAt(0), 0))}`} />
      <span className="head"><span><b>{c.title}</b><small>{c.subtitle}</small></span><Grade course={c} /></span>
      <Cells course={c} />
      <small>{n.skipped > 0 ? t`${n.done} / ${n.total} 已掌握，已跳过 ${n.skipped}` : t`${n.done} / ${n.total} 已掌握`}</small>
      {(c.shared || PHASE[c.build.phase]) && <span className="tags">{c.shared && <Badge variant="secondary" className="gap-1"><Link2 />{t`分享中`}</Badge>}{PHASE[c.build.phase] && <Badge variant="secondary">{PHASE[c.build.phase]}</Badge>}</span>}
      <small>{names(c.modules)}</small>
    </button></Card>
  );
}

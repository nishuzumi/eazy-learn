import { useState, type ReactNode } from 'react';
import { allConcepts, type Concept, type Course, type Exercise, type Module, type Step } from '../shared/course.ts';
import { Mark } from './Canvas.tsx';
import { moduleDeps } from './layout.ts';
import { counts, courseGrade, fruitState, gradeOf, GRADES, skip, STATE_NAME, unskip, useProgress } from './progress.ts';
import { Rich } from './Rich.tsx';

/** 每个知识点一格的进度条，按章节分段。 */
export function Cells({ course }: { course: Course }) {
  const progress = useProgress();
  const n = counts(progress, course);
  return (
    <div className="cells" role="img" aria-label={`${n.total} 个知识点，学会 ${n.done} 个，跳过 ${n.skipped} 个`}>
      {course.modules.map(m => <span key={m.id} style={{ flex: m.concepts.length }}>{m.concepts.map(c => <i key={c.id} className={fruitState(progress, course, c)} />)}</span>)}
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

/** 课程内容：像目录一样翻看每个知识点的讲解和题目，带进度和评级。 */
export function Outline({ course, onStart, onFocus }: { course: Course; onStart: (id: string) => void; onFocus: (id: string) => void }) {
  const progress = useProgress();
  const n = counts(progress, course);
  const deps = moduleDeps(course);
  const nameOf = (id: string) => course.modules.find(m => m.id === id)?.name;
  return (
    <div className="outline">
      <section className="sum">
        <div>
          <p><b>{n.done}</b> / {n.total} 个知识点已学会{n.skipped > 0 && `，跳过 ${n.skipped} 个`}</p>
          <Cells course={course} />
          <p className="note">评级看每节第一次就答对的比例，重学取最好的一次：{GRADES.map(([l, min]) => (min ? `${l} ≥ ${min}%` : `${l} 更低`)).join('，')}。跳过的不计。</p>
        </div>
        <Grade course={course} />
      </section>
      {course.modules.map(m => (
        <section key={m.id}>
          <h2>{m.name}</h2>
          <p className="note">{m.objective}</p>
          {deps.get(m.id)!.length > 0 && <p className="note">前置章节：{deps.get(m.id)!.map(nameOf).join('、')}</p>}
          {m.concepts.map(c => <Entry key={c.id} course={course} concept={c} onStart={() => onStart(c.id)} onFocus={() => onFocus(c.id)} />)}
        </section>
      ))}
    </div>
  );
}

function Entry({ course, concept: c, onStart, onFocus }: { course: Course; concept: Concept; onStart: () => void; onFocus: () => void }) {
  const progress = useProgress();
  const [open, setOpen] = useState(false);
  const [answers, setAnswers] = useState(false);
  const state = fruitState(progress, course, c);
  const accuracy = progress.marks[course.id]?.[c.id]?.accuracy;
  const cards = c.lesson?.filter(s => s.kind === 'card') ?? [];
  const asks = c.lesson?.filter((s): s is Exercise => s.kind !== 'card') ?? [];
  const needs = allConcepts(course).filter(x => c.prereqs.includes(x.id));
  return (
    <article className={open ? 'opened' : ''}>
      <button className="entry" aria-expanded={open} onClick={() => { setOpen(!open); if (!open) onFocus(); }}>
        <Mark state={state} />
        <span><b>{c.name}</b><small>{c.summary}</small></span>
        <em>{accuracy !== undefined ? `${gradeOf(accuracy)}，${accuracy}%` : c.lesson ? STATE_NAME[state] : '还没出题'}</em>
        <svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="read">
          <div className="acts">
            {c.lesson && <button className="quiet" onClick={onStart}>{state === 'done' ? '再学一遍' : '做题学'}</button>}
            {state === 'skipped'
              ? <button className="quiet" onClick={() => unskip(course.id, [c.id])}>取消跳过</button>
              : state !== 'done' && <button className="quiet" onClick={() => skip(course.id, [c.id])}>我会了，跳过</button>}
          </div>
          {needs.length > 0 && <p className="note">前置知识：{needs.map(x => x.name).join('、')}</p>}
          <dl>{c.keywords.map(k => <div key={k.term}><dt>{k.term}</dt><dd>{k.def}</dd></div>)}</dl>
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
              <h3>{asks.length} 道题<button className="link" aria-pressed={answers} onClick={() => setAnswers(!answers)}>{answers ? '收起答案' : '显示答案'}</button></h3>
              <ol>{asks.map((s, i) => <li key={i}><Question step={s} answers={answers} /></li>)}</ol>
            </div>
          )}
        </div>
      )}
    </article>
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

/** 把一道题写成能直接读的文字。顺序和配对题打乱后再列，免得选项就是答案。 */
export function readable(s: Exclude<Step, { kind: 'card' }>): { ask: string; options?: string[]; answer: string } {
  const sorted = (a: string[]) => [...a].sort((x, y) => x.localeCompare(y, 'zh'));
  switch (s.kind) {
    case 'choice': return { ask: s.prompt, options: s.options, answer: s.options[s.answer] };
    case 'judge': return { ask: `判断：${s.statement}`, answer: s.answer ? '对' : '错' };
    case 'cloze': return { ask: s.text.replaceAll('___', '＿＿＿'), options: sorted([...s.answers, ...s.distractors]), answer: s.answers.join('、') };
    case 'match': return { ask: s.prompt, options: [...s.pairs.map(p => p.left), ...sorted(s.pairs.map(p => p.right))], answer: s.pairs.map(p => `${p.left} → ${p.right}`).join('；') };
    case 'order': return { ask: s.prompt, options: sorted(s.items), answer: s.items.join(' → ') };
    case 'slider': return { ask: s.prompt, answer: `${s.answer}${s.unit}${s.tolerance ? `（误差 ${s.tolerance} 以内都算对）` : ''}` };
  }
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
    <button className="course" onClick={onOpen}>
      <span className="head"><span><b>{c.title}</b><small>{c.subtitle}</small></span><Grade course={c} /></span>
      <Cells course={c} />
      <small>{n.done} / {n.total} 已学会{n.skipped > 0 && `，跳过 ${n.skipped}`}{PHASE[c.build.phase] && `，${PHASE[c.build.phase]}`}</small>
      <small>{c.modules.map((m: Module) => m.name).join('、')}</small>
    </button>
  );
}

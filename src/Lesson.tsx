import { useEffect, useMemo, useRef, useState } from 'react';
import { allConcepts, LEVELS, type Concept, type Course, type Exercise, type Step } from '../shared/course.ts';
import { getLevel } from './api.ts';
import { answerText, ExerciseView, shuffle } from './exercises.tsx';
import { Fruit } from './Fruit.tsx';
import { Badge } from './Levels.tsx';
import { finish, levelsOf, nextConcept, useProgress, gradeOf } from './progress.ts';
import { Rich } from './Rich.tsx';
import { Tutor } from './Tutor.tsx';

// 助教开着还是收着，换下一节时保持不变。宽屏默认开在旁边，窄屏点开才出现。
let tutorOpen = matchMedia('(min-width: 1081px)').matches;

const PRAISE = ['答对了', '漂亮', '就是这样', '稳'];

type Where = { course: Course; concept: Concept; level: number; canAsk: boolean; onExit: () => void; onOpen: (id: string, level?: number) => void };

/** 上某一级的课。第 1 级现成；后两级没出过题的话，先等 agent 出。 */
export function Play(at: Where) {
  const { course, concept, level, onExit } = at;
  const [steps, setSteps] = useState<Step[] | null>(level === 1 ? concept.lesson! : null);
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    getLevel(course.id, concept.id, level).then(setSteps, e => setError(e.message));
  };
  useEffect(() => { if (!steps) load(); }, []);
  if (steps) return <Lesson {...at} steps={steps} />;
  return (
    <div className="center making" role="status">
      <Badge level={level - 1} state="done" size={120} />
      <h1>第 {level} 级：{LEVELS[level - 1].name}</h1>
      {error ? <p className="error" role="alert">{error}</p> : <p>正在按你的基础出更难的题，出好会存下来，下次直接学</p>}
      <div className="acts">
        {error && <button className="primary" onClick={load}>再试一次</button>}
        <button className="quiet" onClick={onExit}>先回课程</button>
      </div>
    </div>
  );
}

function Lesson({ course, concept, level, steps, canAsk, onExit, onOpen }: Where & { steps: Step[] }) {
  const total = steps.filter(s => s.kind !== 'card').length;
  // 答错的题会排到队尾，直到答对为止。
  const [queue, setQueue] = useState(() => steps.map((_, i) => i));
  const [at, setAt] = useState(0);
  const [verdict, setVerdict] = useState<boolean | null>(null);
  const [checked, setChecked] = useState(false);
  const [missed, setMissed] = useState<Set<number>>(new Set());
  const [combo, setCombo] = useState(0);
  const [term, setTerm] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [asking, setAsking] = useState(tutorOpen);
  const top = useRef<HTMLDivElement>(null);

  const finished = at >= queue.length;
  const step = steps[queue[at]];
  // 选项次序放在这里，助教才知道学习者说的「第 2 个」是哪个
  const order = useMemo(() => (step?.kind === 'choice' ? shuffle(step.options.map((_, i) => i)) : []), [at]);
  const toggle = (open: boolean) => { tutorOpen = open; setAsking(open); };
  const retry = at >= steps.length;
  const accuracy = Math.round(((total - missed.size) / total) * 100);
  const xp = (10 + (total - missed.size) * 2) * level;
  const progress = useProgress();
  const [before] = useState(() => levelsOf(progress.marks[course.id]?.[concept.id]).length);

  const settle = (right: boolean) => {
    setChecked(true);
    setVerdict(right);
    setCombo(right ? combo + 1 : 0);
    if (!right) {
      setMissed(new Set(missed).add(queue[at]));
      setQueue([...queue, queue[at]]);
    }
  };
  const next = () => {
    if (at + 1 >= queue.length) finish(course.id, concept.id, level, accuracy, xp);
    setAt(at + 1);
    setVerdict(null);
    setChecked(false);
    setTerm(null);
    top.current?.scrollTo(0, 0);
  };
  const isCard = step?.kind === 'card';
  const primary = isCard || checked ? next : () => settle(verdict!);
  const ready = isCard || checked || verdict !== null;

  useEffect(() => {
    if (finished || leaving) return;
    const onKey = (e: KeyboardEvent) => {
      // 焦点在按钮上时，回车应当触发那个按钮本身。
      if (e.key !== 'Enter' || (e.target as HTMLElement).closest('button:not(.tile), .tutor')) return;
      if (ready) {
        e.preventDefault();
        primary();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  if (finished) return <Finish {...{ course, concept, level, up: level > before, accuracy, xp, canAsk, onExit, onOpen }} />;

  const known = term ? lookup(course, term) : null;
  return (
    <div className={`class ${canAsk && asking ? 'asking' : ''}`}>
    <div className="lesson">
      <header>
        <button className="icon" aria-label="退出本节" onClick={() => (at ? setLeaving(true) : onExit())}>
          <svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19" /></svg>
        </button>
        <div className="bar" role="progressbar" aria-label="本节进度" aria-valuenow={at} aria-valuemax={queue.length}><i style={{ width: `${(at / queue.length) * 100}%` }} /></div>
        <span className="combo">{combo > 1 ? `连对 ${combo}` : `${concept.name}，${LEVELS[level - 1].name}`}</span>
        {canAsk && !asking && <button className="quiet" onClick={() => toggle(true)}>问助教</button>}
      </header>

      <main ref={top}>
        <div className="stage" key={at}>
          {retry && <p className="again">刚才答错了，再试一次</p>}
          {step.kind === 'card' ? (
            <article className="card">
              <h1>{step.title}</h1>
              <p><Rich text={step.body} onTerm={t => setTerm(term === t ? null : t)} /></p>
              {term && (
                <div className="gloss" role="status">
                  <b><Rich text={term} /></b> {known ? <Rich text={known.def} /> : '这个词在本节正文里解释。'}
                  {known && known.concept.id !== concept.id && <em>来自「{known.concept.name}」</em>}
                </div>
              )}
              {step.code && <pre>{step.code}</pre>}
              {step.analogy && <aside><Fruit state="done" mood="happy" size={56} /><p><Rich text={step.analogy} /></p></aside>}
            </article>
          ) : (
            <ExerciseView step={step} order={order} locked={checked} onVerdict={(v, auto) => (auto ? settle(v!) : setVerdict(v))} />
          )}
        </div>
      </main>

      <footer className={checked ? (verdict ? 'good' : 'bad') : ''}>
        <div className="foot">
          {checked && !isCard ? (
            <div className="feedback" role="status">
              <Fruit state="done" mood={verdict ? 'wow' : 'sad'} size={60} />
              <div>
                <strong>{verdict ? PRAISE[at % PRAISE.length] : step.kind === 'match' ? '配错过，待会儿再来一次' : '还差一点'}</strong>
                {!verdict && answerText(step) && <p>正确答案：<Rich text={answerText(step)!} /></p>}
                <p><Rich text={(step as Exercise).explain} /></p>
              </div>
            </div>
          ) : (
            !isCard && <button className="quiet" onClick={() => settle(false)}>不会，看答案</button>
          )}
          <button className="primary" disabled={!ready} onClick={primary}>{isCard ? '懂了' : checked ? '继续' : '检查'}</button>
        </div>
      </footer>

      {leaving && (
        <div className="veil">
          <div className="dialog" role="alertdialog" aria-label="退出本节">
            <Fruit state="done" mood="sad" size={88} />
            <h2>现在退出，这一节要重新开始</h2>
            <button className="primary" autoFocus onClick={() => setLeaving(false)}>继续学</button>
            <button className="quiet" onClick={onExit}>退出</button>
          </div>
        </div>
      )}
    </div>
    {canAsk && (
      // 收起时只是藏起来，对话还在
      <div className="aside" hidden={!asking}>
        <Tutor onClose={() => toggle(false)}
          scene={{ course: course.id, concept: concept.id, level, step: queue[at], order: isCard ? undefined : order, card: isCard, state: checked ? (verdict ? 'right' : 'wrong') : 'open' }} />
      </div>
    )}
    </div>
  );
}

function lookup(course: Course, term: string) {
  for (const concept of allConcepts(course)) {
    const k = concept.keywords.find(k => k.term === term);
    if (k) return { concept, def: k.def };
  }
  return null;
}

function Finish({ course, concept, level, up, accuracy, xp, canAsk, onExit, onOpen }: Where & { up: boolean; accuracy: number; xp: number }) {
  const progress = useProgress();
  const next = nextConcept(progress, course);
  const higher = canAsk && level < LEVELS.length ? level + 1 : null;
  const climb = higher && <button className={next?.lesson ? 'quiet' : 'primary'} onClick={() => onOpen(concept.id, higher)}>挑战第 {higher} 级：{LEVELS[higher - 1].name}</button>;
  return (
    <div className="lesson finish">
      <main>
        <div className={up ? 'ripe' : ''}><Badge level={level} state="done" size={190} /></div>
        <h1>{!up ? `又练了一遍「${concept.name}」` : level === 1 ? `学会了「${concept.name}」` : level === LEVELS.length ? `「${concept.name}」满级了` : `「${concept.name}」升到第 ${level} 级`}</h1>
        <dl><div><dt>首次答对</dt><dd>{accuracy}%</dd></div><div><dt>评级</dt><dd>{gradeOf(accuracy)}</dd></div><div><dt>经验</dt><dd>+{xp}</dd></div></dl>
        {level === 1 && <ul className="recap">{concept.keywords.map(k => <li key={k.term}><b><Rich text={k.term} /></b> <Rich text={k.def} /></li>)}</ul>}
      </main>
      <footer><div className="foot">
        <button className="quiet" onClick={onExit}>回到课程</button>
        {climb}
        {next?.lesson
          ? <button className="primary" onClick={() => onOpen(next.id)}>下一个：{next.name}</button>
          : !climb && <button className="primary" onClick={onExit}>完成</button>}
      </div></footer>
    </div>
  );
}

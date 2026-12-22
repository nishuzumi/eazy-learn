import { useEffect, useMemo, useRef, useState } from 'react';
import { allConcepts, LEVELS, type Concept, type Course, type Exercise, type Step } from '../shared/course.ts';
import { getLevel, getMaking } from './api.ts';
import type { Making } from '../shared/tutor.ts';
import { answerText, ExerciseView, shuffle } from './exercises.tsx';
import { Fruit } from './Fruit.tsx';
import { Badge } from './Levels.tsx';
import { conceptAfter, finish, levelsNeeded, levelsOf, nextStep, useProgress, gradeOf } from './progress.ts';
import { Scenery } from './Scene.tsx';
import { Rich } from './Rich.tsx';
import { Tutor } from './Tutor.tsx';
import { X } from 'lucide-react';
import { Button } from './ui/button.tsx';
import { Dialog } from './ui/dialog.tsx';
import { Progress } from './ui/surface.tsx';

// 助教开着还是收着，换下一节时保持不变。宽屏默认开在旁边，窄屏点开才出现。
let tutorOpen = matchMedia('(min-width: 1081px)').matches;

const PRAISE = ['答对了', '漂亮', '就是这样', '稳'];

type Where = { course: Course; concept: Concept; level: number; canAsk: boolean; canMake: boolean; onExit: () => void; onOpen: (id: string, level?: number) => void };

/** 上某一级的课。题还没出好就在这里看着进度等，好了自动开始。 */
export function Play(at: Where) {
  const { course, concept, level, onExit } = at;
  const [steps, setSteps] = useState<Step[] | null>(level === 1 ? concept.lesson ?? null : null);
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    getLevel(course.id, concept.id, level).then(setSteps, e => setError(e.message));
  };
  useEffect(() => { if (!steps) load(); }, []);
  if (steps) return <Lesson {...at} steps={steps} />;
  return (
    <div className="lesson making">
      <header><Button variant="ghost" size="icon" aria-label="退出" onClick={onExit}><X /></Button></header>
      <main>
        <Badge level={level - 1} state={level > 1 ? 'done' : 'open'} size={120} />
        <h1>{concept.name}，{LEVELS[level - 1].name}</h1>
        {error
          ? <><p className="error" role="alert">{error}</p><Button autoFocus onClick={load}>再试一次</Button></>
          : <Wait course={course.id} concept={concept.id} level={level} />}
        {level === 1 && concept.keywords.length > 0 && <ul className="recap">{concept.keywords.map(k => <li key={k.term}><b><Rich text={k.term} /></b> <Rich text={k.def} /></li>)}</ul>}
      </main>
    </div>
  );
}

/** 出题进度：一步一格，写完一步亮一格，数字来自 agent 正在写的内容。 */
function Wait({ course, concept, level }: { course: string; concept: string; level: number }) {
  const [making, setMaking] = useState<Making | null>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const look = () => { setNow(Date.now()); getMaking(course, concept, level).then(m => { if (m) setMaking({ ...m }); }, () => {}); };
    look();
    const t = setInterval(look, 500);
    return () => clearInterval(t);
  }, []);
  const total = Math.max(making?.total ?? (level === 1 ? 8 : 6), (making?.made ?? 0) + 1);
  const made = making?.made ?? 0;
  const seconds = making ? Math.max(0, Math.round((now - making.since) / 1000)) : 0;
  return (
    <div className="wait">
      <div className="steps" role="progressbar" aria-label="出题进度" aria-valuenow={made} aria-valuemax={total}>
        {Array.from({ length: total }, (_, i) => <i key={i} className={i < made ? 'full' : i === made ? 'busy' : ''} />)}
      </div>
      <p><b role="status">{making?.writing ? `生成中：正在写第 ${made + 1} 步，共约 ${total} 步` : '生成中：正在构思题目'}</b></p>
      <p className="note">已用 {seconds} 秒，好了自动开始</p>
    </div>
  );
}

function Lesson({ course, concept, level, steps, canAsk, canMake, onExit, onOpen }: Where & { steps: Step[] }) {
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

  // 一开始做这一级，就在后台准备接下来要的：先是下一级，快通关时再加上下一关。失败了不打扰，走到时会再出。
  useEffect(() => {
    if (level < levelsNeeded()) getLevel(course.id, concept.id, level + 1).catch(() => {});
    const next = level + 1 >= levelsNeeded() ? conceptAfter(progress, course, concept.id) : null;
    if (canMake && next && !next.lesson) getLevel(course.id, next.id, 1).catch(() => {});
  }, []);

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

  if (finished) return <Finish {...{ course, concept, level, up: level > before, accuracy, xp, canAsk, canMake, onExit, onOpen }} />;

  const known = term ? lookup(course, term) : null;
  return (
    <div className={`class ${canAsk && asking ? 'asking' : ''}`}>
    <div className="lesson">
      <header>
        <Button variant="ghost" size="icon" aria-label="退出本节" onClick={() => (at ? setLeaving(true) : onExit())}>
          <X />
        </Button>
        <Progress aria-label="本节进度" value={at} max={queue.length} />
        <span className="combo">{combo > 1 ? `连对 ${combo}` : `${concept.name}，${LEVELS[level - 1].name}`}</span>
        {canAsk && !asking && <Button variant="secondary" onClick={() => toggle(true)}>问助教</Button>}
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
            !isCard && <Button variant="secondary" onClick={() => settle(false)}>不会，看答案</Button>
          )}
          <Button disabled={!ready} onClick={primary}>{isCard ? '懂了' : checked ? '继续' : '检查'}</Button>
        </div>
      </footer>

      {leaving && (
        <Dialog title="现在退出，这一节要重新开始" onClose={() => setLeaving(false)} picture={<Fruit state="done" mood="sad" size={88} />}>
          <Button autoFocus onClick={() => setLeaving(false)}>继续学</Button>
          <Button variant="secondary" onClick={onExit}>退出</Button>
        </Dialog>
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

/** 一级做完：没通关就接着升级，三级都过了才走向下一关。主按钮只有一个，不用回地图。 */
function Finish({ course, concept, level, up, accuracy, xp, canMake, onExit, onOpen }: Where & { up: boolean; accuracy: number; xp: number }) {
  const progress = useProgress();
  const found = nextStep(progress, course, concept);
  const next = found && (found.concept.lesson || canMake) ? found : null;
  const same = next?.concept.id === concept.id;
  const clear = up && level >= levelsNeeded();
  return (
    <div className="lesson finish">
      <main>
        <Scenery land={Math.max(0, course.modules.findIndex(m => m.concepts.some(c => c.id === concept.id)))} />
        <Button variant="ghost" size="icon" className="leave" aria-label="退出" onClick={onExit}><X /></Button>
        <div className={up ? 'ripe' : ''}><Badge level={level} state="done" size={190} /></div>
        <h1>{!up ? `又练了一遍「${concept.name}」` : clear ? `「${concept.name}」通关了` : `「${concept.name}」过了第 ${level} 级`}</h1>
        {same && <p><b>再过 {levelsNeeded() - next.level + 1} 级就通关，解锁下一关</b></p>}
        <dl><div><dt>首次答对</dt><dd>{accuracy}%</dd></div><div><dt>评级</dt><dd>{gradeOf(accuracy)}</dd></div><div><dt>经验</dt><dd>+{xp}</dd></div></dl>
      </main>
      <footer><div className="foot">
        {next
          ? <Button autoFocus onClick={() => onOpen(next.concept.id, next.level)}>{same ? `继续第 ${next.level} 级：${LEVELS[next.level - 1].name}` : `下一关：${next.concept.name}`}</Button>
          : <Button autoFocus onClick={onExit}>全部走完了，看看地图</Button>}
      </div></footer>
    </div>
  );
}

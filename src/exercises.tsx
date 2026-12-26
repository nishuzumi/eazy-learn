import { useEffect, useMemo, useState } from 'react';
import type { Exercise } from '../shared/course.ts';
import { splitBlanks } from '../shared/course.ts';
import { t } from '../shared/i18n/index.ts';
import { Code } from './Code.tsx';
import { Rich } from './Rich.tsx';

/**
 * 每种题型都遵守同一个约定：学习者作答时调用 onVerdict。
 * null = 还没答完；true / false = 现在提交的话是对还是错。
 * auto = 不需要按「检查」，答完立刻结算（配对题）。
 */
type Props<K extends Exercise['kind']> = {
  step: Extract<Exercise, { kind: K }>;
  locked: boolean;
  onVerdict: (v: boolean | null, auto?: boolean) => void;
};

export function shuffle<T>(xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const useShuffled = <T,>(make: () => T[]) => useMemo(() => shuffle(make()), []);

function ChoiceView({ step, locked, onVerdict, order }: Props<'choice'> & { order: number[] }) {
  const [picked, setPicked] = useState<number | null>(null);
  const pick = (i: number) => {
    setPicked(i);
    onVerdict(i === step.answer);
  };
  useEffect(() => {
    if (locked) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('.tutor')) return; // 在跟助教打字
      const i = order[Number(e.key) - 1];
      if (i !== undefined) pick(i);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [locked]);
  return (
    <div className="options" role="radiogroup" aria-label={step.prompt}>
      {order.map((i, n) => (
        <button key={i} role="radio" aria-checked={picked === i} disabled={locked}
          className={`tile ${locked && i === step.answer ? 'right' : locked && picked === i ? 'wrong' : ''}`} onClick={() => pick(i)}>
          <kbd>{n + 1}</kbd><span><Rich text={step.options[i]} /></span>
        </button>
      ))}
    </div>
  );
}

function JudgeView({ step, locked, onVerdict }: Props<'judge'>) {
  const [picked, setPicked] = useState<boolean | null>(null);
  return (
    <>
      <blockquote><Rich text={step.statement} /></blockquote>
      <div className="options two" role="radiogroup" aria-label={t`判断正误`}>
        {[true, false].map(v => (
          <button key={String(v)} role="radio" aria-checked={picked === v} disabled={locked}
            className={`tile big ${locked && v === step.answer ? 'right' : locked && picked === v ? 'wrong' : ''}`}
            onClick={() => { setPicked(v); onVerdict(v === step.answer); }}>{v ? t`正确` : t`错误`}</button>
        ))}
      </div>
    </>
  );
}

function ClozeView({ step, locked, onVerdict }: Props<'cloze'>) {
  const bank = useShuffled(() => [...step.answers, ...step.distractors]);
  const [slots, setSlots] = useState<(number | null)[]>(step.answers.map(() => null));
  const parts = splitBlanks(step.text);
  const blank = t`未填`;
  const change = (next: (number | null)[]) => {
    setSlots(next);
    onVerdict(next.includes(null) ? null : next.every((b, i) => bank[b!] === step.answers[i]));
  };
  return (
    <>
      <p className="cloze">
        {parts.map((part, i) => (
          <span key={i}>
            <Rich text={part} />
            {i < step.answers.length && (
              <button className={`slot ${slots[i] !== null ? 'full' : ''} ${locked ? (slots[i] !== null && bank[slots[i]!] === step.answers[i] ? 'right' : 'wrong') : ''}`}
                disabled={locked || slots[i] === null} aria-label={t`第 ${i + 1} 空：${slots[i] === null ? blank : bank[slots[i]!]}`}
                onClick={() => change(slots.map((s, k) => (k === i ? null : s)))}>{slots[i] !== null && <Rich text={bank[slots[i]!]} />}</button>
            )}
          </span>
        ))}
      </p>
      <div className="bank">
        {bank.map((word, b) => (
          <button key={b} className="tile chip" disabled={locked || slots.includes(b) || !slots.includes(null)}
            onClick={() => { const at = slots.indexOf(null); change(slots.map((s, k) => (k === at ? b : s))); }}><span><Rich text={word} /></span></button>
        ))}
      </div>
    </>
  );
}

/** 配对题配错能当场重配，配完就过，不用整题重来。错一次当手滑，再多就不算首次答对，免得靠乱试过级。 */
export const SLIPS_OK = 1;

function MatchView({ step, locked, onVerdict }: Props<'match'>) {
  const left = useShuffled(() => step.pairs.map((_, i) => i));
  const right = useShuffled(() => step.pairs.map((_, i) => i));
  const [sel, setSel] = useState<{ side: 'l' | 'r'; i: number } | null>(null);
  const [done, setDone] = useState<number[]>([]);
  const [slips, setSlips] = useState(0);
  const [clash, setClash] = useState<string[]>([]);

  const tap = (side: 'l' | 'r', i: number) => {
    setClash([]);
    if (!sel || sel.side === side) return setSel({ side, i });
    setSel(null);
    if (sel.i === i) {
      const next = [...done, i];
      setDone(next);
      if (next.length === step.pairs.length) onVerdict(slips <= SLIPS_OK, true);
    } else {
      setSlips(slips + 1);
      setClash([sel.side + sel.i, side + i]);
    }
  };
  const col = (side: 'l' | 'r', ids: number[]) => (
    <div className="options">
      {ids.map(i => (
        <button key={i} disabled={locked || done.includes(i)} aria-pressed={sel?.side === side && sel.i === i}
          className={`tile mid ${done.includes(i) ? 'right' : ''} ${clash.includes(side + i) ? 'wrong shake' : ''}`}
          onClick={() => tap(side, i)}><span><Rich text={side === 'l' ? step.pairs[i].left : step.pairs[i].right} /></span></button>
      ))}
    </div>
  );
  return <div className="match">{col('l', left)}{col('r', right)}</div>;
}

function OrderView({ step, locked, onVerdict }: Props<'order'>) {
  const pool = useShuffled(() => step.items.map((_, i) => i));
  const [seq, setSeq] = useState<number[]>([]);
  const change = (next: number[]) => {
    setSeq(next);
    onVerdict(next.length < pool.length ? null : next.every((v, i) => step.items[v] === step.items[i]));
  };
  return (
    <>
      <ol className="sequence">
        {pool.map((_, n) => (
          <li key={n}>
            {seq[n] === undefined ? <div className="gap" /> : (
              <button className={`tile ${locked ? (seq[n] === n ? 'right' : 'wrong') : ''}`} disabled={locked}
                aria-label={t`第 ${n + 1} 步：${step.items[seq[n]]}，点击撤回`} onClick={() => change(seq.filter(v => v !== seq[n]))}>
                <span><Rich text={step.items[seq[n]]} /></span>
              </button>
            )}
          </li>
        ))}
      </ol>
      <div className="bank">
        {pool.filter(i => !seq.includes(i)).map(i => (
          <button key={i} className="tile chip" disabled={locked} onClick={() => change([...seq, i])}><span><Rich text={step.items[i]} /></span></button>
        ))}
      </div>
    </>
  );
}

function SliderView({ step, locked, onVerdict }: Props<'slider'>) {
  // 起点放在离答案较远的一端，对齐到实际可达的最大刻度，避免不动就答对或初值落空。
  const eps = 1e-9 * Math.max(1, Math.abs(step.min), Math.abs(step.max), Math.abs(step.step));
  let maxK = Math.floor((step.max - step.min) / step.step + 1e-9);
  while (maxK > 0 && step.min + maxK * step.step > step.max + eps) maxK--;
  const top = maxK > 0 ? Math.min(step.max, step.min + maxK * step.step) : step.max;
  const [v, setV] = useState(step.answer - step.min > top - step.answer ? step.min : top);
  const digits = (String(step.step).split('.')[1] ?? '').length;
  const pct = (x: number) => ((x - step.min) / (step.max - step.min)) * 100;
  return (
    <div className="dial">
      <output>{v.toFixed(digits)}<small>{step.unit}</small></output>
      <div className="track">
        <input type="range" min={step.min} max={step.max} step={step.step} value={v} disabled={locked} aria-label={step.prompt}
          style={{ '--p': `${pct(v)}%` } as React.CSSProperties}
          onChange={e => {
            const next = Number(e.target.value);
            setV(next);
            onVerdict(Math.abs(next - step.answer) <= step.tolerance + 1e-9);
          }} />
        {locked && <i style={{ left: `calc(14px + (100% - 28px) * ${pct(step.answer) / 100})` }} />}
      </div>
      <div className="ends"><span>{step.min}{step.unit}</span><span>{step.max}{step.unit}</span></div>
    </div>
  );
}

const TITLE: Record<Exercise['kind'], string> = {
  choice: t`选择正确答案`, judge: t`判断正误`, cloze: t`填空`, match: t`配对`, order: t`排列顺序`, slider: t`拖动滑块作答`,
};

export function ExerciseView(props: { step: Exercise; order: number[]; before: string[]; locked: boolean; onVerdict: (v: boolean | null, auto?: boolean) => void }) {
  const { step, order, before, ...rest } = props;
  return (
    <section className="exercise">
      <p className="ask">{TITLE[step.kind]}</p>
      {'prompt' in step && <h1><Rich text={step.prompt} /></h1>}
      {'code' in step && step.code && <Code code={step.code} lang={step.lang} before={before} locked={!rest.locked} />}
      {step.kind === 'choice' && <ChoiceView step={step} order={order} {...rest} />}
      {step.kind === 'judge' && <JudgeView step={step} {...rest} />}
      {step.kind === 'cloze' && <ClozeView step={step} {...rest} />}
      {step.kind === 'match' && <MatchView step={step} {...rest} />}
      {step.kind === 'order' && <OrderView step={step} {...rest} />}
      {step.kind === 'slider' && <SliderView step={step} {...rest} />}
    </section>
  );
}

/** 答错后展示的正确答案。选择和判断题已在选项上标出，不重复。 */
export function answerText(step: Exercise): string | null {
  switch (step.kind) {
    case 'cloze': return step.answers.join(t`、`);
    case 'order': return step.items.map((s, i) => `${i + 1}. ${s}`).join('  ');
    case 'slider': return `${step.answer}${step.unit}`;
    case 'match': return step.pairs.map(p => `${p.left} → ${p.right}`).join(t`；`);
    default: return null;
  }
}

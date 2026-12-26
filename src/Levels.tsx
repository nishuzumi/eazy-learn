import { levelName, LEVELS, PASS, type Concept } from '../shared/course.ts';
import { t } from '../shared/i18n/index.ts';
import { againOf, daysLeft, gradeOf, levelsOf, STATE_NAME, useProgress, type FruitState } from './progress.ts';

const R = 27;
const ROUND = 2 * Math.PI * R;
const CROWN = 'M20 41V25l7 7 5-10 5 10 7-7v16Z';
const LOCK = 'M23 31h18v12H23zM27 31v-4a5 5 0 0 1 10 0v4';

/** 外圈：每学完一级填一格。 */
const Arcs = ({ level }: { level: number }) => {
  const arc = ROUND / LEVELS.length;
  return <>{LEVELS.map((_, i) => (
    <circle key={i} className={i < level ? 'arc full' : 'arc'} cx="32" cy="32" r={R} strokeDasharray={`${arc - 10} ${ROUND - arc + 10}`} transform={`rotate(${-90 + i * 120 + 10.6} 32 32)`} />
  ))}</>;
};

const ICON = {
  play: <path d="M26 21v22l19-11Z" />,
  tick: <path className="line" d="M22 33l7 7 14-15" />,
  lock: <path className="line thin" d={LOCK} />,
  jump: <path d="M19 22v20l13-10ZM33 22v20l13-10Z" />,
  crown: <path d={CROWN} />,
};

/** 地图上的一关：圆环加可以按下去的大按钮。 */
export function Stop({ level, state, now, open, name, onClick }: { level: number; state: FruitState; now: boolean; open: boolean; name: string; onClick: () => void }) {
  const icon = level === LEVELS.length ? 'crown' : now ? 'play' : level ? 'tick' : state === 'skipped' ? 'jump' : 'lock';
  return (
    <button className={`stop s${level} ${state} ${now ? 'now' : ''}`} aria-expanded={open} aria-label={t`${name}：${level ? levelName(level) : STATE_NAME[state]}`} onClick={onClick}>
      <svg className={`badge l${level}`} viewBox="0 0 64 64" aria-hidden="true"><Arcs level={level} /></svg>
      <span><svg viewBox="0 0 64 64" aria-hidden="true">{ICON[icon]}</svg></span>
    </button>
  );
}

/** 等级徽章：外圈每学完一级填一格，柿子从青到红再到金。 */
export function Badge({ level, state, size }: { level: number; state: FruitState; size: number }) {
  const name = level ? levelName(level) : STATE_NAME[state];
  return (
    <svg className={`badge l${level} ${state}`} width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={name}>
      <Arcs level={level} />
      <circle className="core" cx="32" cy="32" r="19" />
      {level === LEVELS.length ? <path className="crown" d={CROWN} /> : level > 0 && <path className="tick" d="M24 33l6 6 11-13" />}
    </svg>
  );
}

/** 三级闯关：学完一级解锁下一级，学过的可以重来。canMore 为假时（没登录）只有第 1 级；canMake 表示没出题的关点开能现出；locked 是前面还有关没通，只能重练学过的。 */
export function Levels({ course, concept, canMore, canMake, locked, busy = false, onStart }: { course: string; concept: Concept; canMore: boolean; canMake: boolean; locked: boolean; busy?: boolean; onStart: (level: number) => void }) {
  const progress = useProgress();
  const done = levelsOf(progress.marks[course]?.[concept.id]);
  const left = canMore ? daysLeft(progress, course, concept.id) : null;
  return (
    <>
      <ol className="levels">
        {LEVELS.map(({ hint }, i) => {
          const name = levelName(i + 1);
          const passed = i < done.length;
          const open = !busy && (!!concept.lesson || canMake) && i <= done.length && (i === 0 || canMore) && (passed || !locked);
          const now = open && !passed;
          const todo = againOf(progress, course, concept.id, i + 1) ? t`重考` : t`开始`;
          const does = passed ? t`再次练习` : now ? todo : t`未解锁`;
          return (
            <li key={name} className={`v${i + 1} ${passed ? 'passed' : now ? 'now' : open ? '' : 'locked'}`}>
              <button disabled={!open} onClick={() => onStart(i + 1)} aria-label={t`${name}：${does}`}>
                <svg viewBox="0 0 64 64" aria-hidden="true">
                  {!open ? <path className="line" d={LOCK} /> : i === LEVELS.length - 1 ? <path d={CROWN} /> : passed ? <path className="line" d="M22 33l7 7 14-15" /> : <path d="M26 21v22l19-11Z" />}
                </svg>
              </button>
              <b>{name}</b>
              <small>{passed ? t`${gradeOf(done[i])!}，${done[i]}%` : now ? todo : hint}</small>
            </li>
          );
        })}
      </ol>
      {done.length < LEVELS.length && <p className="note">{t`首次正确率达到 ${PASS}% 即可通过`}</p>}
      {left !== null && <p className="note">{left <= 0 ? t`待复习` : left === 1 ? t`明天复习` : t`${left} 天后复习`}</p>}
      {!canMore && <p className="note">{t`登录可解锁${levelName(2)}和${levelName(3)}`}</p>}
    </>
  );
}

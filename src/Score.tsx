import type { Course } from '../shared/course.ts';
import { t } from '../shared/i18n/index.ts';
import { counts, streak, studiedToday, useProgress } from './progress.ts';

/** 状态栏：连续天数、经验，看着一门课时再加上拿到的等级。今天还没学，火苗是灰的。 */
export function Score({ course }: { course?: Course }) {
  const progress = useProgress();
  const days = streak(progress.days);
  const lit = studiedToday(progress.days);
  const levels = course && counts(progress, course).levels;
  return (
    <ul className="score">
      <li className={lit ? 'flame' : 'flame out'} title={lit ? t`连续学习 ${days} 天` : t`连续学习 ${days} 天，今日未学习`}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#f0661a" d="M13 1c1 5 7 7 7 14a8 8 0 0 1-16 0c0-4 2-6 4-9 1 2 2 3 3 3 1-3 1-5 2-8Z" /><path fill="#ffc24a" d="M12 12c1 3 4 4 4 7a4 4 0 0 1-8 0c0-3 3-4 4-7Z" /></svg>
        <b>{days}</b><span className="sr-only">{t`天连续学习`}</span>
      </li>
      <li className="star" title={t`${progress.xp} 经验`}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#f2b01e" d="M12 1l3.2 7 7.6.8-5.7 5.1 1.6 7.5L12 17.6 5.3 21.4l1.6-7.5L1.2 8.8 8.8 8Z" /></svg>
        <b>{progress.xp}</b><span className="sr-only">{t`经验`}</span>
      </li>
      {levels !== undefined && <li className="crown" title={t`本课程已获得 ${levels} 级`}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#e0920c" d="M2 6l5.5 4.5L12 3l4.5 7.5L22 6l-2 14H4Z" /></svg>
        <b aria-hidden="true">{levels}</b><span className="sr-only">{t`${levels} 级`}</span>
      </li>}
    </ul>
  );
}

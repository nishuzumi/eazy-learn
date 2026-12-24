import { useEffect, useState } from 'react';
import { allConcepts, examName, levelName, PASS, type Course, type Exam } from '../shared/course.ts';
import { probe, split } from '../shared/prior.ts';
import { t } from '../shared/i18n/index.ts';
import { getExam } from './api.ts';
import { Lesson, Wait } from './Lesson.tsx';
import { passExam, skip } from './progress.ts';
import { ChevronsRight, CircleCheck, CircleX, X } from 'lucide-react';
import { Button } from './ui/button.tsx';

/** 前置摸底：题目和放行都用跳关测试的，只是从难的考起，答对了就不再考它依赖的基础。ids 难的在前。
 * 考过的给第 1 级并放行；由此推断会的只放行，不给等级；没过的留着学。 */
export function Probe({ course, ids: initial, next, onGraded, onDone, onExit }: { course: Course; ids: string[]; /** 做完后主按钮的字。 */ next: string; /** 真正考过的各知识点的正确率，推断会的不算。 */ onGraded: (scores: { id: string; accuracy: number }[]) => void; onDone: () => void; onExit: () => void }) {
  // 放行后外面算出的 ids 会变少，结果页要列出全部，所以按打开时的来
  const [ids] = useState(initial);
  const [paper, setPaper] = useState<Exam | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ReturnType<typeof probe> | null>(null);
  const parts = split(ids);
  const load = () => {
    setError('');
    Promise.all(parts.map(p => getExam(course.id, p))).then(all => setPaper({ steps: all.flatMap(x => x.steps), owners: all.flatMap(x => x.owners) }), e => setError(e.message));
  };
  useEffect(load, []);

  if (!paper) return (
    <div className="lesson making">
      <header><Button variant="ghost" size="icon" aria-label={t`退出`} onClick={onExit}><X /></Button></header>
      <main>
        <h1>{t`前置摸底`}</h1>
        <p>{[...ids].reverse().map(id => allConcepts(course).find(c => c.id === id)?.name).join(t`、`)}</p>
        {error
          ? <><p className="error" role="alert">{error}</p><Button autoFocus onClick={load}>{t`重试`}</Button></>
          : <Wait course={course.id} concept={examName(parts[0])} level={1} again={0} />}
      </main>
    </div>
  );

  if (!result) return <Lesson course={course} concept={allConcepts(course).find(c => c.id === paper.owners[0])!} level={1} steps={paper.steps} canAsk={false} canMake={false} onExit={onExit} onOpen={() => {}}
    exam={{ review: false, name: t`前置摸底`, after: (at, missed) => probe(course, paper.owners, missed, at).next, done: missed => {
      const r = probe(course, paper.owners, missed, paper.owners.length);
      // 每过一关 10 点，每答对一题 2 点，和跳关测试一样
      const right = r.passed.reduce((n, p) => n + paper.owners.filter(o => o === p.id).length * 2, 0);
      passExam(course.id, r.passed, [], right + r.passed.length * 10);
      if (r.known.length) skip(course.id, r.known.filter(id => ids.includes(id)));
      onGraded([...r.passed, ...r.failed]);
      setResult(r);
    } }} />;

  const passed = new Set(result.passed.map(p => p.id)), known = new Set(result.known);
  const left = ids.filter(id => !passed.has(id) && !known.has(id));
  return (
    <div className="lesson finish">
      <main>
        <Button variant="ghost" size="icon" className="leave" aria-label={t`退出`} onClick={onExit}><X /></Button>
        <h1>{left.length ? t`${left.length} 个前置知识点需要学习` : t`前置知识已全部掌握`}</h1>
        <p><b>{ids.length > left.length ? t`已掌握的自动跳过，测试通过的获得${levelName(1)}` : t`正确率达到 ${PASS}% 即可跳过`}</b></p>
        <ul className="recap marks">{[...ids].reverse().map(id => (
          <li key={id}>
            {passed.has(id) ? <CircleCheck className="good" /> : known.has(id) ? <ChevronsRight className="good" /> : <CircleX className="bad" />}
            <b>{allConcepts(course).find(c => c.id === id)?.name}</b>
            <span>{passed.has(id) ? t`测试通过` : known.has(id) ? t`已掌握，跳过` : paper.owners.includes(id) ? t`需要学习` : t`未测试，需要学习`}</span>
          </li>
        ))}</ul>
      </main>
      <footer><div className="foot"><Button autoFocus onClick={onDone}>{next}</Button></div></footer>
    </div>
  );
}

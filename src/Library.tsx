import { ArrowLeft } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { levelName, PASS, type Course, type Listed, type Session } from '../shared/course.ts';
import { search, sourceOf, terms, twins, type Place, type Shelf, type Term } from '../shared/library.ts';
import { unlearn } from './api.ts';
import { againOf, daysLeft, echo, levelsOf, useProgress, type Store } from './progress.ts';
import { Rich } from './Rich.tsx';
import { Button } from './ui/button.tsx';
import { Badge, Card, Input } from './ui/surface.tsx';

const when = (left: number) => (left <= 0 ? '待复习' : left === 1 ? '明天复习' : `${left} 天后复习`);

/** 个人知识库：各门课学过的词条。左边是列表，右边是选中的那一条；窄屏一次只显示一边。at 是选中词条的 key。 */
export function Library({ courses, at, canReview, onPick, onOpen }: { courses: Listed[] | null; at?: string; canReview: boolean; onPick: (key?: string) => void; onOpen: (course: string, concept: string) => void }) {
  const progress = useProgress();
  const [text, setText] = useState('');
  const all = useMemo(() => terms({ courses: courses ?? [], marks: progress.marks }), [courses, progress]);
  const left = (p: Place) => (canReview ? daysLeft(progress, p.course.id, p.concept.id) : null);
  const stale = (t: Term) => t.at.some(p => (left(p) ?? 1) <= 0);
  const found = search(all, text).sort((a, b) => +stale(b) - +stale(a));
  const waiting = all.filter(stale).length;
  const picked = all.find(t => t.key === at);
  const shown = picked ?? found[0];

  const list = useRef<HTMLUListElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const last = useRef(at);
  useEffect(() => {
    if (last.current === at) return;
    const item = list.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(at ?? last.current ?? '')}"]`);
    last.current = at;
    item?.scrollIntoView({ block: 'nearest' });
    // 窄屏上另一边藏起来了，焦点跟着换过去
    if (!at) item?.focus();
    else if (back.current?.offsetParent) back.current.focus();
  }, [at]);

  if (!all.length) return <div className="shelf library"><h1>知识库</h1><p className="note">{courses ? '通过任意一级后，术语将收录于此。' : '加载中…'}</p></div>;
  return (
    <div className="shelf library">
      <h1>知识库</h1>
      <div className={`terms${picked ? ' picked' : ''}`}>
        <div className="index">
          <Input type="search" aria-label="搜索词条" placeholder="搜索词条、解释或课程" value={text} onChange={e => setText(e.target.value)} />
          <p className="note" role="status">{text.trim() ? `找到 ${found.length} 个词条` : `已学 ${all.length} 个词条${waiting ? `，${waiting} 个待复习` : ''}`}</p>
          <ul ref={list}>{found.map(t => (
            <li key={t.key}><Button variant="ghost" size="sm" data-key={t.key} className="w-full justify-between" aria-current={t === shown} onClick={() => onPick(t.key)}>
              <span><Rich text={t.term} /></span>
              {stale(t) ? <Badge>待复习</Badge> : t.at.length > 1 && <small>{t.at.length} 处</small>}
            </Button></li>
          ))}</ul>
        </div>
        {shown && <Card className="entry" role="region" aria-label="词条">
          <Button ref={back} variant="ghost" size="sm" className="-mt-1.5 mb-2 -ml-2.5 hidden max-[760px]:inline-flex" onClick={() => onPick()}><ArrowLeft />全部词条</Button>
          <h2><Rich text={shown.term} /></h2>
          <ul>{shown.at.map(p => {
            const days = left(p);
            return (
              <li key={`${p.course.id}/${p.concept.id}`}>
                <p><Rich text={p.def} /></p>
                <Button variant="secondary" size="sm" className="h-auto min-h-10 w-full justify-between py-2 text-left whitespace-normal" onClick={() => onOpen(p.course.id, p.concept.id)}>
                  <span>{p.course.title} · {p.concept.name}</span>
                  <small>{levelName(p.level)}{days !== null && `，${when(days)}`}</small>
                </Button>
              </li>
            );
          })}</ul>
          {shown.related.length > 0 && <>
            <h3>相关词条</h3>
            <div className="related">{shown.related.map(key => <Button key={key} variant="outline" size="sm" className="rounded-full" onClick={() => onPick(key)}><Rich text={all.find(t => t.key === key)!.term} /></Button>)}</div>
          </>}
        </Card>}
      </div>
    </div>
  );
}

/** 这门课里哪些知识点以前学过、可以先复习。只有自己的课才有。 */
export function useLearned(courses: Listed[] | null, session: Session | null, canAsk: boolean, onChanged: () => void) {
  const progress = useProgress();
  const course = session?.course;
  // 列表里的这一门可能是旧的，用正在看的这份
  const shelf: Shelf = useMemo(() => ({ marks: progress.marks, courses: course ? [course, ...(courses ?? []).filter(c => c.id !== course.id)] : [] }), [courses, course, progress]);
  const found = useMemo(() => new Map(course && session.mine && canAsk ? reviewable(shelf, course, progress) : []), [shelf, canAsk]);
  const drop = (concept: string, off: 'no' | 'forgot' = 'no') => unlearn(course!.id, concept, off).then(onChanged);
  return {
    from: (concept: string) => found.get(concept),
    drop,
    /** 考完或复习完：原来学过的地方，复习时间一起改；没通过的不再标为学过。 */
    graded(scores: { id: string; accuracy: number }[]) {
      echo(scores.flatMap(s => twins(shelf, course!.id, s.id).map(p => ({ course: p.course.id, id: p.concept.id, good: s.accuracy >= PASS }))));
      // 一个一个存，同时存会互相覆盖
      const forgot = scores.filter(s => s.accuracy < PASS && found.has(s.id));
      void forgot.reduce((before, s) => before.then(() => drop(s.id, 'forgot')).catch(e => console.warn('没有记下复习结果:', e.message)), Promise.resolve());
    },
  };
}

/** 还没学也没跳过、不在等重考的，才需要先复习。 */
const reviewable = (shelf: Shelf, course: Course, p: Store) => course.modules.flatMap(m => m.concepts).flatMap(c => {
  const mark = p.marks[course.id]?.[c.id];
  if (c.learned?.off || mark?.state === 'skipped' || mark?.pass || levelsOf(mark).length || againOf(p, course.id, c.id, 1)) return [];
  const from = sourceOf(shelf, c);
  return from ? [[c.id, from] as const] : [];
});

/** 一关里的「学过」：在哪学的，先复习还是取消标记。 */
export const Learned = ({ from, name, onReview, onDrop }: { from: Place; name: string; onReview: () => void; onDrop: () => void }) => (
  <div className="learned">
    <p>已学过，来自「{from.course.title}」{from.concept.name !== name && `的「${from.concept.name}」`}，{levelName(from.level)}</p>
    <p className="note">复习正确率达到 {PASS}% 即可放行，未通过则正常学习</p>
    <div className="acts"><Button onClick={onReview}>开始复习</Button><Button variant="outline" onClick={onDrop}>取消标记</Button></div>
  </div>
);

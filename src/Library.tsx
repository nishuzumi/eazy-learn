import { useMemo, useState } from 'react';
import { levelName, PASS, type Course, type Listed, type Session } from '../shared/course.ts';
import { entries, search, sourceOf, twins, type Entry, type Place, type Shelf } from '../shared/library.ts';
import { unlearn } from './api.ts';
import { againOf, daysLeft, echo, levelsOf, useProgress, type Store } from './progress.ts';
import { Rich } from './Rich.tsx';
import { Button } from './ui/button.tsx';
import { Badge, Card, Input } from './ui/surface.tsx';

const when = (left: number) => (left <= 0 ? '待复习' : left === 1 ? '明天复习' : `${left} 天后复习`);

/** 个人知识库：各门课学过的知识点。待复习的排在前面。 */
export function Library({ courses, canReview, onOpen }: { courses: Listed[] | null; canReview: boolean; onOpen: (course: string, concept: string) => void }) {
  const progress = useProgress();
  const [text, setText] = useState('');
  const all = useMemo(() => entries({ courses: courses ?? [], marks: progress.marks }), [courses, progress]);
  const left = (p: Place) => (canReview ? daysLeft(progress, p.course.id, p.concept.id) : null);
  const stale = (e: Entry) => e.places.some(p => (left(p) ?? 1) <= 0);
  const found = search(all, text).sort((a, b) => +stale(b) - +stale(a));
  const waiting = all.filter(stale).length;
  return (
    <div className="shelf library">
      <h1>知识库</h1>
      {all.length > 0 && <>
        <Input type="search" aria-label="搜索知识点" placeholder="搜索名称、说明、术语或课程" value={text} onChange={e => setText(e.target.value)} />
        <p className="note" role="status">{text.trim() ? `找到 ${found.length} 个知识点` : `已学过 ${all.length} 个知识点${waiting ? `，${waiting} 个待复习` : ''}`}</p>
      </>}
      {!all.length && <p className="note">{courses ? '通过任意一级后，知识点将收录于此。' : '加载中…'}</p>}
      <div className="cards">{found.map(e => {
        const { concept: c, course } = e.main;
        return (
          <Card key={`${course.id}/${c.id}`} className="entry">
            <div className="head"><b>{c.name}</b>{stale(e) && <Badge>待复习</Badge>}</div>
            <p><Rich text={c.summary} /></p>
            {c.keywords.length > 0 && <p className="note">术语：{c.keywords.map((k, i) => <span key={k.term}>{i > 0 && '、'}<Rich text={k.term} /></span>)}</p>}
            <ul>{e.places.map(p => {
              const days = left(p);
              return (
                <li key={`${p.course.id}/${p.concept.id}`}><Button variant="secondary" size="sm" className="w-full justify-between" onClick={() => onOpen(p.course.id, p.concept.id)}>
                  <span>{p.course.title}{p.concept.name !== c.name && `「${p.concept.name}」`}</span>
                  <small>{levelName(p.level)}{days !== null && `，${when(days)}`}</small>
                </Button></li>
              );
            })}</ul>
          </Card>
        );
      })}</div>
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

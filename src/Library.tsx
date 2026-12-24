import { ArrowLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { lang, t } from '../shared/i18n/index.ts';
import { levelName, PASS, type Course, type Listed, type Session } from '../shared/course.ts';
import { byCourse, coursesOf, search, sourceOf, terms, twins, type Place, type Shelf, type Term } from '../shared/library.ts';
import { unlearn } from './api.ts';
import { againOf, daysLeft, echo, levelsOf, useProgress, type Store } from './progress.ts';
import { Rich } from './Rich.tsx';
import { Button } from './ui/button.tsx';
import { Card, Input } from './ui/surface.tsx';

const when = (left: number) => (left <= 0 ? t`待复习` : left === 1 ? t`明天复习` : t`${left} 天后复习`);

/** 个人知识库：各门课学过的词条。左边按课程分组，右边是选中的那一条；窄屏一次只显示一边。at 是选中词条的 key。 */
export function Library({ courses, at, canReview, onPick, onOpen }: { courses: Listed[] | null; at?: string; canReview: boolean; onPick: (key?: string) => void; onOpen: (course: string, concept: string) => void }) {
  const progress = useProgress();
  const [text, setText] = useState('');
  const [only, setOnly] = useState<'stale' | 'shared' | null>(null);
  /** 手动展开或收起过的课；没动过的，只展开最近学的那门。 */
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const all = useMemo(() => terms({ courses: courses ?? [], marks: progress.marks }), [courses, progress]);
  const left = (p: Place) => (canReview ? daysLeft(progress, p.course.id, p.concept.id) : null);
  const stale = (t: Term) => t.at.some(p => (left(p) ?? 1) <= 0);
  const waiting = all.filter(stale).length;
  const crossed = all.filter(t => coursesOf(t) > 1).length;
  // 选中的那类没有了（比如都复习完了），就当没筛选
  const by = only === 'stale' && waiting ? only : only === 'shared' && crossed ? only : null;
  const found = search(all, text).filter(t => (by === 'stale' ? stale(t) : by === 'shared' ? coursesOf(t) > 1 : true));
  const studied = (id: string) => Math.max(0, ...Object.values(progress.memory?.[id] ?? {}).map(m => m.at));
  /** 最近学的课排前面。 */
  const grouped = (x: Term[]) => byCourse(x).sort((a, b) => studied(b.course.id) - studied(a.course.id));
  const latest = grouped(all)[0]?.course.id;
  const groups = grouped(found);
  const filtering = !!text.trim() || !!by;
  const isOpen = (id: string) => opened[id] ?? id === latest;
  const picked = all.find(t => t.key === at);
  const shown = picked ?? groups[0]?.terms[0];

  /** 选中的词要看得到：它所在的课都收着时，展开一门。 */
  const reveal = (t?: Term) => { if (t && !t.at.some(p => isOpen(p.course.id))) setOpened(o => ({ ...o, [t.at[0].course.id]: true })); };
  useEffect(() => reveal(picked), [!!picked]);

  const index = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const last = useRef(at);
  /** 在哪门课里点的：同一个词会出现几次，返回时要回到点的那一个。 */
  const from = useRef('');
  useEffect(() => {
    if (last.current === at) return;
    const items = [...index.current?.querySelectorAll<HTMLElement>(`[data-key="${CSS.escape(at ?? last.current ?? '')}"]`) ?? []];
    const item = items.find(x => x.dataset.course === from.current) ?? items[0];
    last.current = at;
    item?.scrollIntoView({ block: 'nearest' });
    // 窄屏上另一边藏起来了，焦点跟着换过去
    if (!at) item?.focus();
    else if (back.current?.offsetParent) back.current.focus();
  }, [at]);
  const filter = (name: 'stale' | 'shared', label: string) => <Button variant="outline" size="sm" aria-pressed={by === name} onClick={() => setOnly(by === name ? null : name)}>{label}</Button>;

  if (!all.length) return <div className="shelf library"><h1>{t`知识库`}</h1><p className="note">{courses ? t`通过任意一级后，术语将收录于此。` : t`加载中…`}</p></div>;
  return (
    <div className="shelf library">
      <h1>{t`知识库`}</h1>
      <div className={`terms${picked ? ' picked' : ''}`}>
        <div className="index" ref={index}>
          <Input type="search" aria-label={t`搜索词条`} placeholder={t`搜索词条、解释或课程`} value={text} onChange={e => setText(e.target.value)} />
          <div className="bar">
            <p className="note" role="status">{filtering ? t`找到 ${found.length} 个词条` : t`已学 ${all.length} 个词条`}</p>
            {waiting > 0 && filter('stale', t`待复习 ${waiting}`)}
            {crossed > 0 && filter('shared', t`跨课程 ${crossed}`)}
          </div>
          {groups.map(({ course, terms }) => {
            const open = filtering || isOpen(course.id);
            const due = terms.filter(stale).length;
            return (
              <section key={course.id}>
                <h2><button aria-expanded={open} disabled={filtering} onClick={() => setOpened(o => ({ ...o, [course.id]: !open }))}>
                  <ChevronRight /><span>{course.title}</span><small>{due > 0 ? t`${terms.length} 个，${due} 个待复习` : t`${terms.length} 个`}</small>
                </button></h2>
                {open && <div className="chips">{terms.map(term => {
                  const n = coursesOf(term);
                  return (
                    <Button key={term.key} variant="outline" size="sm" data-key={term.key} data-course={course.id} className={`rounded-full${stale(term) ? ' border-primary text-primary' : ''}`} aria-pressed={term === shown}
                      onClick={() => { from.current = course.id; onPick(term.key); }}>
                      <span><Rich text={term.term} /></span>{n > 1 && <small aria-label={t`${n} 门课`}>{n}</small>}{stale(term) && <span className="sr-only">{t`待复习`}</span>}
                    </Button>
                  );
                })}</div>}
              </section>
            );
          })}
        </div>
        {shown && <Card className="entry" role="region" aria-label={t`词条`}>
          <Button ref={back} variant="ghost" size="sm" className="-mt-1.5 mb-2 -ml-2.5 hidden max-[760px]:inline-flex" onClick={() => onPick()}><ArrowLeft />{t`全部词条`}</Button>
          <h2><Rich text={shown.term} /></h2>
          <ul>{shown.at.map(p => {
            const days = left(p);
            return (
              <li key={`${p.course.id}/${p.concept.id}`}>
                <p><Rich text={p.def} /></p>
                <Button variant="secondary" size="sm" className="h-auto min-h-10 w-full justify-between py-2 text-left whitespace-normal" onClick={() => onOpen(p.course.id, p.concept.id)}>
                  <span>{p.concept.name}<small className="block font-medium text-muted-foreground">{p.course.title}</small></span>
                  <small>{days === null ? levelName(p.level) : [levelName(p.level), when(days)].join(lang() === 'en' ? ' · ' : '，')}</small>
                </Button>
              </li>
            );
          })}</ul>
          {shown.related.length > 0 && <>
            <h3>{t`相关词条`}</h3>
            <div className="related">{shown.related.map(key => <Button key={key} variant="outline" size="sm" className="rounded-full" onClick={() => { reveal(all.find(t => t.key === key)); onPick(key); }}><Rich text={all.find(t => t.key === key)!.term} /></Button>)}</div>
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
    <p>{from.concept.name === name ? t`已学过，来自「${from.course.title}」，${levelName(from.level)}` : t`已学过，来自「${from.course.title}」的「${from.concept.name}」，${levelName(from.level)}`}</p>
    <p className="note">{t`复习正确率达到 ${PASS}% 即可放行，未通过则正常学习`}</p>
    <div className="acts"><Button onClick={onReview}>{t`开始复习`}</Button><Button variant="outline" onClick={onDrop}>{t`取消标记`}</Button></div>
  </div>
);

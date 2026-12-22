import { useState } from 'react';
import { allConcepts, type Concept, type Course } from '../shared/course.ts';
import { DEMO, resumeBuild } from './api.ts';
import { Fruit } from './Fruit.tsx';
import { Lesson } from './Lesson.tsx';
import { counts, fruitState, nextConcept, skip, unskip, useProgress } from './progress.ts';
import { Tree } from './Tree.tsx';

export function CoursePage({ course, onHome, onRefresh }: { course: Course; onHome: () => void; onRefresh: () => void }) {
  const progress = useProgress();
  const suggested = nextConcept(progress, course)?.id ?? allConcepts(course)[0]?.id;
  const [picked, setPicked] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false); // 手机上详情是底部抽屉，默认收起
  const [playing, setPlaying] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const n = counts(progress, course);
  const selected = picked ?? suggested;
  const concept = allConcepts(course).find(c => c.id === selected);
  const module = course.modules.find(m => m.id === selected);
  const { phase, message } = course.build;

  const select = (id: string) => {
    setPicked(id);
    setSheet(true);
  };
  const leave = () => {
    setPlaying(null);
    setPicked(null);
    setSheet(false);
  };

  const active = allConcepts(course).find(c => c.id === playing);
  if (active?.lesson) return <Lesson key={active.id} course={course} concept={active} onExit={leave} onOpen={setPlaying} />;

  return (
    <div className="course">
      <header className="top">
        <button className="icon" aria-label="回到果园" onClick={onHome}><svg viewBox="0 0 24 24"><path d="M15 4l-8 8 8 8" /></svg></button>
        <div><h1>{course.title}</h1><p>{course.subtitle}</p></div>
        {n.total > 0 && <span className="tally"><b>{n.done}</b>/{n.total}</span>}
        {phase === 'ready' && <button className="quiet" onClick={() => setSharing(true)}>分享</button>}
      </header>

      {phase !== 'ready' && (
        <div className={`growing ${phase}`} role="status">
          {message}
          {(phase === 'error' || phase === 'paused') && !DEMO && <button className="quiet" onClick={() => resumeBuild(course.id).then(onRefresh, onRefresh)}>继续生成</button>}
        </div>
      )}

      {course.modules.length ? (
        <div className="grove">
          <Tree course={course} selected={selected} onSelect={select} />
          <aside className={`panel ${sheet ? 'up' : ''}`}>
            <button className="icon shut" aria-label="收起" onClick={() => setSheet(false)}><svg viewBox="0 0 24 24"><path d="M5 9l7 7 7-7" /></svg></button>
            {module && <ModulePanel course={course} module={module} onSelect={select} />}
            {concept && <ConceptPanel course={course} concept={concept} onSelect={select} onStart={() => setPlaying(concept.id)} />}
          </aside>
        </div>
      ) : (
        <div className="blank seed"><Fruit state="far" mood={phase === 'error' ? 'sad' : 'happy'} size={120} /><h1>{phase === 'error' ? '这棵树没长出来' : '正在发芽'}</h1><p>大纲画好后，知识树会出现在这里，边长边能学。</p></div>
      )}
      {sharing && <Share course={course} onClose={() => setSharing(false)} />}
    </div>
  );
}

const STATE = { done: '已学会', skipped: '已跳过', open: '可以学了', far: '还有先修没学' };

function ConceptPanel({ course, concept: c, onSelect, onStart }: { course: Course; concept: Concept; onSelect: (id: string) => void; onStart: () => void }) {
  const progress = useProgress();
  const state = fruitState(progress, course, c);
  const accuracy = progress.marks[course.id]?.[c.id]?.accuracy;
  const prereqs = c.prereqs.map(id => allConcepts(course).find(x => x.id === id)!).filter(Boolean);
  return (
    <>
      <p className={`state ${state}`}>{STATE[state]}{state === 'done' && accuracy !== undefined && `，首次答对 ${accuracy}%`}</p>
      <h2>{c.name}</h2>
      <p>{c.summary}</p>
      <div className="acts">
        <button className="primary" disabled={!c.lesson} onClick={onStart}>{!c.lesson ? '还没出好题' : state === 'done' ? '再学一遍' : '开始学'}</button>
        {state === 'skipped'
          ? <button className="quiet" onClick={() => unskip(course.id, [c.id])}>取消跳过</button>
          : state !== 'done' && <button className="quiet" onClick={() => skip(course.id, [c.id])}>我会了，跳过</button>}
      </div>
      <h3>关键词</h3>
      <dl className="terms">{c.keywords.map(k => <div key={k.term}><dt>{k.term}</dt><dd>{k.def}</dd></div>)}</dl>
      {prereqs.length > 0 && (
        <>
          <h3>先修</h3>
          <div className="pre">{prereqs.map(p => (
            <button key={p.id} onClick={() => onSelect(p.id)}><Fruit state={fruitState(progress, course, p)} size={26} />{p.name}</button>
          ))}</div>
        </>
      )}
    </>
  );
}

function ModulePanel({ course, module: m, onSelect }: { course: Course; module: Course['modules'][number]; onSelect: (id: string) => void }) {
  const progress = useProgress();
  const states = m.concepts.map(c => fruitState(progress, course, c));
  const ids = m.concepts.map(c => c.id);
  const left = states.filter(s => s === 'open' || s === 'far').length;
  return (
    <>
      <p className="state">一根树枝，{m.concepts.length} 个知识点</p>
      <h2>{m.name}</h2>
      <p>{m.objective}</p>
      <div className="acts">
        {left > 0 && <button className="quiet" onClick={() => skip(course.id, ids)}>这些我都会，跳过 {left} 个</button>}
        {states.includes('skipped') && <button className="quiet" onClick={() => unskip(course.id, ids)}>取消跳过</button>}
      </div>
      <div className="pre list">{m.concepts.map((c, i) => (
        <button key={c.id} onClick={() => onSelect(c.id)}><Fruit state={states[i]} size={30} /><span><b>{c.name}</b>{c.summary}</span></button>
      ))}</div>
    </>
  );
}

function Share({ course, onClose }: { course: Course; onClose: () => void }) {
  const [said, setSaid] = useState('');
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  const json = () => JSON.stringify(course, null, 2);
  const copy = (text: string, ok: string) => navigator.clipboard.writeText(text).then(() => setSaid(ok), () => setSaid('浏览器不允许复制'));
  const save = () => {
    const url = URL.createObjectURL(new Blob([json()], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: `${course.title}.shixue.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setSaid('已保存课程文件');
  };
  return (
    <div className="veil" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-label="分享课程" onKeyDown={e => e.key === 'Escape' && onClose()}>
        <h2>把这棵树送给别人</h2>
        <p>课程是一个独立文件，里面有完整的知识树和题目，不含你的学习进度。对方在自己的果园里点「导入课程文件」就能学。</p>
        {!DEMO && <button className="primary" autoFocus onClick={save}>保存课程文件</button>}
        <button className={DEMO ? 'primary' : 'quiet'} onClick={() => copy(json(), '课程内容已复制')}>复制课程内容</button>
        {!DEMO && !local && <button className="quiet" onClick={() => copy(location.href, '链接已复制')}>复制链接</button>}
        {!DEMO && local && <p className="note">想直接发链接？用 HOST=0.0.0.0 启动，同一网络的人就能打开。</p>}
        <p role="status" className="note">{said}</p>
        <button className="quiet" onClick={onClose}>关闭</button>
      </div>
    </div>
  );
}

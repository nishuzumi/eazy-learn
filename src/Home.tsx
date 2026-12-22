import { useEffect, useRef, useState } from 'react';
import type { Course } from '../shared/course.ts';
import { createCourse, DEMO, getStatus, importCourse, listCourses, type Status } from './api.ts';
import { Fruit } from './Fruit.tsx';
import { counts, streak, useProgress } from './progress.ts';
import { MiniTree } from './Tree.tsx';

const IDEAS: [string, string][] = [
  ['Kubernetes 网络', '写过后端，会用 Docker，没碰过集群'],
  ['读懂上市公司财报', '产品经理，没学过会计'],
  ['乐理入门', '会弹几个吉他和弦，看不懂五线谱'],
];

export function Home({ onOpen }: { onOpen: (id: string) => void }) {
  const progress = useProgress();
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [status, setStatus] = useState<Status>({ canCreate: !DEMO, deeptutor: false });
  const [topic, setTopic] = useState('');
  const [audience, setAudience] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    listCourses().then(setCourses, e => { setCourses([]); setError(e.message); });
    getStatus().then(setStatus, () => {});
  }, []);

  const run = async (job: () => Promise<Course>) => {
    setBusy(true);
    setError('');
    try {
      onOpen((await job()).id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const days = streak(progress.days);

  return (
    <div className="home">
      <div className="sky">
        <nav>
          <span className="logo"><Fruit state="done" mood="happy" size={40} />柿学</span>
          <span className="stats"><b>{days}</b> 天连续<b>{progress.xp}</b> 经验</span>
        </nav>
        <div className="hero">
          {DEMO ? (
            <div>
              <h1>每个知识点，都是一颗待熟的柿子</h1>
              <p>点开果子看关键词，做几道题就学会；已经会的，直接跳过。</p>
              <button className="primary" onClick={() => onOpen('quantum-101')}>开始学量子计算</button>
              <p className="note">在线演示，内置两门课程。输入任意主题生成新课程，需要在自己电脑上运行项目。</p>
            </div>
          ) : <form onSubmit={e => { e.preventDefault(); void run(() => createCourse(topic, audience)); }}>
            <h1>想学什么，就种一棵</h1>
            <p>写下主题，本机 agent 会画出知识树，再为每颗果子出好题。</p>
            <label htmlFor="topic">我想学</label>
            <input id="topic" value={topic} maxLength={120} required minLength={2} placeholder="例如：量子计算入门" onChange={e => setTopic(e.target.value)} />
            <label htmlFor="audience">我的基础和目标</label>
            <textarea id="audience" value={audience} maxLength={500} rows={2} placeholder="例如：会写 Python，没学过物理，想看懂量子线路" onChange={e => setAudience(e.target.value)} />
            <div className="ideas">
              {IDEAS.map(([t, a]) => <button type="button" key={t} onClick={() => { setTopic(t); setAudience(a); }}>{t}</button>)}
            </div>
            <button className="primary" disabled={busy || !status.canCreate}>{busy ? '正在准备…' : '种下这棵树'}</button>
            {!status.canCreate && <p className="note">你正在访问别人的果园：可以学习，不能新建课程。</p>}
            {status.deeptutor && <p className="note">教学大纲由 DeepTutor 规划</p>}
            {error && <p className="error" role="alert">{error}</p>}
          </form>}
          <Branch />
        </div>
      </div>

      <section className="orchard">
        <header>
          <h2>果园</h2>
          {!DEMO && status.canCreate && (
            <>
              <button className="quiet" onClick={() => file.current!.click()}>导入课程文件</button>
              <input ref={file} id="import" type="file" accept="application/json,.json" hidden onChange={e => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void run(async () => importCourse(await f.text().then(JSON.parse).catch(() => { throw new Error('这不是有效的课程文件'); })));
              }} />
            </>
          )}
        </header>
        {courses?.length === 0 && !error && <p>还没有树。在上面写下想学的主题，种下第一棵。</p>}
        <div className="plots">
          {courses?.map(c => {
            const n = counts(progress, c);
            const growing = c.build.phase !== 'ready';
            return (
              <button key={c.id} className="plot" onClick={() => onOpen(c.id)}>
                <MiniTree course={c} />
                <span className="about">
                  <strong>{c.title}</strong>
                  <span>{c.subtitle || c.audience}</span>
                  <span className="meta">{growing ? (c.build.message || '生长中') : n.done + n.skipped ? `学会 ${n.done} / ${n.total}${n.skipped ? `，跳过 ${n.skipped}` : ''}` : `${c.modules.length} 个模块，${n.total} 个知识点`}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

/** 首屏插画：一枝伸进画面的柿子。 */
const Branch = () => (
  <div className="bough" aria-hidden="true">
    <svg viewBox="0 0 520 460">
      <path className="bark-fill" d="M560 22C450 44 400 94 300 100C220 104 160 78 58 124C54 128 57 136 64 135C160 106 220 128 300 128C405 126 452 78 560 60Z" />
      <path className="bark-line" style={{ strokeWidth: 12 }} d="M400 92C380 160 330 190 250 214" />
      <path className="bark-line" style={{ strokeWidth: 8 }} d="M190 104C170 70 140 50 100 44M450 72C440 40 420 20 390 8M330 178C350 220 390 236 420 240" />
    </svg>
    <Fruit state="done" mood="happy" size={210} />
    <Fruit state="done" size={104} />
    <Fruit state="open" size={92} />
  </div>
);

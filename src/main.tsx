import '@fontsource-variable/nunito/index.css';
import './styles.css';
import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Course } from '../shared/course.ts';
import { getCourse } from './api.ts';
import { CoursePage } from './CoursePage.tsx';
import { Fruit } from './Fruit.tsx';
import { Home } from './Home.tsx';

/** 路由只用一个简单的 hash：#c-<课程 id>。上课状态不进地址，刷新会回到知识树。 */
const courseFromHash = () => /^#c-([a-z0-9-]+)$/.exec(location.hash)?.[1] ?? null;
const go = (id: string | null) => {
  location.hash = id ? `c-${id}` : '';
};

function App() {
  const [id, setId] = useState(courseFromHash);
  useEffect(() => {
    const on = () => { setId(courseFromHash()); scrollTo(0, 0); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return id ? <CourseLoader key={id} id={id} /> : <Home onOpen={go} />;
}

function CourseLoader({ id }: { id: string }) {
  const [course, setCourse] = useState<Course | null>(null);
  const [error, setError] = useState('');
  const refresh = useCallback(() => getCourse(id).then(c => { setCourse(c); setError(''); }, e => setError(e.message)), [id]);
  const busy = !course || course.build.phase === 'outline' || course.build.phase === 'lessons';

  useEffect(() => {
    void refresh();
    if (!busy) return;
    const t = setInterval(refresh, 1500);
    return () => clearInterval(t);
  }, [refresh, busy]);

  if (course) return <CoursePage course={course} onHome={() => go(null)} onRefresh={refresh} />;
  return (
    <div className="blank">
      {error && <><Fruit state="done" mood="sad" size={96} /><h1>{error}</h1><button className="primary" onClick={() => go(null)}>回到果园</button></>}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);

import { useEffect, useState, type CSSProperties } from 'react';
import { less as still } from './motion.ts';


/** 从 0 数到 to。 */
export function Count({ to }: { to: number }) {
  const [n, setN] = useState(() => (still() ? to : 0));
  useEffect(() => {
    if (still()) return setN(to);
    let frame = 0;
    const since = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, now - since) / 900);
      setN(Math.round(to * (1 - (1 - t) ** 3)));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    // 页面在后台时动画帧会停，到点直接给出结果
    const end = setTimeout(() => setN(to), 1200);
    return () => { cancelAnimationFrame(frame); clearTimeout(end); };
  }, [to]);
  return <>{n}</>;
}

const COLORS = ['var(--l1)', 'var(--l2)', 'var(--l3)', 'var(--persimmon-deep)'];

/** 升级时撒一次彩纸。 */
export function Confetti() {
  const [bits] = useState(() => Array.from({ length: 36 }, (_, i) => {
    const angle = Math.random() * Math.PI * 2;
    const far = 120 + Math.random() * 220;
    return {
      '--x': `${Math.cos(angle) * far}px`, '--y': `${Math.sin(angle) * far * .7 - 90}px`, '--r': `${Math.random() * 900 - 450}deg`,
      '--wait': `${Math.random() * 120}ms`, background: COLORS[i % COLORS.length], borderRadius: i % 3 ? 3 : '50%',
    } as CSSProperties;
  }));
  return <div className="confetti" aria-hidden="true">{bits.map((style, i) => <i key={i} style={style} />)}</div>;
}

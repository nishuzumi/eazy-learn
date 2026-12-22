import { useId, type ReactNode } from 'react';

/**
 * 柿子园的世界：地貌和景物全是矢量图，颜色由 styles.css 的 .land 变量给，所以浅色是白天，深色是夜晚。
 * 光从左上来，每样东西右侧有一块暗面，脚下有一片影子。
 */
const SHADOW = <ellipse className="cast" cx="54" cy="101" rx="36" ry="6" />;
const CROWN = 'M50 10c15-3 27 6 28 18 12 4 17 17 10 27-3 13-17 19-29 14-9 6-23 4-28-4-14 0-23-12-18-24-1-11 8-18 16-18 3-8 12-13 21-13Z';

const PROPS = {
  tree: (
    <>
      {SHADOW}
      <path className="trunk" d="M45 101c3-12 2-24-1-36h13c-2 13-1 25 5 36Z" />
      <path className="f1" d={CROWN} />
      <path className="f2" d="M78 28c12 4 17 17 10 27-3 13-17 19-29 14-9 6-23 4-28-4 20 3 47-6 47-37Z" />
      {[[32, 34], [50, 26], [66, 38], [44, 50], [70, 56], [26, 50]].map(([x, y]) => <circle key={x} className="hang" cx={x} cy={y} r="5" />)}
    </>
  ),
  bush: (
    <>
      <ellipse className="cast" cx="54" cy="101" rx="42" ry="5" />
      <path className="f1" d="M12 100c-6-14 4-26 17-25 5-14 27-16 34-2 15-4 28 9 24 27Z" />
      <path className="f2" d="M63 73c15-4 28 9 24 27H46c14-4 20-14 17-27Z" />
      {[[30, 87], [48, 80], [70, 90]].map(([x, y]) => <circle key={x} className="hang" cx={x} cy={y} r="4" />)}
    </>
  ),
  pine: (
    <>
      {SHADOW}
      <path className="trunk" d="M45 84h11v17H45Z" />
      <path className="f1" d="M50 4c6 14 14 22 23 29-4 1-7 1-10 0 6 11 13 18 22 25-5 1-9 1-13 0 5 11 11 19 19 26-26 9-56 9-82 0 8-7 14-15 19-26-4 1-8 1-13 0 9-7 16-14 22-25-3 1-6 1-10 0 9-7 17-15 23-29Z" />
      <path className="f2" d="M50 4c6 14 14 22 23 29-4 1-7 1-10 0 6 11 13 18 22 25-5 1-9 1-13 0 5 11 11 19 19 26-12 4-25 6-38 6 10-28 8-60-3-86Z" />
    </>
  ),
  house: (
    <>
      <ellipse className="cast" cx="54" cy="101" rx="46" ry="6" />
      <path className="wall" d="M18 56h64v45H18Z" />
      <path className="wall2" d="M62 56h20v45H62Z" />
      <path className="roof" d="M4 60c16-6 24-18 30-32h34c5 14 13 26 28 32-30 4-62 4-92 0Z" />
      <path className="roof2" d="M68 28c5 14 13 26 28 32-10 1.5-21 2.5-31 3 3-12 4-23 3-35Z" />
      <path className="door" d="M42 78c0-8 14-8 14 0v23H42Z" />
      <path className="lamp" d="M25 72h10v10H25ZM67 72h9v10h-9Z" />
    </>
  ),
  wheat: (
    <>
      {SHADOW}
      {[-22, -11, 0, 11, 22].map(a => (
        <g key={a} transform={`rotate(${a} 50 104)`}>
          <path className="stalk" d="M50 101V44" />
          <path className={a > 5 ? 'f2' : 'f1'} d="M50 14c8 6 9 12 6 17 5 1 5 8 0 11 3 4 0 9-6 11-6-2-9-7-6-11-5-3-5-10 0-11-3-5-2-11 6-17Z" />
        </g>
      ))}
      <path className="roof" d="M36 80c9 4 19 4 28 0v7c-9 4-19 4-28 0Z" />
    </>
  ),
  pond: (
    <>
      <path className="water" d="M4 88c4-14 26-18 48-17 26-1 46 6 44 18-3 12-26 15-48 14-24 1-46-3-44-15Z" />
      <path className="ripple" d="M24 86c8-3 14-3 22 0M52 95c8-3 16-3 24 0" />
      <path className="stalk" d="M76 84V42M85 86V54M68 82V56" />
      <path className="roof" d="M72.5 34h7v20h-7ZM81.5 46h7v18h-7ZM64.5 49h7v15h-7Z" />
      <path className="f1" d="M22 80c4-7 18-7 22 0-7 4-15 4-22 0Z" />
    </>
  ),
  mushroom: (
    <>
      {SHADOW}
      <path className="wall" d="M40 62h20c-3 14-2 26 4 38H36c6-12 7-24 4-38Z" />
      <path className="wall2" d="M52 62h8c-3 14-2 26 4 38H52c4-12 4-25 0-38Z" />
      <path className="f1" d="M10 62c0-24 18-40 40-40s40 16 40 40c-26 8-54 8-80 0Z" />
      <path className="f2" d="M66 26c15 6 24 19 24 36-13 4-26 6-40 6 16-10 21-26 16-42Z" />
      <circle className="spot-w" cx="34" cy="44" r="6" /><circle className="spot-w" cx="54" cy="36" r="4.5" /><circle className="spot-w" cx="60" cy="54" r="5" />
    </>
  ),
  rock: (
    <>
      <ellipse className="cast" cx="54" cy="101" rx="42" ry="5" />
      <path className="f1" d="M12 100c0-18 8-34 24-42 6-8 20-8 26 2 16 6 26 22 26 40Z" />
      <path className="f2" d="M62 60c16 6 26 22 26 40H50c14-10 18-26 12-40Z" />
      <path className="ripple" d="M26 82c4-8 8-12 14-16" />
    </>
  ),
  boat: (
    <>
      <path className="water" d="M2 92c10-8 30-10 50-10s40 3 46 11c-8 9-28 11-48 11S6 101 2 92Z" />
      <path className="wall" d="M48 14c16 12 26 30 28 52H48Z" />
      <path className="lamp" d="M44 26v40H22c4-16 12-30 22-40Z" />
      <path className="stalk" d="M46 10v66" />
      <path className="roof" d="M14 72h72c-4 14-12 20-22 20H34c-10 0-17-7-20-20Z" />
      <path className="roof2" d="M64 72h22c-4 14-12 20-22 20h-8c6-5 9-12 8-20Z" />
    </>
  ),
} satisfies Record<string, ReactNode>;
type Kind = keyof typeof PROPS;

/** 七种地貌，跟章节颜色 .k0 到 .k6 一一对应。 */
const LANDS: Kind[][] = [
  ['tree', 'bush', 'house', 'tree', 'tree'],
  ['pond', 'pine', 'rock', 'boat', 'bush'],
  ['pine', 'mushroom', 'pine', 'rock', 'pine'],
  ['tree', 'house', 'bush', 'tree', 'pond'],
  ['wheat', 'house', 'wheat', 'bush', 'wheat'],
  ['boat', 'rock', 'bush', 'pond', 'tree'],
  ['mushroom', 'rock', 'pine', 'mushroom', 'house'],
];
export const landOf = (i: number) => `land k${i % LANDS.length}`;
const pick = (land: number, n: number) => { const kinds = LANDS[land % LANDS.length]; return kinds[n % kinds.length]; };

/** 路边的景物。side 在路的哪一侧；far 是宽屏才出现的那一排。 */
export const Prop = ({ land, n, side, far }: { land: number; n: number; side: 'l' | 'r'; far?: boolean }) => (
  <svg className={`prop ${side} ${far ? 'far' : ''}`} viewBox="0 0 100 110" aria-hidden="true">{PROPS[pick(land, n)]}</svg>
);

/** 一片地貌的上边缘：远处一道坡，近处一道坡，盖在上一片地貌上。 */
export const Ridge = ({ n }: { n: number }) => (
  <svg className={`ridge ${n % 2 ? 'flip' : ''}`} viewBox="0 0 1200 90" preserveAspectRatio="none" aria-hidden="true">
    <path className="g2" d="M0 52C140 6 300 0 470 34s300 40 440 6 220-26 290-8v60H0Z" />
    <path className="g1" d="M0 74C180 34 330 50 520 66s360-34 680-14v40H0Z" />
  </svg>
);

const Cloud = ({ x, y, s }: { x: number; y: number; s: number }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`}><path className="cloud" d="M14 44c-16 0-18-22-2-24C14 4 38-2 48 12c12-8 30 0 28 14 16 0 16 18 2 18Z" /></g>
);

/** 整幅风景：天空、日月、远山和近坡。放在首页、地图开头、课程封面和通关页。 */
export function Scenery({ land = 0, low }: { land?: number; low?: boolean }) {
  const sky = useId();
  const at = (n: number, x: number, y: number, size: number) => <svg x={x} y={y} width={size} height={size * 1.1} viewBox="0 0 100 110">{PROPS[pick(land, n)]}</svg>;
  return (
    <svg className={`scenery ${landOf(land)}`} viewBox={low ? '0 340 1200 360' : '0 0 1200 700'} preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs><linearGradient id={sky} x1="0" y1="0" x2="0" y2="1"><stop className="sky1" /><stop className="sky2" offset="1" /></linearGradient></defs>
      <rect width="1200" height="700" fill={`url(#${sky})`} />
      <g className="stars">{[[90, 80], [210, 190], [330, 60], [455, 130], [610, 50], [720, 170], [860, 90], [1000, 210], [1120, 70], [160, 380], [420, 400], [560, 370], [760, 410], [1060, 390]].map(([x, y], i) => <circle key={x} cx={x} cy={y} r={i % 3 ? 2 : 3.2} />)}</g>
      <circle className="halo" cx="905" cy={low ? 420 : 210} r="84" /><circle className="sun" cx="905" cy={low ? 420 : 210} r="52" />
      <g className="drift"><Cloud x={150} y={low ? 385 : 150} s={1.5} /><Cloud x={low ? 640 : 760} y={low ? 370 : 40} s={1} /><Cloud x={1010} y={low ? 450 : 290} s={1.2} /></g>
      <path className="h3" d="M0 540c90-60 170-90 260-50 80-70 190-80 280-10 90-50 170-40 240 10 110-70 260-70 420 20v200H0Z" />
      <path className="h2" d="M0 590c160-70 320-60 470-14 200 40 420-60 730-20v150H0Z" />
      {at(4, 90, 486, 78)}{at(1, 700, 520, 62)}{at(2, 1010, 474, 92)}
      <path className="g1" d="M0 640c200-50 420-40 620-10s380 10 580-22v100H0Z" />
      {at(0, 210, 508, 128)}{at(3, 800, 516, 124)}{at(0, 452, 556, 84)}{at(1, 610, 590, 64)}
    </svg>
  );
}

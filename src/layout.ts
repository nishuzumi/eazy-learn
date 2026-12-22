import type { Module } from '../shared/course.ts';

const ROW = 208;
const GROUND = 96;
const CROWN = 150;

type Point = { x: number; y: number };
export type Layout = {
  height: number;
  groundY: number;
  topY: number;
  rows: { y: number; ends: Point[] }[];
  fruits: Map<string, Point>;
};

/** 第一个模块长在最低的树枝上，越学越高。知识点从左到右挂在两侧枝条上。 */
export function layoutTree(modules: Module[], width: number, row = ROW): Layout {
  const cx = width / 2;
  const height = GROUND + CROWN + Math.max(modules.length, 1) * row;
  const groundY = height - GROUND;
  const fruits = new Map<string, Point>();

  const rows = modules.map((m, i) => {
    const y = groundY - 112 - i * row;
    const n = m.concepts.length;
    // 奇数时让多出来的一颗左右轮换，整棵树才不会歪。
    const leftCount = i % 2 ? Math.ceil(n / 2) : Math.floor(n / 2);
    const sides = [m.concepts.slice(0, leftCount), m.concepts.slice(leftCount)];
    const ends: Point[] = [];

    sides.forEach((side, s) => {
      if (!side.length) return;
      const dir = s ? 1 : -1;
      const place = (rank: number) => {
        // rank 0 最靠近树干。只有一颗时放中间偏外。
        const t = side.length === 1 ? 0.5 : rank / (side.length - 1);
        return { x: cx + dir * width * (0.19 + 0.2 * t), y: y - 62 * t - (side.length > 2 && rank % 2 ? 34 : 0) };
      };
      side.forEach((c, k) => fruits.set(c.id, place(s ? k : side.length - 1 - k)));
      ends.push(place(side.length - 1));
    });
    return { y, ends };
  });
  return { height, groundY, topY: groundY - 112 - (modules.length - 1) * row - 92, rows, fruits };
}

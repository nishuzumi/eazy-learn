import { allConcepts, type Concept, type Course, type Module } from '../shared/course.ts';

export type Rect = { x: number; y: number; width: number; height: number };
export type GraphNode = Rect & { id: string; kind: 'module' | 'concept' };
/** 一条「先学 source，再学 target」的线。path 是画好的 SVG 路径。 */
export type GraphEdge = { id: string; source: string; target: string; path: string };

const NODE = { width: 192, height: 52 };
const KEYWORD = 26;
const COL_GAP = 40;
const ROW_GAP = 50;
const PAD = 22;
const LABEL = 132;
const MODULE_GAP_X = 44;
const MODULE_GAP_Y = 76;

/** 章节的直接前置：本章知识点依赖到的其他章节。 */
export function moduleDeps(course: Course): Map<string, string[]> {
  const home = new Map(course.modules.flatMap(m => m.concepts.map(c => [c.id, m.id] as const)));
  return new Map(course.modules.map(m => [m.id, [...new Set(m.concepts.flatMap(c => c.prereqs.map(p => home.get(p)!)))].filter(id => id && id !== m.id)]));
}

/** 章节分层：每章排在它所有前置章节的下一层，互不依赖的章节落在同一层并排。 */
function ranks(course: Course): Module[][] {
  const deps = moduleDeps(course);
  const rank = new Map<string, number>();
  const out: Module[][] = [];
  // 先修只指向更早的知识点（cleanPrereqs 保证），所以按顺序走一遍就够。
  for (const m of course.modules) {
    const r = Math.max(-1, ...deps.get(m.id)!.map(d => rank.get(d) ?? -1)) + 1;
    rank.set(m.id, r);
    (out[r] ??= []).push(m);
  }
  return out;
}

const chunk = <T,>(items: T[], n: number) => Array.from({ length: Math.ceil(items.length / n) }, (_, i) => items.slice(i * n, i * n + n));

/** 自上而下的关系图：章节是框，知识点是框里的节点，线表示前置关系，可以跨章节。cols 是一章一行最多放几个知识点，窄屏用 2。 */
export function layoutGraph(course: Course, open: ReadonlySet<string>, cols = 4): { nodes: GraphNode[]; edges: GraphEdge[]; width: number; height: number } {
  const nodes: GraphNode[] = [];
  const at = new Map<string, Rect & { rank: number; module: string; row: number; col: number; rows: number }>();
  const tall = (c: Concept) => NODE.height + (open.has(c.id) ? c.keywords.length * KEYWORD + 10 : 0);

  const layers = ranks(course).map(modules => modules.map(m => ({ m, rows: chunk(m.concepts, modules.length > 1 ? Math.ceil(cols / 2) : cols) })));
  const widthOf = (rows: Concept[][]) => {
    const cols = Math.max(...rows.map(r => r.length));
    return LABEL + cols * NODE.width + (cols - 1) * COL_GAP + PAD;
  };
  const layerWidth = (l: (typeof layers)[number]) => l.reduce((w, b) => w + widthOf(b.rows), 0) + (l.length - 1) * MODULE_GAP_X;
  const full = Math.max(...layers.map(layerWidth));

  let y = 0;
  layers.forEach((layer, rank) => {
    // 同一层的章节共用行高，这样行与行之间留出的空隙是连通的，线可以从中穿过。
    const heights = Array.from({ length: Math.max(...layer.map(b => b.rows.length)) }, (_, r) =>
      Math.max(...layer.flatMap(b => b.rows[r] ?? []).map(tall)));
    const bottom = y + PAD * 2 + heights.reduce((a, b) => a + b, 0) + (heights.length - 1) * ROW_GAP;
    let x = (full - layerWidth(layer)) / 2;
    for (const { m, rows } of layer) {
      const width = widthOf(rows);
      nodes.push({ id: m.id, kind: 'module', x, y, width, height: bottom - y });
      let top = y + PAD;
      rows.forEach((row, r) => {
        row.forEach((c, col) => {
          const box = { x: x + LABEL + col * (NODE.width + COL_GAP), y: top, width: NODE.width, height: tall(c) };
          nodes.push({ id: c.id, kind: 'concept', ...box });
          at.set(c.id, { ...box, rank, module: m.id, row: r, col, rows: rows.length });
        });
        top += heights[r] + ROW_GAP;
      });
      x += width + MODULE_GAP_X;
    }
    y = bottom + MODULE_GAP_Y;
  });

  const rowBottom = (id: string) => {
    const s = at.get(id)!;
    return Math.max(...[...at.values()].filter(o => o.rank === s.rank && o.row === s.row).map(o => o.y + o.height));
  };
  const lanes: string[] = []; // 绕到右侧的线：指向同一个知识点的共用一条车道
  const edges = allConcepts(course).flatMap(c => c.prereqs.map(p => {
    const s = at.get(p)!;
    const t = at.get(c.id)!;
    const sx = s.x + s.width / 2;
    const tx = t.x + t.width / 2;
    const sb = s.y + s.height;
    let path: string;
    if (s.module === t.module && s.row === t.row) {
      if (t.col === s.col + 1) path = `M${s.x + s.width},${s.y + 26} L${t.x - 3},${t.y + 26}`;
      else {
        // 同一行隔着别的节点：从下面兜过去
        const dip = rowBottom(p) + 9 + (t.col % 2) * 7;
        path = `M${sx},${sb} C${sx},${dip} ${sx + 10},${dip} ${sx + 34},${dip} L${tx - 34},${dip} C${tx - 10},${dip} ${tx},${dip} ${tx},${t.y + t.height + 3}`;
      }
    } else {
      const near = s.module === t.module ? t.row === s.row + 1 : t.rank === s.rank + 1 && s.row === s.rows - 1 && t.row === 0;
      const end = t.y - 3;
      if (near) {
        const from = rowBottom(p);
        const mid = (from + end) / 2;
        path = `M${sx},${sb} L${sx},${from} C${sx},${mid + 8} ${tx},${mid - 8} ${tx},${end}`;
      } else {
        // 中间隔着别的章节：走右侧车道，不从别的节点底下穿过
        if (!lanes.includes(c.id)) lanes.push(c.id);
        const lane = lanes.indexOf(c.id);
        const x = full + 22 + lane * 13;
        // 尽量走在章节框外面的空隙里，不和章节内部的线挤在一起
        const y1 = rowBottom(p) + (s.row === s.rows - 1 ? PAD + 9 : 24) + (lane % 3) * 5;
        const y2 = end - (t.row === 0 ? PAD + 7 : 12) - (lane % 3) * 5;
        const r = 9;
        path = `M${sx},${sb} L${sx},${y1 - r} Q${sx},${y1} ${sx + r},${y1} L${x - r},${y1} Q${x},${y1} ${x},${y1 + r} L${x},${y2 - r} Q${x},${y2} ${x - r},${y2} L${tx + r},${y2} Q${tx},${y2} ${tx},${y2 + r} L${tx},${end}`;
      }
    }
    return { id: `${p}>${c.id}`, source: p, target: c.id, path };
  }));
  return { nodes, edges, width: full + (lanes.length ? 22 + lanes.length * 13 : 0), height: y - MODULE_GAP_Y };
}

import type { Course } from '../shared/course.ts';

export type TreeNode = {
  id: string;
  kind: 'root' | 'module' | 'concept' | 'keyword';
  parent: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  /** 下面还有几个子节点；0 表示叶子。 */
  children: number;
};

const SIZE = {
  root: { x: 0, width: 200, height: 72 },
  module: { x: 270, width: 180, height: 52 },
  concept: { x: 520, width: 200, height: 48 },
  keyword: { x: 790, width: 270, height: 54 },
};
const GAP = 14;
const GROUP_GAP = 22;

export const keywordId = (conceptId: string, i: number) => `${conceptId}/${i}`;

/** 从左到右的整齐树：叶子依次往下排，父节点对齐子节点的中点。open 是展开了的节点。 */
export function layoutTree(course: Course, open: ReadonlySet<string>): TreeNode[] {
  const out: TreeNode[] = [];
  let cursor = 0;

  type Item = { id: string; kind: TreeNode['kind']; items: Item[] };
  const place = (item: Item, parent: string | null): number => {
    const { x, width, height } = SIZE[item.kind];
    const shown = open.has(item.id) ? item.items : [];
    let center: number;
    if (shown.length) {
      const centers = shown.map(i => place(i, item.id));
      center = (centers[0] + centers[centers.length - 1]) / 2;
      cursor += GROUP_GAP;
    } else {
      center = cursor + height / 2;
      cursor += height + GAP;
    }
    out.push({ id: item.id, kind: item.kind, parent, x, y: center - height / 2, width, height, children: item.items.length });
    return center;
  };

  place({
    id: 'root',
    kind: 'root',
    items: course.modules.map(m => ({
      id: m.id,
      kind: 'module',
      items: m.concepts.map(c => ({
        id: c.id,
        kind: 'concept',
        items: c.keywords.map((_, i) => ({ id: keywordId(c.id, i), kind: 'keyword', items: [] })),
      })),
    })),
  }, null);
  return out;
}

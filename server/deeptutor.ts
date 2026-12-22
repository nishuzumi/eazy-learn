import { z } from 'zod';

/**
 * DeepTutor（https://github.com/HKUDS/DeepTutor）负责教学大纲。
 * 它的 Mastery Path 会按掌握式学习的思路排出「模块 → 知识点」路线。
 */
const URL_BASE = process.env.DEEPTUTOR_URL?.replace(/\/$/, '');
const TOKEN = process.env.DEEPTUTOR_TOKEN;

const Draft = z.object({
  description: z.string().default(''),
  modules: z
    .array(
      z.object({
        name: z.string(),
        objective: z.string().default(''),
        knowledge_points: z.array(z.object({ name: z.string(), type: z.string() })),
      }),
    )
    .min(1),
});
export type Draft = z.infer<typeof Draft>;

export const deeptutorConfigured = Boolean(URL_BASE);

export async function draftOutline(topic: string, goal: string): Promise<Draft> {
  const res = await fetch(`${URL_BASE}/api/mastery-paths/topics/draft`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(TOKEN && { authorization: `Bearer ${TOKEN}` }) },
    body: JSON.stringify({ name: topic.slice(0, 120), goal: goal.slice(0, 2000), sources: [] }),
    signal: AbortSignal.timeout(3 * 60_000),
  });
  if (!res.ok) throw new Error(`DeepTutor 返回 ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return Draft.parse(await res.json());
}

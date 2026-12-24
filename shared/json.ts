import { z } from 'zod';

/** 附在提示词末尾：只要一个符合 schema 的 JSON。不是每个模型都支持结构化输出，所以统一这样要，回来再校验。 */
export const jsonOnly = (schema: z.ZodType) => `只回复一个 JSON 对象，不要任何其他文字。它必须符合这个 JSON Schema：\n${JSON.stringify(z.toJSONSchema(schema))}`;

/** 从模型的回复里取出 JSON：去掉代码围栏和前后的话，补上漏掉的反斜杠转义（\sqrt 这类不是合法的 JSON）。 */
export function readJson(reply: string): unknown {
  const from = reply.indexOf('{');
  const to = reply.lastIndexOf('}');
  if (from < 0 || to < from) throw new Error('回复里没有 JSON');
  const body = reply.slice(from, to + 1);
  try {
    return JSON.parse(body);
  } catch {
    return JSON.parse(body.replace(/\\(?:(["\\/bfnrt]|u[0-9a-fA-F]{4})|)/g, (m, ok) => (ok ? m : '\\\\')));
  }
}

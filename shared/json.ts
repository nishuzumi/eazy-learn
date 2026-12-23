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

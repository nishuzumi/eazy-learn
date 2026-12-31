import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGliteDialect } from 'kysely';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import sampleEn from '../examples/photo-101-en.json' with { type: 'json' };
import sample from '../examples/quantum-101.json' with { type: 'json' };
import { Hono } from 'hono';
import { inLang, withLang } from '../server/lang.ts';
import { allConcepts, Course, labelText, levelName, readable, readableHere, stepLabel, type Exercise, type Message } from '../shared/course.ts';
import { cited } from '../shared/source.ts';
import { t } from '../shared/i18n/index.ts';
import { EFFORTS, ENGINES } from '../shared/settings.ts';
import { createTutor } from '../shared/tutor.ts';
import { createSite } from '../site/app.ts';
import { resend } from '../site/mail.ts';
import { pages } from '../site/pages.ts';
import { courseLang, QUICK } from '../src/quick.ts';
import { Tutor } from '../src/Tutor.tsx';

const HAN = /[\u4e00-\u9fff]/;
const url = 'http://localhost:8788';
const { app, db, migrate } = createSite({ dialect: new PGliteDialect({ pglite: new PGlite() }), url, secret: 'x'.repeat(40), sendLink: resend('key', 'hi@test.dev') });
await migrate();
pages(app);
after(() => db.destroy());

test('语言：接口报错跟着请求走，界面选的优先于浏览器的，默认中文', async () => {
  const error = async (headers: Record<string, string>) => (await (await app.request(`${url}/api/docs/courses`, { headers })).json()).error;
  assert.equal(await error({}), '登录已过期，请重新登录');
  for (const h of [{ 'x-lang': 'en' }, { 'accept-language': 'en-US' }, { 'x-lang': 'en', 'accept-language': 'zh-CN' }] as Record<string, string>[]) assert.equal(await error(h), 'Your session has expired. Sign in again');
  assert.equal(await error({ 'x-lang': 'zh', 'accept-language': 'en' }), '登录已过期，请重新登录');
});

test('语言：登录邮件', async t => {
  const sent: { subject: string; text: string; html: string }[] = [];
  t.mock.method(globalThis, 'fetch', async (_: string, o: { body: string }) => { sent.push(JSON.parse(o.body)); return new Response('{}'); });
  const send = async (headers: Record<string, string>) => assert.equal((await app.request(`${url}/api/auth/sign-in/magic-link`, { method: 'POST', headers: { origin: url, 'content-type': 'application/json', ...headers }, body: JSON.stringify({ email: 'a@test.dev' }) })).status, 200);
  await send({ 'x-forwarded-for': '10.9.0.1' });
  await send({ 'x-forwarded-for': '10.9.0.2', 'x-lang': 'en' });
  const [zh, en] = sent;
  assert.equal(zh.subject, '登录轻松学');
  assert.match(zh.text, /^请打开以下链接登录轻松学。链接 15 分钟内有效，仅可使用一次。\n\nhttp:\S+#login=\S+\n\n如非本人操作，请忽略此邮件。$/);
  assert.equal(en.subject, 'Sign in to Eazy Learn');
  assert.match(en.text, /#login=/);
  assert.ok(!HAN.test(en.text + en.html));
});

test('语言：隐私说明按浏览器的语言，也能指定；两种语言结构一样', async () => {
  const get = async (path: string, headers: Record<string, string> = {}) => {
    const res = await app.request(url + path, { headers });
    assert.match(res.headers.get('vary') ?? '', /accept-language/i);
    return res.text();
  };
  const zh = await get('/privacy'), en = await get('/privacy', { 'accept-language': 'en' });
  assert.match(zh, /<html lang="zh-CN">[^]*<a href="\/privacy\?lang=en"/);
  assert.match(en, /<html lang="en">[^]*<a href="\/privacy\?lang=zh"/);
  assert.ok(!HAN.test(en.replace('>中文<', '')));
  const tags = (s: string) => s.match(/<\/?\w+/g);
  assert.deepEqual(tags(en), tags(zh));
  assert.equal(await get('/privacy?lang=en'), en);
  assert.equal(await get('/privacy?lang=zh', { 'accept-language': 'en' }), zh);
});

test('语言：请求结束后继续跑的任务沿用它的语言，同时来的互不影响', async () => {
  const chats: Record<string, Message[]> = {};
  const course = Course.parse({ ...sample, build: { phase: 'draft', message: '' } });
  const { startTurn, thinking } = createTutor({
    generate: async () => { await new Promise(r => setTimeout(r, 20)); throw new Error('x'); },
    load: async () => structuredClone(course), save: async () => {}, loadChat: async id => chats[id] ?? [],
    appendChat: async (id, ...m) => void (chats[id] = [...(chats[id] ?? []), ...m]),
    loadLevels: async () => null, saveLevels: async () => {}, concurrency: 1,
  });
  const app = new Hono().use('*', withLang).post('/:id', c => { startTurn(c.req.param('id'), { role: 'user', text: 'hi' }); return c.body(null); });
  await Promise.all(['zh', 'en'].map(l => app.request(`/${l}`, { method: 'POST', headers: { 'x-lang': l } })));
  assert.deepEqual([thinking('zh'), thinking('en')], ['思考中', 'Thinking']);
  while (thinking('zh') || thinking('en')) await new Promise(r => setTimeout(r, 5));
  assert.equal(chats.zh.at(-1)!.text, '操作失败：x。请重新发送。');
  assert.equal(chats.en.at(-1)!.text, 'Something went wrong: x. Please send your message again.');
});

test('语言：同时给模型和界面用的文字，给模型的总是中文', () => inLang('en', () => {
  const steps = allConcepts(Course.parse(sample))[0].lesson!;
  const at = steps.findIndex(s => s.kind !== 'card');
  assert.equal(stepLabel(steps, at), '第 1 题');
  assert.deepEqual([labelText('第 1 题'), labelText('讲解')], ['Question 1', 'Explanation']);
  const judge: Exercise = { kind: 'judge', statement: 'Water is wet', answer: true, explain: '' };
  assert.deepEqual(readable(judge), { ask: '判断：Water is wet', answer: '对' });
  assert.deepEqual(readableHere(judge), { ask: 'True or false: Water is wet', answer: 'True' });
  assert.equal(cited(['《Notes》第 2 页', '《Notes》第 3 页', '《Web》Intro', '《Photo》'].map(at => ({ at }))), '“Notes” pp. 2–3, “Web” Intro, “Photo”');
  assert.deepEqual([levelName(2, true), ENGINES.custom.name, EFFORTS.low], ['Intermediate retake', 'Custom', 'Low']);
}));

test('语言：课程标题、副标题、章节名或知识点名中有汉字就用中文', () => {
  const en = Course.parse(sampleEn);
  const zh = Course.parse(sample);
  const base = { ...en, title: 'Python', subtitle: 'Learn Python', modules: [] };
  const intro = { ...en.modules[0], name: 'Basics', concepts: [] };
  const loop = { ...en.modules[0].concepts[0], name: 'Loops' };
  assert.equal(courseLang(en), 'en');
  assert.equal(courseLang(zh), 'zh');
  assert.equal(courseLang({ ...zh, title: 'Quantum 101' }), 'zh');
  assert.equal(courseLang(base), 'en');
  assert.equal(courseLang({ ...base, title: 'Python 入门' }), 'zh');
  assert.equal(courseLang({ ...base, subtitle: '从零学 Python' }), 'zh');
  assert.equal(courseLang({ ...base, modules: [{ ...intro, name: '基础' }] }), 'zh');
  assert.equal(courseLang({ ...base, modules: [{ ...intro, concepts: [loop] }] }), 'en');
  assert.equal(courseLang({ ...base, modules: [intro, { ...intro, concepts: [loop, { ...loop, name: '循环' }] }] }), 'zh');
});

test('语言：上课和地图的快捷提问跟随课程，其余界面文案跟随界面语言', () => {
  const zh = { ...Course.parse(sample), title: 'Quantum 101' };
  const en = Course.parse(sampleEn);
  for (const ui of ['zh', 'en'] as const) inLang(ui, () => {
    assert.deepEqual(QUICK[courseLang(zh)], {
      study: ['降低难度', '增加实战章节'],
      card: ['换种方式解释', '举例说明', '内容太难'],
      open: ['给出提示', '解释题意', '题目太难'],
      right: ['解析答案', '常见错误'],
      wrong: ['分析错误', '解析答案', '题目太难'],
    });
    assert.deepEqual(QUICK[courseLang(en)], {
      study: ['Make it easier', 'Add a hands-on module'],
      card: ['Explain differently', 'Give an example', 'Too difficult'],
      open: ['Give a hint', 'Explain the question', 'Question too hard'],
      right: ['Explain the answer', 'Common mistakes'],
      wrong: ['Analyze my mistake', 'Explain the answer', 'Question too hard'],
    });
    assert.equal(t`助教`, ui === 'zh' ? '助教' : 'Tutor');
  });
});

test('语言：助教组件在跨语言环境下，界面用界面语言、快捷按钮用课程语言', () => {
  const noop = async () => false;
  const scene = (card: boolean, state: 'open' | 'right' | 'wrong') => ({ visit: 'v', name: 'Topic', label: '讲解', course: 'c', concept: 'k', level: 1, again: 0, step: 0, card, state });
  for (const [ui, lang, heading] of [['en', 'zh', 'Tutor'], ['zh', 'en', '助教']] as const) inLang(ui, () => {
    for (const [kind, card, state] of [['card', true, 'open'], ['open', false, 'open'], ['right', false, 'right'], ['wrong', false, 'wrong']] as const) {
      const html = renderToStaticMarkup(createElement(Tutor, { lang, scene: scene(card, state), hidden: 0, onSaved: () => {}, canLead: false, onLead: noop, onAdjust: async () => {}, onClose: () => {} }));
      assert.ok(html.includes(`<h2>${heading}</h2>`));
      for (const q of QUICK[lang][kind]) assert.ok(html.includes(`>${q}</button>`), `${ui}/${lang}/${kind}: ${q}`);
    }
  });
});

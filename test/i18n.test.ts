import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
// index.ts 要最先加载：几个词典都从它引入 plural，先加载词典会循环引用
import { EN, lang, pickLang, setLangSource, t } from '../shared/i18n/index.ts';
import { account } from '../shared/i18n/account.ts';
import { core } from '../shared/i18n/core.ts';
import { learn } from '../shared/i18n/learn.ts';

const HAN = /[\u4e00-\u9fff]/;
const root = new URL('../', import.meta.url);
const files = ['src', 'shared', 'server', 'site'].flatMap(d => readdirSync(new URL(d, root), { recursive: true }).map(f => `${d}/${f}`)).filter(f => /\.tsx?$/.test(f) && !f.startsWith('shared/i18n/'));

/** 去掉注释（'/api/*' 这样的路径不是），再把 t`…` 逐个取出来：返回各处的键，和取走之后剩下的代码。 */
function scan(file: string) {
  let code = readFileSync(new URL(file, root), 'utf8').replace(/\{?(?<!\w\/?)\/\*[\s\S]*?\*\/\}?/g, s => s.replace(/[^\n]/g, ''));
  code = code.replace(/(^|[\s;,{}()])\/\/.*$/gm, '$1');
  const keys: string[] = [];
  let rest = '';
  let i = 0;
  while (i < code.length) {
    if (!(code.startsWith('t`', i) && !/[\w$.]/.test(code[i - 1] ?? ''))) { rest += code[i++]; continue; }
    let key = '';
    let n = 0;
    for (i += 2; code[i] !== '`'; i++) {
      if (code[i] === '\\') { const c = code[++i]; key += c === 'n' ? '\n' : c; }
      else if (code[i] === '$' && code[i + 1] === '{') {
        key += `{${n++}}`;
        const from = (i += 2);
        for (let depth = 1; ; i++) { if (code[i] === '{') depth++; else if (code[i] === '}' && !--depth) break; }
        assert.ok(!code.slice(from, i).includes('`'), `${file}：t 的参数里不要再套模板字符串：${key}`);
      } else key += code[i];
    }
    i++;
    keys.push(key);
  }
  return { keys, rest };
}

test('中英文：每句界面文案都有译文，没有多余的，占位对得上', () => {
  const used = new Set(files.flatMap(f => scan(f).keys));
  assert.deepEqual([...used].filter(k => !(k in EN)), [], '缺译文');
  assert.deepEqual(Object.keys(EN).filter(k => !used.has(k)), [], '没有用到的译文');
  const parts = [learn, account, core];
  assert.equal(new Set(parts.flatMap(p => Object.keys(p))).size, parts.reduce((n, p) => n + Object.keys(p).length, 0), '同一句只在一个文件里译');
  for (const [key, en] of Object.entries(EN)) {
    const holes = (s: string) => [...new Set(s.match(/\{\d+\}/g) ?? [])].sort();
    const out = typeof en === 'function' ? en(...holes(key)) : en;
    assert.ok(!HAN.test(out), `译文里还有中文：${key}`);
    assert.deepEqual(holes(out), holes(key), `占位不一致：${key}`);
  }
});

/** 不该翻译的中文：语言自己的名字；存进资料的页码，shared/source.ts 的 cited() 按这个写法来认。 */
const KEPT: Record<string, string> = { 'src/lang.ts': "zh: '中文'", 'src/pdf.ts': 'const at = `第 ${n} 页`' };

test('中英文：界面代码里没有漏掉的中文', () => {
  const left = files.filter(f => f.startsWith('src/')).flatMap(f => scan(f).rest.split('\n').filter(l => HAN.test(l) && !l.includes('console.') && !(KEPT[f] && l.includes(KEPT[f]))).map(l => `${f}: ${l.trim().slice(0, 100)}`));
  assert.deepEqual(left, []);
});

test('中英文：没说语言用中文；中文以外的浏览器用英文', () => {
  assert.deepEqual([undefined, '*', 'zh-CN,zh;q=0.9', 'zh', 'en-US', 'fr,zh;q=0.5'].map(pickLang), ['zh', 'zh', 'zh', 'zh', 'en', 'en']);
  assert.equal(lang(), 'zh');
  setLangSource(() => 'en');
  assert.equal(t`没有译文的 ${3} 句`, '没有译文的 3 句');
  setLangSource(() => 'zh');
});

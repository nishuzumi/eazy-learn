import { useContext, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { LoaderCircle, Play, RotateCcw, Square, StepForward } from 'lucide-react';
import { importedPlugins, modulesOf, pluginOf, type Plugin } from '../shared/plugins.ts';
import { t } from '../shared/i18n/index.ts';
import { canInstall, CourseId, decline, declined, install, installed, usePlugins } from './plugins.ts';
import { isPython } from './python/detect.ts';
import { looksLikeStart, paint, stepsTo, type Ink as Color } from './python/paint.ts';
import { available, Block, stop, Stopped, type Opened, type Result } from './python/kernel.ts';
import { Button } from './ui/button.tsx';
import { Dialog } from './ui/dialog.tsx';

type Props = { code: string; lang?: string; /** 同一节里前面的代码，变量可以接着用 */ before?: string[]; /** 还没作答的题先不给运行，免得直接看到答案 */ locked?: boolean };

/** 代码块。是 Python 就能像 IPython 那样一条一条运行，结果显示在那一行下面。 */
export function Code({ code, lang, before = [], locked }: Props) {
  if (!isPython(code, lang)) return <pre>{code}</pre>;
  if (!available || locked) return <pre>{paint(code).map((parts, i) => <div key={i}><Ink parts={parts} /></div>)}</pre>;
  return <Runner key={code} code={code} before={before} />;
}

const Ink = ({ parts }: { parts: [string, Color][] }) => (parts.length ? parts.map(([text, ink], i) => (ink ? <i key={i} className={ink}>{text}</i> : text)) : ' ');

/** 跑到哪里：下一步、全部，或某一行所在的那一步。 */
type Goal = 'next' | 'all' | number;

function Runner({ code, before }: { code: string; before: string[] }) {
  const [block] = useState(() => new Block(code, before));
  const [opened, setOpened] = useState<Opened | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [busy, setBusy] = useState<'load' | 'run' | null>(null);
  const [note, setNote] = useState('');
  const course = useContext(CourseId);
  /** 等管理员决定装不装；goal 是他原本要跑到哪里。 */
  const [asking, setAsking] = useState<{ plugins: Plugin[]; goal: Goal } | null>(null);
  const texts = useMemo(() => code.split('\n'), [code]);
  const lines = useMemo(() => paint(code), [code]);
  const alive = useRef(true);
  // 离开时还在跑的话要停掉，不然死循环会一直占着 CPU
  const running = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; if (running.current) stop(); else block.close(); };
  }, []);

  const units = opened?.units ?? [];
  const finished = !!opened && results.length >= units.length;

  const run = async (goal: Goal) => {
    if (running.current) return;
    // 只问能安装的人；其他人照常运行，到导入那一行再说明
    const plugins = !canInstall() ? [] : importedPlugins([...before, code]).filter(p => !installed().includes(p.id) && !declined(course).includes(p.id));
    if (plugins.length) return setAsking({ plugins, goal });
    running.current = true;
    setNote('');
    setBusy('load');
    let done = [...results];
    // 点的是跑过的步骤：清空变量，从头跑到那里，后面的结果一起清掉
    if (typeof goal === 'number' && opened && stepsTo(opened.units, goal) <= done.length) {
      block.close();
      done = [];
      setResults([]);
    }
    try {
      const fresh = await block.open(done.length, modulesOf(installed()));
      if (!alive.current) return;
      const now = fresh ?? opened!;
      setOpened(now);
      setBusy('run');
      const total = goal === 'all' ? now.units.length : goal === 'next' ? Math.min(done.length + 1, now.units.length) : stepsTo(now.units, goal);
      while (done.length < total) {
        const result = await block.step(done.length);
        if (!alive.current) return;
        done.push(result);
        setResults([...done]);
        if (result.error) break;
      }
    } catch (e) {
      if (!alive.current) return;
      if (!(e instanceof Stopped)) console.error(e);
      setNote(e instanceof Stopped ? t`已停止` : t`Python 加载失败，请重试`);
    } finally {
      running.current = false;
      if (alive.current) setBusy(null);
    }
  };
  const reset = () => { block.close(); setResults([]); setOpened(null); setNote(''); };

  const answer = async (yes: boolean) => {
    const { plugins, goal } = asking!;
    const ids = plugins.map(p => p.id);
    setAsking(null);
    if (yes) {
      try { await install(ids); } catch (e) { return setNote(e instanceof Error ? e.message : String(e)); }
    } else decline(course, ids);
    void run(goal);
  };

  const next = units[results.length];
  const wanted = asking?.plugins.map(p => p.name).join(t`、`);
  return (
    <div className="runner">
      <pre>
        {lines.map((parts, i) => {
          const line = i + 1;
          const n = units.findIndex(([start, end]) => start <= line && line <= end);
          const first = opened ? units[n]?.[0] === line : looksLikeStart(texts[i]);
          const state = busy && n === results.length ? 'now' : results[n] ? (results[n].error ? 'failed' : 'ran') : '';
          return (
            <div key={i}>
              <div className={`row ${next && n === results.length ? 'next' : ''}`}>
                <span className="gutter">
                  {first && !opened?.error && (
                    <button type="button" className={state} disabled={!!busy} title={t`运行到这里`} aria-label={t`运行到第 ${line} 行`} onClick={() => run(line)}>
                      {state === 'now' ? <LoaderCircle /> : <>{results[n] && <span>{n + 1}</span>}<Play /></>}
                    </button>
                  )}
                </span>
                <span className="text" style={{ '--indent': texts[i].search(/\S|$/) } as CSSProperties}><Ink parts={parts} /></span>
              </div>
              {results[n] && units[n][1] === line && <Output result={results[n]} onInstall={id => { install([id]).then(reset, e => setNote(e.message)); }} />}
            </div>
          );
        })}
      </pre>
      {opened?.error && <p className="error" role="status">{opened.error}</p>}
      <div className="bar">
        {busy
          ? <Button variant="secondary" size="sm" onClick={stop}><Square />{t`停止`}</Button>
          : finished
            ? <Button variant="secondary" size="sm" onClick={reset}><RotateCcw />{t`重置`}</Button>
            : <>
                <Button variant="secondary" size="sm" onClick={() => run('next')}><StepForward />{t`逐行运行`}</Button>
                <Button variant="ghost" size="sm" onClick={() => run('all')}><Play />{t`全部运行`}</Button>
                {results.length > 0 && <Button variant="ghost" size="sm" onClick={reset}><RotateCcw />{t`重置`}</Button>}
              </>}
        <span className="note" role="status">{busy === 'load' ? t`正在加载 Python` : busy ? t`运行中` : note}</span>
      </div>
      {asking && (
        <Dialog title={t`安装 ${wanted!} 插件`} onClose={() => setAsking(null)}>
          <p>{t`运行这段代码需要此插件，首次使用时自动下载。`}</p>
          <Button autoFocus onClick={() => answer(true)}>{t`安装并运行`}</Button>
          <Button variant="secondary" onClick={() => answer(false)}>{t`暂不安装`}</Button>
        </Dialog>
      )}
    </div>
  );
}

function Output({ result: { printed, values, error, missing, known }, onInstall }: { result: Result; onInstall: (id: string) => void }) {
  const { installed: has, canInstall: can } = usePlugins();
  const plugin = missing && !known ? pluginOf(missing) : undefined;
  if (!printed && !values.length && !error) return null;
  return (
    <div className="out" role="status">
      {printed && <div>{printed.replace(/\n$/, '')}</div>}
      {values.map(([name, repr], i) => <div key={i}>{name && <b>{name} = </b>}{repr}</div>)}
      {error && <div className="bad">{plugin
        ? has.includes(plugin.id) ? t`${plugin.name} 插件已安装，请重置后运行` : can ? <>{t`需要 ${plugin.name} 插件`} <Button variant="link" onClick={() => onInstall(plugin.id)}>{t`安装`}</Button></> : t`需要 ${plugin.name} 插件，请联系管理员安装`
        : missing ? (known ? t`${missing} 下载失败，请检查网络` : t`浏览器不支持 ${missing}，请在本机运行`) : error}</div>}
    </div>
  );
}

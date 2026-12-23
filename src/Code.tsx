import { useContext, useEffect, useRef, useState } from 'react';
import { Play, RotateCcw, Square, StepForward } from 'lucide-react';
import { importedPlugins, modulesOf, pluginOf, type Plugin } from '../shared/plugins.ts';
import { canInstall, CourseId, decline, declined, install, installed, usePlugins } from './plugins.ts';
import { isPython } from './python/detect.ts';
import { available, Block, stop, Stopped, type Opened, type Result } from './python/kernel.ts';
import { Button } from './ui/button.tsx';
import { Dialog } from './ui/dialog.tsx';

type Props = { code: string; lang?: string; /** 同一节里前面的代码，变量可以接着用 */ before?: string[]; /** 还没作答的题先不给运行，免得直接看到答案 */ locked?: boolean };

/** 代码块。是 Python 就能像 IPython 那样一条一条运行，结果显示在那一行下面。 */
export function Code({ code, lang, before = [], locked }: Props) {
  if (!available || locked || !isPython(code, lang)) return <pre>{code}</pre>;
  return <Runner key={code} code={code} before={before} />;
}

function Runner({ code, before }: { code: string; before: string[] }) {
  const [block] = useState(() => new Block(code, before));
  const [opened, setOpened] = useState<Opened | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [busy, setBusy] = useState<'load' | 'run' | null>(null);
  const [note, setNote] = useState('');
  const course = useContext(CourseId);
  /** 等学习者决定装不装；all 是他点的哪个按钮。 */
  const [asking, setAsking] = useState<{ plugins: Plugin[]; all: boolean } | null>(null);
  const alive = useRef(true);
  // 离开时还在跑的话要停掉，不然死循环会一直占着 CPU
  const running = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; if (running.current) stop(); else block.close(); };
  }, []);

  const units = opened?.units ?? [];
  const finished = !!opened && results.length >= units.length;

  const run = async (all: boolean) => {
    if (running.current) return;
    // 只问能安装的人；其他人照常运行，到导入那一行再说明
    const plugins = !canInstall() ? [] : importedPlugins([...before, code]).filter(p => !installed().includes(p.id) && !declined(course).includes(p.id));
    if (plugins.length) return setAsking({ plugins, all });
    running.current = true;
    setNote('');
    setBusy('load');
    const done = [...results];
    try {
      const fresh = await block.open(done.length, modulesOf(installed()));
      if (!alive.current) return;
      const now = opened ?? fresh!;
      setOpened(now);
      setBusy('run');
      while (done.length < now.units.length) {
        const result = await block.step(done.length);
        if (!alive.current) return;
        done.push(result);
        setResults([...done]);
        if (!all || result.error) break;
      }
    } catch (e) {
      if (!alive.current) return;
      if (!(e instanceof Stopped)) console.error(e);
      setNote(e instanceof Stopped ? '已停止' : 'Python 加载失败，请重试');
    } finally {
      running.current = false;
      if (alive.current) setBusy(null);
    }
  };
  const reset = () => { block.close(); setResults([]); setOpened(null); setNote(''); };

  const answer = async (yes: boolean) => {
    const { plugins, all } = asking!;
    const ids = plugins.map(p => p.id);
    setAsking(null);
    if (yes) {
      try { await install(ids); } catch (e) { return setNote(e instanceof Error ? e.message : String(e)); }
    } else decline(course, ids);
    void run(all);
  };

  const next = units[results.length];
  return (
    <div className="runner">
      <pre>
        {code.split('\n').map((text, i) => {
          const line = i + 1;
          const n = units.findIndex(([, end]) => end === line);
          return (
            <div key={i}>
              <div className={`row ${next && line >= next[0] && line <= next[1] ? 'next' : ''}`}>{text || ' '}</div>
              {results[n] && <Output result={results[n]} onInstall={id => { install([id]).then(reset, e => setNote(e.message)); }} />}
            </div>
          );
        })}
      </pre>
      {opened?.error && <p className="error" role="status">{opened.error}</p>}
      <div className="bar">
        {busy
          ? <Button variant="secondary" size="sm" onClick={stop}><Square />停止</Button>
          : finished
            ? <Button variant="secondary" size="sm" onClick={reset}><RotateCcw />重置</Button>
            : <>
                <Button variant="secondary" size="sm" onClick={() => run(false)}><StepForward />逐行运行</Button>
                <Button variant="ghost" size="sm" onClick={() => run(true)}><Play />全部运行</Button>
                {results.length > 0 && <Button variant="ghost" size="sm" onClick={reset}><RotateCcw />重置</Button>}
              </>}
        <span className="note" role="status">{busy === 'load' ? '正在加载 Python' : busy ? '运行中' : note}</span>
      </div>
      {asking && (
        <Dialog title={`安装 ${asking.plugins.map(p => p.name).join('、')} 插件`} onClose={() => setAsking(null)}>
          <p>运行这段代码需要此插件，首次使用时自动下载。</p>
          <Button autoFocus onClick={() => answer(true)}>安装并运行</Button>
          <Button variant="secondary" onClick={() => answer(false)}>暂不安装</Button>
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
        ? has.includes(plugin.id) ? `${plugin.name} 插件已安装，请重置后运行` : can ? <>需要 {plugin.name} 插件 <Button variant="link" onClick={() => onInstall(plugin.id)}>安装</Button></> : `需要 ${plugin.name} 插件，请联系管理员安装`
        : missing ? (known ? `${missing} 下载失败，请检查网络` : `浏览器不支持 ${missing}，请在本机运行`) : error}</div>}
    </div>
  );
}

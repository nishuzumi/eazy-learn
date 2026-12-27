import { Blocks, Database, Languages, RefreshCw, Sparkles, User, Wand } from 'lucide-react';
import { Tabs as T } from 'radix-ui';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { lang, t, type Lang } from '../shared/i18n/index.ts';
import { tidyUrl, type Found } from '../shared/detect.ts';
import { CLAUDE_MODELS, EFFORTS, effortsOf, ENGINES, PROTOCOLS, settingsProblem, urlProblem, type Engine, type SettingsInput, type SettingsView } from '../shared/settings.ts';
import type { UpdateState } from '../shared/update.ts';
import { PLUGINS } from '../shared/plugins.ts';
import { install, uninstall, usePlugins } from './plugins.ts';
import { ModelPicker } from './ModelPicker.tsx';
import { applyUpdate, backup, checkUpdate, deleteAccount, detectModels, getSettings, getUpdate, rollbackUpdate, saveFile, saveSettings, signOut, testSettings } from './api.ts';
import { LANGS, switchLang } from './lang.ts';
import { always, setAlways } from './motion.ts';
import { Button } from './ui/button.tsx';
import { Dialog } from './ui/dialog.tsx';
import { Select } from './ui/select.tsx';
import { Input } from './ui/surface.tsx';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs.tsx';

const Field = ({ label, note, ...props }: { label: string; note?: string } & ComponentProps<'input'>) => (
  <label className="field"><b>{label}</b><Input spellCheck={false} autoCapitalize="off" autoComplete="off" {...props} />{note && <small>{note}</small>}</label>
);

const SAME = t`留空则与出题模型相同`, WRITER = t`建议选择高智商模型`, REVIEWER = t`建议选择中等模型`;
/** 从 Claude 的几个模型里选。用环境变量指定了别的，也列出来。 */
function ClaudeModel({ label, value, note, onChange }: { label: string; value: string; note: string; onChange: (model: string) => void }) {
  const options: { value: string; name: string; hint?: string }[] = CLAUDE_MODELS.map(m => ({ value: m.id, name: m.name, hint: m.hint }));
  if (value && !options.some(o => o.value === value)) options.push({ value, name: value });
  return (
    <div className="field">
      <b>{label}</b>
      <Select label={label} value={value} options={options} onChange={onChange} />
      <small>{note}</small>
    </div>
  );
}

const Tab = ({ value, icon, children }: { value: string; icon: ReactNode; children: ReactNode }) => <T.Trigger value={value}>{icon}{children}</T.Trigger>;
const Pane = ({ value, title, children }: { value: string; title: string; children: ReactNode }) => (
  <T.Content value={value} className="settings-pane" tabIndex={-1}><h3>{title}</h3>{children}</T.Content>
);

/** 设置：左边选分类，右边是内容。只有「AI 模型」要点保存，其余马上生效。「测试」用的是眼前填的内容，不用先保存。 */
export function SettingsDialog({ canUpdate = false, updateAvailable = false, onClose, onSaved }: { canUpdate?: boolean; updateAvailable?: boolean; onClose: () => void; onSaved: () => void }) {
  const { canInstall } = usePlugins();
  const [full, setFull] = useState(always);
  const [s, setS] = useState<SettingsView | null>(null);
  const [hasUpdate, setHasUpdate] = useState(updateAvailable);
  const [key, setKey] = useState<string>();
  const [busy, setBusy] = useState<'test' | 'save' | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  /** 导出数据或退出登录的报错。 */
  const [failed, setFailed] = useState('');
  /** 眼前这个地址和密钥的识别结果。 */
  const [found, setFound] = useState<Found | null>(null);
  const [finding, setFinding] = useState(false);
  const [trouble, setTrouble] = useState('');
  /** 正在进行或已完成的那次识别；同样的地址和密钥不重复请求。 */
  const last = useRef<{ id: string; result: Promise<Found> } | null>(null);
  /** 协议已知的地址：存过的，或识别过的。 */
  const known = useRef('');
  useEffect(() => {
    getSettings().then(v => {
      setS(v);
      known.current = v.custom.baseUrl;
      if (v.engine === 'custom' && v.custom.baseUrl) find(v.custom.baseUrl, undefined).catch(() => {});
    }, e => setSaid({ ok: false, text: e.message }));
  }, []);

  /** 识别协议并取回模型。地址会换成整理好的，比如补上 /v1。 */
  function find(typed: string, apiKey: string | undefined, again = false): Promise<Found> {
    const baseUrl = tidyUrl(typed);
    const problem = urlProblem(baseUrl);
    if (problem) { setTrouble(problem); return Promise.reject(new Error(problem)); }
    const idOf = (url: string) => JSON.stringify([url, apiKey]);
    if (!again && last.current?.id === idOf(baseUrl)) return last.current.result;
    setFinding(true);
    setFound(null);
    setTrouble('');
    const mine = { id: idOf(baseUrl), result: detectModels({ baseUrl, apiKey }) };
    last.current = mine;
    mine.result.then(f => {
      if (last.current !== mine) return;
      mine.id = idOf(f.baseUrl);
      known.current = f.baseUrl;
      setFound(f);
      setFinding(false);
      setS(old => old && { ...old, custom: { protocol: f.protocol, baseUrl: f.baseUrl }, models: { ...old.models, custom: old.models.custom || (f.models.length === 1 ? f.models[0] : '') } });
    }, e => {
      if (last.current !== mine) return;
      last.current = null;
      setFinding(false);
      setTrouble(e.message);
    });
    return mine.result;
  }
  /** 地址或密钥改了，之前的结果作废。 */
  const forget = () => { last.current = null; setFound(null); setFinding(false); setTrouble(''); };

  const change = (value: Partial<SettingsView>) => { setSaid(null); setS(old => old && { ...old, ...value }); };
  const run = async (what: 'test' | 'save') => {
    const { hasKey: _, web: __, ...rest } = s!;
    const input: SettingsInput = { ...rest, apiKey: key };
    setBusy(what);
    setSaid(null);
    try {
      if (input.engine === 'custom' && (finding || tidyUrl(input.custom.baseUrl) !== known.current)) {
        const f = await find(input.custom.baseUrl, key);
        input.custom = { protocol: f.protocol, baseUrl: f.baseUrl };
        if (!input.models.custom && f.models.length === 1) input.models = { ...input.models, custom: f.models[0] };
      }
      const problem = settingsProblem(input);
      if (problem) throw new Error(problem);
      if (what === 'save') {
        await saveSettings(input);
        onSaved();
        return onClose();
      }
      const { ms } = await testSettings(input);
      setSaid({ ok: true, text: t`连接成功，响应时间 ${(ms / 1000).toFixed(1)} 秒` });
    } catch (e) {
      setSaid({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
    setBusy(null);
  };

  /** 一个模型和它的思考等级，排在同一行。 */
  const pair = (of: 'efforts' | 'reviewEfforts', model: ReactNode) => (
    <div className="model-row">
      {model}
      <div className="field">
        <b>{t`思考等级`}</b>
        <Select label={of === 'efforts' ? t`出题模型的思考等级` : t`审核模型的思考等级`} value={s![of][s!.engine]} onChange={v => change({ [of]: { ...s![of], [s!.engine]: v } })}
          options={effortsOf(s!.engine).map(e => ({ value: e, name: EFFORTS[e] }))} />
      </div>
    </div>
  );

  return (
    <Dialog title={t`设置`} onClose={onClose} className="settings-sheet h-[min(640px,calc(100%-2rem))] w-[min(820px,calc(100%-2rem))] gap-0 overflow-hidden p-0">
      <T.Root className="contents" orientation="vertical" defaultValue="ai" onValueChange={() => setFailed('')}>
        <T.List className="settings-nav" aria-label={t`设置分类`}>
          <Tab value="ai" icon={<Sparkles />}>{t`AI 模型`}</Tab>
          <Tab value="motion" icon={<Wand />}>{t`动效`}</Tab>
          <Tab value="lang" icon={<Languages />}>{t`语言`}</Tab>
          {canInstall && <Tab value="plugins" icon={<Blocks />}>{t`插件`}</Tab>}
          {canUpdate && <Tab value="update" icon={<RefreshCw />}>{t`更新`}{hasUpdate && <span className="update-dot" />}</Tab>}
          {s && <Tab value="more" icon={s.web ? <User /> : <Database />}>{s.web ? t`账号` : t`数据`}</Tab>}
        </T.List>

        <Pane value="ai" title={t`AI 模型`}>
          {!s && <p className={said ? 'error' : 'note'}>{said?.text ?? t`加载中…`}</p>}
          {s && (
            <form className="settings-form" onSubmit={e => { e.preventDefault(); void run('save'); }}>
              <div className="settings-body">
                <div className="field">
                  <b>{t`AI 引擎`}</b>
                  <Select label={t`AI 引擎`} value={s.engine} onChange={v => change({ engine: v as Engine })}
                    options={(Object.keys(ENGINES) as Engine[]).map(k => {
                      // 网站版在浏览器里运行，调不动电脑上的命令行
                      const localOnly = !!s.web && k !== 'custom';
                      return { value: k, name: ENGINES[k].name, hint: localOnly ? t`仅本地版可用` : ENGINES[k].hint, disabled: localOnly };
                    })} />
                  <small>{ENGINES[s.engine].hint}</small>
                </div>

                {s.engine === 'custom' && <>
                  <Field label={t`接口地址`} inputMode="url" value={s.custom.baseUrl} placeholder="https://api.deepseek.com"
                    onChange={e => { forget(); change({ custom: { ...s.custom, baseUrl: e.target.value } }); }}
                    onBlur={e => { if (e.target.value.trim()) find(e.target.value, key).catch(() => {}); }}
                    note={found ? t`已识别：${PROTOCOLS[found.protocol]} 协议` : s.web ? t`自动识别 OpenAI 或 Anthropic 协议，支持本机模型` : t`自动识别 OpenAI 或 Anthropic 协议`} />
                  <Field label={t`密钥（选填）`} type="password" value={key ?? ''} placeholder={s.hasKey ? t`已保存，留空则不修改` : ''}
                    onChange={e => { forget(); setSaid(null); setKey(e.target.value); }}
                    onBlur={() => { if (s.custom.baseUrl.trim()) find(s.custom.baseUrl, key).catch(() => {}); }}
                    note={s.web ? t`仅保存在当前浏览器，直接发送至上述接口，不经过本站服务器` : t`密钥仅保存在本地服务端，保存后不再显示。更换接口服务器时需重新填写。`} />
                  {pair('efforts', <div className="field">
                    <div className="field-head"><b>{t`出题模型`}</b><Button type="button" variant="link" disabled={finding || !!busy} onClick={() => find(s.custom.baseUrl, key, true).catch(() => {})}>{finding ? t`正在获取…` : found ? t`刷新列表` : t`获取模型`}</Button></div>
                    <ModelPicker label={t`出题模型`} value={s.models.custom} models={found?.models ?? []} onChange={m => change({ models: { ...s.models, custom: m } })} />
                    <small role="status" className={trouble || found?.denied ? 'error' : undefined}>{
                      trouble || (found?.denied ? (key || (key === undefined && s.hasKey) ? t`密钥无效或无权限` : t`此接口需要密钥`)
                        : found ? (found.models.length ? t`共 ${found.models.length} 个模型` : t`未获取到模型列表，请手动填写`) : WRITER)
                    }</small>
                  </div>)}
                  {pair('reviewEfforts', <div className="field">
                    <b>{t`审核模型`}</b>
                    <ModelPicker label={t`审核模型`} empty={SAME} value={s.reviewers.custom} models={found?.models ?? []} onChange={m => change({ reviewers: { ...s.reviewers, custom: m } })} />
                    <small>{REVIEWER}</small>
                  </div>)}
                </>}
                {s.engine === 'claude' && <>
                  {pair('efforts', <ClaudeModel label={t`出题模型`} value={s.models.claude} note={WRITER} onChange={m => change({ models: { ...s.models, claude: m } })} />)}
                  {pair('reviewEfforts', <ClaudeModel label={t`审核模型`} value={s.reviewers.claude} note={REVIEWER} onChange={m => change({ reviewers: { ...s.reviewers, claude: m } })} />)}
                </>}
                {s.engine !== 'custom' && s.engine !== 'claude' && <>
                  {pair('efforts', <Field label={t`出题模型`} value={s.models[s.engine]} onChange={e => change({ models: { ...s.models, [s.engine]: e.target.value } })} placeholder={t`留空则使用默认模型`} note={WRITER} />)}
                  {pair('reviewEfforts', <Field label={t`审核模型`} value={s.reviewers[s.engine]} onChange={e => change({ reviewers: { ...s.reviewers, [s.engine]: e.target.value } })} placeholder={SAME} note={REVIEWER} />)}
                </>}
                <small>{s.engine === 'custom' ? t`思考等级越高，生成越慢，用量越多；需模型支持` : t`思考等级越高，生成越慢，用量越多`}</small>
              </div>
              <div className="settings-end">
                <p className={said ? (said.ok ? 'fine' : 'error') : 'note'} role="status">{said?.text ?? (busy === 'test' ? t`正在测试…` : t`测试会消耗少量额度`)}</p>
                <div className="acts">
                  <Button type="submit" disabled={!!busy}>{t`保存`}</Button>
                  <Button type="button" variant="secondary" className="h-12" disabled={!!busy} onClick={() => run('test')}>{t`测试连接`}</Button>
                </div>
              </div>
            </form>
          )}
        </Pane>

        <Pane value="motion" title={t`动效`}>
          <div className="settings-body">
            <Tabs value={full ? 'full' : 'system'} onValueChange={v => { setAlways(v === 'full'); setFull(v === 'full'); }}>
              <TabsList aria-label={t`动效`}><TabsTrigger value="system">{t`跟随系统`}</TabsTrigger><TabsTrigger value="full">{t`完整动效`}</TabsTrigger></TabsList>
            </Tabs>
          </div>
        </Pane>

        <Pane value="lang" title={t`语言`}>
          <div className="settings-body">
            <Tabs value={lang()} onValueChange={switchLang}>
              <TabsList aria-label={t`语言`}>{(Object.keys(LANGS) as Lang[]).map(l => <TabsTrigger key={l} value={l} lang={l}>{LANGS[l]}</TabsTrigger>)}</TabsList>
            </Tabs>
          </div>
        </Pane>

        {canInstall && (
          <Pane value="plugins" title={t`插件`}>
            <div className="settings-body">
              <Plugins shared={!!s?.web} onError={setFailed} />
              {failed && <p className="error" role="alert">{failed}</p>}
            </div>
          </Pane>
        )}

        {canUpdate && (
          <Pane value="update" title={t`更新`}>
            <div className="settings-body">
              <Updater onHasUpdate={v => { setHasUpdate(v); onSaved(); }} />
            </div>
          </Pane>
        )}

        {s && (
          <Pane value="more" title={s.web ? t`账号` : t`数据`}>
            <div className="settings-body">
              {s.web
                ? <Account email={s.web.email} busy={!!busy} onError={setFailed} />
                : <div className="plugin"><span><b>{t`全部数据`}</b><small>{t`包含课程、对话和学习进度`}</small></span><Button type="button" variant="secondary" size="sm" disabled={!!busy} onClick={() => backup().then(b => saveFile(t`轻松学备份.json`, b), e => setFailed(e.message))}>{t`导出`}</Button></div>}
              {failed && <p className="error" role="alert">{failed}</p>}
            </div>
          </Pane>
        )}
      </T.Root>
    </Dialog>
  );
}

/** 网站版的账号。注销要再确认一次，删了找不回来。 */
function Account({ email, busy, onError }: { email: string; busy: boolean; onError: (text: string) => void }) {
  const [leaving, setLeaving] = useState(false);
  const [working, setWorking] = useState(false);
  const run = (job: () => Promise<void>) => { setWorking(true); onError(''); void job().catch(e => { onError(e.message); setWorking(false); }); };
  const off = busy || working;
  return (
    <>
      <div className="plugin"><span>{email}</span><Button type="button" variant="secondary" size="sm" disabled={off} onClick={() => run(signOut)}>{t`退出登录`}</Button></div>
      {leaving ? (
        <div className="sure" role="group" aria-label={t`注销账号`}>
          <span>{t`账号、课程和学习进度将永久删除，无法恢复，分享码同时失效。`}</span>
          <Button type="button" variant="destructive" size="sm" disabled={off} onClick={() => run(deleteAccount)}>{working ? t`正在注销…` : t`永久删除`}</Button>
          <Button type="button" variant="outline" size="sm" autoFocus disabled={off} onClick={() => setLeaving(false)}>{t`取消`}</Button>
        </div>
      ) : (
        <div className="plugin"><span><b>{t`注销账号`}</b><small>{t`永久删除账号和全部数据`}</small></span><Button type="button" variant="secondary" size="sm" disabled={off} onClick={() => setLeaving(true)}>{t`注销`}</Button></div>
      )}
      <a className="textlink" href={`/privacy?lang=${lang()}`} target="_blank">{t`隐私说明`}</a>
    </>
  );
}

/** 只给能安装的人看，别人连这一栏都没有。马上生效，不用点保存。 */
function Plugins({ shared, onError }: { /** 网站版：影响所有用户。 */ shared: boolean; onError: (text: string) => void }) {
  const { installed } = usePlugins();
  const [busy, setBusy] = useState(false);
  const change = (job: Promise<void>) => { setBusy(true); onError(''); void job.catch(e => onError(e.message)).finally(() => setBusy(false)); };
  return (
    <>
      {PLUGINS.map(p => {
        const on = installed.includes(p.id);
        return (
          <div key={p.id} className="plugin">
            <span><b>{p.name}</b><small>{t`${p.about}，首次运行时下载`}</small></span>
            <Button type="button" variant="secondary" size="sm" disabled={busy} aria-label={on ? t`卸载 ${p.name}` : t`安装 ${p.name}`} onClick={() => change(on ? uninstall(p.id) : install([p.id]))}>{on ? t`卸载` : t`安装`}</Button>
          </div>
        );
      })}
      {shared && <small className="note">{t`仅管理员可见，对所有用户生效`}</small>}
    </>
  );
}

const shortSha = (sha?: string) => (sha ? sha.slice(0, 7) : '—');

/** 原生部署的版本检查与一键更新重启。 */
function Updater({ onHasUpdate }: { onHasUpdate: (has: boolean) => void }) {
  const [u, setU] = useState<UpdateState | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [err, setErr] = useState('');
  const beforeRef = useRef('');
  const offlineRef = useRef(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    void getUpdate().then(async st => {
      if (!aliveRef.current) return;
      setU(st);
      onHasUpdate(st.hasUpdate);
      if (st.phase === 'restarting') {
        beforeRef.current = st.current;
        setWaiting(true);
      } else if (st.checkedAt === null && st.phase === 'idle') {
        const checked = await checkUpdate().catch(() => null);
        if (checked && aliveRef.current) {
          setU(checked);
          onHasUpdate(checked.hasUpdate);
        }
      }
    }, e => { if (aliveRef.current) setErr(e.message); });
    return () => { aliveRef.current = false; };
  }, []);

  const busy = !!u && u.phase !== 'idle' && u.phase !== 'error';

  useEffect(() => {
    if (!busy && !waiting) return;
    const since = Date.now();
    const id = setInterval(() => {
      void getUpdate().then(st => {
        if (!aliveRef.current) return;
        setU(st);
        onHasUpdate(st.hasUpdate);
        if (st.phase === 'restarting') {
          setWaiting(true);
          return;
        }
        if (waiting && (st.phase === 'idle' || st.phase === 'error')) {
          const changed = !!beforeRef.current && !!st.current && st.current !== beforeRef.current;
          if (offlineRef.current || changed) {
            setWaiting(false);
            setReloading(true);
            setTimeout(() => location.reload(), 500);
          }
        }
      }, () => {
        if (!aliveRef.current) return;
        if (waiting || u?.phase === 'restarting') {
          offlineRef.current = true;
          if (Date.now() - since > 90_000) {
            setWaiting(false);
            setErr(t`等待服务重启超时，请手动刷新页面`);
          }
        }
      });
    }, waiting ? 1500 : 1000);
    return () => clearInterval(id);
  }, [busy, waiting, u?.phase]);

  const doCheck = () => {
    setErr('');
    setU(old => old && { ...old, phase: 'checking', error: undefined });
    void checkUpdate().then(st => {
      if (!aliveRef.current) return;
      setU(st);
      onHasUpdate(st.hasUpdate);
    }, e => { if (aliveRef.current) setErr(e.message); });
  };

  const doApply = () => {
    setErr('');
    beforeRef.current = u?.current ?? '';
    offlineRef.current = false;
    void applyUpdate().then(st => {
      if (!aliveRef.current) return;
      setU(st);
      if (st.phase === 'restarting') setWaiting(true);
    }, e => { if (aliveRef.current) setErr(e.message); });
  };

  const doRollback = () => {
    setErr('');
    beforeRef.current = u?.current ?? '';
    offlineRef.current = false;
    void rollbackUpdate().then(st => {
      if (!aliveRef.current) return;
      setU(st);
      if (st.phase === 'restarting') setWaiting(true);
    }, e => { if (aliveRef.current) setErr(e.message); });
  };

  if (!u) return <p className={err ? 'error' : 'note'}>{err || t`加载中…`}</p>;

  const working = busy || waiting || reloading;
  const headline = reloading ? t`更新完成，正在刷新页面…`
    : waiting || u.phase === 'restarting' ? t`正在重启服务，请稍候…`
    : u.phase === 'downloading' ? t`正在下载更新…`
    : u.phase === 'installing' ? t`正在安装依赖…`
    : u.phase === 'building' ? t`正在构建新版本…`
    : u.phase === 'checking' ? t`正在检查更新…`
    : u.hasUpdate ? t`发现新版本 ${shortSha(u.latest)}`
    : t`已是最新版本`;

  const checkedTime = u.checkedAt ? new Date(u.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  const detail = u.hasUpdate
    ? t`当前版本 ${shortSha(u.current)}，可更新至 ${shortSha(u.latest)}`
    : checkedTime ? t`当前版本 ${shortSha(u.current)} · 上次检查 ${checkedTime}` : t`当前版本 ${shortSha(u.current)}`;

  return (
    <>
      <div className="plugin">
        <span><b>{headline}</b><small>{detail}</small></span>
        {u.hasUpdate
          ? <Button type="button" size="sm" disabled={working} onClick={doApply}>{t`更新并重启`}</Button>
          : <Button type="button" variant="secondary" size="sm" disabled={working} onClick={doCheck}>{t`检查更新`}</Button>}
      </div>
      {u.hasUpdate && !working && (
        <div className="acts">
          <Button type="button" variant="link" onClick={doCheck}>{t`重新检查`}</Button>
        </div>
      )}
      {u.canRollback && u.previous && (
        <div className="plugin">
          <span><b>{t`上一版本`}</b><small>{t`出现异常时可回退至 ${shortSha(u.previous)}`}</small></span>
          <Button type="button" variant="secondary" size="sm" disabled={working} onClick={doRollback}>{t`回退并重启`}</Button>
        </div>
      )}
      {(err || u.error) && <p className="error" role="alert">{err || u.error}</p>}
      <small className="note">{t`更新期间会短暂重启服务，课程、对话和学习进度不会丢失。`}</small>
    </>
  );
}

import { useEffect, useState, type ComponentProps } from 'react';
import { ENGINES, PROTOCOLS, settingsProblem, type Engine, type Protocol, type SettingsInput, type SettingsView } from '../shared/settings.ts';
import { PLUGINS } from '../shared/plugins.ts';
import { install, uninstall, useInstalled } from './plugins.ts';
import { backup, getSettings, saveFile, saveSettings, signOut, testSettings } from './api.ts';
import { Button } from './ui/button.tsx';
import { Dialog } from './ui/dialog.tsx';
import { Input } from './ui/surface.tsx';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs.tsx';

const Field = ({ label, note, ...props }: { label: string; note?: string } & ComponentProps<'input'>) => (
  <label className="field"><b>{label}</b><Input spellCheck={false} autoCapitalize="off" autoComplete="off" {...props} />{note && <small>{note}</small>}</label>
);

/** 选用谁来对话和出题。「测试」用的是眼前填的内容，不用先保存。 */
export function SettingsDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [s, setS] = useState<SettingsView | null>(null);
  const [key, setKey] = useState<string>();
  const [busy, setBusy] = useState<'test' | 'save' | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { getSettings().then(setS, e => setSaid({ ok: false, text: e.message })); }, []);

  const change = (value: Partial<SettingsView>) => { setSaid(null); setS(old => old && { ...old, ...value }); };
  const run = async (what: 'test' | 'save') => {
    const { hasKey: _, web: __, ...rest } = s!;
    const input: SettingsInput = { ...rest, apiKey: key };
    const problem = settingsProblem(input);
    if (problem) return setSaid({ ok: false, text: problem });
    setBusy(what);
    setSaid(null);
    try {
      if (what === 'save') {
        await saveSettings(input);
        onSaved();
        return onClose();
      }
      const { ms } = await testSettings(input);
      setSaid({ ok: true, text: `可以用，${(ms / 1000).toFixed(1)} 秒回复` });
    } catch (e) {
      setSaid({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
    setBusy(null);
  };

  return (
    <Dialog title="设置" onClose={onClose}>
      {s && (
        <form className="settings" onSubmit={e => { e.preventDefault(); void run('save'); }}>
          {!s.web && <fieldset>
            <legend>用谁来对话和出题</legend>
            {(Object.keys(ENGINES) as Engine[]).map(k => (
              <label key={k} className="engine">
                <input type="radio" name="engine" checked={s.engine === k} onChange={() => change({ engine: k })} />
                <span><b>{ENGINES[k].name}</b><small>{ENGINES[k].hint}</small></span>
              </label>
            ))}
          </fieldset>}

          {s.engine === 'custom' && <>
            <Tabs value={s.custom.protocol} onValueChange={v => change({ custom: { ...s.custom, protocol: v as Protocol } })}>
              <TabsList aria-label="接口协议">{Object.entries(PROTOCOLS).map(([k, name]) => <TabsTrigger key={k} value={k}>{name} 协议</TabsTrigger>)}</TabsList>
            </Tabs>
            <Field label="接口地址" type="url" value={s.custom.baseUrl} onChange={e => change({ custom: { ...s.custom, baseUrl: e.target.value } })}
              placeholder={s.custom.protocol === 'anthropic-messages' ? 'https://api.anthropic.com' : 'https://api.deepseek.com/v1'}
              note={s.custom.protocol === 'anthropic-messages' ? '和 ANTHROPIC_BASE_URL 填法一样' : `填到 /v1 为止，不带 /chat/completions${s.web ? '。电脑上的模型也能填，比如 http://localhost:11434/v1，要允许这个网站访问' : ''}`} />
            <Field label="密钥" type="password" value={key ?? ''} onChange={e => { setSaid(null); setKey(e.target.value); }} placeholder={s.hasKey ? '已保存，不改就留空' : '没有就留空'} note={s.web ? '只存在这个浏览器里，由浏览器直接发给你填的接口，不经过我们的服务器' : '只存在本机 data/settings.json；换了接口地址要重新填'} />
          </>}
          <Field label="模型" value={s.models[s.engine]} onChange={e => change({ models: { ...s.models, [s.engine]: e.target.value } })}
            placeholder={s.engine === 'custom' ? '模型名' : '留空就用它的默认模型'} />

          <fieldset>
            <legend>插件</legend>
            <Plugins />
          </fieldset>

          <div className="acts settings-more">
            {s.web
              ? <><span>{s.web.email}</span><Button type="button" variant="link" disabled={!!busy} onClick={() => signOut().catch(e => setSaid({ ok: false, text: e.message }))}>退出登录</Button></>
              : <Button type="button" variant="link" disabled={!!busy} onClick={() => backup().then(b => saveFile('柿学备份.json', b), e => setSaid({ ok: false, text: e.message }))}>导出全部课程和进度</Button>}
          </div>
          <div className="settings-end">
            <p className={said ? (said.ok ? 'fine' : 'error') : 'note'} role="status">{said?.text ?? (busy === 'test' ? '正在问一句试试…' : '测试会真的问一句，用掉一点额度')}</p>
            <div className="acts">
              <Button type="submit" disabled={!!busy}>保存</Button>
              <Button type="button" variant="secondary" className="h-12" disabled={!!busy} onClick={() => run('test')}>测试</Button>
            </div>
          </div>
        </form>
      )}
      {!s && <p className={said ? 'error' : 'note'}>{said?.text ?? '正在读取…'}</p>}
    </Dialog>
  );
}

/** 马上生效，不用点保存。 */
function Plugins() {
  const has = useInstalled();
  return PLUGINS.map(p => {
    const on = has.includes(p.id);
    return (
      <div key={p.id} className="plugin">
        <span><b>{p.name}</b><small>{p.about}</small></span>
        <Button type="button" variant="secondary" size="sm" aria-label={`${on ? '卸载' : '安装'} ${p.name}`} onClick={() => (on ? uninstall(p.id) : install([p.id]))}>{on ? '卸载' : '安装'}</Button>
      </div>
    );
  });
}

import { useEffect, useState, type ComponentProps } from 'react';
import { ENGINES, PROTOCOLS, settingsProblem, type Engine, type Protocol, type SettingsInput, type SettingsView } from '../shared/settings.ts';
import { backup, getSettings, saveFile, saveSettings, signOut, testSettings } from './api.ts';
import { always, setAlways } from './motion.ts';
import { Button } from './ui/button.tsx';
import { Dialog } from './ui/dialog.tsx';
import { Input } from './ui/surface.tsx';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs.tsx';

const Field = ({ label, note, ...props }: { label: string; note?: string } & ComponentProps<'input'>) => (
  <label className="field"><b>{label}</b><Input spellCheck={false} autoCapitalize="off" autoComplete="off" {...props} />{note && <small>{note}</small>}</label>
);

/** 选AI 引擎。「测试」用的是眼前填的内容，不用先保存。 */
export function SettingsDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [full, setFull] = useState(always);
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
      setSaid({ ok: true, text: `连接成功，响应时间 ${(ms / 1000).toFixed(1)} 秒` });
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
            <legend>AI 引擎</legend>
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
              note={s.custom.protocol === 'anthropic-messages' ? '格式与 ANTHROPIC_BASE_URL 相同' : `以 /v1 结尾，不含 /chat/completions${s.web ? '。支持本机模型，如 http://localhost:11434/v1，需允许本站访问' : ''}`} />
            <Field label="密钥" type="password" value={key ?? ''} onChange={e => { setSaid(null); setKey(e.target.value); }} placeholder={s.hasKey ? '已保存，留空则不修改' : '选填'} note={s.web ? '仅保存在当前浏览器，直接发送至上述接口，不经过本站服务器' : '仅保存在本机 data/settings.json，更换接口地址后需重新填写'} />
          </>}
          <Field label="模型" value={s.models[s.engine]} onChange={e => change({ models: { ...s.models, [s.engine]: e.target.value } })}
            placeholder={s.engine === 'custom' ? '模型名称' : '留空则使用默认模型'} />

          <div className="field"><b>动效</b>
            <Tabs value={full ? 'full' : 'system'} onValueChange={v => { setAlways(v === 'full'); setFull(v === 'full'); }}>
              <TabsList aria-label="动效"><TabsTrigger value="system">跟随系统</TabsTrigger><TabsTrigger value="full">完整动效</TabsTrigger></TabsList>
            </Tabs>
          </div>

          <div className="acts settings-more">
            {s.web
              ? <><span>{s.web.email}</span><Button type="button" variant="link" disabled={!!busy} onClick={() => signOut().catch(e => setSaid({ ok: false, text: e.message }))}>退出登录</Button></>
              : <Button type="button" variant="link" disabled={!!busy} onClick={() => backup().then(b => saveFile('柿学备份.json', b), e => setSaid({ ok: false, text: e.message }))}>导出全部数据</Button>}
          </div>
          <div className="settings-end">
            <p className={said ? (said.ok ? 'fine' : 'error') : 'note'} role="status">{said?.text ?? (busy === 'test' ? '正在测试…' : '测试会发送一次请求，消耗少量额度')}</p>
            <div className="acts">
              <Button type="submit" disabled={!!busy}>保存</Button>
              <Button type="button" variant="secondary" className="h-12" disabled={!!busy} onClick={() => run('test')}>测试连接</Button>
            </div>
          </div>
        </form>
      )}
      {!s && <p className={said ? 'error' : 'note'}>{said?.text ?? '加载中…'}</p>}
    </Dialog>
  );
}

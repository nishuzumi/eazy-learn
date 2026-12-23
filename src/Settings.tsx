import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { tidyUrl, type Found } from '../shared/detect.ts';
import { EFFORTS, effortsOf, ENGINES, PROTOCOLS, settingsProblem, urlProblem, type Engine, type SettingsInput, type SettingsView } from '../shared/settings.ts';
import { ModelPicker } from './ModelPicker.tsx';
import { backup, detectModels, getSettings, saveFile, saveSettings, signOut, testSettings } from './api.ts';
import { Button } from './ui/button.tsx';
import { Dialog } from './ui/dialog.tsx';
import { Select } from './ui/select.tsx';
import { Input } from './ui/surface.tsx';

const Field = ({ label, note, ...props }: { label: string; note?: string } & ComponentProps<'input'>) => (
  <label className="field"><b>{label}</b><Input spellCheck={false} autoCapitalize="off" autoComplete="off" {...props} />{note && <small>{note}</small>}</label>
);

/** 选用谁来对话和出题。「测试」用的是眼前填的内容，不用先保存。 */
export function SettingsDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [s, setS] = useState<SettingsView | null>(null);
  const [key, setKey] = useState<string>();
  const [busy, setBusy] = useState<'test' | 'save' | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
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
          <div className="field">
            <b>用谁来对话和出题</b>
            <Select label="用谁来对话和出题" value={s.engine} onChange={v => change({ engine: v as Engine })}
              options={(Object.keys(ENGINES) as Engine[]).map(k => {
                // 网站版在浏览器里运行，调不动电脑上的命令行
                const localOnly = !!s.web && k !== 'custom';
                return { value: k, name: ENGINES[k].name, hint: localOnly ? '仅本地版可用' : ENGINES[k].hint, disabled: localOnly };
              })} />
            <small>{ENGINES[s.engine].hint}</small>
          </div>

          {s.engine === 'custom' && <>
            <Field label="接口地址" inputMode="url" value={s.custom.baseUrl} placeholder="https://api.deepseek.com"
              onChange={e => { forget(); change({ custom: { ...s.custom, baseUrl: e.target.value } }); }}
              onBlur={e => { if (e.target.value.trim()) find(e.target.value, key).catch(() => {}); }}
              note={found ? `已识别：${PROTOCOLS[found.protocol]} 协议` : `自动识别 OpenAI 或 Anthropic 协议${s.web ? '，支持本机模型' : ''}`} />
            <Field label="API Key（可选）" type="password" value={key ?? ''} placeholder={s.hasKey ? '已保存，留空则不变' : '无需密钥可留空'}
              onChange={e => { forget(); setSaid(null); setKey(e.target.value); }}
              onBlur={() => { if (s.custom.baseUrl.trim()) find(s.custom.baseUrl, key).catch(() => {}); }}
              note={s.web ? '仅保存在此浏览器，直接发送至所填接口' : '仅保存在本机，更换接口地址后需重新填写'} />
            <div className="field">
              <div className="field-head"><b>模型</b><Button type="button" variant="link" disabled={finding || !!busy} onClick={() => find(s.custom.baseUrl, key, true).catch(() => {})}>{finding ? '正在获取…' : found ? '刷新列表' : '获取模型'}</Button></div>
              <ModelPicker value={s.models.custom} models={found?.models ?? []} onChange={m => change({ models: { ...s.models, custom: m } })} />
              <small role="status" className={trouble || found?.denied ? 'error' : undefined}>{
                trouble || (found?.denied ? (key || (key === undefined && s.hasKey) ? 'API Key 无效或无权限' : '此接口需要 API Key')
                  : found ? (found.models.length ? `共 ${found.models.length} 个模型` : '未获取到模型列表，请手动填写') : '')
              }</small>
            </div>
          </>}
          {s.engine !== 'custom' && <Field label="模型" value={s.models[s.engine]} onChange={e => change({ models: { ...s.models, [s.engine]: e.target.value } })} placeholder="留空则使用默认模型" />}
          <div className="field">
            <b>思考等级</b>
            <Select label="思考等级" value={s.efforts[s.engine]} onChange={v => change({ efforts: { ...s.efforts, [s.engine]: v } })}
              options={effortsOf(s.engine).map(e => ({ value: e, name: EFFORTS[e] }))} />
            <small>等级越高，生成越慢，用量越多{s.engine === 'custom' ? '；需模型支持' : ''}</small>
          </div>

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

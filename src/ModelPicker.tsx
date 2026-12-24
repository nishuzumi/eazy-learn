import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { t } from '../shared/i18n/index.ts';
import { Input } from './ui/surface.tsx';

/** 从接口的模型列表里选，打字可筛选；列表里没有的也能直接填。 */
export function ModelPicker({ label, value, models, empty, onChange }: { label: string; /** 不填时怎么办；不给表示必填。 */ empty?: string; value: string; models: string[]; onChange: (model: string) => void }) {
  const [open, setOpen] = useState(false);
  /** 打开后还没打字时显示全部，不拿已选的模型名去筛。 */
  const [typed, setTyped] = useState(false);
  const [at, setAt] = useState(-1);
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  const words = typed ? value.toLowerCase().split(/\s+/).filter(Boolean) : [];
  const shown = models.filter(m => words.every(w => m.toLowerCase().includes(w)));
  const showing = open && shown.length > 0;

  const show = () => { if (open) return; setTyped(false); setAt(models.indexOf(value)); setOpen(true); };
  const pick = (m: string) => { onChange(m); setOpen(false); };
  useEffect(() => {
    if (!showing) return;
    list.current?.children[at]?.scrollIntoView({ block: 'nearest' });
    // 整个列表都要露出来，不被底部的按钮栏盖住
    list.current?.scrollIntoView({ block: 'nearest' });
  }, [showing, at]);

  return (
    <div className="picker" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <div className="picker-box">
        <Input role="combobox" aria-label={label} aria-expanded={showing} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={showing && at >= 0 ? `${id}-${at}` : undefined}
          spellCheck={false} autoCapitalize="off" autoComplete="off" placeholder={empty ?? (models.length ? t`选择或填写模型` : t`填写模型名`)} value={value}
          onClick={show}
          onChange={e => { onChange(e.target.value); setTyped(true); setAt(-1); setOpen(true); }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (!showing) return show();
              setAt(i => (e.key === 'ArrowDown' ? (i + 1) % shown.length : (i <= 0 ? shown.length : i) - 1));
            } else if (e.key === 'Enter' && showing) {
              e.preventDefault();
              if (shown[at]) pick(shown[at]); else setOpen(false);
            } else if (e.key === 'Escape') setOpen(false);
          }} />
        {models.length > 0 && <ChevronDown aria-hidden />}
      </div>
      {showing && (
        <ul ref={list} id={`${id}-list`} role="listbox" aria-label={t`${label}列表`} onMouseDown={e => e.preventDefault()}>
          {shown.map((m, i) => <li key={m} id={`${id}-${i}`} role="option" aria-selected={m === value} data-active={i === at || undefined} onClick={() => pick(m)}>{m}</li>)}
        </ul>
      )}
    </div>
  );
}

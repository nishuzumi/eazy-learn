import { Check, ChevronDown } from 'lucide-react';
import { Select as S } from 'radix-ui';

export type Option = { value: string; name: string; hint?: string; disabled?: boolean };

/** 下拉选择，每项可带一行说明。 */
export function Select({ label, value, options, onChange }: { label: string; value: string; options: Option[]; onChange: (value: string) => void }) {
  return (
    <S.Root value={value} onValueChange={onChange}>
      <S.Trigger aria-label={label} className="flex h-11 w-full items-center justify-between rounded-xl border-2 border-border bg-card px-3.5 text-left font-bold outline-none focus-visible:border-primary data-[state=open]:border-primary">
        <S.Value />
        <S.Icon asChild><ChevronDown className="size-5 text-muted-foreground" /></S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content position="popper" sideOffset={6} collisionPadding={12} className="z-50 max-h-(--radix-select-content-available-height) w-(--radix-select-trigger-width) overflow-hidden rounded-xl border-2 border-border bg-popover text-popover-foreground shadow-xl">
          <S.Viewport className="p-1">
            {options.map(o => (
              <S.Item key={o.value} value={o.value} disabled={o.disabled} className="flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 outline-none data-[disabled]:cursor-default data-[disabled]:opacity-50 data-[highlighted]:bg-accent">
                <span className="grid flex-1 gap-0.5">
                  <b><S.ItemText>{o.name}</S.ItemText></b>
                  {o.hint && <small className="text-sm text-muted-foreground">{o.hint}</small>}
                </span>
                <S.ItemIndicator><Check className="size-5 text-primary" /></S.ItemIndicator>
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}

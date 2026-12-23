import { cva, type VariantProps } from 'class-variance-authority';
import { Progress as P, Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from './cn.ts';

/** 卡片：一块带边框的板。内边距由用的地方给。 */
export function Card({ className, asChild, ...props }: ComponentProps<'div'> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'div';
  return <Comp data-slot="card" className={cn('rounded-3xl border-2 border-border bg-card text-card-foreground', className)} {...props} />;
}

const badge = cva('inline-flex w-fit shrink-0 items-center justify-center rounded-full px-2.5 py-0.5 text-sm font-extrabold whitespace-nowrap', {
  variants: { variant: { default: 'bg-primary text-primary-foreground', secondary: 'bg-secondary text-secondary-foreground' } },
  defaultVariants: { variant: 'default' },
});
export const Badge = ({ className, variant, ...props }: ComponentProps<'span'> & VariantProps<typeof badge>) =>
  <span data-slot="badge" className={cn(badge({ variant }), className)} {...props} />;

export const Progress = ({ className, value, max, ...props }: ComponentProps<typeof P.Root> & { value: number; max: number }) => (
  <P.Root value={value} max={max} className={cn('h-4 flex-1 overflow-hidden rounded-full bg-muted', className)} {...props}>
    <P.Indicator className="h-full min-w-4 rounded-full bg-persimmon transition-[width] duration-300" style={{ width: `${(value / max) * 100}%` }} />
  </P.Root>
);

export const Textarea = ({ className, ...props }: ComponentProps<'textarea'>) =>
  <textarea data-slot="textarea" className={cn('block field-sizing-content max-h-52 w-full resize-none bg-transparent outline-none placeholder:text-muted-foreground', className)} {...props} />;

export const Input = ({ className, ...props }: ComponentProps<'input'>) =>
  <input data-slot="input" className={cn('h-11 w-full rounded-xl border-2 border-border bg-card px-3.5 outline-none placeholder:text-muted-foreground focus:border-primary', className)} {...props} />;

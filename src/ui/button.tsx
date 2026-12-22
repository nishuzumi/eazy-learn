import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from './cn.ts';

/** shadcn/ui 的 Button，主按钮改成能按下去的样子。界面上除了题目和关卡，所有按钮都用它。 */
const button = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-2xl font-extrabold whitespace-nowrap transition-all duration-100 disabled:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-5",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground shadow-[0_5px_0_var(--act-deep)] hover:brightness-105 active:translate-y-[5px] active:shadow-none disabled:bg-border disabled:text-muted-foreground disabled:shadow-[0_5px_0_var(--dead)]',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-accent disabled:opacity-50',
        outline: 'border border-border bg-card text-card-foreground hover:bg-accent disabled:opacity-50 aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background',
        ghost: 'font-bold hover:bg-accent aria-[current=true]:bg-accent',
        destructive: 'bg-destructive text-background hover:brightness-110',
        clear: 'border-2 border-current bg-transparent hover:bg-white/20',
        link: 'h-auto px-1 py-2 text-primary underline underline-offset-4',
      },
      size: { default: 'h-12 px-6', md: 'h-11 px-4', sm: 'h-10 rounded-xl px-3.5', icon: 'size-11 rounded-xl', text: '' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export function Button({ className, variant, size, ...props }: ComponentProps<'button'> & VariantProps<typeof button>) {
  return <button data-slot="button" data-variant={variant ?? 'default'} className={cn(button({ variant, size: size ?? (variant === 'link' ? 'text' : variant === 'secondary' ? 'md' : 'default') }), className)} {...props} />;
}

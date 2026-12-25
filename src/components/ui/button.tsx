import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A0D12] disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-[#6366F1] text-white shadow-sm hover:bg-[#5558E6]',
        outline:
          'border border-white/10 bg-[#12161E] text-zinc-100 hover:bg-[#1A2029]',
        ghost: 'bg-transparent text-zinc-100 hover:bg-white/[0.07]',
        off: 'bg-[#262D3A] text-red-300 hover:bg-[#2E3747]',
        danger: 'bg-[#E5484D] text-white shadow-sm hover:bg-[#D13438]',
      },
      size: {
        default: 'h-10 px-4',
        lg: 'h-[52px] px-5 text-[15px]',
        sm: 'h-9 px-3 text-xs',
        pill: 'h-10 rounded-full px-4 text-[12.5px]',
        icon: 'h-10 w-10',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  ),
);
Button.displayName = 'Button';

export { Button, buttonVariants };

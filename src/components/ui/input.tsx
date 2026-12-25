import * as React from 'react';
import { cn } from '@/lib/utils';

const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type = 'text', ...props }, ref) => (
    <input
      ref={ref}
      type={type}
      className={cn(
        'flex h-[46px] w-full rounded-[10px] border border-white/10 bg-[#1A2029] px-3.5 text-[15px] font-semibold text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-red-400/70',
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = 'Input';

export { Input };

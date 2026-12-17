import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-xl text-sm font-medium transition-[background-color,box-shadow,transform] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
  {
    variants: {
      variant: {
        primary: "bg-navy-900 text-ivory-100 shadow-sm hover:bg-navy-800 hover:shadow-md",
        accent: "bg-gold-500 text-navy-950 shadow-sm hover:bg-gold-400 hover:shadow-md",
        outline: "border border-line bg-white text-ink hover:bg-navy-50",
        ghost: "text-ink hover:bg-navy-50",
        danger: "bg-danger text-white hover:opacity-90",
      },
      size: { sm: "h-10 px-3 sm:h-8", md: "h-11 px-4 sm:h-10", lg: "h-12 px-5 text-base sm:h-11" },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export function Button({ className, variant, size, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants>) {
  return <button className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

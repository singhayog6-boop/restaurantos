import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 font-sans font-semibold border-none outline-none cursor-pointer disabled:pointer-events-none disabled:opacity-50 disabled:bg-neutral-200 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 transition-all duration-200",
  {
    variants: {
      variant: {
        default: "bg-brand-primary text-white hover:bg-brand-primary-hover active:bg-brand-primary-active active:translate-y-[-1px] shadow-sm hover:shadow-md",
        primary: "bg-brand-primary text-white hover:bg-brand-primary-hover active:bg-brand-primary-active active:translate-y-[-1px] shadow-sm hover:shadow-md",
        secondary: "bg-surface-subtle text-text-primary border border-border-medium hover:bg-border-medium hover:text-text-primary active:bg-border-medium",
        ghost: "bg-transparent text-text-secondary hover:bg-surface-subtle hover:text-text-primary",
        outline: "bg-transparent text-text-primary border border-border-medium hover:bg-brand-primary hover:text-white hover:border-brand-primary",
        destructive: "bg-text-primary text-white hover:bg-text-tertiary active:bg-text-secondary",
        link: "bg-transparent text-brand-primary underline-offset-4 hover:underline hover:text-brand-primary-hover padding-0",
      },
      size: {
        sm: "h-9 px-3 text-body-sm",
        default: "h-11 px-4 text-body-md",
        md: "h-11 px-4 text-body-md",
        lg: "h-14 px-6 text-body-lg",
        icon: "h-11 w-11",
      },
      radius: {
        sm: "rounded-sm",
        md: "rounded-md",
        lg: "rounded-lg",
        xl: "rounded-xl",
        full: "rounded-full",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
      radius: "md",
    },
  }
);

function Button({
  className,
  variant,
  size,
  radius,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? "button" : "button";
  return (
    <Comp
      className={cn(buttonVariants({ variant, size, radius, className }))}
      {...props}
    />
  );
}
Button.displayName = "Button";

export { Button, buttonVariants };

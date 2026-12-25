import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-body-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-brand-primary focus:ring-offset-2",
  {
    variants: {
      variant: {
        default: "border-transparent bg-brand-primary text-white hover:bg-brand-primary-hover",
        secondary: "border-transparent bg-surface-subtle text-text-primary hover:bg-border-medium",
        destructive: "border-transparent bg-text-error text-white hover:bg-text-error-active",
        outline: "border-border-medium text-text-secondary",
        success: "border-transparent bg-text-success-light text-text-success",
        warning: "border-transparent bg-text-warning-light text-text-warning",
        info: "border-transparent bg-text-info-light text-text-info",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge(
  { className, variant, ...props }: React.ComponentProps<"span"> &
    VariantProps<typeof badgeVariants>
) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  )
}
Badge.displayName = "Badge"

export { Badge, badgeVariants };

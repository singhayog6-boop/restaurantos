"use client";

import * as React from "react";
import * as LabelPrimitive from "@radix-ui/react-label";
import { cn } from "@/lib/utils";

const Form = React.forwardRef<
  HTMLFormElement,
  React.ComponentProps<"form">
>(({ className, ...props }, ref) => (
  <form ref={ref} className={cn("space-y-6", className)} {...props} />
));
Form.displayName = "Form.displayName";

const FormItem = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<"div">
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("mb-5", className)} {...props} />
));
FormItem.displayName = "FormItem.displayName";

const FormLabel = React.forwardRef<
  HTMLLabelElement,
  React.ComponentProps<typeof LabelPrimitive.Root>
>(({ className, ...props }, ref) => (
  <LabelPrimitive.Root
    ref={ref}
    className={cn("label-base", className)}
    {...props}
  />
));
FormLabel.displayName = "FormLabel.displayName";

const FormField = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<"div">
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("mt-1", className)} {...props} />
));
FormField.displayName = "FormField.displayName";

const FormMessage = React.forwardRef<
  HTMLParagraphElement,
  React.ComponentProps<"p"> & { variant?: "error" | "success" | "info" }
>(({ className, variant = "error", ...props }, ref) => {
  const variants: Record<string, string> = {
    error: "text-text-error",
    success: "text-text-success",
    info: "text-text-info",
  };
  return (
    <p ref={ref} className={cn("text-body-xs font-medium mt-1", variants[variant] || variants.error, className)} {...props} />
  );
});
FormMessage.displayName = "FormMessage.displayName";

export { Form, FormItem, FormLabel, FormField, FormMessage };

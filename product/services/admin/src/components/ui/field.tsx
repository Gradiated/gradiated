import * as React from "react";

import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export const Field = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    role="group"
    data-slot="field"
    className={cn(
      "group/field flex w-full flex-col gap-2 data-[invalid=true]:text-destructive",
      className,
    )}
    {...props}
  />
);

export const FieldLabel = ({
  className,
  ...props
}: React.ComponentProps<typeof Label>) => (
  <Label
    data-slot="field-label"
    className={cn("flex w-fit gap-2 leading-snug", className)}
    {...props}
  />
);

export const FieldDescription = ({
  className,
  ...props
}: React.ComponentProps<"p">) => (
  <p
    data-slot="field-description"
    className={cn(
      "text-sm font-normal leading-normal text-muted-foreground",
      className,
    )}
    {...props}
  />
);

export const FieldError = ({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) => {
  if (!children) return null;

  return (
    <div
      role="alert"
      data-slot="field-error"
      className={cn("text-sm font-normal text-destructive", className)}
      {...props}
    >
      {children}
    </div>
  );
};

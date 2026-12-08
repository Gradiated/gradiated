import type { ReactNode } from "react";

import { BrandFrame, journeyItems, RailList } from "@/components/brand-frame";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export const AuthCard = ({
  children,
  className,
  journey,
}: {
  children: ReactNode;
  className?: string;
  /* Where a new account is in onboarding, shown in the rail. */
  journey?: number;
}) => (
  <BrandFrame
    className="items-center justify-center p-6 md:p-10"
    rail={
      journey === undefined ? (
        <p className="max-w-[16ch] text-[15px] leading-snug">
          <span className="brand-rail-title">Console</span>
          Train small models, deploy them, and keep the weights.
        </p>
      ) : (
        <RailList title="Getting started" items={journeyItems(journey)} />
      )
    }
  >
    <div className={cn("w-full max-w-md", className)}>
      <Card className="brand-module overflow-hidden p-0">
        <CardContent className="p-0">{children}</CardContent>
      </Card>
    </div>
  </BrandFrame>
);

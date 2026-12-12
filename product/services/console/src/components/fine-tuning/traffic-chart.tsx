import { useState } from "react";
import { OptionSelect } from "@/components/option-select";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

const METRICS = [
  { value: "cost", label: "Cost" },
  { value: "requests", label: "Requests" },
  { value: "tokens", label: "Tokens" },
] as const;

const RANGES = [
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "180d", label: "Last 180 days" },
] as const;

export const TrafficChart = () => {
  const [metric, setMetric] =
    useState<(typeof METRICS)[number]["value"]>("cost");
  const [range, setRange] = useState<(typeof RANGES)[number]["value"]>("30d");

  return (
    <section aria-labelledby="traffic-title">
      <Card className="shadow-sm">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b p-4">
          <h2 id="traffic-title" className="text-sm font-medium">
            Traffic
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <OptionSelect
              label="Traffic measure"
              value={metric}
              options={METRICS}
              onValueChange={setMetric}
              className="min-w-28 bg-card"
            />
            <OptionSelect
              label="Traffic time range"
              value={range}
              options={RANGES}
              onValueChange={setRange}
              className="min-w-36 bg-card"
            />
          </div>
        </CardHeader>
        <CardContent className="flex h-[280px] items-center justify-center p-5 text-sm text-muted-foreground">
          Traffic data is not available yet.
        </CardContent>
      </Card>
    </section>
  );
};

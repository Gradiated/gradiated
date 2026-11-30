import type { ComponentProps } from "react";
import type { FabricUsage } from "./measurementData";
import { FabricDiagram, FabricUsageChart, ModelDiagram } from "./MeasurementMechanism";

export type ComparisonFigure = {
  title: string;
  stages: ComponentProps<typeof ModelDiagram>["stages"];
  mapResource?: ComponentProps<typeof FabricDiagram>["resource"];
  before?: string;
  after?: string;
  resources?: FabricUsage;
  ddr4WeightsKiB?: number;
  externalMemory?: boolean;
  articleDetail?: keyof typeof articleDetails;
};

function ScoringLanes() {
  return (
    <g className="fpga-measurement-detail">
      <text x="43" y="97">One lane</text>
      <text x="153" y="97">Parallel lanes</text>
      <g className="fpga-measurement-node">
        <path className="fpga-measurement-guide" d="M13 130H73" />
        <rect x="23" y="125" width="40" height="10" rx="2" />
      </g>
      <path className="fpga-measurement-arrow" d="M83 130H111m-5-4 5 4-5 4" />
      {[112, 130, 148].map((y) => (
        <g key={y} className="fpga-measurement-node" data-active="true">
          <path className="fpga-measurement-guide" d={`M123 ${y}H183`} />
          <rect x="133" y={y - 5} width="40" height="10" rx="2" />
        </g>
      ))}
    </g>
  );
}

function MemoryPlacement() {
  return (
    <g className="fpga-measurement-detail">
      <path className="fpga-measurement-arrow" d="M84 134H112m-5-4 5 4-5 4" />
      {[
        { label: "FPGA memory", x: 7, moved: false },
        { label: "DDR4", x: 117, moved: true },
      ].map(({ label, x, moved }) => (
        <g key={label} className="fpga-measurement-node" data-active={moved}>
          <text x={x + 36} y="97">{label}</text>
          <rect x={x} y="109" width="72" height="21" rx="3" />
          <text x={x + 36} y="119.5">Weights</text>
          <rect x={x} y="138" width="72" height="21" rx="3" />
          <text x={x + 36} y="148.5">KV cache</text>
        </g>
      ))}
    </g>
  );
}

function WeightReadTiming() {
  return (
    <g className="fpga-measurement-detail">
      {[
        { limit: 2, x: 11, starts: [0, 7, 30, 37] },
        { limit: 4, x: 109, starts: [0, 7, 14, 21] },
      ].map(({ limit, x, starts }) => (
        <g key={limit} transform={`translate(${x} 0)`}>
          <text x="38" y="97">{limit} reads in flight</text>
          <path className="fpga-measurement-guide" d="M25 106V156" strokeDasharray="2 2" />
          <g className="fpga-measurement-node" data-active={limit === 4}>
            {starts.map((start, index) => (
              <rect key={start} x={start} y={110 + index * 13} width="30" height="6" rx="1.5" />
            ))}
          </g>
          <path className="fpga-measurement-arrow" d="M0 162H76m-4-3 4 3-4 3" />
        </g>
      ))}
    </g>
  );
}

function FinalDdrReads() {
  return (
    <g className="fpga-measurement-detail">
      <text x="98" y="96">At the same time</text>
      <g className="fpga-measurement-node" data-active="true">
        <rect x="8" y="107" width="84" height="28" rx="3" />
        <text x="50" y="121">Calculate</text>
      </g>
      <g className="fpga-measurement-node" data-active="true">
        <rect x="104" y="107" width="84" height="28" rx="3" />
        <text x="146" y="115">Fetch next</text>
        <text x="146" y="127">weights</text>
      </g>
      <text x="98" y="146">Up to 8 cache reads at once</text>
      <g className="fpga-measurement-node" data-active="true">
        {Array.from({ length: 8 }, (_, index) => (
          <rect key={index} x={28 + index * 18} y="156" width="14" height="9" rx="1.5" />
        ))}
      </g>
    </g>
  );
}

const articleDetails = {
  lanes: {
    Illustration: ScoringLanes,
    description: "One arithmetic lane can advance one score at a time. Parallel lanes can advance several scores on the same clock tick. In experiment 50, buffers keep all sixteen scoring lanes supplied.",
  },
  placement: {
    Illustration: MemoryPlacement,
    description: "The model weights and persistent KV cache move from on-chip FPGA memory into external DDR4. The FPGA fetches data from DDR4 and still does the arithmetic.",
  },
  reads: {
    Illustration: WeightReadTiming,
    description: "Illustrative timelines show the same four weight reads. Each bar lasts from request to data arrival. With two reads in flight, the FPGA waits for a slot before sending the third and fourth. With four in flight, it sends all four before any return.",
  },
  finalDdr: {
    Illustration: FinalDdrReads,
    description: "Experiment 146 fetches the next group of weights during the current calculation. It can have up to eight cache reads pending at once.",
  },
};

export const LaterComparison = ({ comparison, showResources = false, showArticleDetail = false }: {
  comparison: ComparisonFigure;
  showResources?: boolean;
  showArticleDetail?: boolean;
}) => {
  const { title, stages, mapResource, before, after, resources, ddr4WeightsKiB } = comparison;
  const externalMemory = comparison.externalMemory || Boolean(ddr4WeightsKiB);
  const detail = showArticleDetail && comparison.articleDetail ? articleDetails[comparison.articleDetail] : undefined;
  const Illustration = detail?.Illustration;
  const description = [
    `${title} on the FPGA.`,
    externalMemory ? "The FPGA reads from DDR4." : undefined,
    detail?.description ?? (before && after ? `Before: ${before}. After: ${after}.` : undefined),
  ].filter(Boolean).join(" ");

  return (
    <div className="fpga-measurement-mechanisms fpga-later-comparison">
      <div className="fpga-measurement-panel">
        <div className="fpga-measurement-panel-title">Generating a token</div>
        <ModelDiagram stages={stages} />
      </div>
      <div className="fpga-measurement-panel">
        <div className="fpga-measurement-panel-title">FPGA · {title}</div>
        <FabricDiagram
          resource={mapResource}
          externalMemory={externalMemory}
          description={description}
        >
          {Illustration ? <Illustration /> : mapResource === "Clock" ? (
            <g>
              {[20, 19].map((period, index) => (
                <g key={period} transform={`translate(38 ${108 + 41 * index})`}>
                  <text x="60" y="-11">{index === 0 ? before : after}</text>
                  <path
                    className="fpga-measurement-arrow"
                    data-active={index === 1}
                    d={`M0 7${`v-7h${period / 2}v7h${period / 2}`.repeat(6)}`}
                  />
                </g>
              ))}
            </g>
          ) : before && after ? (
            <g className="fpga-comparison-change">
              <text x="98" y="95">Before</text>
              <text x="98" y="112">{before}</text>
              <text x="98" y="140">After</text>
              <text x="98" y="157">{after}</text>
            </g>
          ) : null}
        </FabricDiagram>
      </div>
      {showResources && resources && <FabricUsageChart usage={resources} ddr4KiB={ddr4WeightsKiB} />}
    </div>
  );
};

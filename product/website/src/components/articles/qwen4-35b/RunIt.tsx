import type { CSSProperties, ReactElement } from "react";
import "./run-it.css";

// Measured from the safetensors headers of Qwen's two official versions,
// Qwen/Qwen4-35B-A3B and Qwen/Qwen4-35B-A3B-FP8, 8 Dec 2026. The unnamed first
// segment is attention, embeddings, output head, router, shared expert, vision
// encoder and the MTP module; in the FP8 version 0.81 GB of it (the MTP
// module's experts) is FP8 and the rest stays BF16.
type Precision = "bf16" | "fp8";
type Part = { named?: boolean; gb: number; precision: Precision };
type Version = { name: string; gpu: Part[]; ram: Part };

const VERSIONS: Version[] = [
  {
    name: "BF16",
    gpu: [
      { gb: 8.2, precision: "bf16" },
      { named: true, gb: 64.4, precision: "bf16" },
    ],
    ram: { named: true, gb: 41.0, precision: "bf16" },
  },
  {
    name: "FP8",
    gpu: [
      { gb: 7.4, precision: "bf16" },
      { named: true, gb: 32.2, precision: "fp8" },
    ],
    ram: { named: true, gb: 20.5, precision: "fp8" },
  },
];

const sum = (parts: Part[]): number =>
  parts.reduce((total, part) => total + part.gb, 0);
const GPU_MAX = Math.max(...VERSIONS.map((version) => sum(version.gpu)));
const RAM_MAX = Math.max(...VERSIONS.map((version) => version.ram.gb));

const gb = (value: number): string => `${Math.round(value)} GB`;

const Bar = ({ parts, max }: { parts: Part[]; max: number }): ReactElement => (
  <span className="qp-bar" style={{ "--w": sum(parts) / max } as CSSProperties}>
    {parts.map((part, index) => (
      <span
        className={`qp-seg qp-seg--${part.precision}`}
        key={index}
        style={{ "--g": part.gb } as CSSProperties}
      >
        {part.named && gb(part.gb)}
      </span>
    ))}
  </span>
);

export const RunIt = (): ReactElement => (
  <figure className="qp">
    <ul aria-hidden="true" className="qp-legend">
      <li>
        <span className="qp-swatch qp-seg--bf16" />
        BF16
      </li>
      <li>
        <span className="qp-swatch qp-seg--fp8" />
        FP8
      </li>
    </ul>

    <div
      className="qp-grid"
      style={{
        gridTemplateColumns: `3.5em minmax(0, ${GPU_MAX}fr) minmax(0, ${RAM_MAX}fr)`,
      }}
    >
      <span />
      <span className="qp-head">On the GPU</span>
      <span className="qp-head">N-gram table, in RAM</span>

      {VERSIONS.map((version) => (
        <div
          aria-label={`${version.name} version: ${gb(sum(version.gpu))} on the GPU, of which experts ${gb(version.gpu[1].gb)}; n-gram table ${gb(version.ram.gb)} in RAM`}
          className="qp-row"
          key={version.name}
          role="img"
        >
          <span className="qp-name">{version.name}</span>
          <Bar max={GPU_MAX} parts={version.gpu} />
          <Bar max={RAM_MAX} parts={[version.ram]} />
        </div>
      ))}
    </div>

    <figcaption>
      Measured from Qwen&apos;s{" "}
      <a
        href="https://huggingface.co/Qwen/Qwen4-35B-A3B"
        rel="noreferrer"
        target="_blank"
      >
        BF16
      </a>{" "}
      and{" "}
      <a
        href="https://huggingface.co/Qwen/Qwen4-35B-A3B-FP8"
        rel="noreferrer"
        target="_blank"
      >
        FP8
      </a>{" "}
      model files. On the GPU, the narrow segment is the always-on weights, kept
      in BF16, and the wide one is the experts.
    </figcaption>
  </figure>
);

import type { CSSProperties, ReactElement } from "react";
import "./param-split.css";

// Measured from the safetensors headers of Qwen/Qwen4-35B-A3B (BF16), 8 Dec 2026.
// Language model only: the 20.5B n-gram table, 0.86B MTP module and 0.45B
// vision encoder are left out, which is how the "35B" in the name counts.
// Always on: embeddings, output head, attention, router, shared expert, gated
// residuals (2.804B). Routed experts: 256 per layer, 8 per token (32.212B in
// total, 1.007B per token).
const ALWAYS = 2.804;
const ROUTED_TOTAL = 32.212;
const ROUTED_ACTIVE = (ROUTED_TOTAL * 8) / 256;

const BARS = [
  { label: "Active parameters (A3B)", always: ALWAYS, experts: ROUTED_ACTIVE },
  { label: "Total parameters (35B)", always: ALWAYS, experts: ROUTED_TOTAL },
];

const percent = (part: number, whole: number): string =>
  `${Math.round((part / whole) * 100)}%`;

export const ParamSplit = (): ReactElement => (
  <figure className="ps">
    <ol className="ps-bars">
      {BARS.map((bar) => {
        const whole = bar.always + bar.experts;

        return (
          <li className="ps-bar" key={bar.label}>
            <span
              aria-label={`${bar.label}: ${percent(bar.always, whole)} always on, ${percent(bar.experts, whole)} experts`}
              className="ps-stack"
              role="img"
              style={{ "--always": bar.always / whole } as CSSProperties}
            >
              <span className="ps-part ps-part--experts">
                Experts {percent(bar.experts, whole)}
              </span>
              <span className="ps-part ps-part--always">
                Always active {percent(bar.always, whole)}
              </span>
            </span>
            <span className="ps-label">{bar.label}</span>
          </li>
        );
      })}
    </ol>
  </figure>
);

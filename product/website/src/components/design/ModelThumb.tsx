import type { ReactElement } from "react";
import { Logo } from "./Logo";

export const ModelThumb = ({
  className,
  color,
  gradiated = false,
  icon,
  name,
  thumbnail,
}: {
  className?: string;
  color: string;
  gradiated?: boolean;
  icon?: string;
  name: string;
  thumbnail?: string;
}): ReactElement => {
  if (thumbnail)
    return (
      <img
        alt=""
        className={`gr-model-thumb gr-model-thumb--image${className ? ` ${className}` : ""}`}
        decoding="async"
        src={thumbnail}
      />
    );

  return (
    <span
      aria-hidden
      className={`gr-model-thumb${className ? ` ${className}` : ""}`}
      style={{ background: color }}
    >
      {gradiated ? (
        <span className="gr-model-thumb-mark">
          <Logo mark />
        </span>
      ) : icon ? (
        <img alt="" className="gr-model-thumb-mark" src={icon} />
      ) : (
        <span className="gr-model-thumb-initial">{name.charAt(0)}</span>
      )}
    </span>
  );
};

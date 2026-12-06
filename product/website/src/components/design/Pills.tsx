import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement } from "react";

/**
 * A row of choices with one raised pill that slides to the chosen one — the
 * papers library's category filter, and the request-format switch in a code
 * window's bar.
 *
 * The pill is measured from the chosen button rather than placed by index, so
 * labels of any width (and a row that wraps) still land it exactly. It only
 * starts animating a frame after its first placement, so the page does not
 * open with the pill sliding in from the corner.
 */
export const Pills = <T extends string>({
  className,
  compact = false,
  label,
  onChange,
  options,
  value,
}: {
  className?: string;
  /** Smaller type and padding, for a toolbar such as a code window's bar. */
  compact?: boolean;
  /** Names the group for a screen reader. */
  label: string;
  onChange: (option: T) => void;
  options: readonly { label: T; count?: number }[];
  value: T;
}): ReactElement => {
  const groupRef = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [animate, setAnimate] = useState(false);
  const index = options.findIndex((option) => option.label === value);

  useLayoutEffect(() => {
    const group = groupRef.current;
    const button = group?.querySelectorAll("button")[index];
    if (!group || !button) return;

    const measure = () =>
      setPill({
        x: button.offsetLeft,
        y: button.offsetTop,
        width: button.offsetWidth,
        height: button.offsetHeight,
      });

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(group);
    return () => observer.disconnect();
  }, [index]);

  useEffect(() => {
    if (!pill || animate) return;

    const frame = requestAnimationFrame(() => setAnimate(true));
    return () => cancelAnimationFrame(frame);
  }, [pill, animate]);

  return (
    <div
      aria-label={label}
      className={`gr-pills${compact ? " gr-pills--compact" : ""}${
        className ? ` ${className}` : ""
      }`}
      data-sliding={pill ? "" : undefined}
      ref={groupRef}
      role="group"
    >
      {pill ? (
        <span
          aria-hidden="true"
          className="gr-pills-pill"
          data-animate={animate ? "" : undefined}
          style={{
            width: pill.width,
            height: pill.height,
            transform: `translate(${pill.x}px, ${pill.y}px)`,
          }}
        />
      ) : null}
      {options.map((option) => (
        <button
          aria-pressed={value === option.label}
          className="gr-pills-option"
          key={option.label}
          onClick={() => onChange(option.label)}
          type="button"
        >
          <span>{option.label}</span>
          {option.count !== undefined ? (
            <span className="gr-pills-count">{option.count}</span>
          ) : null}
        </button>
      ))}
    </div>
  );
};

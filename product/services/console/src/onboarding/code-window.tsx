import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { PixelIcon } from "@/onboarding/pixel-icon";

/* The website's CodeWindow (website/src/components/design/CodeWindow.tsx):
   quiet tabs in the bar with a rule that slides to the chosen one, an
   always-visible Copy, and the code below. */
export const CodeWindow = ({
  code,
  tabs,
  value,
  onChange,
  caption = "Terminal",
  label = "Operating system",
  onCopy,
}: {
  code: string;
  tabs?: readonly string[];
  value?: string;
  onChange?: (tab: string) => void;
  caption?: string;
  label?: string;
  onCopy?: () => void;
}) => {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const list = useRef<HTMLDivElement>(null);
  const [rule, setRule] = useState({ left: 0, width: 0 });
  const index = tabs && value ? Math.max(0, tabs.indexOf(value)) : 0;

  useEffect(() => () => clearTimeout(timer.current), []);

  useLayoutEffect(() => {
    const active = list.current?.querySelectorAll("button")[index];
    if (active) setRule({ left: active.offsetLeft, width: active.offsetWidth });
  }, [index, tabs]);

  const copy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      onCopy?.();
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="codewin">
      <div className="codewin-bar">
        {tabs && tabs.length > 1 ? (
          <div
            aria-label={label}
            className="codewin-tabs"
            ref={list}
            role="tablist"
          >
            {tabs.map((tab) => (
              <button
                aria-selected={tab === value}
                className="codewin-tab"
                key={tab}
                onClick={() => onChange?.(tab)}
                role="tab"
                type="button"
              >
                {tab}
              </button>
            ))}
            <span
              aria-hidden
              className="codewin-rule"
              style={{ left: rule.left, width: rule.width }}
            />
          </div>
        ) : (
          <span className="codewin-caption">{caption}</span>
        )}
        <button
          aria-label={copied ? "Copied" : "Copy command"}
          className="codewin-copy"
          data-copied={copied || undefined}
          onClick={copy}
          title={copied ? "Copied" : "Copy"}
          type="button"
        >
          <PixelIcon
            className="codewin-icon"
            name={copied ? "check" : "copy"}
          />
        </button>
        <span aria-live="polite" className="sr-only">
          {copied ? "Copied to clipboard" : ""}
        </span>
      </div>
      <pre className="codewin-body">
        <code>{code}</code>
      </pre>
    </div>
  );
};

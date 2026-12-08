import {
  createContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { ReactElement, ReactNode } from "react";

import { Pills } from "./Pills";
import { PixelIcon } from "./PixelIcon";
import { Tabs } from "./Tabs";

/**
 * The site's code sample surface: a bar on top that names the sample and holds
 * its controls, and the code below it.
 *
 * The bar carries what a reader acts on — the language tabs, the file name and
 * a Copy button that is always visible — so none of it has to float over the
 * code or appear only on hover. The body is whatever renders the code: a
 * <CodeBlock copyable={false}> on product pages, highlight.js's <pre> in the
 * docs. The window paints the frame; the code inside gives up its own.
 *
 * Copy takes `copyText` when the caller has the source as a string, and
 * otherwise the text of the visible <pre>, so a sample rendered from Markdown
 * copies exactly what is on screen.
 *
 * When the tabs no longer fit beside the bar's other controls, they become a
 * select styled like the site's form fields: a scrolling row of half-hidden
 * languages hides the choice it exists to offer. Whether they fit depends on
 * the labels as much as the width, so it is measured, not set at a breakpoint.
 */

type Choice = {
  label: string;
  onChange: (option: string) => void;
  options: string[];
  value: string;
};

/** Set inside a window's body, so a nested sample renders bare rather than
 *  drawing a second frame inside the first. `slot` is the place in the bar
 *  where a nested choice (the request format) can put its pills. */
export const InCodeWindow = createContext<{ slot: HTMLElement | null } | null>(
  null,
);

/** A second choice for the sample, shown as pills in the window's bar. Used
 *  from inside a window's body; renders nothing elsewhere. */
export const CodeWindowPills = ({
  slot,
  ...choice
}: Choice & { slot: HTMLElement | null }): ReactElement | null =>
  slot
    ? createPortal(
        <Pills
          compact
          label={choice.label}
          onChange={choice.onChange}
          options={choice.options.map((option) => ({ label: option }))}
          value={choice.value}
        />,
        slot,
      )
    : null;

const useCopied = (): [boolean, (text: string) => void] => {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = (text: string) => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => setCopied(false));
  };

  return [copied, copy];
};

export const CodeWindow = ({
  action,
  caption,
  children,
  className,
  copyText,
  filename,
  label = "Code sample",
  lineNumbers = false,
  onChange,
  pills,
  tabs,
  value,
}: {
  /** Another control for the bar, before Copy — e.g. "Create API key". */
  action?: ReactNode;
  /** Names a sample that has no tabs, such as its language. */
  caption?: string;
  children: ReactNode;
  className?: string;
  /** The source, when the caller has it. Falls back to the visible <pre>. */
  copyText?: string;
  /** Shown in the code face, beside Copy. */
  filename?: string;
  /** Names the tab group for a screen reader. */
  label?: string;
  /** A gutter of line numbers. Counted from `copyText`, so needs it. */
  lineNumbers?: boolean;
  onChange?: (option: string, target?: HTMLElement) => void;
  /** A second choice, such as the request format, as pills beside Copy. */
  pills?: Choice;
  /** Choices between samples, shown as the quiet tabs. */
  tabs?: string[];
  value?: string;
}): ReactElement => {
  const body = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const meta = useRef<HTMLDivElement>(null);
  const [slot, setSlot] = useState<HTMLSpanElement | null>(null);
  const [copied, copy] = useCopied();
  const [inner, setInner] = useState(tabs?.[0]);
  const [narrow, setNarrow] = useState(false);
  const hasTabs = Boolean(tabs && tabs.length > 0);
  const current = value ?? inner;
  const gutter = lineNumbers && copyText !== undefined;
  const tabsKey = tabs?.join("\n") ?? "";

  const choose = (option: string, target?: HTMLElement) => {
    setInner(option);
    onChange?.(option, target);
  };

  /* The tabs stay laid out (hidden, when the select stands in) so they can
     always be measured, and the choice never depends on which is showing. */
  useLayoutEffect(() => {
    const barEl = bar.current;
    if (!hasTabs || !barEl) return;

    const fit = () => {
      /* From the first label to the last: the row itself stretches to the
         bar, so its own width says nothing about what the labels need. */
      const labels = barEl.querySelectorAll<HTMLElement>(
        ":scope > .gr-tabs .gr-tab",
      );
      if (labels.length === 0) return;
      const needed =
        labels[labels.length - 1].getBoundingClientRect().right -
        labels[0].getBoundingClientRect().left;

      /* The controls by what they hold, not their box, which can stretch. */
      const controls = [...(meta.current?.children ?? [])]
        .map((child) => child.getBoundingClientRect())
        .filter((box) => box.width > 1);
      const controlsWidth =
        controls.length > 0
          ? Math.max(...controls.map((box) => box.right)) -
            Math.min(...controls.map((box) => box.left))
          : 0;

      const style = getComputedStyle(barEl);
      const room =
        barEl.clientWidth -
        parseFloat(style.paddingInlineStart) -
        parseFloat(style.paddingInlineEnd) -
        parseFloat(style.columnGap || "0") -
        controlsWidth;
      setNarrow(needed > room);
    };

    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(barEl);
    void document.fonts?.ready.then(fit);

    return () => observer.disconnect();
  }, [hasTabs, tabsKey]);

  const onCopy = () => {
    const text =
      copyText ?? body.current?.querySelector("pre")?.textContent ?? "";
    copy(text.trimEnd());
  };

  return (
    <div className={`gr-codewin${className ? ` ${className}` : ""}`}>
      <div
        className="gr-codewin-bar"
        data-narrow={(hasTabs && narrow) || undefined}
        ref={bar}
      >
        {hasTabs && narrow ? (
          <select
            aria-label={label}
            className="gr-select gr-codewin-select"
            onChange={(event) => choose(event.target.value, event.target)}
            value={current}
          >
            {tabs!.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        ) : null}
        {hasTabs ? (
          <Tabs
            label={label}
            onChange={choose}
            options={tabs!}
            quiet
            value={current}
          />
        ) : caption ? (
          <span className="gr-codewin-caption">{caption}</span>
        ) : (
          <span />
        )}
        <div className="gr-codewin-meta" ref={meta}>
          {filename ? (
            <span className="gr-codewin-file">{filename}</span>
          ) : null}
          {pills ? (
            <Pills
              compact
              label={pills.label}
              onChange={pills.onChange}
              options={pills.options.map((option) => ({ label: option }))}
              value={pills.value}
            />
          ) : null}
          <span className="gr-codewin-slot" ref={setSlot} />
          {action}
          <button
            aria-label={copied ? "Copied" : "Copy code"}
            className="gr-codewin-copy"
            data-copied={copied || undefined}
            onClick={onCopy}
            title={copied ? "Copied" : "Copy"}
            type="button"
          >
            <PixelIcon name={copied ? "check" : "copy"} />
          </button>
          {/* Announced as well as shown, so the confirmation reaches a screen
              reader too. */}
          <span aria-live="polite" className="gr-visually-hidden">
            {copied ? "Copied to clipboard" : ""}
          </span>
        </div>
      </div>
      <div
        aria-label={hasTabs ? current : undefined}
        className="gr-codewin-body"
        data-gutter={gutter || undefined}
        ref={body}
        role={hasTabs && !narrow ? "tabpanel" : undefined}
      >
        {gutter ? (
          <span aria-hidden="true" className="gr-codewin-lines">
            {copyText!
              .split("\n")
              .map((_, index) => index + 1)
              .join("\n")}
          </span>
        ) : null}
        <InCodeWindow.Provider value={{ slot }}>
          {children}
        </InCodeWindow.Provider>
      </div>
    </div>
  );
};

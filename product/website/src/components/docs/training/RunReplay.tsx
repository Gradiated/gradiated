import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";

import { useNearViewport } from "./hooks";

type Segment = [string, string];
type Frame = {
  label: string;
  step: number;
  wide: number[];
  narrow: number[];
};
type Recording = {
  rows: Segment[][];
  frames: Frame[];
};

type Entry = { kind: "frame"; frame: Frame } | { kind: "summary" };

/* What train.rs prints on the normal screen once the view closes, for this
   run: the dataset line before it opens, then report_finished. */
const SUMMARY: string[] = [
  "✓ Dataset support-prod: 400 records (version 1)",
  "✓ Trained test/tiny-qwen3 sft in 11s (~15.9k tokens, $0.02)",
  "",
  "  Eval report:",
  "    metric name       : eval_loss",
  "    selected step     : 1,062",
  "    best step         : 1,062",
  "    final step        : 1,062",
  "    train records     : 354",
  "    eval records      : 46",
  "    eval loss         : 0.6059",
  "    train examples    : 354",
  "    eval examples     : 46",
  "    reference backend : true",
  "    ! Reference test backend: the base model was not trained; the artifact is not deployable.",
  "",
  "✓ Exported artifact support-sft@2026-11-27-1",
  "  This is a reference-backend test artifact; it cannot be deployed.",
];

const delayFor = (entry: Entry): number => {
  if (entry.kind === "summary") return 0;

  switch (entry.frame.label) {
    case "queued":
      return 650;
    case "training":
      return 230;
    case "completed":
      return 1800;
    default:
      return 1100;
  }
};

const styleClass = (code: string): string | undefined => {
  if (code === "-") return undefined;

  const classes: string[] = [];
  if (code[0] !== "-") classes.push(`gr-tty-${code[0]}`);
  for (const flag of code.slice(1)) classes.push(`gr-tty-${flag}`);
  return classes.join(" ");
};

/* Braille plots and block sparklines come from fallback fonts whose glyphs
   are not one column wide; pin every non-ASCII glyph to a single cell so the
   panel borders stay straight. */
const cells = (text: string): ReactNode[] =>
  Array.from(text.matchAll(/[\x00-\x7f]+|[^\x00-\x7f]/gu), ([run], i) =>
    run.charCodeAt(0) > 0x7f ? (
      <span className="gr-tty-cell" key={i}>
        {run}
      </span>
    ) : (
      run
    ),
  );

const Rows = ({
  ids,
  rows,
}: {
  ids: number[];
  rows: Segment[][];
}): ReactElement => (
  <>
    {ids.map((id, y) => (
      <span className="gr-tty-row" key={y}>
        {rows[id].map(([text, code], x) => (
          <span className={styleClass(code)} key={x}>
            {cells(text)}
          </span>
        ))}
        {"\n"}
      </span>
    ))}
  </>
);

export const RunReplay = (): ReactElement => {
  const [recording, setRecording] = useState<Recording | null>(null);
  const [failed, setFailed] = useState(false);
  const [index, setIndex] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const near = useNearViewport(box);

  useEffect(() => {
    if (!near || recording) return;

    import("./run-replay.json")
      .then((module) => setRecording(module.default as unknown as Recording))
      .catch(() => setFailed(true));
  }, [near, recording]);

  useEffect(() => {
    const element = box.current;
    if (!element) return;

    const observer = new ResizeObserver(([entry]) => {
      setNarrow(entry.contentRect.width < 620);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const timeline = useMemo<Entry[]>(
    () =>
      recording
        ? [
            ...recording.frames.map((frame) => ({
              kind: "frame" as const,
              frame,
            })),
            { kind: "summary" as const },
          ]
        : [],
    [recording],
  );

  /* Open on the mid-run view: the most informative single frame. */
  const restingIndex = useMemo(
    () =>
      Math.max(
        0,
        timeline.findIndex(
          (entry) => entry.kind === "frame" && entry.frame.step >= 640,
        ),
      ),
    [timeline],
  );
  const current = Math.min(index ?? restingIndex, timeline.length - 1);
  const entry = timeline[current];
  const finished = current >= timeline.length - 1;

  useEffect(() => {
    if (!playing || !entry) return;

    if (finished) {
      setPlaying(false);
      return;
    }

    const timer = window.setTimeout(
      () => setIndex(current + 1),
      delayFor(entry),
    );
    return () => window.clearTimeout(timer);
  }, [playing, current, entry, finished]);

  const play = () => {
    if (finished || index === null) setIndex(0);
    setPlaying(true);
  };

  return (
    <figure className="gr-dx gr-dx-replay" ref={box}>
      <div
        aria-label="grad train full-screen view"
        className="gr-dx-replay-screen"
        data-narrow={narrow ? "true" : undefined}
        role="img"
      >
        {failed ? (
          <p className="gr-dx-replay-empty">The recording didn't load.</p>
        ) : !entry ? (
          <p className="gr-dx-replay-empty">Loading the recording…</p>
        ) : entry.kind === "summary" ? (
          <pre className="gr-tty">{SUMMARY.join("\n")}</pre>
        ) : (
          <pre className="gr-tty">
            <Rows
              ids={narrow ? entry.frame.narrow : entry.frame.wide}
              rows={recording?.rows ?? []}
            />
          </pre>
        )}
      </div>

      <div className="gr-dx-replay-controls">
        <button
          className="gr-dx-button"
          disabled={!recording}
          onClick={() => (playing ? setPlaying(false) : play())}
          type="button"
        >
          {playing ? "Pause" : finished ? "Replay" : "Play"}
        </button>
      </div>
    </figure>
  );
};

export default RunReplay;

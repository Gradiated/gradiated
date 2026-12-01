import { Fragment } from "react";
import type { ReactElement } from "react";
import katex from "katex";

export type RichMathSegment =
  | { type: "text"; value: string }
  | { type: "code"; value: string }
  | { type: "inline-math"; value: string }
  | { type: "display-math"; value: string };

const isWhitespaceChar = (ch: string | undefined): boolean =>
  ch === " " || ch === "\t" || ch === "\n" || ch === "\r";

const isDigitChar = (ch: string | undefined): boolean =>
  ch !== undefined && ch >= "0" && ch <= "9";

const isOpenBracketChar = (ch: string | undefined): boolean =>
  ch === "(" || ch === "[" || ch === "{";

const findClosingInlineMath = (text: string, openIndex: number): number => {
  const nextChar = text[openIndex + 1];
  if (
    nextChar === undefined ||
    nextChar === "$" ||
    isWhitespaceChar(nextChar)
  ) {
    return -1;
  }

  let escaped = false;
  let hasNonSpace = false;

  for (let i = openIndex + 1; i < text.length; i++) {
    const ch = text[i];

    if (ch === "\n" && text[i + 1] === "\n") {
      return -1;
    }

    if (ch === "$" && !escaped) {
      if (!hasNonSpace) return -1;
      if (text[i + 1] === "$") return -1;

      const prevChar = text[i - 1];
      const afterChar = text[i + 1];

      // Currency guard: closing `$` cannot be preceded by whitespace or an
      // opening bracket, and cannot be followed by a digit (e.g. "$10-$20").
      if (
        isWhitespaceChar(prevChar) ||
        isOpenBracketChar(prevChar) ||
        isDigitChar(afterChar)
      ) {
        return -1;
      }

      return i;
    }

    if (ch === "\\") {
      escaped = !escaped;
    } else {
      escaped = false;
    }

    if (!isWhitespaceChar(ch)) {
      hasNonSpace = true;
    }
  }

  return -1;
};

const findClosingDisplayMath = (text: string, openIndex: number): number => {
  for (let i = openIndex + 2; i < text.length - 1; i++) {
    if (text[i] === "$" && text[i + 1] === "$") {
      // Do not close inside a 3+-dollar run.
      if (text[i + 2] === "$") return -1;
      const inner = text.slice(openIndex + 2, i).trim();
      return inner.length > 0 ? i : -1;
    }
  }
  return -1;
};

const findClosingInlineCode = (text: string, openIndex: number): number => {
  for (let i = openIndex + 1; i < text.length; i++) {
    if (text[i] === "\n" && text[i + 1] === "\n") return -1;
    if (text[i] === "`") {
      return i > openIndex + 1 ? i : -1;
    }
  }
  return -1;
};

/**
 * Tokenize prose containing display math (`$$...$$`), inline math (`$...$`),
 * and inline code (`` `...` ``) without misparsing literal currency amounts
 * such as `$10 ... $20`, `$0/hr`, or `$$$`.
 */
export const parseRichMathSegments = (text: string): RichMathSegment[] => {
  const segments: RichMathSegment[] = [];
  let textStart = 0;
  let i = 0;

  const flushText = (end: number): void => {
    if (end <= textStart) return;
    const chunk = text.slice(textStart, end);
    const prev = segments[segments.length - 1];
    if (prev?.type === "text") {
      prev.value += chunk;
    } else {
      segments.push({ type: "text", value: chunk });
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // Escaped dollar outside math (`\$`) renders as literal `$`.
    if (ch === "\\" && text[i + 1] === "$") {
      flushText(i);
      const prev = segments[segments.length - 1];
      if (prev?.type === "text") {
        prev.value += "$";
      } else {
        segments.push({ type: "text", value: "$" });
      }
      i += 2;
      textStart = i;
      continue;
    }

    if (ch === "`") {
      const closeIndex = findClosingInlineCode(text, i);
      if (closeIndex !== -1) {
        flushText(i);
        segments.push({
          type: "code",
          value: text.slice(i + 1, closeIndex),
        });
        i = closeIndex + 1;
        textStart = i;
        continue;
      }
    }

    if (ch === "$") {
      // Count consecutive `$` characters.
      let run = 1;
      while (text[i + run] === "$") run++;

      if (run > 2) {
        // Triple-or-more dollars (e.g. `$$$`) are literal text.
        i += run;
        continue;
      }

      if (run === 2) {
        const closeIndex = findClosingDisplayMath(text, i);
        if (closeIndex !== -1) {
          flushText(i);
          segments.push({
            type: "display-math",
            value: text.slice(i + 2, closeIndex).trim(),
          });
          i = closeIndex + 2;
          textStart = i;
          continue;
        }
        i += 2;
        continue;
      }

      // Single `$` inline math.
      const closeIndex = findClosingInlineMath(text, i);
      if (closeIndex !== -1) {
        flushText(i);
        segments.push({
          type: "inline-math",
          value: text.slice(i + 1, closeIndex),
        });
        i = closeIndex + 1;
        textStart = i;
        continue;
      }
    }

    i++;
  }

  flushText(text.length);
  return segments;
};

const renderKatexHtml = (latex: string, displayMode: boolean): string =>
  katex.renderToString(latex, {
    displayMode,
    strict: "ignore",
    throwOnError: false,
  });

export const RichMathText = ({
  inline = false,
  text,
}: {
  /** Force all math to render inline (useful inside truncated card previews). */
  inline?: boolean;
  text: string;
}): ReactElement => {
  const segments = parseRichMathSegments(text);

  return (
    <>
      {segments.map((segment, index) => {
        if (segment.type === "text") {
          return <Fragment key={index}>{segment.value}</Fragment>;
        }

        if (segment.type === "code") {
          return (
            <code className="gr-code-inline" key={index}>
              {segment.value}
            </code>
          );
        }

        if (segment.type === "display-math") {
          const displayMode = !inline;
          return (
            <span
              className={displayMode ? "gr-math-display" : "gr-math-inline"}
              dangerouslySetInnerHTML={{
                __html: renderKatexHtml(segment.value, displayMode),
              }}
              key={index}
            />
          );
        }

        return (
          <span
            className="gr-math-inline"
            dangerouslySetInnerHTML={{
              __html: renderKatexHtml(segment.value, false),
            }}
            key={index}
          />
        );
      })}
    </>
  );
};

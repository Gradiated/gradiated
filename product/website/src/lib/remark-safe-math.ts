import remarkMath from "remark-math";
import type { Options as RemarkMathOptions } from "remark-math";

type MicromarkCode = number | null;

type MicromarkToken = {
  type: string;
};

type MicromarkEffects = {
  enter(type: string): MicromarkToken;
  exit(type: string): MicromarkToken;
  consume(code: MicromarkCode): void;
};

type MicromarkState = (code: MicromarkCode) => MicromarkState | undefined;

type MicromarkConstruct = {
  name?: string;
  tokenize: (
    effects: MicromarkEffects,
    ok: MicromarkState,
    nok: MicromarkState,
  ) => MicromarkState;
  resolve?: unknown;
  previous?: unknown;
};

type MicromarkExtension = {
  flow?: Record<number, MicromarkConstruct>;
  text?: Record<number, MicromarkConstruct>;
};

const DOLLAR = 36;
const SPACE = 32;
const TAB = 9;
const BACKSLASH = 92;
const DIGIT_0 = 48;
const DIGIT_9 = 57;
const OPEN_PAREN = 40;
const OPEN_BRACKET = 91;
const OPEN_BRACE = 123;

const isLineEnding = (code: MicromarkCode): boolean =>
  code !== null && code < -2;

const isWhitespace = (code: MicromarkCode): boolean =>
  code !== null && (code < 0 || code === SPACE || code === TAB);

const isAsciiDigit = (code: MicromarkCode): boolean =>
  code !== null && code >= DIGIT_0 && code <= DIGIT_9;

const isOpenBracket = (code: MicromarkCode): boolean =>
  code === OPEN_PAREN || code === OPEN_BRACKET || code === OPEN_BRACE;

function createSafeMathTextTokenizer(single: boolean) {
  return function tokenizeSafeMathText(
    effects: MicromarkEffects,
    ok: MicromarkState,
    nok: MicromarkState,
  ): MicromarkState {
    let sizeOpen = 0;
    let size = 0;
    let token: MicromarkToken;
    let lastCode: MicromarkCode = null;
    let escaped = false;
    let hasData = false;

    const start: MicromarkState = (code) => {
      effects.enter("mathText");
      effects.enter("mathTextSequence");
      return sequenceOpen(code);
    };

    const sequenceOpen: MicromarkState = (code) => {
      if (code === DOLLAR) {
        effects.consume(code);
        sizeOpen++;
        return sequenceOpen;
      }

      // Reject triple-or-more dollars (e.g. "$$$") and disallowed single-$ mode.
      if (sizeOpen > 2 || (sizeOpen < 2 && !single)) {
        return nok(code);
      }

      // Pandoc / currency-safe opening boundary for single-$ inline math:
      // opening `$` cannot be followed by whitespace or EOF.
      if (sizeOpen === 1 && (code === null || isWhitespace(code))) {
        return nok(code);
      }

      effects.exit("mathTextSequence");
      return between(code);
    };

    const between: MicromarkState = (code) => {
      if (code === null) {
        return nok(code);
      }

      if (code === DOLLAR) {
        if (sizeOpen === 1 && escaped) {
          effects.enter("mathTextData");
          effects.consume(code);
          lastCode = code;
          escaped = false;
          hasData = true;
          return data;
        }
        token = effects.enter("mathTextSequence");
        size = 0;
        return sequenceClose(code);
      }

      if (code === SPACE) {
        effects.enter("space");
        effects.consume(code);
        effects.exit("space");
        lastCode = code;
        escaped = false;
        return between;
      }

      if (isLineEnding(code)) {
        effects.enter("lineEnding");
        effects.consume(code);
        effects.exit("lineEnding");
        lastCode = code;
        escaped = false;
        return between;
      }

      effects.enter("mathTextData");
      return data(code);
    };

    const data: MicromarkState = (code) => {
      if (code === null || code === SPACE || isLineEnding(code)) {
        effects.exit("mathTextData");
        return between(code);
      }

      if (code === DOLLAR) {
        if (sizeOpen === 1 && escaped) {
          effects.consume(code);
          lastCode = code;
          escaped = false;
          hasData = true;
          return data;
        }
        effects.exit("mathTextData");
        return between(code);
      }

      effects.consume(code);
      escaped = code === BACKSLASH ? !escaped : false;
      lastCode = code;
      if (!isWhitespace(code)) {
        hasData = true;
      }
      return data;
    };

    const sequenceClose: MicromarkState = (code) => {
      if (code === DOLLAR) {
        effects.consume(code);
        size++;
        return sequenceClose;
      }

      if (size === sizeOpen) {
        if (!hasData) {
          return nok(code);
        }

        // Currency-safe closing boundary for single-$ inline math:
        // closing `$` cannot be preceded by whitespace or an opening bracket,
        // and cannot be followed by an ASCII digit (e.g. "$10-$20" or "$0.50").
        if (
          sizeOpen === 1 &&
          (lastCode === null ||
            isWhitespace(lastCode) ||
            isOpenBracket(lastCode) ||
            isAsciiDigit(code))
        ) {
          return nok(code);
        }

        effects.exit("mathTextSequence");
        effects.exit("mathText");
        return ok(code);
      }

      // Single-$ math must not swallow across a `$$` sequence.
      if (sizeOpen === 1) {
        return nok(code);
      }

      token.type = "mathTextData";
      lastCode = DOLLAR;
      escaped = false;
      hasData = true;
      return data(code);
    };

    return start;
  };
}

/**
 * Currency-safe wrapper around `remark-math`.
 *
 * Preserves full `$$...$$` display/inline math and `$...$` inline math while
 * preventing literal dollar amounts (e.g. `$10 ... $20`, `$76/hour or $55,480/month`,
 * `$0/hr`, `$$$`) from being misparsed as LaTeX.
 */
export function remarkSafeMath(
  this: unknown,
  options?: RemarkMathOptions | null,
): void {
  remarkMath.call(this as never, options ?? undefined);

  const processor = this as {
    data(): {
      micromarkExtensions?: MicromarkExtension[];
    };
  };
  const extensions = processor.data().micromarkExtensions;
  const latest = extensions?.[extensions.length - 1];
  const existingTextConstruct = latest?.text?.[DOLLAR];
  if (!latest?.text || !existingTextConstruct) return;

  const single = options?.singleDollarTextMath ?? true;
  latest.text[DOLLAR] = {
    ...existingTextConstruct,
    tokenize: createSafeMathTextTokenizer(single),
  };
}

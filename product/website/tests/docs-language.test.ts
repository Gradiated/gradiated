import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  indexForLanguage,
  languageOfLabel,
} from "../src/components/docs/DocsLanguage";
import { SdkCodeSample } from "../src/components/docs/training/CodeSample";

describe("language selection in docs examples", () => {
  it.each(["CLI (YAML)", "CLI (CI gate)", "CLI (grad proxy)"])(
    "can select and restore the %s tab",
    (label) => {
      expect(languageOfLabel(label)).toBe("CLI");
      expect(indexForLanguage(["Python", label], "CLI")).toBe(1);
    },
  );

  it("only offers languages with samples for this operation", () => {
    const html = renderToStaticMarkup(
      createElement(SdkCodeSample, {
        samples: { Rust: "rust_example()", Go: "goExample()" },
        title: "Request",
      }),
    );

    expect(html).toContain('aria-label="Request language"');
    expect(html.match(/<option\b/g)).toHaveLength(2);
    expect(html).toContain(">Go</option>");
    expect(html).toContain(">Rust</option>");
    expect(html).toContain("goExample()");
    expect(html).not.toContain("rust_example()");
  });

  it("shows a wire-only request directly", () => {
    const html = renderToStaticMarkup(
      createElement(SdkCodeSample, {
        samples: {},
        curl: "curl /runs",
        title: "Request",
      }),
    );

    expect(html).toContain("curl /runs");
    expect(html).not.toContain("<select");
  });
});

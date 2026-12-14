import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeHeading, parseMarkdown } from "../src/markdown.ts";
import { estimateTokens } from "../src/tokens.ts";

describe("parseMarkdown", () => {
  it("parses frontmatter, headings and body start", () => {
    const doc = parseMarkdown("---\nname: demo\ntags: [a, b]\n---\n# Title\n\n## Steps\ntext\n");
    assert.equal(doc.hasFrontmatter, true);
    assert.deepEqual(doc.frontmatter, { name: "demo", tags: ["a", "b"] });
    assert.equal(doc.frontmatterKeyLines.get("tags"), 3);
    assert.equal(doc.bodyStartLine, 5);
    assert.deepEqual(
      doc.headings.map((h) => [h.level, h.text, h.line]),
      [
        [1, "Title", 5],
        [2, "Steps", 7],
      ],
    );
  });

  it("normalizes CRLF and a byte order mark", () => {
    const doc = parseMarkdown("\uFEFF---\r\nname: x\r\n---\r\n## A\r\n");
    assert.equal(doc.frontmatter?.name, "x");
    assert.equal(doc.headings[0]?.text, "A");
  });

  it("reports YAML errors with file line numbers", () => {
    const doc = parseMarkdown("---\nname: ok\ndescription: [unclosed\n---\nbody\n");
    assert.equal(doc.frontmatter, undefined);
    assert.ok(doc.frontmatterErrors.length > 0);
    assert.ok((doc.frontmatterErrors[0]?.line ?? 0) >= 2);
  });

  it("rejects frontmatter that is not a mapping", () => {
    const doc = parseMarkdown("---\n- a\n- b\n---\n");
    assert.match(doc.frontmatterErrors[0]?.message ?? "", /mapping/);
  });

  it("flags frontmatter that is never closed", () => {
    const doc = parseMarkdown("---\nname: x\n");
    assert.match(doc.frontmatterErrors[0]?.message ?? "", /never closed/);
  });

  it("ignores headings and prose inside code fences and inline code", () => {
    const doc = parseMarkdown("## Real\n```md\n## Fake\netc\n```\nuse `etc` here\n");
    assert.deepEqual(
      doc.headings.map((h) => h.text),
      ["Real"],
    );
    assert.equal(doc.proseLines[3], "");
    assert.doesNotMatch(doc.proseLines[5] ?? "", /etc/);
    assert.equal(doc.unclosedFenceLine, undefined);
  });

  it("detects an unclosed fence and requires a matching closing marker", () => {
    const doc = parseMarkdown("text\n````\ncode\n```\n");
    assert.equal(doc.unclosedFenceLine, 2);
  });

  it("collects disable directives and masks comments", () => {
    const doc = parseMarkdown(
      "<!-- owl-skill-lint-disable ambiguous-language, placeholder-text -->\n<!-- owl-skill-lint-disable-next-line empty-section -->\n## A\n",
    );
    assert.deepEqual([...doc.disabledRules].sort(), ["ambiguous-language", "placeholder-text"]);
    assert.deepEqual([...(doc.disabledLines.get(3) ?? [])], ["empty-section"]);
    assert.equal(doc.proseLines[0]?.trim(), "");
  });
});

describe("helpers", () => {
  it("normalizes headings", () => {
    assert.equal(normalizeHeading("  How to Use:  "), "how to use");
  });

  it("estimates tokens", () => {
    assert.equal(estimateTokens("   "), 0);
    const tokens = estimateTokens("The quick brown fox jumps over the lazy dog.");
    assert.ok(tokens >= 9 && tokens <= 13, `got ${tokens}`);
  });
});

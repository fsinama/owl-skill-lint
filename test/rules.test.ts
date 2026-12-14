import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import { lintFile, lintText } from "../src/linter.ts";
import { fixtures, ids } from "./helpers.ts";

const VALID = `---
name: demo-skill
description: Converts invoices to JSON. Use when the user uploads an invoice PDF.
---

## Instructions

Extract the invoice number, date and total.

## Examples

Invoice 42 becomes {"number": 42}.

## Output

One JSON object.
`;

describe("rules", () => {
  it("accepts a complete skill", () => {
    const result = lintText(VALID);
    assert.deepEqual(result.diagnostics, []);
    assert.equal(result.errorCount, 0);
    assert.ok(result.tokens > 0);
  });

  it("accepts the valid fixture including its relative reference", () => {
    const result = lintFile(join(fixtures, "valid/pdf-report/SKILL.md"));
    assert.deepEqual(result.diagnostics, []);
  });

  it("reports every problem in the invalid fixture", () => {
    const result = lintFile(join(fixtures, "invalid/SKILL.md"));
    assert.deepEqual(ids(result), [
      "ambiguous-language",
      "broken-reference",
      "frontmatter-description",
      "frontmatter-name-format",
      "heading-increment",
      "name-matches-directory",
      "placeholder-text",
      "recommended-sections",
      "required-sections",
      "unclosed-code-fence",
    ]);
    const ambiguous = result.diagnostics.filter((d) => d.ruleId === "ambiguous-language");
    assert.deepEqual(
      ambiguous.map((d) => [d.line, d.column]),
      [
        [10, 1],
        [10, 25],
        [10, 36],
      ],
    );
    assert.ok(result.errorCount >= 5);
  });

  it("requires frontmatter", () => {
    assert.deepEqual(ids(lintText("## Instructions\nDo it.\n## Examples\nx\n## Output\ny\n")), [
      "frontmatter-missing",
    ]);
  });

  it("requires non-empty fields", () => {
    const result = lintText(
      "---\nname: x\ndescription: ''\n---\n## Steps\nok\n## Example\na\n## Result\nb\n",
    );
    assert.deepEqual(ids(result), ["frontmatter-required"]);
    assert.equal(result.diagnostics[0]?.line, 3);
  });

  it("checks description length and wording", () => {
    const long = `---\nname: x\ndescription: ${"word ".repeat(300)}\n---\n## Steps\nok\n`;
    const d = lintText(long).diagnostics.filter((x) => x.ruleId === "frontmatter-description");
    assert.ok(d.some((x) => /maximum is 1024/.test(x.message) && x.severity === "error"));
    assert.ok(d.some((x) => /when to use/.test(x.message) && x.severity === "warn"));
    const angle = lintText(
      "---\nname: x\ndescription: Use when <tag> appears in the input text\n---\n",
    );
    assert.ok(angle.diagnostics.some((x) => /angle brackets/.test(x.message)));
  });

  it("flags empty and duplicate sections", () => {
    const text = `${VALID}\n## Notes\n\n## Examples\nmore\n`;
    const result = lintText(text);
    assert.deepEqual(ids(result), ["duplicate-heading", "empty-section"]);
  });

  it("does not treat a parent heading with subsections as empty", () => {
    const text = VALID.replace("## Instructions\n", "## Instructions\n### Step one\n");
    assert.deepEqual(ids(lintText(text)), []);
  });

  it("enforces the token budget with a soft warning threshold", () => {
    const body = "word ".repeat(400);
    const soft = lintText(`${VALID}\n${body}`, {
      config: { rules: { "token-budget": { options: { warnAt: 100, maxTokens: 100000 } } } },
    });
    assert.equal(soft.diagnostics[0]?.severity, "warn");
    const hard = lintText(`${VALID}\n${body}`, {
      config: { rules: { "token-budget": { options: { warnAt: 50, maxTokens: 100 } } } },
    });
    assert.equal(hard.diagnostics[0]?.severity, "error");
    assert.match(hard.diagnostics[0]?.message ?? "", /over the 100 token budget/);
  });

  it("honors allow lists and disable directives", () => {
    const text = `${VALID}\nKeep it brief, etc.\n`;
    assert.deepEqual(ids(lintText(text)), ["ambiguous-language"]);
    const allowed = lintText(text, {
      config: { rules: { "ambiguous-language": { options: { allow: ["etc."] } } } },
    });
    assert.deepEqual(ids(allowed), []);
    const nextLine = lintText(
      `${VALID}\n<!-- owl-skill-lint-disable-next-line ambiguous-language -->\nKeep it brief, etc.\n`,
    );
    assert.deepEqual(ids(nextLine), []);
  });

  it("can turn rules off or downgrade them", () => {
    const text = "## Notes\nTODO\n";
    const result = lintText(text, {
      config: {
        rules: {
          "frontmatter-missing": "off",
          "required-sections": "off",
          "recommended-sections": "off",
          "placeholder-text": "warn",
        },
      },
    });
    assert.deepEqual(
      result.diagnostics.map((d) => [d.ruleId, d.severity]),
      [["placeholder-text", "warn"]],
    );
  });
});

describe("profiles", () => {
  it("prompt profile does not require frontmatter or skill sections", () => {
    const result = lintText(
      "Summarize the input in three bullet points.\n\n## Output\nThree bullets.\n",
      {
        config: { profile: "prompt" },
      },
    );
    assert.deepEqual(result.diagnostics, []);
  });

  it("agent profile requires role, instructions, tools and guardrails", () => {
    const result = lintText(
      "---\nname: a\ndescription: Agent used for invoice triage tasks.\n---\n## Role\nx\n",
      {
        config: { profile: "agent" },
      },
    );
    const missing = result.diagnostics
      .filter((d) => d.ruleId === "required-sections")
      .map((d) => d.message);
    assert.equal(missing.length, 3);
    assert.ok(missing.some((m) => m.includes("'Tools'")));
    assert.ok(missing.some((m) => m.includes("'Guardrails'")));
  });
});

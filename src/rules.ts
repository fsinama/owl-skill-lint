import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { normalizeHeading, type ParsedDocument } from "./markdown.ts";
import { estimateTokens } from "./tokens.ts";
import type { ProfileName, RuleSetting } from "./types.ts";

export interface RuleContext {
  doc: ParsedDocument;
  file: string | undefined;
}

export interface Finding {
  message: string;
  line: number;
  column?: number;
  /** Lets a rule report a lower severity than configured (for example a soft budget). */
  severity?: "warn" | "error";
}

export interface Rule {
  id: string;
  description: string;
  defaultSeverity: "warn" | "error";
  defaultOptions: Record<string, unknown>;
  check(ctx: RuleContext, options: Record<string, unknown>): Finding[];
}

export interface SectionSpec {
  title: string;
  aliases?: string[];
}

function asSections(value: unknown): SectionSpec[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): SectionSpec[] => {
    if (typeof entry === "string") return [{ title: entry }];
    if (entry && typeof entry === "object" && typeof (entry as SectionSpec).title === "string") {
      return [entry as SectionSpec];
    }
    return [];
  });
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function fmLine(ctx: RuleContext, key: string): number {
  return ctx.doc.frontmatterKeyLines.get(key) ?? 1;
}

function sectionPresent(ctx: RuleContext, spec: SectionSpec): boolean {
  const wanted = [spec.title, ...(spec.aliases ?? [])].map(normalizeHeading);
  return ctx.doc.headings.some((h) => {
    const text = normalizeHeading(h.text);
    return wanted.some((w) => text === w || text.startsWith(`${w} `));
  });
}

function bodyEndLine(ctx: RuleContext): number {
  return Math.max(ctx.doc.bodyStartLine, ctx.doc.lines.length);
}

/** Vague phrases that leave an agent guessing, with a concrete alternative. */
export const AMBIGUOUS_PHRASES: ReadonlyArray<{ pattern: string; hint: string }> = [
  { pattern: "etc\\.?", hint: "list every item explicitly" },
  { pattern: "and so (?:on|forth)", hint: "list every item explicitly" },
  { pattern: "as (?:needed|necessary|appropriate|required)", hint: "state the exact condition" },
  { pattern: "if (?:necessary|needed|appropriate|possible)", hint: "state the exact condition" },
  { pattern: "when (?:appropriate|necessary|needed)", hint: "state the exact condition" },
  { pattern: "where (?:possible|appropriate)", hint: "state the exact condition" },
  { pattern: "maybe|perhaps|possibly", hint: "decide and state the rule" },
  { pattern: "might want to|may want to", hint: "use a direct instruction" },
  { pattern: "try to|attempt to", hint: "state the required action and its fallback" },
  { pattern: "should probably|probably", hint: "decide and state the rule" },
  { pattern: "and/or", hint: "say whether both, either or exactly one applies" },
  { pattern: "a few|a lot of|lots of|several|various", hint: "give a number or an explicit list" },
  { pattern: "stuff|things like|something like", hint: "name the concrete items" },
  { pattern: "reasonable|reasonably", hint: "give a measurable threshold" },
  { pattern: "properly|appropriately", hint: "describe what correct looks like" },
];

const AMBIGUITY_REGEX = new RegExp(
  `(?<![\\p{L}\\p{N}_-])(${AMBIGUOUS_PHRASES.map((p) => p.pattern).join("|")})(?![\\p{L}\\p{N}_])`,
  "giu",
);

function hintFor(match: string): string {
  for (const p of AMBIGUOUS_PHRASES) {
    if (new RegExp(`^(?:${p.pattern})$`, "iu").test(match)) return p.hint;
  }
  return "be specific";
}

const PLACEHOLDERS: RegExp[] = [
  /\b(TODO|TBD|FIXME|XXX)\b/g,
  /lorem ipsum/gi,
  /<\s*insert[^>]*>/gi,
  /\[\s*(?:placeholder|insert [^\]]*)\]/gi,
];

export const RULES: Rule[] = [
  {
    id: "frontmatter-missing",
    description: "The file must start with a YAML frontmatter block delimited by '---'.",
    defaultSeverity: "error",
    defaultOptions: {},
    check(ctx) {
      return ctx.doc.hasFrontmatter
        ? []
        : [{ message: "Missing YAML frontmatter block at the top of the file", line: 1 }];
    },
  },
  {
    id: "frontmatter-invalid",
    description: "The frontmatter must be valid YAML and a mapping of keys to values.",
    defaultSeverity: "error",
    defaultOptions: {},
    check(ctx) {
      return ctx.doc.frontmatterErrors.map((e) => ({
        message: `Invalid frontmatter: ${e.message}`,
        line: e.line,
        column: e.column,
      }));
    },
  },
  {
    id: "frontmatter-required",
    description: "Required frontmatter keys must be present and non-empty.",
    defaultSeverity: "error",
    defaultOptions: { fields: ["name", "description"] },
    check(ctx, options) {
      const fm = ctx.doc.frontmatter;
      if (!ctx.doc.hasFrontmatter || !fm) return [];
      return asStrings(options.fields)
        .filter((field) => {
          const v = fm[field];
          return (
            v === undefined ||
            v === null ||
            (typeof v === "string" && v.trim() === "") ||
            (Array.isArray(v) && v.length === 0)
          );
        })
        .map((field) => ({
          message: `Frontmatter key '${field}' is required and must not be empty`,
          line: fmLine(ctx, field),
        }));
    },
  },
  {
    id: "frontmatter-name-format",
    description: "The 'name' key must be lowercase kebab-case and short.",
    defaultSeverity: "error",
    defaultOptions: { maxLength: 64 },
    check(ctx, options) {
      const name = ctx.doc.frontmatter?.name;
      if (name === undefined || name === null) return [];
      const line = fmLine(ctx, "name");
      if (typeof name !== "string") return [{ message: "'name' must be a string", line }];
      const findings: Finding[] = [];
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
        findings.push({
          message: `'name' must be lowercase kebab-case (got '${name}')`,
          line,
        });
      }
      const max = asNumber(options.maxLength, 64);
      if (name.length > max) {
        findings.push({ message: `'name' is ${name.length} characters, maximum is ${max}`, line });
      }
      return findings;
    },
  },
  {
    id: "frontmatter-description",
    description: "The 'description' must be a routable, single-purpose summary within limits.",
    defaultSeverity: "error",
    defaultOptions: { minLength: 20, maxLength: 1024 },
    check(ctx, options) {
      const description = ctx.doc.frontmatter?.description;
      if (description === undefined || description === null) return [];
      const line = fmLine(ctx, "description");
      if (typeof description !== "string") {
        return [{ message: "'description' must be a string", line }];
      }
      const findings: Finding[] = [];
      const text = description.trim();
      const max = asNumber(options.maxLength, 1024);
      const min = asNumber(options.minLength, 20);
      if (text.length > max) {
        findings.push({
          message: `'description' is ${text.length} characters, maximum is ${max}`,
          line,
        });
      }
      if (text.length > 0 && text.length < min) {
        findings.push({
          message: `'description' is ${text.length} characters, too short to route reliably (minimum ${min})`,
          line,
          severity: "warn",
        });
      }
      if (/[<>]/.test(text)) {
        findings.push({ message: "'description' must not contain angle brackets", line });
      }
      if (text.length >= min && !/\b(use|when|for|whenever|if)\b/i.test(text)) {
        findings.push({
          message: "'description' should say when to use it (for example 'Use when ...')",
          line,
          severity: "warn",
        });
      }
      return findings;
    },
  },
  {
    id: "name-matches-directory",
    description: "A SKILL.md file's 'name' should match its parent directory name.",
    defaultSeverity: "warn",
    defaultOptions: {},
    check(ctx) {
      const name = ctx.doc.frontmatter?.name;
      if (!ctx.file || typeof name !== "string") return [];
      if (!/(^|[\\/])SKILL\.md$/i.test(ctx.file)) return [];
      const dir = dirname(resolve(ctx.file)).split(/[\\/]/).pop() ?? "";
      return dir && dir !== name
        ? [
            {
              message: `'name' is '${name}' but the directory is '${dir}'`,
              line: fmLine(ctx, "name"),
            },
          ]
        : [];
    },
  },
  {
    id: "required-sections",
    description: "Mandatory sections (matched by heading title or alias) must be present.",
    defaultSeverity: "error",
    defaultOptions: {
      sections: [
        {
          title: "Instructions",
          aliases: ["Steps", "Procedure", "Workflow", "How to use", "Usage", "Process"],
        },
      ],
    },
    check(ctx, options) {
      return asSections(options.sections)
        .filter((spec) => !sectionPresent(ctx, spec))
        .map((spec) => ({
          message: `Missing required section '${spec.title}'${
            spec.aliases?.length
              ? ` (accepted titles: ${[spec.title, ...spec.aliases].join(", ")})`
              : ""
          }`,
          line: ctx.doc.bodyStartLine,
        }));
    },
  },
  {
    id: "recommended-sections",
    description: "Recommended sections such as examples and the expected output contract.",
    defaultSeverity: "warn",
    defaultOptions: {
      sections: [
        { title: "Examples", aliases: ["Example", "Sample", "Samples"] },
        {
          title: "Output",
          aliases: ["Output format", "Response format", "Deliverable", "Deliverables", "Result"],
        },
      ],
    },
    check(ctx, options) {
      return asSections(options.sections)
        .filter((spec) => !sectionPresent(ctx, spec))
        .map((spec) => ({
          message: `Recommended section '${spec.title}' is missing`,
          line: ctx.doc.bodyStartLine,
        }));
    },
  },
  {
    id: "empty-section",
    description:
      "A heading must be followed by content before the next heading of equal or higher rank.",
    defaultSeverity: "warn",
    defaultOptions: {},
    check(ctx) {
      const { headings, lines } = ctx.doc;
      const findings: Finding[] = [];
      headings.forEach((h, i) => {
        const nextHeading = headings[i + 1];
        const end = nextHeading ? nextHeading.line - 1 : bodyEndLine(ctx);
        const hasSubsection = nextHeading !== undefined && nextHeading.level > h.level;
        const content = lines.slice(h.line, end).some((l) => l.trim() !== "");
        if (!content && !hasSubsection) {
          findings.push({ message: `Section '${h.text}' is empty`, line: h.line });
        }
      });
      return findings;
    },
  },
  {
    id: "duplicate-heading",
    description: "Headings at the same level must be unique so sections can be referenced.",
    defaultSeverity: "warn",
    defaultOptions: {},
    check(ctx) {
      const seen = new Map<string, number>();
      const findings: Finding[] = [];
      for (const h of ctx.doc.headings) {
        const key = `${h.level}:${normalizeHeading(h.text)}`;
        const first = seen.get(key);
        if (first !== undefined) {
          findings.push({
            message: `Duplicate heading '${h.text}' (first defined on line ${first})`,
            line: h.line,
          });
        } else {
          seen.set(key, h.line);
        }
      }
      return findings;
    },
  },
  {
    id: "heading-increment",
    description: "Heading levels must increase by one at a time.",
    defaultSeverity: "warn",
    defaultOptions: {},
    check(ctx) {
      const findings: Finding[] = [];
      let previous: number | undefined;
      for (const h of ctx.doc.headings) {
        if (previous !== undefined && h.level > previous + 1) {
          findings.push({
            message: `Heading level jumps from h${previous} to h${h.level}`,
            line: h.line,
          });
        }
        previous = h.level;
      }
      return findings;
    },
  },
  {
    id: "unclosed-code-fence",
    description: "Every fenced code block must be closed.",
    defaultSeverity: "error",
    defaultOptions: {},
    check(ctx) {
      const line = ctx.doc.unclosedFenceLine;
      return line === undefined ? [] : [{ message: "Code fence is never closed", line }];
    },
  },
  {
    id: "ambiguous-language",
    description: "Vague wording that forces the model to guess (etc., as needed, try to, maybe).",
    defaultSeverity: "warn",
    defaultOptions: { allow: [] },
    check(ctx, options) {
      const allow = new Set(asStrings(options.allow).map((s) => s.toLowerCase()));
      const findings: Finding[] = [];
      ctx.doc.proseLines.forEach((line, index) => {
        for (const m of line.matchAll(AMBIGUITY_REGEX)) {
          const phrase = m[0];
          if (allow.has(phrase.toLowerCase())) continue;
          findings.push({
            message: `Ambiguous wording '${phrase}': ${hintFor(phrase)}`,
            line: index + 1,
            column: (m.index ?? 0) + 1,
          });
        }
      });
      return findings;
    },
  },
  {
    id: "placeholder-text",
    description: "Leftover placeholders such as TODO, TBD, FIXME or lorem ipsum.",
    defaultSeverity: "error",
    defaultOptions: {},
    check(ctx) {
      const findings: Finding[] = [];
      ctx.doc.proseLines.forEach((line, index) => {
        for (const regex of PLACEHOLDERS) {
          for (const m of line.matchAll(regex)) {
            findings.push({
              message: `Placeholder text '${m[0]}' must be replaced with real content`,
              line: index + 1,
              column: (m.index ?? 0) + 1,
            });
          }
        }
      });
      return findings;
    },
  },
  {
    id: "token-budget",
    description: "Estimated body token count must stay within the context budget.",
    defaultSeverity: "error",
    defaultOptions: { warnAt: 4000, maxTokens: 8000 },
    check(ctx, options) {
      const tokens = estimateTokens(ctx.doc.body);
      const warnAt = asNumber(options.warnAt, 4000);
      const max = asNumber(options.maxTokens, 8000);
      if (tokens > max) {
        return [
          {
            message: `Body is about ${tokens} tokens, over the ${max} token budget; move detail into referenced files`,
            line: ctx.doc.bodyStartLine,
          },
        ];
      }
      if (tokens > warnAt) {
        return [
          {
            message: `Body is about ${tokens} tokens, above the ${warnAt} token warning threshold`,
            line: ctx.doc.bodyStartLine,
            severity: "warn",
          },
        ];
      }
      return [];
    },
  },
  {
    id: "broken-reference",
    description: "Relative Markdown links must point to files that exist.",
    defaultSeverity: "error",
    defaultOptions: {},
    check(ctx) {
      if (!ctx.file) return [];
      const base = dirname(resolve(ctx.file));
      const findings: Finding[] = [];
      const link = /\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g;
      ctx.doc.proseLines.forEach((line, index) => {
        for (const m of line.matchAll(link)) {
          const target = m[1] ?? "";
          if (
            /^[a-z][a-z0-9+.-]*:/i.test(target) ||
            target.startsWith("#") ||
            target.startsWith("/")
          ) {
            continue;
          }
          const path = decodeURIComponent(target.replace(/[#?].*$/, ""));
          if (path && !existsSync(resolve(base, path))) {
            findings.push({
              message: `Referenced file '${path}' does not exist`,
              line: index + 1,
              column: (m.index ?? 0) + 1,
            });
          }
        }
      });
      return findings;
    },
  },
];

const AGENT_SECTIONS = [
  { title: "Role", aliases: ["Identity", "Persona", "Purpose"] },
  { title: "Instructions", aliases: ["Steps", "Procedure", "Workflow", "Process"] },
  { title: "Tools", aliases: ["Allowed tools", "Tooling", "Capabilities"] },
  { title: "Guardrails", aliases: ["Constraints", "Rules", "Boundaries", "Safety"] },
];

/** Built-in profiles layered on top of each rule's defaults. */
export const PROFILES: Record<ProfileName, Record<string, RuleSetting>> = {
  skill: {},
  prompt: {
    "frontmatter-missing": "off",
    "frontmatter-required": "off",
    "name-matches-directory": "off",
    "required-sections": "off",
    "recommended-sections": {
      severity: "warn",
      options: { sections: [{ title: "Output", aliases: ["Output format", "Response format"] }] },
    },
  },
  agent: {
    "name-matches-directory": "off",
    "required-sections": { severity: "error", options: { sections: AGENT_SECTIONS } },
    "recommended-sections": {
      severity: "warn",
      options: { sections: [{ title: "Output", aliases: ["Output format", "Response format"] }] },
    },
    "token-budget": { severity: "error", options: { warnAt: 6000, maxTokens: 12000 } },
  },
};

export function getRule(id: string): Rule | undefined {
  return RULES.find((r) => r.id === id);
}

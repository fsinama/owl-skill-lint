import { parseDocument } from "yaml";

export interface Heading {
  level: number;
  text: string;
  line: number;
}

export interface FrontmatterError {
  message: string;
  line: number;
  column: number;
}

export interface ParsedDocument {
  /** All lines of the document, line endings normalized to "\n". */
  lines: string[];
  hasFrontmatter: boolean;
  /** Parsed frontmatter mapping, or undefined when absent or invalid. */
  frontmatter: Record<string, unknown> | undefined;
  frontmatterErrors: FrontmatterError[];
  /** 1-based line where each frontmatter key is declared. */
  frontmatterKeyLines: Map<string, number>;
  /** 1-based index of the first body line. */
  bodyStartLine: number;
  body: string;
  headings: Heading[];
  /**
   * Body lines with fenced code, inline code spans and HTML comments replaced
   * by spaces so prose rules never report matches inside code. The array is
   * indexed like `lines` (0-based); fenced lines become empty strings.
   */
  proseLines: string[];
  /** Opening line of a code fence that is never closed, if any. */
  unclosedFenceLine: number | undefined;
  /** Rules disabled for the whole file via HTML comment directives. */
  disabledRules: Set<string>;
  /** Rules disabled per line (1-based line number to rule ids). */
  disabledLines: Map<number, Set<string>>;
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const DISABLE_FILE = /<!--\s*owl-skill-lint-disable\s+([\w\s,-]+?)\s*-->/g;
const DISABLE_NEXT = /<!--\s*owl-skill-lint-disable-next-line\s+([\w\s,-]+?)\s*-->/;

function splitRuleList(raw: string): string[] {
  return raw
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Parses a Markdown document with optional YAML frontmatter. */
export function parseMarkdown(source: string): ParsedDocument {
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  let hasFrontmatter = false;
  let frontmatter: Record<string, unknown> | undefined;
  const frontmatterErrors: FrontmatterError[] = [];
  const frontmatterKeyLines = new Map<string, number>();
  let bodyStartIndex = 0;

  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((l, i) => i > 0 && (l.trim() === "---" || l.trim() === "..."));
    if (end === -1) {
      hasFrontmatter = true;
      frontmatterErrors.push({
        message: "Frontmatter opened with '---' is never closed",
        line: 1,
        column: 1,
      });
      bodyStartIndex = lines.length;
    } else {
      hasFrontmatter = true;
      bodyStartIndex = end + 1;
      const yamlText = lines.slice(1, end).join("\n");
      const doc = parseDocument(yamlText, { prettyErrors: false, uniqueKeys: true });
      for (const err of doc.errors) {
        const pos = err.linePos?.[0];
        frontmatterErrors.push({
          message: err.message.split("\n")[0] ?? err.message,
          line: (pos?.line ?? 1) + 1,
          column: pos?.col ?? 1,
        });
      }
      if (doc.errors.length === 0) {
        const value: unknown = doc.toJS();
        if (value === null || value === undefined) {
          frontmatter = {};
        } else if (typeof value === "object" && !Array.isArray(value)) {
          frontmatter = value as Record<string, unknown>;
        } else {
          frontmatterErrors.push({
            message: "Frontmatter must be a YAML mapping of keys to values",
            line: 2,
            column: 1,
          });
        }
      }
      for (let i = 1; i < end; i++) {
        const m = /^([A-Za-z0-9_-]+)\s*:/.exec(lines[i] ?? "");
        if (m?.[1] && !frontmatterKeyLines.has(m[1])) frontmatterKeyLines.set(m[1], i + 1);
      }
    }
  }

  const headings: Heading[] = [];
  const proseLines: string[] = lines.map(() => "");
  const disabledRules = new Set<string>();
  const disabledLines = new Map<number, Set<string>>();
  let fence: { char: string; size: number; line: number } | undefined;
  let inComment = false;

  for (let i = bodyStartIndex; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const lineNo = i + 1;

    for (const m of line.matchAll(DISABLE_FILE)) {
      for (const id of splitRuleList(m[1] ?? "")) disabledRules.add(id);
    }
    const next = DISABLE_NEXT.exec(line);
    if (next) disabledLines.set(lineNo + 1, new Set(splitRuleList(next[1] ?? "")));

    const fenceMatch = FENCE.exec(line);
    if (fence) {
      const marker = fenceMatch?.[1];
      if (
        marker &&
        marker[0] === fence.char &&
        marker.length >= fence.size &&
        line.trim() === marker
      ) {
        fence = undefined;
      }
      continue;
    }
    if (fenceMatch?.[1]) {
      fence = { char: fenceMatch[1][0] ?? "`", size: fenceMatch[1].length, line: lineNo };
      continue;
    }

    let masked = "";
    let j = 0;
    while (j < line.length) {
      if (inComment) {
        const close = line.indexOf("-->", j);
        if (close === -1) {
          masked += " ".repeat(line.length - j);
          j = line.length;
        } else {
          masked += " ".repeat(close + 3 - j);
          j = close + 3;
          inComment = false;
        }
        continue;
      }
      if (line.startsWith("<!--", j)) {
        inComment = true;
        continue;
      }
      if (line[j] === "`") {
        let ticks = 0;
        while (line[j + ticks] === "`") ticks++;
        const marker = "`".repeat(ticks);
        const close = line.indexOf(marker, j + ticks);
        if (close !== -1) {
          masked += " ".repeat(close + ticks - j);
          j = close + ticks;
          continue;
        }
      }
      masked += line[j];
      j++;
    }
    proseLines[i] = masked;

    const h = HEADING.exec(masked);
    if (h?.[1] && h[2] !== undefined) {
      headings.push({ level: h[1].length, text: h[2].trim(), line: lineNo });
    }
  }

  return {
    lines,
    hasFrontmatter,
    frontmatter,
    frontmatterErrors,
    frontmatterKeyLines,
    bodyStartLine: bodyStartIndex + 1,
    body: lines.slice(bodyStartIndex).join("\n"),
    headings,
    proseLines,
    unclosedFenceLine: fence?.line,
    disabledRules,
    disabledLines,
  };
}

/** Normalizes a heading for comparison: lowercase, no punctuation, single spaces. */
export function normalizeHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

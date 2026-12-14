import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { resolveRules } from "./config.ts";
import { parseMarkdown } from "./markdown.ts";
import { RULES } from "./rules.ts";
import { estimateTokens } from "./tokens.ts";
import type { Diagnostic, LintConfig, LintResult } from "./types.ts";

export interface LintOptions {
  /** Path of the file, used for messages and relative reference checks. */
  file?: string;
  config?: LintConfig;
}

/** Lints Markdown source text and returns sorted diagnostics. */
export function lintText(source: string, options: LintOptions = {}): LintResult {
  const doc = parseMarkdown(source);
  const rules = resolveRules(options.config);
  const diagnostics: Diagnostic[] = [];

  for (const rule of RULES) {
    const setting = rules.get(rule.id);
    if (!setting || setting.severity === "off" || doc.disabledRules.has(rule.id)) continue;
    for (const finding of rule.check({ doc, file: options.file }, setting.options)) {
      if (doc.disabledLines.get(finding.line)?.has(rule.id)) continue;
      const severity =
        setting.severity === "warn" || finding.severity === "warn" ? "warn" : "error";
      const diagnostic: Diagnostic = {
        ruleId: rule.id,
        severity,
        message: finding.message,
        line: finding.line,
        column: finding.column ?? 1,
      };
      if (options.file !== undefined) diagnostic.file = options.file;
      diagnostics.push(diagnostic);
    }
  }

  diagnostics.sort(
    (a, b) => a.line - b.line || a.column - b.column || a.ruleId.localeCompare(b.ruleId),
  );
  const result: LintResult = {
    diagnostics,
    errorCount: diagnostics.filter((d) => d.severity === "error").length,
    warningCount: diagnostics.filter((d) => d.severity === "warn").length,
    tokens: estimateTokens(doc.body),
  };
  if (options.file !== undefined) result.file = options.file;
  return result;
}

/** Lints one file from disk. */
export function lintFile(file: string, config?: LintConfig): LintResult {
  const options: LintOptions = { file };
  if (config) options.config = config;
  return lintText(readFileSync(file, "utf8"), options);
}

const MARKDOWN_EXTENSIONS = new Set([".md", ".markdown", ".mdx"]);
const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", "coverage", "vendor"]);

/**
 * Expands files and directories into the list of Markdown files to lint.
 * Directories are walked recursively, skipping dot directories and build output.
 */
export function collectFiles(paths: string[]): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      if (entry.name.startsWith(".")) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) walk(full);
      } else if (entry.isFile() && MARKDOWN_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        out.push(full);
      }
    }
  };
  for (const p of paths) {
    const stat = statSync(p);
    if (stat.isDirectory()) walk(p);
    else out.push(p);
  }
  return [...new Set(out)];
}

/** Lints every Markdown file found under the given paths. */
export function lintPaths(paths: string[], config?: LintConfig): LintResult[] {
  return collectFiles(paths).map((file) => lintFile(file, config));
}

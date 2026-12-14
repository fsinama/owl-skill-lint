import { isAbsolute, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ConfigError, loadConfig } from "./config.ts";
import { format, type OutputFormat } from "./format.ts";
import { lintPaths } from "./linter.ts";
import { RULES } from "./rules.ts";
import type { LintConfig, ProfileName } from "./types.ts";

const HELP = `Usage: owl-skill-lint [options] <file-or-directory...>

Lints AI skill and prompt Markdown files.

Options:
  -c, --config <path>       Configuration file (default: ./.owl-skill-lint.json if present)
  -p, --profile <name>      Rule profile: skill (default), prompt or agent
  -f, --format <name>       Output format: text (default), json or github
      --max-warnings <n>    Exit with code 1 when warnings exceed n
  -q, --quiet               Report errors only
      --list-rules          Print every rule with its description and exit
  -h, --help                Show this help
  -v, --version             Show the version

Exit codes: 0 no errors, 1 lint errors (or too many warnings), 2 usage or configuration error.
`;

export interface CliIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  cwd: string;
}

const defaultIO: CliIO = {
  stdout: (t) => process.stdout.write(t),
  stderr: (t) => process.stderr.write(t),
  cwd: process.cwd(),
};

/** Runs the CLI and returns the process exit code. */
export function run(argv: string[], io: CliIO = defaultIO): number {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        config: { type: "string", short: "c" },
        profile: { type: "string", short: "p" },
        format: { type: "string", short: "f", default: "text" },
        "max-warnings": { type: "string" },
        quiet: { type: "boolean", short: "q", default: false },
        "list-rules": { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
    });
  } catch (error) {
    io.stderr(`${(error as Error).message}\n\n${HELP}`);
    return 2;
  }
  const { values, positionals } = parsed;

  if (values.help) {
    io.stdout(HELP);
    return 0;
  }
  if (values.version) {
    io.stdout("0.1.0\n");
    return 0;
  }
  if (values["list-rules"]) {
    for (const rule of RULES)
      io.stdout(`${rule.id.padEnd(26)}${rule.defaultSeverity.padEnd(7)}${rule.description}\n`);
    return 0;
  }

  const outputFormat = String(values.format) as OutputFormat;
  if (!["text", "json", "github"].includes(outputFormat)) {
    io.stderr(`Unknown format '${outputFormat}' (expected text, json or github)\n`);
    return 2;
  }
  if (positionals.length === 0) {
    io.stderr(`No input files.\n\n${HELP}`);
    return 2;
  }
  let maxWarnings = Number.POSITIVE_INFINITY;
  if (values["max-warnings"] !== undefined) {
    maxWarnings = Number(values["max-warnings"]);
    if (!Number.isInteger(maxWarnings) || maxWarnings < 0) {
      io.stderr("--max-warnings must be a non-negative integer\n");
      return 2;
    }
  }

  let config: LintConfig;
  try {
    config = loadConfig(values.config as string | undefined, io.cwd);
    if (values.profile !== undefined) {
      const profile = String(values.profile);
      if (!["skill", "prompt", "agent"].includes(profile)) {
        throw new ConfigError(`Unknown profile '${profile}' (expected skill, prompt or agent)`);
      }
      config = { ...config, profile: profile as ProfileName };
    }
  } catch (error) {
    io.stderr(`${(error as Error).message}\n`);
    return 2;
  }

  let results: ReturnType<typeof lintPaths>;
  try {
    results = lintPaths(
      positionals.map((p) =>
        isAbsolute(p) ? p : relative(process.cwd(), resolve(io.cwd, p)) || ".",
      ),
      config,
    );
  } catch (error) {
    io.stderr(`${(error as Error).message}\n`);
    return 2;
  }
  if (values.quiet) {
    results = results.map((r) => {
      const diagnostics = r.diagnostics.filter((d) => d.severity === "error");
      return { ...r, diagnostics, warningCount: 0 };
    });
  }

  io.stdout(format(results, outputFormat));
  const errors = results.reduce((n, r) => n + r.errorCount, 0);
  const warnings = results.reduce((n, r) => n + r.warningCount, 0);
  return errors > 0 || warnings > maxWarnings ? 1 : 0;
}

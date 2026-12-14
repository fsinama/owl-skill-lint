/** Severity of a reported diagnostic. "off" disables a rule entirely. */
export type Severity = "off" | "warn" | "error";

/** A single finding produced by a rule. Lines and columns are 1-based. */
export interface Diagnostic {
  ruleId: string;
  severity: Exclude<Severity, "off">;
  message: string;
  line: number;
  column: number;
  file?: string;
}

/** Rule setting as written in a configuration file. */
export type RuleSetting = Severity | { severity?: Severity; options?: Record<string, unknown> };

export interface LintConfig {
  /** Base rule profile: "skill" (default), "prompt" or "agent". */
  profile?: ProfileName;
  rules?: Record<string, RuleSetting>;
}

export type ProfileName = "skill" | "prompt" | "agent";

export interface ResolvedRule {
  severity: Severity;
  options: Record<string, unknown>;
}

export interface LintResult {
  file?: string;
  diagnostics: Diagnostic[];
  errorCount: number;
  warningCount: number;
  /** Estimated token count of the document body. */
  tokens: number;
}

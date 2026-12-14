import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getRule, PROFILES, RULES } from "./rules.ts";
import type { LintConfig, ProfileName, ResolvedRule, RuleSetting, Severity } from "./types.ts";

export const CONFIG_FILENAME = ".owl-skill-lint.json";

const SEVERITIES: ReadonlySet<string> = new Set(["off", "warn", "error"]);

export class ConfigError extends Error {
  override name = "ConfigError";
}

function normalizeSetting(
  id: string,
  setting: RuleSetting,
): { severity?: Severity; options?: Record<string, unknown> } {
  if (typeof setting === "string") {
    if (!SEVERITIES.has(setting))
      throw new ConfigError(`Rule '${id}': unknown severity '${setting}'`);
    return { severity: setting };
  }
  if (setting && typeof setting === "object") {
    if (setting.severity !== undefined && !SEVERITIES.has(setting.severity)) {
      throw new ConfigError(`Rule '${id}': unknown severity '${String(setting.severity)}'`);
    }
    return setting;
  }
  throw new ConfigError(`Rule '${id}': setting must be a severity string or an object`);
}

/** Validates a raw configuration object and returns it typed. */
export function validateConfig(raw: unknown): LintConfig {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ConfigError("Configuration must be a JSON object");
  }
  const config = raw as LintConfig;
  if (config.profile !== undefined && !(config.profile in PROFILES)) {
    throw new ConfigError(
      `Unknown profile '${String(config.profile)}' (expected skill, prompt or agent)`,
    );
  }
  for (const [id, setting] of Object.entries(config.rules ?? {})) {
    if (!getRule(id)) throw new ConfigError(`Unknown rule '${id}'`);
    normalizeSetting(id, setting);
  }
  return config;
}

/** Resolves the effective severity and options of every rule. */
export function resolveRules(config: LintConfig = {}): Map<string, ResolvedRule> {
  const profile: ProfileName = config.profile ?? "skill";
  const resolved = new Map<string, ResolvedRule>();
  for (const rule of RULES) {
    let severity: Severity = rule.defaultSeverity;
    let options: Record<string, unknown> = { ...rule.defaultOptions };
    for (const layer of [PROFILES[profile][rule.id], config.rules?.[rule.id]]) {
      if (layer === undefined) continue;
      const s = normalizeSetting(rule.id, layer);
      if (s.severity) severity = s.severity;
      if (s.options) options = { ...options, ...s.options };
    }
    resolved.set(rule.id, { severity, options });
  }
  return resolved;
}

/** Loads a configuration file, or the default file in `cwd` when present. */
export function loadConfig(path: string | undefined, cwd = process.cwd()): LintConfig {
  const file = path ? resolve(cwd, path) : resolve(cwd, CONFIG_FILENAME);
  if (!existsSync(file)) {
    if (path) throw new ConfigError(`Configuration file not found: ${file}`);
    return {};
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new ConfigError(`Cannot parse ${file}: ${(error as Error).message}`);
  }
  return validateConfig(raw);
}

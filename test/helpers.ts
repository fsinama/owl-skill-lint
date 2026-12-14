import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

export function ids(result: { diagnostics: { ruleId: string }[] }): string[] {
  return [...new Set(result.diagnostics.map((d) => d.ruleId))].sort();
}

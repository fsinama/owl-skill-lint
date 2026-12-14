import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { run } from "../src/cli.ts";
import { resolveRules, validateConfig } from "../src/config.ts";
import { fixtures } from "./helpers.ts";

function capture(argv: string[], cwd = process.cwd()) {
  let stdout = "";
  let stderr = "";
  const code = run(argv, {
    stdout: (t) => {
      stdout += t;
    },
    stderr: (t) => {
      stderr += t;
    },
    cwd,
  });
  return { code, stdout, stderr };
}

describe("cli", () => {
  it("exits 0 on valid files", () => {
    const r = capture([join(fixtures, "valid")]);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /2 files checked, no problems found/);
  });

  it("exits 1 with a text report on errors", () => {
    const r = capture([join(fixtures, "invalid")]);
    assert.equal(r.code, 1);
    assert.match(r.stdout, /error\s+Code fence is never closed\s+\[unclosed-code-fence\]/);
  });

  it("prints json and github formats", () => {
    const json = JSON.parse(capture(["-f", "json", join(fixtures, "invalid")]).stdout);
    assert.ok(json.errorCount > 0);
    assert.equal(json.results.length, 1);
    const gh = capture(["--format", "github", join(fixtures, "invalid")]).stdout;
    assert.match(gh, /^::error file=.*SKILL\.md,line=\d+,col=\d+,title=/m);
  });

  it("supports quiet mode and max warnings", () => {
    const dir = mkdtempSync(join(tmpdir(), "owl-lint-"));
    const file = join(dir, "prompt.md");
    writeFileSync(file, "Do the task, etc.\n\n## Output\nText.\n");
    assert.equal(capture(["-p", "prompt", file]).code, 0);
    assert.equal(capture(["-p", "prompt", "--max-warnings", "0", file]).code, 1);
    const quiet = capture(["-p", "prompt", "-q", file]);
    assert.match(quiet.stdout, /no problems found/);
  });

  it("loads the default configuration file from the working directory", () => {
    const dir = mkdtempSync(join(tmpdir(), "owl-lint-"));
    writeFileSync(join(dir, ".owl-skill-lint.json"), JSON.stringify({ profile: "prompt" }));
    writeFileSync(join(dir, "p.md"), "Answer in one sentence.\n\n## Output\nOne sentence.\n");
    assert.equal(capture(["p.md"], dir).code, 0);
  });

  it("reports usage and configuration errors with exit code 2", () => {
    assert.equal(capture([]).code, 2);
    assert.equal(capture(["-f", "xml", "x.md"]).code, 2);
    assert.equal(capture(["--max-warnings", "-1", "x.md"]).code, 2);
    assert.equal(capture(["-p", "nope", "x.md"]).code, 2);
    assert.equal(capture(["--config", "missing.json", "x.md"]).code, 2);
    assert.equal(capture(["does-not-exist.md"]).code, 2);
  });

  it("lists rules and prints help", () => {
    assert.match(capture(["--list-rules"]).stdout, /ambiguous-language/);
    assert.match(capture(["--help"]).stdout, /Usage: owl-skill-lint/);
  });

  it("runs as an executable through the bin entry", () => {
    const bin = join(fixtures, "..", "..", "src", "bin.ts");
    const r = spawnSync(process.execPath, [bin, join(fixtures, "valid")], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /no problems found/);
  });
});

describe("config", () => {
  it("validates unknown rules, severities and profiles", () => {
    assert.throws(() => validateConfig({ rules: { nope: "warn" } }), /Unknown rule/);
    assert.throws(() => validateConfig({ rules: { "empty-section": "loud" } }), /unknown severity/);
    assert.throws(() => validateConfig({ profile: "x" }), /Unknown profile/);
    assert.throws(() => validateConfig([]), /JSON object/);
  });

  it("merges profile and user options", () => {
    const rules = resolveRules({
      profile: "agent",
      rules: { "token-budget": { options: { warnAt: 10 } } },
    });
    assert.deepEqual(rules.get("token-budget")?.options, { warnAt: 10, maxTokens: 12000 });
    assert.equal(rules.get("name-matches-directory")?.severity, "off");
  });
});

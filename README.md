<p align="center"><img src="docs/banner.svg" alt="owl-skill-lint" width="100%"></p>

# owl-skill-lint

[![CI](https://github.com/fsinama/owl-skill-lint/actions/workflows/ci.yml/badge.svg)](https://github.com/fsinama/owl-skill-lint/actions/workflows/ci.yml)

Static linter for AI skill, agent and prompt Markdown files that checks frontmatter, required sections, vague wording and token budgets before they reach a model.

## Problem

Skill and prompt files fail silently: a malformed frontmatter block stops a skill from being routed, a missing section leaves the model guessing, and "etc." or "as needed" produce inconsistent behavior. owl-skill-lint catches these defects in CI, with line-accurate diagnostics.

## Quick start

```bash
npm install -g github:fsinama/owl-skill-lint
owl-skill-lint ./skills
owl-skill-lint --format github ./skills   # annotations in GitHub Actions
```

## Example

Input, `skills/bad/SKILL.md`:

```markdown
---
name: Bad Skill
description: Does stuff
---

## Overview

Try to handle the files as needed, etc.

TODO: write the real steps. See [missing](missing.md).
```

Output:

```text
skills/bad/SKILL.md
  2:1     error   'name' must be lowercase kebab-case (got 'Bad Skill')  [frontmatter-name-format]
  2:1     warning 'name' is 'Bad Skill' but the directory is 'bad'  [name-matches-directory]
  3:1     warning 'description' is 10 characters, too short to route reliably (minimum 20)  [frontmatter-description]
  5:1     warning Recommended section 'Examples' is missing  [recommended-sections]
  5:1     warning Recommended section 'Output' is missing  [recommended-sections]
  5:1     error   Missing required section 'Instructions' (accepted titles: Instructions, Steps, Procedure, Workflow, How to use, Usage, Process)  [required-sections]
  8:1     warning Ambiguous wording 'Try to': state the required action and its fallback  [ambiguous-language]
  8:25    warning Ambiguous wording 'as needed': state the exact condition  [ambiguous-language]
  8:36    warning Ambiguous wording 'etc.': list every item explicitly  [ambiguous-language]
  10:1    error   Placeholder text 'TODO' must be replaced with real content  [placeholder-text]
  10:33   error   Referenced file 'missing.md' does not exist  [broken-reference]

1 file checked: 4 errors, 7 warnings
```

The exit code is `0` when there are no errors, `1` when there are errors (or more warnings than `--max-warnings`), and `2` for usage or configuration errors.

## Architecture and configuration

```text
src/
  markdown.ts   frontmatter (YAML), headings, code fences, prose masking, disable directives
  rules.ts      rule catalog and the skill, prompt and agent profiles
  config.ts     configuration loading, validation and rule resolution
  linter.ts     lintText, lintFile, lintPaths
  format.ts     text, json and github output
  cli.ts        argument parsing and exit codes
```

Prose rules never report matches inside fenced code, inline code or HTML comments. The only runtime dependency is [`yaml`](https://www.npmjs.com/package/yaml).

### Rules

| Rule | Default | Checks |
| --- | --- | --- |
| `frontmatter-missing` | error | File starts with a `---` YAML block |
| `frontmatter-invalid` | error | YAML parses and is a mapping |
| `frontmatter-required` | error | `name` and `description` present and non-empty (option `fields`) |
| `frontmatter-name-format` | error | `name` is kebab-case, at most 64 characters (option `maxLength`) |
| `frontmatter-description` | error | 20 to 1024 characters, no angle brackets, says when to use it |
| `name-matches-directory` | warn | `SKILL.md` name equals its directory name |
| `required-sections` | error | Mandatory headings, matched by title or alias (option `sections`) |
| `recommended-sections` | warn | Examples and Output sections (option `sections`) |
| `empty-section` | warn | Headings followed by content |
| `duplicate-heading` | warn | Unique headings per level |
| `heading-increment` | warn | No skipped heading levels |
| `unclosed-code-fence` | error | Every code fence is closed |
| `ambiguous-language` | warn | Vague wording such as "etc.", "as needed", "try to" (option `allow`) |
| `placeholder-text` | error | TODO, TBD, FIXME, lorem ipsum, `<insert ...>` |
| `token-budget` | error | Estimated body tokens (options `warnAt` 4000, `maxTokens` 8000) |
| `broken-reference` | error | Relative Markdown links point to existing files |

Profiles adjust the defaults: `skill` (default), `prompt` (no frontmatter or section requirements) and `agent` (requires Role, Instructions, Tools and Guardrails sections, larger budget).

### Configuration file

`.owl-skill-lint.json` in the working directory, or any file passed with `--config`:

```json
{
  "profile": "skill",
  "rules": {
    "ambiguous-language": { "severity": "error", "options": { "allow": ["several"] } },
    "token-budget": { "options": { "warnAt": 2000, "maxTokens": 5000 } },
    "required-sections": {
      "options": { "sections": [{ "title": "Instructions", "aliases": ["Steps"] }, "Guardrails"] }
    }
  }
}
```

Inline directives:

```markdown
<!-- owl-skill-lint-disable ambiguous-language -->
<!-- owl-skill-lint-disable-next-line placeholder-text -->
```

### Library

```ts
import { lintText } from "owl-skill-lint";

const result = lintText(markdown, { file: "SKILL.md", config: { profile: "agent" } });
console.log(result.errorCount, result.diagnostics);
```

### Development

```bash
npm install
npm run lint
npm test
```

## License

MIT, see [LICENSE](LICENSE).

# Regex Workbench

Explain an ECMAScript regular expression, inspect its captures and try a replacement inside Mardo 1.2.8+. Everything runs offline. Only explicit copy actions use the `clipboard` permission. No packages, note edits or network access are required.

```sh
mardo plugin install mardo.regex-workbench
```

From a local checkout, run `mardo plugin install ./regex-workbench` in its parent directory.

## Try a pattern

Select a pattern or `/pattern/flags` in a note and run **Regex Workbench · Try a pattern**. With no selection the workbench opens the current regex fence, the first such fence, or a built-in example.

- **Test & preview** or **Cmd+Enter** runs the current form. Bars show the position and width of each match and capture. Half-open ranges use UTF-16 offsets, so `[2, 5)` includes units 2 through 4. An unmatched optional capture is distinct from an empty capture.
- **Note lines** searches one line at a time. It skips YAML frontmatter, quoted lines and fenced examples. A leading BOM stays in the document offsets and is excluded from the first subject. Click a match to select its exact document range. Rerun after editing the note.
- **Explain** shows the expression tree. **Copy Markdown** copies an escaped, indented explanation.
- **Copy preview** uses the test text and replacement. Try `$1`, `$<project>`, `$&` or `$$`. A blank replacement deletes matches in the preview. Use `g` for all matches.

## Keep assertions in Markdown

Run **Regex Workbench · Run regex fences** to check every example in the active note.

```regex
pattern: ^(?<project>[A-Z]+)-(\d+)$
flags: i
replace: $<project> #$2
tests:
  - pass: API-120
  - pass: doc-7
  - fail: missing
  - fail: ""
```

Use raw field values for regular expression escapes. Double-quoted values use JSON escaping. `pass` means at least one match, and `fail` expects none. Use anchors to require a full-string match. The shorthand `+ text` and `- text` is also accepted.

## Limits and behavior

The parser records source spans for branches, sequences, groups, assertions, character sets, references and greedy or lazy quantifiers. It accepts `g i m s u v d y` and checks syntax with the host engine. Use either `u` or `v` for code-point matching. Even without these flags, the global loop advances a full code point after an empty match.

The static guard runs before any matching. It blocks patterns such as `(a+)+`, `(a|aa)+` and `(a(ba)*b)+`, overlapping runs, repeated empty alternatives and excessive repetition. The check is conservative and can reject safe patterns. It cannot prove a universal runtime bound. For interactive use, patterns are limited to 4,096 UTF-16 units, subjects to 2,048–32,768 depending on the AST, and notes to 96,000. A run stops at 512 matches or 4,096 overall capture slots. Incomplete replacement previews are withheld. The fence command accepts 64 blocks and 256 tests per note.

## Local verification

```sh
node test/run.mjs
node test/property.test.mjs
node test/edge-cases.test.mjs
npm run test:jsc
```

All three suites run directly with Apple `jsc -m`. The main suite benchmarks 2,000 distinct pattern/line pairs. The property suite compares 800 seeded examples with native matching and replacement, including equivalent single-unit inputs for checking astral offsets. The edge suite analyzes and explains 500 service patterns and matches all 20,000 log records in batches of 40 lines per service.

To reuse the modules, call `prepare(pattern, flags)` from `lib/evaluator.js`. Inspect `plan.ast` and `plan.guard`, then call `plan.run(text, replacement)`. Use `explain(plan.ast, 'markdown')` or `explain(plan.ast, 'html')` from `lib/explain.js`.

MIT · Copyright (c) 2026 Floof Logic LLC

## Work directly in a fence

After typing pauses inside a regex fence, a clickable status shows syntax,
guard warnings or the number of groups and tests. Matching starts on request.
A bare literal, a dedicated sample and explicit assertions also work together.

```regex
/(?<project>[A-Z]+)-(\d+)/gi
input: 🪴 dev-7
replace: $<project> #$2
expect match: DEV-7
expect no-match: unknown
```

Results show half-open UTF-16, Unicode code-point and UTF-8 byte spans.
Test offsets are local to the input. Note-line spans include the whole note
prefix, including original line endings. Click a match or capture to select it.
A split surrogate has no byte boundary and cannot be selected. Invalid fences
are reported independently so other assertions still run.

Run `node test/workflow-parity.test.mjs` for XML checks and interactive
journeys or `jsc --watchdog=5000 -m test/workflow-parity.test.mjs` for timing.

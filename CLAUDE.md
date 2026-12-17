# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Layout, workflow and test basics are in AGENTS.md (imported below); this file only adds what it lacks.

@AGENTS.md

## Commands

```bash
npm run build      # regenerate grammar regexes + GEN:* doc sections from data/ and snippets/
npm run check      # same, no writes; exits 1 on drift
npm run lint
npm test           # node --test
npm run verify     # check + lint + test
npm run package    # verify, then vsix into dist/

node --test test/grammar.test.js                          # one file
node --test --test-name-pattern="<substring>"  # one test
```

Run `npm ci` first: without `node_modules`, `npm run lint` picks up any global ESLint and fails on the flat config.

`npm run check` compares bytes, so generated files must have LF endings (`.gitattributes` enforces this). CRLF working copies make `check` report README.md and SKILL.md as out of date.

There is no automated test for `extension.js` (it needs the `vscode` module): check provider changes manually with F5 in VS Code.

## Architecture notes that span files

Full detail: `docs/architecture.md`. Data model: `docs/db/README.md`. Scope/colour tokens: `docs/frontend.md`. Known gaps: `docs/audit.md`.

- **Data flow**: `data/risingwave.json` feeds two consumers. At build time `scripts/build.js` turns it into grammar regexes and README/SKILL.md tables. At runtime `lib/keywords.js` requires it directly for hover and completion. A keyword added to the data but with no `docs` entry is highlighted and gets no hover.
- **Generated grammar patterns**: each key of `grammarRegexes` in `scripts/build.js` must pair with exactly one `"comment": "generated:<id>"` pattern in `syntaxes/risingwave.tmLanguage.json`; an unpaired one on either side throws. Adding a keyword category means adding both, plus a theme rule in `themes/risingwave-color-theme.json` for the new scope.
- **Grammar pattern order matters** (first match wins): comments, option blocks, strings, numbers, RisingWave keywords/functions/types, PostgreSQL keywords/functions, operators, identifiers. Option keys (`type`, `connector`, ...) and format values (`JSON`, `AVRO`) are RisingWave-scoped only inside `WITH ( )` or after `FORMAT`/`ENCODE`; elsewhere they fall through to PostgreSQL.
- **Scope naming**: `<category>.<sub>.<dialect>.<role>`. Orange is RisingWave, Dark+ colours are PostgreSQL.
- **Hover**: the longest compound keyword containing the cursor wins, then the single word. Compound matching is per line only. There is no fallback to a shorter compound (`ASOF LEFT JOIN` never tries `ASOF JOIN`), so every new compound keyword needs its own `docs` entry.
- **Completion** is context-free by design (full list every time). Do not "fix" this without being asked.
- **Formatter**: `lib/formatter.js` wraps the vendored `vendor/sql-formatter.min.cjs` with a RisingWave dialect. The tokenizer is context-free, so context-dependent tokens (`WITH (`, statement-level `SET`, non-query `FROM`, `STRUCT<>`) are re-typed in the dialect's `postProcess` hook; phrase lists alone will not fix those. The default `usx-data-team` style (right-aligned keywords, leading commas) is not an engine feature: sql-formatter's own tabular styles break on DDL, so `toUsxDataTeamStyle` re-lays-out the engine's standard output, which it first formats with a 1-space indent so that indentation equals nesting depth. Every formatter change must keep the token-preservation, idempotence and style round-trip tests in `test/formatter.test.js` passing: the formatter must never alter anything but whitespace, comma placement and (optionally) keyword case.
- **Connector snippets**: a connector's `snippet` in the data must be an existing prefix in `snippets/risingwave.json`, or the build fails.
- `.sql` files get the `postgres.json` and `misc.json` snippets and formatting with `postgresqlDialect` (stock PostgreSQL): no grammar, hover or completion. `.rw` is RisingWave, `.sql` is PostgreSQL, and no other DBMS is supported by design, so do not add T-SQL/MySQL handling.

## Conventions (from `.cursor/rules/`)

- Only `extension.js` imports `vscode`; logic goes in `lib/` so it stays testable.
- Docstrings on every public symbol; handle errors explicitly.
- Docs go in `docs/`, planning docs in `plans/`. Record major changes under `## [Unreleased]` in `CHANGELOG.md`.
- When architecture or behaviour changes, update `docs/` and `.cursor/rules/architecture.mdc` (it quotes counts such as "26 docs" and "35 snippets").

## Branches and CI

- Work lands on `dev`; releases are a `dev` to `main` PR. Never tag by hand: pushing to `main` tags `v<version>` and publishes the GitHub Release if that tag does not exist yet.
- CI runs `npm run package` (which runs verify) on PRs to `main` and `dev`.

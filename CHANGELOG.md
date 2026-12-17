# Changelog

All notable changes to the RisingWave SQL extension are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [SemVer](https://semver.org/).

## [Unreleased]

## [0.3.1] - 2026-12-17

### Added
- Format Document and format on save for `.rw` files (RisingWave dialect) and `.sql` files (PostgreSQL dialect), also on `Ctrl+K Ctrl+Y` (the Red Gate SQL Prompt shortcut). The extension now also activates when a `.sql` file is opened. No other database dialect is supported. Connector DDL is laid out one clause per line (`INCLUDE`, `WITH ( ... )`, `FORMAT ... ENCODE ...`, `EMIT ON WINDOW CLOSE`). The default `usx-data-team` style right-aligns clause keywords and puts commas first, after Red Gate SQL Prompt; `risingwave-sql.format.style: standard` gives one clause keyword per line with trailing commas. `risingwave-sql.format.keywordCase` (default `upper`) sets the case of keywords and data types. Built on sql-formatter 15.10.1 (vendored) with a RisingWave dialect.
- `data/risingwave.json` as the single source of truth for keywords, connectors, formats, encodings, and hover docs. `extension.js` reads it at runtime; `npm run build` regenerates the grammar regexes and the marked tables in `README.md` and `SKILL.md`; `npm run check` fails if they drift.
- Connector names are highlighted inside `connector = '...'` values; option keys (`topic`, `properties.bootstrap.server`, ...) get their own scope inside `WITH ( ... )` and `ENCODE <x> ( ... )` blocks.
- Hover range now covers the whole compound keyword (e.g. all of `CREATE MATERIALIZED VIEW`).
- Completion offers every known connector (previously a 12-item subset).
- Test suite (`npm test`): keyword/hover logic, real TextMate tokenization of the grammar, generated-file drift, and `package.json` contribution paths. ESLint config (`npm run lint`). `npm run verify` runs all three and is wired to `vscode:prepublish`.
- `.gitignore`; `.vscodeignore` now excludes tooling, notes, editor/agent config (`.cursor/`), and build artifacts from the package.
- `npm run package` writes the vsix to `dist/` (gitignored) instead of the repo root.

- Documentation set in `docs/`: architecture, data model (ERDs), extension API surface, UI and theming, user flows (Mermaid), feature checklist, and an audit of findings. `.cursor/rules/architecture.mdc` summarizes it for agents.
- Command **RisingWave SQL: Install Ctrl+K Ctrl+Y Format Keybinding**: opt-in, adds the format keybinding to your own `keybindings.json` after a confirmation. Needed in Cursor, where `Ctrl+K` alone opens Cursor's chat and outranks the keybinding the extension ships. The README also shows how to add it by hand.

### Changed
- README overhauled: what the extension does, example, how it works, repository layout, documentation index, expanded development steps. Completion row in the feature table now lists everything completion offers.
- `.vscodeignore` excludes `docs/` and `plans/` from the vsix.
- `type`, `connector`, `primary_key`, `snapshot.*` are only highlighted as RisingWave options inside option blocks, not globally.
- `JSON`, `AVRO`, `PLAIN`, ... are only highlighted as format/encoding values after `FORMAT` / `ENCODE`; bare `JSON` is a PostgreSQL type again.
- RisingWave function scope now contains only `proctime`; `LAG`, `LEAD`, `NOW`, `array_agg`, ... are PostgreSQL functions.
- README snippet/connector tables are generated from `snippets/*.json` and now list every snippet and connector.

### Fixed
- Hover now works on `ASOF LEFT JOIN` and `TEMPORAL JOIN` (new doc entries; previously the longest compound had no doc and nothing showed).
- Hover matched a compound keyword anywhere earlier on the line (e.g. hovering `my_src` in `CREATE SOURCE my_src` showed the `CREATE SOURCE` doc). Now only matches when the cursor is inside the keyword.
- Hover on `WATERMARK FOR` never showed the `WATERMARK` doc.
- Compound keywords separated by multiple spaces or tabs were not recognized by hover.

### Removed
- Committed `.vsix` artifacts (now gitignored; attach to releases instead).
- Unreferenced `file-icons/risingwave-icon-theme.json`, `file-icons/risingwave-seti-icon-theme.json`, `icons/file.svg`, `icons/folder.svg`, `icons/folder-open.svg`.

## [0.2.0] - 2026-03-24

- Hover documentation and completion provider.
- Orange `RW` file badge, custom `.rw` icon in a Seti-based icon theme.
- PostgreSQL + RisingWave grammar, snippets, and dark theme.

## [0.1.4] and earlier

- Initial grammar, snippets, icon, and theme iterations.

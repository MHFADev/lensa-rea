# Changelog

All notable changes to LensaREA are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [Semantic Versioning](https://semver.org/).

## [1.2.3] - 2026-12-25

### Fixed (anti-bypass audit: agent must only ever read the clean copy)

- Directory `reaPath` now points at `out/clean/` alone. Before, it pointed
  at the whole out folder, which also contains `quarantine/`, `summary.md`
  and reports — REA analyzing that directory could read quarantined decoys.
- Formats without a cleaner (unknown/JSON/text) scoring >= 30 are now
  gate-blocked like DEX instead of being copied raw to the agent.
- Shim: REA 7.2 has hundreds of commands; the old 17-command allowlist
  (REA 6.9 era) let new `inspect-*`/`compare-*`/`extract-*` commands read
  raw artifacts. The shim now gates every command carrying an existing
  file/dir argument (except known non-artifact commands), replaces ALL
  artifact arguments (positional, flag values, `--flag=path`), and never
  touches output-flag values (`--evidence_output`, `--output`, ...).
- `summary.md` no longer leaks the absolute quarantine path; MCP
  `lensa_scan` returns the basename plus an explicit next-step instruction
  instead of the original absolute path.
- `lensa rea` replaces the original artifact path written manually in REA
  args with the clean copy (previously only `{file}` was substituted).
- Skill: explicit warning that the REA MCP server is not shim-gated; REA
  MCP tools may only receive the clean-copy path from the summary.

## [1.2.2] - 2026-12-25

### Fixed

- Version string: the 1.2.1 npm package still reported `lensa 1.2.0`
  because `src/index.mjs` was missing from the release upload. No
  functional change from 1.2.1.

## [1.2.1] - 2026-12-24

### Fixed

- Counter BLA 3.13.0 entry flood: BLA moved its 48,000-entry ASAR flood
  to `static/media/<hex>/batch-N/catalog-..._<i>.json` paths that the
  v1.2.0 name signatures missed, leaving a 23.5 MB "clean" copy that
  still broke REA's 16 MiB header cap. Added the new exact-path
  signature plus a guarded generic sequential-entry-flood detector
  (template group >= 1,000 entries, only when BLA evidence is present
  and real code does not reference the prefix; legitimate numbered
  asset packs are kept, covered by a regression test).
  Re-tested against real bla-agents 3.13.0 `--intensity bankrupt`:
  23.7 MB / ~7.90M est. tokens -> 355,242-byte clean copy (>90% fewer
  est. tokens), ~481-token summary, REA exit 0, 6/10 facts literal and
  10/10 via execution probe, identical runtime output.
  Numbers: `benchmark/real-bla-results-3.13.0.json`.

## [1.2.0] - 2026-12-24

Trust and hardening release. No change to the core scan/clean/verify
behavior or output formats.

### Added

- Complete, honest MCP tool annotations for all three tools
  (`lensa_scan`, `lensa_clean`, `lensa_summary`): `readOnlyHint`,
  `destructiveHint`, `idempotentHint`, `openWorldHint`, plus tool titles.
  Scan/summary are read-only; clean is annotated destructive because it
  overwrites its output folder and result cache; no tool is open-world
  (no network, ever).
- Strict MCP argument validation: required non-empty string paths,
  finite positive `budget`, boolean-only `allowRaw`, unknown arguments
  rejected (`additionalProperties: false` in every input schema).
- `SECURITY.md` with the security model, supported versions, reporting
  route, and the full environment-variable surface.
- CI workflow (`.github/workflows/test.yml`) running the test suite on
  Node 22 for every push and pull request, plus Dependabot updates for
  GitHub Actions.
- M8ven Trust Index badge in the README (verified-publisher badge).

### Fixed

- The "originals are never modified" guarantee is now enforced in the
  library, not only the CLI: `cleanPath`/`cleanFile` reject an output
  folder that is the target, inside the target, resolves back into the
  target through a symlink, or would overwrite the original file.
  Previously only the CLI `clean` command checked this, so MCP/library
  callers could point `out` at the original's folder.
- ZIP entry inflation is capped at the uncompressed size declared in the
  central directory; a lying header (zip bomb) now fails closed instead
  of expanding unbounded in memory. Truncated entry data is rejected too.

### Tests

- 24/24 green (was 20): annotations locked per tool, MCP argument
  validation, MCP fail-closed gate, original-overwrite guards
  (including symlink), ZIP inflate cap.

## [1.1.0] - 2026-12-20

### Added

- MBA constant folding: pure-constant `Math.imul` expressions folded back
  to literals via a static parser (no `eval`); variable expressions are
  untouched.
- Decoy unbinding: `fn.length >= 0` and `typeof fn === "function"` guards
  on declared functions folded to constants, releasing decoys BLA had
  tied to real code. Decoys actually called by real code are still
  reported, not force-stripped.

### Changed

- Real-BLA artifact (`bla-agents@3.10.16`, bankrupt) now cleans to
  354,601 bytes (~118,201 estimated tokens, >90% saved) with identical
  runtime output. Tests 20/20.

## [1.0.0] - 2026-12-20

Initial release: fail-closed pre-token gate (scan → clean → verify) for
JS/TS bundles, source maps, Electron ASAR, WASM, ZIP/APK, SQLite,
PNG/JPEG/PDF trailers; DEX scan-only. Transparent `rea` shim, MCP stdio
server (`lensa_scan` / `lensa_clean` / `lensa_summary`), agent skill via
`lensa setup`, token budget with focus view, SHA-256 result cache.
Zero dependencies, Node ≥ 22, MIT. Published on npm with provenance.

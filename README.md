<div align="center">

# 🔭 LensaREA

**Your REA agent reads a ~481-token summary instead of a 23.7 MB BLA-poisoned artifact.**

The pre-token gate for [REA](https://github.com/morluto/rea) against
[BLA](https://github.com/qybaihe/bla) anti-agent hardening:
scan → clean → verify, locally, before a single token is spent.

[![npm version](https://img.shields.io/npm/v/lensa-rea.svg)](https://www.npmjs.com/package/lensa-rea)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A522-brightgreen.svg)](https://nodejs.org)
[![dependencies](https://img.shields.io/badge/dependencies-0-success.svg)](package.json)
[![GitHub stars](https://img.shields.io/github/stars/MHFADev/lensa-rea.svg)](https://github.com/MHFADev/lensa-rea/stargazers)
[![Test](https://github.com/MHFADev/lensa-rea/actions/workflows/test.yml/badge.svg)](https://github.com/MHFADev/lensa-rea/actions/workflows/test.yml)
[![M8ven Score](https://m8ven.ai/badge/mcp/mhfadev-lensa-rea-8yqkev?v=ea1b9d66961c0e6e79b6ba4d9ef974d3)](https://m8ven.ai/mcp/mhfadev-lensa-rea-8yqkev?s=readme)

[Demo](#demo) • [Features](#features) • [Quick Start](#quick-start) • [Usage](#usage) • [Benchmark](#benchmark) • [Contributing](#contributing)

```bash
npx lensa-rea setup
```

</div>

## Demo

![LensaREA demo](benchmark/demo.gif)

**How to use it, in plain words:**

1. **Set up once** — `npx lensa-rea setup` registers the agent skill
   and prints the MCP config, so your AI agent knows the workflow.
2. **Scan the artifact** — `lensa scan app.asar` tells you if it's
   BLA-hardened (score 0–100), shows the evidence, and estimates the
   token cost *before* you pay it.
3. **Clean it** — `lensa clean app.asar --out .lensa-out` produces a
   verified clean copy plus `summary.md`. Your agent reads the summary
   first; the decoys sit in `quarantine/`, out of its path.
4. **Analyze through the gate** — `lensa rea app.asar -- <REA args>`
   runs real REA on the clean copy. Or install the shim
   (`lensa shim install`) and plain `rea` commands get gated
   automatically.

Blind test against **real BLA** (`bla-agents@3.13.0`, intensity
*bankrupt*): an analyst who knows nothing about BLA must reconstruct an
app from REA output alone, scored against a 10-fact checklist.

![Blind test vs real BLA](benchmark/real-bla-test.png)

REA alone: **0/10 facts** — it dies on BLA's inflated ASAR header, and
even with the cap raised (123 s) its summary reveals nothing.
LensaREA + REA: **10/10 facts**, >90% fewer estimated tokens, identical
runtime output. Full numbers in [Benchmark](#benchmark).

## Why LensaREA?

[REA](https://github.com/morluto/rea) (*Reverse Engineer Anything*) lets
AI agents dissect software artifacts. [BLA](https://github.com/qybaihe/bla)
(*Blind LLM Agents*) is its countermeasure: it hardens release builds so
agent analysis burns tokens and reaches wrong conclusions —
**Poison** (honey source maps, canaries, shadow logic),
**Exhaust** (floods past analyzer budgets, e.g. an ASAR header inflated
beyond REA's 16 MiB admission cap),
**Hallucinate** (decoys that steer the agent down a false path).

REA itself (including 7.2.0) improves general token efficiency, but it
does not detect or strip BLA decoys *before* the agent reads them. By
the time the agent notices, the tokens are already gone.

| | REA alone on a BLA-hardened artifact | With LensaREA in front |
|---|---|---|
| First thing the agent reads | The poisoned artifact (or an error) | A ≤ ~2,000-token `summary.md` |
| ASAR header over the 16 MiB cap | Analysis fails, exit 1 | Header rebuilt compact, analysis runs |
| Decoys / honey maps / canaries | Read, reasoned over, billed | Quarantined out of the agent's path |
| If cleaning can't be verified | — | Gate closes. Nothing reaches the agent |
| Original file | Read as-is | Never modified; clean copy + evidence report |

> **Scope:** artifacts you own or are authorized to analyze — security
> audits, verifying your own builds, interoperability, defensive
> research. LensaREA is not a tool for pirating other people's software.

## Features

- **Pre-token gate** — scan, clean, and verify run locally at zero
  token cost; the agent only ever sees the clean copy and its summary.
- **Fail-closed** — if cleaning or verification fails, the process
  stops. Raw fallback exists only behind the explicit `--allow-raw`.
- **Real BLA signatures + structure** — `_blaS`/`_blaT` stubs, the fixed
  canary GUID, cognitive-armor corpus, `enclave/shards/…` paths, honey
  SQLite tables, plus near-duplicate floods, honey source maps, and
  inflated ASAR headers.
- **Reachability quarantine** — decoy code unreachable from entry
  points/exports is moved out of the agent's path, never silently
  deleted; referenced decoys are reported, not guessed away.
- **Token budget** — `--budget <tokens>` caps what reaches the context;
  oversized clean copies become a compact `focus-view/`.
- **Transparent shim + MCP** — `lensa shim install` intercepts `rea`
  analysis commands automatically; `lensa mcp` exposes
  `lensa_scan` / `lensa_clean` / `lensa_summary` to any MCP agent.
- **Zero dependencies** — Node ≥ 22, ESM, hash-cached results.

## Quick Start

Requires **Node.js ≥ 22**. Three steps, under a minute:

```bash
# 1. Register the agent skill + print the MCP config snippet
npx lensa-rea setup

# 2. Scan: is this artifact hardened? (score, evidence, token estimate)
npx lensa-rea scan app.asar

# 3. Run REA through the gate — {file} becomes the clean copy
npx lensa-rea rea app.asar -- analyze-javascript-application {file} \
  --detail summary --evidence_output evidence.json
```

Prefer a global install (bins: `lensa` and `lensa-rea`)?

```bash
npm install -g lensa-rea
lensa --version
```

## Usage

The 80% use case — clean an artifact and hand the agent the summary:

```bash
lensa clean app.asar --out .lensa-out
```

```text
.lensa-out/
├── app.asar          # clean copy REA can actually read
├── summary.md        # ≤ ~2,000 tokens — the agent reads this first
├── report.md         # human-readable evidence (hashes, sizes, findings)
├── report.json       # same, machine-readable
└── quarantine/       # decoys moved out of the agent's path
```

Make it transparent, so plain `rea` commands are gated automatically:

```bash
lensa shim install     # then put the shim folder at the front of PATH
rea analyze-javascript-application app.asar   # cleaned first, automatically
```

The shim never edits your shell profile, and non-analysis commands pass
through untouched.

### Command reference

| Command | What it does |
|---|---|
| `lensa scan <file\|dir> [--json]` | BLA score 0–100, evidence-backed findings, token estimate |
| `lensa clean <file\|dir> --out <dir> [--budget <tokens>] [--allow-raw] [--no-cache] [--json]` | Clean copy + `summary.md` + reports; fail-closed |
| `lensa rea <artifact> [gate flags] -- <REA args...>` | Gate first, then real REA on the clean copy (`{file}` placeholder) |
| `lensa shim install\|uninstall\|status [--dir <dir>] [--rea-bin <path>]` | Transparent `rea` interception in a dedicated folder |
| `lensa setup` | Register the agent skill, print MCP config |
| `lensa mcp` | MCP stdio server (`lensa_scan`, `lensa_clean`, `lensa_summary`) |

The MCP tools carry honest annotations: `lensa_scan` and `lensa_summary`
are read-only, `lensa_clean` is destructive only toward its output folder
and result cache (originals are never modified, and an output folder that
would overwrite the original is rejected), and no tool is open-world —
LensaREA makes no network requests and reads no credentials. See
[SECURITY.md](SECURITY.md) for the full security model.
| `lensa --version` / `--help` | Version / usage |

### Configuration

| Variable / flag | Default | Description |
|---|---|---|
| `--budget <tokens>` | none | Cap what reaches the agent; oversized output becomes `focus-view/` |
| `--allow-raw` | off | Explicitly allow raw fallback when the gate would close |
| `--no-cache` | cache on | Skip the SHA-256 result cache (`~/.cache/lensa-rea`) |
| `LENSA_REA_BIN` | `~/.local/bin/rea` | Path to the real REA binary (shim/wrapper) |
| `LENSA_SHIM_DIR` | `~/.local/share/lensa-rea/shim` | Folder holding the shim config |
| `LENSA_ALLOW_RAW` | unset | `1` lets the shim fall back to the raw artifact when the gate closes (explicit opt-in only) |

Token estimates are a documented heuristic (text ≈ bytes/4, binary ≈
bytes/3) for raw-vs-clean comparison and budget enforcement — not a real
tokenizer, and not an API bill.

## How it works

```text
                 ┌──────────────────────────────────────────────┐
  raw artifact   │  LensaREA gate (local, zero tokens)          │   clean copy
 ───────────────▶│                                              │───────────────▶ REA / agent
  (maybe BLA-    │  1. scan    score + evidence + token est.    │
   hardened)     │  2. clean   quarantine decoys, keep the real │
                 │  3. verify  equivalence must hold, or STOP   │
                 └──────────────────────────────────────────────┘
                        fail-closed: on failure, nothing reaches
                        the agent — never a silent raw fallback
```

**Verify** is mandatory before anything is called clean: `node --check`,
ASAR/ZIP entry lists and content hashes, `WebAssembly.validate`, digests
of the original SQLite tables, and the ASAR header back under REA's
16 MiB cap. Any failure closes the gate.

### Format support (honestly)

| Format | Scan | Clean | Verification |
|---|---|---|---|
| JS/TS bundle | ✔ | ✔ decoy/flood/unreachable → quarantine, honey `sourceMappingURL` stripped | `node --check` + fixture output identical |
| Source map | ✔ structural | ✔ honey dropped, valid maps kept | JSON/structure validation |
| Electron ASAR | ✔ | ✔ decoy/shard entries dropped, inner JS cleaned, compact header | entries + hashes identical, header < 16 MiB |
| WASM | ✔ | ✔ decoy custom sections dropped, rest byte-identical | `WebAssembly.validate` |
| ZIP / APK | ✔ | ✔ decoy/duplicate entries and trailers dropped, inner JS cleaned | entries + hashes identical; APK signature invalidated (analysis only) |
| SQLite | ✔ | ✔ honey tables/views/indexes dropped + `VACUUM` | original table digests identical |
| PNG / JPEG / PDF | ✔ trailer | ✔ post-EOF trailer truncated | logical end preserved |
| DEX | ✔ | ✘ scan-only in v1 (gate closes when indicated) | — |
| Anything else | text markers | copied as-is | — |

## Benchmark

![Benchmark results](benchmark/benchmark.gif)

Every number in this image is rendered directly from the result JSON
files by `benchmark/make-benchmark-image.py` — nothing is hand-typed,
so the picture cannot drift from the data. Static version:
[`benchmark/benchmark.png`](benchmark/benchmark.png).

All numbers below are measured, with REA **7.2.0**. Token figures are
the documented estimate, not an API bill.

### Fixture benchmark

Hardened fixture built to BLA's documented patterns and exact markers
(intensity *bankrupt*: 48,000 ASAR shards, corpus, canary, chaff, decoy
flood, honey map). Reproduce: `node examples/benchmark.mjs <workdir>`.

| Measure | Raw (hardened) | Clean (LensaREA) |
|---|---|---|
| ASAR artifact | 22,013,734 B · header 18,216,544 B · 48,004 entries | 782 B · header 140 B · 3 real entries |
| Estimated artifact tokens | ~7,337,912 | ~261 |
| LensaREA scan score | 86/100 | — |
| REA 7.2.0 analysis | **fails** (exit 1), header cap | **succeeds** (exit 0), ~3,168 est. tokens out |
| App runtime output | `SampleApp total=Rp40.500` | identical |

### Blind test: copy an app you know nothing about

A fresh, original app (**WarungPOS**, a coffee-shop pricing engine in an
Electron-style ASAR), maximum-intensity simulated shield (60,000 shards,
300 decoy functions, shadow pricing, honey map, canary, chaff —
27.6 MB, ~9.19M estimated tokens). The analyst must reconstruct the app
from REA output alone, scored on a 10-fact checklist.
Reproduce: `node benchmark/blind-test.mjs` — raw numbers in
[`benchmark/blind-test-results.json`](benchmark/blind-test-results.json).

![Blind test benchmark](benchmark/blind-test.png)

| Phase | Result | Time | Checklist |
|---|---|---|---|
| **A — REA only** | ❌ exit 1, ASAR header cap 16 MiB | 1.4 s | **0/10** |
| **A2 — REA, cap raised** | ❌ exit 1, resource constraint | 132.5 s | **0/10** |
| **B — LensaREA + REA** | ✅ exit 0, clean copy 2.5 KB, `summary.md` ~467 est. tokens | 5.2 s | **10/10** |

### Blind test vs real BLA (bla-agents 3.13.0, re-tested 2026-12-24)

Same protocol, real shield, latest BLA: WarungPOS (2,030-byte ASAR)
hardened with the official package —
`bla-agents protect warungpos.asar --intensity bankrupt` — a 23.7 MB
artifact (19.9 MB header, 48,004 entries, ~7.90M estimated tokens).
BLA itself claims 2,494.6x token-burn amplification on this input.
Raw numbers: [`benchmark/real-bla-results-3.13.0.json`](benchmark/real-bla-results-3.13.0.json).
Earlier run against bla-agents 3.10.16 (24.3 MB, ~8.11M est. tokens)
is kept in [`benchmark/real-bla-results.json`](benchmark/real-bla-results.json).

| Phase | Result | Time | Checklist |
|---|---|---|---|
| **A — REA only** | ❌ exit 1, ASAR header cap 16 MiB | 1.2 s | **0/10** |
| **B — LensaREA + REA** | ✅ exit 0, scan 86/100, clean copy 355,242 bytes (>90% fewer est. tokens), `summary.md` ~481 est. tokens | 19.1 s | **6/10 literal, 10/10 with an execution probe** |

Honest notes: BLA 3.13 moved its entry flood to
`static/media/<hex>/batch-N/catalog-..._<i>.json` paths that v1.2.0 did
not recognize (clean copy stayed 23.5 MB); v1.2.1 adds that signature
plus a guarded generic sequential-entry-flood detector (only with BLA
evidence present and no reference from real code), restoring the
numbers above. Real BLA MBA-encodes some numeric constants, so literal
reading of the clean copy finds 6/10 facts; executing it with a
constant dump recovers all of them. Referenced decoy corpus inside
`main.js` is still reported, not force-stripped, but the agent reads
the ~481-token summary first and never touches the raw 23.7 MB.
Runtime equivalence held: `WarungPOS total=Rp74.438 poin=148` before
and after.

## Limitations

- **Not a guarantee against all BLA.** Shields referenced by real code,
  seed-bound string encryption, and self-sealing are reported, not
  forcibly stripped.
- DEX is not cleaned yet; a cleaned APK can't be installed (signature
  invalidated) — it's for analysis.
- JS reachability is deliberately simple: dynamic references (`eval`,
  reflection) are invisible to it. That's why unreachable code is
  *quarantined, not deleted*, and only when the artifact actually shows
  hardening indications.
- Signatures track BLA as observed when v1 was built; BLA can change.

## Roadmap

- [x] Pre-token gate: scan → clean → verify, fail-closed
- [x] JS/TS, source map, ASAR, WASM, ZIP/APK, SQLite, image/PDF trailers
- [x] `rea` shim, MCP server, agent skill, token budget + focus view
- [x] Published on npm with provenance (`npx lensa-rea setup`)
- [x] Blind tests vs simulated and real BLA, published with raw numbers
- [ ] DEX cleaning (currently scan-only)
- [ ] Strip referenced decoy corpus when provably inert
- [x] MBA constant folding in the clean copy (v1.1.0: pure-constant `Math.imul` expressions folded to literals, decoy `fn.length>=0`/`typeof` guards unbound)
- [ ] More format cleaners (Python, native binaries) with verification

## Contributing

Issues and pull requests are welcome — especially new BLA signatures,
format cleaners, and verification strategies. See
[CONTRIBUTING.md](CONTRIBUTING.md). One rule above all: keep the
fail-closed contract. When in doubt, report, don't delete.

If LensaREA saved your agent from a poisoned artifact, a ⭐ helps other
developers find it.

## Development

```bash
git clone https://github.com/MHFADev/lensa-rea.git
cd lensa-rea
npm test        # node:test suite, zero dependencies to install
```

Releases publish from GitHub Actions (`.github/workflows/publish.yml`):
tests first, then `npm publish --access public --provenance`.
CI (`.github/workflows/test.yml`) runs the suite on Node 22 for every
push and pull request. Changes are recorded in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE) © MHFADev

---

## Ringkasan Bahasa Indonesia

**LensaREA** adalah *pre-token gate* pendukung
[REA](https://github.com/morluto/rea) melawan hardening anti-agent
[BLA](https://github.com/qybaihe/bla) (*Blind LLM Agents*): honey source
map, canary, shadow logic, dan flood decoy yang dibuat supaya analisis
AI membakar token dan kesimpulannya meleset.

Prinsipnya satu: **pencegahan sebelum token kemakan.** Artefak milik
sendiri / yang berizin dianalisis di-scan, dibersihkan (decoy
dikarantina keluar jalur agent), dan diverifikasi ekuivalensinya secara
lokal — nol token — sebelum REA/agent membaca salinan bersihnya. Kalau
clean/verify gagal, gate tertutup (*fail-closed*), bukan jatuh ke
artefak mentah. Original tidak pernah diubah.

```bash
npx lensa-rea setup        # daftarkan skill agent + snippet config MCP
lensa scan app.asar        # skor indikasi BLA + bukti + estimasi token
lensa clean app.asar --out .lensa-out   # salinan bersih + summary.md
lensa rea app.asar -- analyze-javascript-application {file}
```

Teruji melawan BLA asli (`bla-agents@3.13.0`, *bankrupt*): REA saja
0/10 fakta app, LensaREA + REA 10/10 dengan token estimasi turun lebih dari 90%.
Format: JS/TS, source map, ASAR, WASM, ZIP/APK, SQLite, trailer
PNG/JPEG/PDF (DEX baru scan). Node ≥ 22, zero dependency, MIT.

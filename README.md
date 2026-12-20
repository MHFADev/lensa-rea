<div align="center">

# 🔭 LensaREA

### The pre-token gate for [REA](https://github.com/morluto/rea) against [BLA](https://github.com/qybaihe/bla) anti-agent hardening

**Scan → Clean → Verify — before your agent burns a single token on a poisoned artifact.**

[![npm version](https://img.shields.io/npm/v/lensa-rea.svg)](https://www.npmjs.com/package/lensa-rea)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A522-brightgreen.svg)](https://nodejs.org)
[![dependencies](https://img.shields.io/badge/dependencies-0-success.svg)](package.json)

```bash
npx lensa-rea setup
```

</div>

---

## The problem

[REA](https://github.com/morluto/rea) (*Reverse Engineer Anything*) lets AI
agents dissect software artifacts. [BLA](https://github.com/qybaihe/bla)
(*Blind LLM Agents*) is its countermeasure: it hardens release builds so
that agent analysis **burns tokens and reaches wrong conclusions**.

BLA works in three moves:

| Move | What it does |
|---|---|
| **Poison** | Honey source maps, canaries, and shadow logic that look real but aren't |
| **Exhaust** | Floods that blow past analyzer budgets — e.g. an Electron ASAR header inflated beyond REA's 16 MiB admission cap |
| **Hallucinate** | Decoys engineered to steer the agent down a false path |

REA itself (including 7.2.0) improves general token efficiency with
summaries, paging, and limit refusals — but it does not detect or strip
BLA decoys *before* the agent reads them. By the time the agent notices,
the tokens are already gone.

## The idea

LensaREA stands **in front of** REA. One principle: **prevention before
tokens are spent.**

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

- The agent **never reads the raw artifact** until scan, clean, and
  verify have all passed.
- If cleaning or verification fails, the gate **closes** and the process
  stops. Raw fallback exists only behind the explicit `--allow-raw` flag.
- The original file is **never modified**. You get a clean copy, a
  short `summary.md` for the agent to read first, and a full evidence
  report for humans.

> **Scope:** artifacts you own or are authorized to analyze — security
> audits, verifying your own builds, interoperability work, defensive
> research. LensaREA is not a tool for pirating other people's software.

## Quick start

Requires **Node.js ≥ 22**. Zero external dependencies.

```bash
# One-time: register the agent skill + print the MCP config snippet
npx lensa-rea setup

# Or install globally (bins: lensa and lensa-rea)
npm install -g lensa-rea
lensa --version
```

### 1. Scan — is this artifact hardened?

```bash
lensa scan app.asar
```

Reports a BLA indication score (0–100), every finding with byte-offset
evidence, and a raw token estimate — so you know the cost *before*
paying it.

### 2. Clean + verify — get a copy REA can actually read

```bash
lensa clean app.asar --out .lensa-out
```

Produces the clean artifact plus `summary.md` (≤ ~2,000 tokens — the
agent reads this first), `report.json` / `report.md` with before/after
hashes and sizes, and a `quarantine/` folder holding the decoys that
were moved out of the agent's path.

Tight token budget? Cap what reaches the context:

```bash
lensa clean app.asar --out .lensa-out --budget 4000
```

If the clean copy still exceeds the budget, the agent receives a compact
`focus-view/` instead.

### 3. Run REA through the gate

```bash
lensa rea app.asar -- analyze-javascript-application {file} \
  --detail summary --evidence_output evidence.json
```

`{file}` is replaced with the clean copy's path. REA runs unmodified —
it just never sees the poison.

### Or make it transparent with the shim

```bash
lensa shim install     # then put the shim folder at the front of PATH
rea analyze-javascript-application app.asar   # cleaned automatically first
```

The shim intercepts REA analysis commands, routes the artifact through
the gate, and passes everything else through untouched. It never edits
your shell profile.

### Or plug it into your agent via MCP

```bash
lensa mcp
```

Stdio MCP server exposing `lensa_scan`, `lensa_clean`, and
`lensa_summary`. `lensa setup` prints the config snippet and registers
the bundled agent skill (`skills/lensa-rea/SKILL.md`), which teaches the
agent the gate workflow — including the rule that it must never read the
raw artifact or the quarantine folder.

## Command reference

| Command | What it does |
|---|---|
| `lensa scan <file\|dir> [--json]` | BLA score 0–100, evidence-backed findings, token estimate |
| `lensa clean <file\|dir> --out <dir> [--budget <tokens>] [--allow-raw] [--no-cache] [--json]` | Clean copy + `summary.md` + reports; fail-closed |
| `lensa rea <artifact> [gate flags] -- <REA args...>` | Gate first, then real REA on the clean copy (`{file}` placeholder) |
| `lensa shim install\|uninstall\|status [--dir <dir>] [--rea-bin <path>]` | Transparent `rea` interception in a dedicated folder |
| `lensa setup` | Register the agent skill, print MCP config |
| `lensa mcp` | MCP stdio server (`lensa_scan`, `lensa_clean`, `lensa_summary`) |
| `lensa --version` / `--help` | Version / usage |

Clean results are cached by artifact SHA-256 (`~/.cache/lensa-rea`), so
re-running the same artifact doesn't repeat the work.

## How detection and cleaning work

**Scan** combines real BLA signatures with structural analysis:

- *Signatures* — BLA-unique markers (the `_blaS`/`_blaT` stubs, the fixed
  canary GUID, cognitive-armor corpus, `bla-*/v1` schemas,
  `enclave/shards/…` paths, exact honey SQLite tables, and more) plus
  characteristic markers that only count in combination.
- *Structure* — near-duplicate function floods, honey source maps
  (custom `sourceRoot` scheme + degenerate mappings), inflated ASAR
  headers, decoy WASM custom sections, decoy ZIP/APK entries, SQLite
  trap tables, and trailers appended after EOF.

**Clean** removes or quarantines only what is provably decoy: shard/decoy
entries, flood functions, code unreachable from entry points/exports
(reachability analysis), unreferenced marker declarations, honey maps,
decoy custom sections, honey tables, and trailers. JavaScript inside
ASAR/ZIP containers is cleaned too. Decoy code that real code *references*
is **reported, not deleted** — the gate doesn't guess.

**Verify** is mandatory before anything is called clean: `node --check`,
ASAR/ZIP entry lists and content hashes, `WebAssembly.validate`, digests
of the original SQLite tables, and the ASAR header back under REA's
16 MiB cap. Any failure closes the gate.

Token estimates are a documented heuristic (text ≈ bytes/4, binary ≈
bytes/3) for raw-vs-clean comparison and budget enforcement — not a real
tokenizer, and not an API bill.

## Format support (honestly)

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

> **Methodology, honestly:** the real bla-agents tool was not run in the
> development environment, so the hardened fixture is a simulation built
> to BLA's documented patterns and exact markers (intensity *bankrupt*:
> 48,000 ASAR shards, corpus, canary, chaff, decoy flood, honey map).
> REA is the real **7.2.0**. Reproduce with
> `node examples/benchmark.mjs <workdir>`.

| Measure | Raw (hardened) | Clean (LensaREA) |
|---|---|---|
| ASAR artifact | 22,013,734 B · header 18,216,544 B · 48,004 entries | 782 B · header 140 B · 3 real entries |
| Estimated artifact tokens | ~7,337,912 | ~261 |
| LensaREA scan score | 86/100 | — |
| REA 7.2.0 `analyze-javascript-application` | **fails** (exit 1) — "ASAR header/index admission is limited to 16 MiB" | **succeeds** (exit 0), 12,671 B output (~3,168 est. tokens) |
| App runtime output | `SampleApp total=Rp40.500` | identical |

On this fixture, raw REA produces no analysis at all — it dies on the
header cap. Through the gate, REA reads the clean copy and finishes,
and the app behaves exactly as before.

### Blind test: copy an app you know nothing about

A stricter test with a fresh, original app (**WarungPOS**, a coffee-shop
pricing engine in an Electron-style ASAR) and a maximum-intensity shield
(60,000 enclave shards, 300 decoy functions, shadow pricing logic with
wrong constants, honey source map, canary, chaff — 27.6 MB artifact,
22.8 MB ASAR header, ~9.19M estimated tokens). The analyst knows nothing
about BLA and must reconstruct the app from REA output alone, scored
against a 10-fact ground-truth checklist (tax rate, promo codes, member
tiers, happy hour, points, free-shipping threshold, …).
Reproduce: `node benchmark/blind-test.mjs` — raw numbers in
[`benchmark/blind-test-results.json`](benchmark/blind-test-results.json).

![Blind test benchmark](benchmark/blind-test.png)

| Phase | Result | Time | Checklist |
|---|---|---|---|
| **A — REA only** | ❌ exit 1, ASAR header cap 16 MiB | 1.4 s | **0/10** — copy impossible |
| **A2 — REA, cap raised** (`REA_ASAR_MAX_HEADER_BYTES`, REA's own suggested workaround) | ❌ exit 1, resource constraint | 132.5 s | **0/10** — copy impossible |
| **B — LensaREA + REA** | ✅ exit 0, clean copy 2.5 KB, header 224 B, `summary.md` ~467 est. tokens | 5.2 s | **10/10** — copy complete |

Runtime equivalence held: original and cleaned app both print
`WarungPOS total=Rp74.438 poin=148`.

### Blind test vs real BLA (bla-agents 3.10.16)

Same protocol, but the shield is the **real thing**: WarungPOS
(2,028-byte ASAR) hardened with the official package —
`bla-agents protect warungpos.asar --intensity bankrupt` — producing a
24.3 MB artifact (20.0 MB header, 48,004 entries, ~8.11M estimated
tokens). BLA itself claims a 2,495× token-burn amplification on this
input. Raw numbers:
[`benchmark/real-bla-results.json`](benchmark/real-bla-results.json).

![Blind test vs real BLA](benchmark/real-bla-test.png)

| Phase | Result | Time | Checklist |
|---|---|---|---|
| **A — REA only** | ❌ exit 1, ASAR header cap 16 MiB | 1.3 s | **0/10** |
| **A2 — REA, cap raised** | exit 0, but the summary reveals none of the app's facts | 123.0 s | **0/10** |
| **B — LensaREA + REA** | ✅ exit 0, scan 86/100, clean copy 365 KB (−98% est. tokens), `summary.md` ~416 est. tokens | 47.9 s | **6/10 literal, 10/10 with an execution probe** |

Honest notes: real BLA MBA-encodes some numeric constants
(`GRATIS_ONGKIR_MIN`, promo values, happy-hour numbers), so literal
reading finds 6/10 facts; executing the clean copy with a constant dump
recovers all of them (`PAJAK_PPN 0.11`, `NGOPI20 20`, `EMAS 15`,
happy hour 14–17/25%, …). The clean copy is still 365 KB — referenced
decoy corpus inside `main.js` is reported, not force-stripped — but the
agent reads the ~416-token summary first and never touches the raw
24.3 MB artifact. Runtime equivalence held again:
`WarungPOS total=Rp74.438 poin=148` before and after.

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

## Development

```bash
git clone https://github.com/MHFADev/lensa-rea.git
cd lensa-rea
npm test        # node:test suite, zero dependencies to install
```

Releases publish from GitHub Actions (`.github/workflows/publish.yml`):
tests run first, then `npm publish --access public --provenance` using
the repo's `NPM_TOKEN` secret (granular token, read/write, bypass 2FA).
Trigger manually via *workflow_dispatch* or by pushing a `v*` tag.

Issues and pull requests are welcome — especially new BLA signatures,
format cleaners, and verification strategies. Please keep the
fail-closed contract: when in doubt, report, don't delete.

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
clean/verify gagal, gate tertutup (*fail-closed*) dan proses berhenti,
bukan jatuh ke artefak mentah. Original tidak pernah diubah.

```bash
npx lensa-rea setup        # daftarkan skill agent + snippet config MCP
lensa scan app.asar        # skor indikasi BLA + bukti + estimasi token
lensa clean app.asar --out .lensa-out   # salinan bersih + summary.md
lensa rea app.asar -- analyze-javascript-application {file}
```

Format yang dibersihkan + diverifikasi: JS/TS, source map, Electron
ASAR, WASM, ZIP/APK, SQLite, trailer PNG/JPEG/PDF (DEX baru scan saja).
Dilengkapi shim `rea`, MCP server, skill agent, budget token dengan
focus view, dan cache hash. Node ≥ 22, zero dependency, lisensi MIT.

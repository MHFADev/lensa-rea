# Security Policy

## Supported versions

Only the latest published release of `lensa-rea` receives security fixes.
Please upgrade before reporting an issue against an older version.

| Version | Supported |
|---|---|
| 1.2.x (latest) | ✅ |
| < 1.2 | ❌ |

## Reporting a vulnerability

Please do **not** open a public issue with exploit details. Instead:

1. Use GitHub's private vulnerability reporting on this repository if it is
   enabled (Security tab → "Report a vulnerability"), or
2. Open a minimal public issue that only says you have a security finding
   and asks for a private channel — no payloads, no artifact samples.

Include the LensaREA version, your Node.js version, the exact command or
MCP tool call, and a minimal artifact (or a script that generates one)
that you own or are authorized to analyze.

## Security model

LensaREA is a local pre-token gate. Its contract:

- **Fail-closed.** If scanning, cleaning, or equivalence verification
  fails, the gate closes (`reaPath: null`, CLI exit 3). The raw artifact
  is never silently handed to REA or an agent. The only raw fallback is
  the explicit `--allow-raw` flag / `allowRaw: true` MCP argument /
  `LENSA_ALLOW_RAW=1` shim environment variable — all opt-in by the user,
  and the report always states when raw fallback was used.
- **Originals are never modified.** Clean copies go to the output folder.
  An output folder that is the target, inside the target, or would
  overwrite the original file (including through a symlink) is rejected
  at the library level, not just in the CLI.
- **No network, no telemetry, no credentials.** The CLI, library, shim,
  and MCP server make no network requests, collect no telemetry, and read
  no credential stores. Everything runs locally on paths the caller
  explicitly provides. (The M8ven/npm/GitHub badges in the README are
  images rendered by GitHub; the tool itself never fetches them.)
- **Zero dependencies.** Only Node.js ≥ 22 built-ins (`node:*`) are used,
  so there is no third-party supply chain to compromise at runtime.
  Releases are published from GitHub Actions with npm provenance.
- **Quarantine, not silent deletion.** Decoy/unreachable code is moved to
  `quarantine/` for audit. Code referenced by real code is reported, not
  guessed away.
- **MCP tool annotations are honest.** `lensa_scan` and `lensa_summary`
  are read-only; `lensa_clean` writes/overwrites its output folder and
  the local result cache (`~/.cache/lensa-rea`) and is annotated
  destructive for that reason. No tool is open-world: none touches the
  network or external services.

## Environment variables

| Variable | Effect | Default |
|---|---|---|
| `LENSA_REA_BIN` | Path to the real REA binary the wrapper/shim executes | `~/.local/bin/rea`, then `rea` on `PATH` |
| `LENSA_SHIM_DIR` | Folder holding the shim config (`shim.json`) | `~/.local/share/lensa-rea/shim` |
| `LENSA_ALLOW_RAW` | `1` lets the shim fall back to the raw artifact when the gate closes | unset (gate stays closed) |
| `LENSA_SHIM_ACTIVE` | Internal anti-recursion marker set by the shim itself | unset |

Treat `LENSA_REA_BIN` and the shim folder as trusted local configuration:
whoever controls them controls which binary runs as "REA". LensaREA never
edits your shell profile; putting the shim folder at the front of `PATH`
is always your explicit choice.

## Known limitations

- Artifacts are loaded into memory whole. ZIP entry inflation is capped
  at the size declared in the central directory (a lying header fails
  closed), but a genuinely huge artifact still needs that much RAM.
  Only analyze artifacts from sources you trust to that extent.
- JS reachability is deliberately simple; dynamic references (`eval`,
  reflection, string-built names) are invisible to it. That is why
  unreachable code is quarantined rather than deleted, and only when the
  artifact shows hardening indications.
- DEX is scan-only; a cleaned APK's signature is invalidated (analysis
  copy only, never install it).
- LensaREA is for artifacts you own or are authorized to analyze —
  security audits, verifying your own builds, interoperability. It is
  not a tool for pirating other people's software.

# Contributing to LensaREA

Thanks for helping. LensaREA is a pre-token gate for REA against BLA
anti-agent hardening, and contributions that make the gate smarter or
safer are very welcome.

## Run locally

```bash
git clone https://github.com/MHFADev/lensa-rea.git
cd lensa-rea
npm test        # node:test suite — zero dependencies to install
node bin/lensa.mjs --help
```

Requires Node.js ≥ 22. There is no build step.

## The one rule: fail-closed

When in doubt, **report, don't delete**. Cleaning may only remove or
quarantine what is provably decoy, and every clean must pass
verification (equivalence with the original) before anything reaches
an agent. A change that weakens the fail-closed contract will not be
merged, however clever it is.

## Good first contributions

- New BLA signatures (with a fixture proving detection).
- A format cleaner + its verification strategy, together — never one
  without the other.
- Benchmark fixtures for other intensities or formats.
- Docs fixes, especially anywhere the README overpromises.

## Pull requests

- Keep commits small and described honestly (`feat:`, `fix:`, `docs:`).
- Add or update tests for behavior changes; `npm test` must stay green.
- Note honestly what you verified and what you didn't.
- Never commit credentials, tokens, or artifacts you don't own or
  aren't authorized to analyze.

## Issues

Bug reports with a minimal artifact (or a script that generates one),
the exact command, and the scan report are gold. Security-sensitive
findings: please open an issue without exploit details first and ask
for a private channel.

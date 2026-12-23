# CLAUDE.md

Guidance for AI coding sessions working on this repo.

## Hedera documentation (check docs, don't answer from memory)
- Before writing or changing any Hedera code (SDK, HTS, HCS, mirror node, Agent Kit, x402), check the official docs first.
  - Preferred: the `hedera-docs` MCP server — use `search_hedera` and `query_docs_filesystem_hedera`, and read the `hedera` skill resource it exposes.
  - Server URL: `https://docs.hedera.com/mcp` (HTTP, no auth). Add with `claude mcp add --transport http --scope user hedera-docs https://docs.hedera.com/mcp`.
  - Official skills: github.com/hedera-dev/hedera-skills (HTS, HCS, x402, Agent Kit plugins/hooks/policies, schedule service, hackathon submission validator). Prefer them over memory.
  - If neither is available, read https://docs.hedera.com (append `.md` to any page; `llms.txt` is the index) and npm package metadata instead, and say so.
- Do not rely on remembered class names, package names or endpoint paths. Example: the current JS SDK used by the Agent Kit is `@hiero-ledger/sdk`, not the older `@hashgraph/sdk`.
- Do the same for ENS (https://docs.ens.domains) and Bloxchain (https://docs.bloxchain.app): verify against docs before relying on a feature; if a doc is unclear, flag it instead of guessing.

## Project rules
- Never commit secrets. `.env` is gitignored; `.env.example` (Stellar) and `docs/hedera/hedera.env.example` document every variable.
- Do not write dates, day numbers or hackathon-timeline references into committed files.
- Commit small and often. Run tests (`npm test`) before committing.
- Everything coming from the meter simulator must be labelled "simulated" in UI and docs.
- Keep prompts, planning notes and research in `docs/`. Log AI-assisted parts in the README "AI usage" section.
- `SPEC.md` is the source of truth for architecture and the task checklist; update it when the design changes.

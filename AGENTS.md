# AGENTS.md — `ui-gate`

- Read `docs/SPEC.md` before changing code.
- Keep zero runtime dependencies beyond `playwright`.
- Use ESM `.js` extensions on all relative TypeScript imports (`moduleResolution: NodeNext`).
- Run `npm run typecheck`, `npm run build`, and `npm test` before reporting done.
- Keep all code, fixtures, tests, and docs 100% generic (no personal paths, private repos, or machine-specific references).

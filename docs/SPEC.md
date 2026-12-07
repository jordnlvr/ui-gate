# ui-gate — Architecture & Worker Contract

`ui-gate` is a zero-config headless visual & dark-mode QA gate CLI built for AI coding agents and frontend engineers.

## Core Design Rules

1. **Zero bloated dependencies:** Only `playwright` at runtime; use Node 22+ built-ins (`node:util`, `node:http`, `node:fs`, `node:path`, `node:test`, `node:assert/strict`).
2. **Real browser truth, zero mocks:** Integration tests launch real headless Chromium against local HTTP fixture pages (`test/fixtures/good.html` and `test/fixtures/broken.html`).
3. **Cross-platform (Linux + macOS + Windows):** Never assume POSIX-only paths or shell commands.
4. **Shared types contract:** All modules import types from `./types.js` (ESM `.js` extensions required by `moduleResolution: NodeNext`).
5. **Strict security & hygiene:** Escape all user/page text in HTML reports (XSS-safe), reject non-`http:`/`https:` URLs in CLI, clean up browser and temp dirs in `finally` blocks, and never leak machine-local paths into reports.

## Module Ownership

- `src/types.ts` — Shared immutable contract (already on `main`).
- `src/color.ts` — Pure RGBA parsing, alpha compositing, relative luminance, and WCAG 2.1 contrast calculation.
- `src/audit.ts` — Browser-injected DOM checks (dark-mode leak detection, effective-background WCAG contrast, horizontal overflow, broken images, mobile tap targets) + finding aggregation.
- `src/browser.ts` — Playwright launch, 4-view matrix runner (`desktop`/`mobile` × `light`/`dark`), theme activation (`emulateMedia` + `darkClass` + `darkAttr`), console/page/network capture, and optional static `--serve <dir>` HTTP server.
- `src/report-md.ts` — Token-lean Markdown verdict formatter (`formatMarkdownReport(report: GateReport): string`) optimized for AI coding agents (< 800 tokens typical).
- `src/report-html.ts` — Zero-CDN standalone interactive HTML report generator (`formatHtmlReport(report: GateReport, options?: { embedImages?: boolean }): string`) with Light/Dark viewer toggle, 4-view switcher, severity filter, and XSS-safe escaping.
- `src/cli.ts` — Executable CLI (`#!/usr/bin/env node`), `parseArgs`, `--serve`, `--themes`, `--viewports`, `--out`, `--json`, `--fail-on-warn`, `--dark-class`, `--dark-attr`, `--wait-ms`, exit codes (`0` PASS, `1` FAIL, `2` usage/target error).
- `src/index.ts` — Public library exports (`runGate`, `formatMarkdownReport`, `formatHtmlReport`, color utilities, types).

# ui-gate

[![CI](https://github.com/jordnlvr/ui-gate/actions/workflows/ci.yml/badge.svg)](https://github.com/jordnlvr/ui-gate/actions/workflows/ci.yml)
[![License MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-339933.svg)](https://nodejs.org/)

AI coding agents can ship white inputs in dark mode, unreadable text, and layouts that scroll sideways on phones when they only check one browser view. Run `npx ui-gate@0.1.0 http://localhost:3000` to audit desktop and mobile in light and dark mode. Each finding identifies the affected view and includes a fix hint when available.

![ui-gate interactive HTML report](https://raw.githubusercontent.com/jordnlvr/ui-gate/v0.1.0/assets/report-dark.png)

This README documents version 0.1.0. Run `npx ui-gate` for the current release.

## Quickstart

Requires Node.js 22+. Uses Playwright Chromium when installed, or automatically falls back to system Chrome or Edge locally.

```sh
npx ui-gate@0.1.0 http://localhost:3000
```

To install Playwright's bundled Chromium explicitly (recommended in Linux CI):

```sh
npx playwright install chromium
```

To audit a static build, let ui-gate start a temporary server.

```sh
npx ui-gate@0.1.0 --serve ./dist
```

### CI

Install Chromium and its Linux dependencies, then run the gate against your build. Publish `./ui-gate-report` as a CI artifact even if the gate fails, so the findings and screenshots are available for diagnosis.

```sh
npm ci
npm run build
npx playwright install chromium --with-deps
npx ui-gate@0.1.0 --serve ./dist --out ./ui-gate-report --fail-on-warn
```

Exit codes are `0` for PASS, `1` for FAIL, and `2` for a usage or target error.

### TypeScript API

```sh
npm install ui-gate
```

```ts
import { writeFile } from "node:fs/promises";
import {
  DEFAULT_VIEWPORTS,
  formatHtmlReport,
  formatMarkdownReport,
  runGate,
} from "ui-gate";

const outDir = "./ui-gate-report";
const report = await runGate({
  url: "http://localhost:3000",
  outDir,
  themes: ["light", "dark"],
  viewports: [DEFAULT_VIEWPORTS.desktop, DEFAULT_VIEWPORTS.mobile],
  timeoutMs: 30_000,
  waitMs: 0,
  failOnWarn: false,
  darkClass: "dark",
  darkAttr: "data-theme",
  minTapTargetPx: 44,
  maxFindingsPerRule: 20,
  fullPage: false,
});

// runGate() automatically writes report.json, report.md, report.html, and PNGs to outDir.
console.log(formatMarkdownReport(report));
process.exitCode = report.summary.status === "PASS" ? 0 : 1;
```

## Checks

1. **`dark-mode-leak`** flags unexpectedly light surfaces in dark mode.
2. **`contrast-wcag`** checks text contrast against its effective background.
3. **`horizontal-overflow`** catches page content wider than the viewport.
4. **`broken-image`** reports images that failed to load.
5. **`tap-target-size`** flags undersized touch targets on mobile.
6. **Console, page, and network errors** surface browser failures as `console-error`, `page-error`, and `network-error`.

## CLI flags

- `--serve <dir>` serves and audits a static build directory in place of a URL.
- `--themes <list>` selects themes, for example `--themes light,dark`.
- `--viewports <list>` selects viewport presets, for example `--viewports desktop,mobile`.
- `--out <dir>` chooses the report and screenshot directory.
- `--json` emits the report as JSON on stdout.
- `--fail-on-warn` makes warnings fail the gate.
- `--dark-class <class>` applies a class in dark views, for example `--dark-class dark`.
- `--dark-attr <name>` sets an attribute on `<html>` to `"light"` or `"dark"`, for example `--dark-attr data-theme`.
- `--wait-ms <ms>` gives the page time to settle before auditing.

## Outputs

- `report.md` gives agents and terminal readers the verdict, selectors, metrics, and fixes.
- `report.json` contains the structured results for automation.
- `report.html` opens in a browser with screenshot, view, and severity filters and a light/dark viewer toggle.
- The default matrix produces four PNG screenshots, one for each desktop/mobile and light/dark combination. Keep the report and images together when sharing relative screenshots, or use `embedImages: true` through the TypeScript API to make a single offline file.

## Agent Skill

Copy the [`skills/ui-gate` skill](skills/ui-gate/SKILL.md) into the skill directory used by Claude Code, Codex, Gemini, or Cloudroom. It tells the agent when to run the gate, how to use the Markdown report and screenshots, and when to re-run it.

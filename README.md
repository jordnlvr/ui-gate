# ui-gate

> Your app looks great in your browser. Then someone switches to dark mode on a phone and every `<input>` is glowing white, secondary text disappears, and the page scrolls sideways.

`ui-gate` runs headless Chromium across **Desktop + Mobile × Light + Dark** in one command and fails the build if any view leaks bright surfaces in dark mode, breaks WCAG contrast, overflows the viewport, drops an image, shrinks mobile tap targets, or throws console/network errors.

```sh
npx ui-gate http://localhost:3000
```

### What a real failure looks like

Run it against a broken page and you get a compact Markdown verdict (built so coding agents can read it in one turn without blowing context) plus an offline interactive HTML viewer:

```text
# ui-gate — FAIL
Target: http://127.0.0.1:52808/ · 0/4 views passed · 36 errors · 0 warnings · 3.8s

Errors:
- [dark-mode-leak] (desktop-dark) input#filter — Light surface on a dark page (#ffffff on #101820)
  Fix: Set a dark-theme background on this control or overlay.
- [contrast-wcag] (desktop-dark) p.muted — Text contrast is 1.94:1. Minimum is 4.5:1 (#7a7f88 on #5c6066)
- [horizontal-overflow] (mobile-dark) div.wide-table — Element extends 210px beyond the viewport.
- [tap-target-size] (mobile-dark) button.close-x — Tap target is smaller than 24px (18x18).
```

![ui-gate offline HTML report in dark mode](./assets/report-dark.png)

*The generated `report.html` works completely offline (zero CDN requests, strict CSP, embedded screenshots, and its own Light/Dark toggle — and passes `ui-gate --fail-on-warn` with 0 errors and 0 warnings).*

<details>
<summary>See the same report in Light mode</summary>

![ui-gate offline HTML report in light mode](./assets/report-light.png)

</details>

---

### Why I built this

Most browser test tools expect you to hand-write selectors and assertions for every screen. Static accessibility linters catch missing `alt` attributes, not an unstyled `<select>` glowing `#ffffff` on a `#101820` dark canvas or a Tailwind `oklch()` color blending into a translucent card.

`ui-gate` computes real rendered pixels and composited backgrounds across the DOM:
- Resolves `oklch()`, `lab()`, `color-mix()`, and nested alpha transparency down to the actual page canvas before checking WCAG 2.1 contrast (`4.5:1` body text, `3.0:1` large text).
- Checks visible form controls, comboboxes, popovers, and dialogs for dark-mode white leaks (`luminance > 0.72` on dark pages `< 0.22`).
- Checks horizontal overflow, broken images (`naturalWidth === 0`), mobile touch targets (`< 24px` error, `< 40px` warn, skipping inline prose links), and console/page/4xx–5xx errors.
- Automatically falls back to your installed Chrome or Edge locally if Playwright's bundled Chromium isn't downloaded yet.

---

### Usage

Audit a live dev server or let `ui-gate` spin up a temporary loopback server for a static build:

```sh
npx ui-gate http://localhost:3000
npx ui-gate --serve ./dist --out ./ui-gate-report
npx ui-gate --serve ./dist --fail-on-warn --json
```

The CLI exits `0` on a pass, `1` when findings fail the gate, and `2` when it can't run the audit.

#### Flags

- `--serve <dir>` — serve a static folder on `127.0.0.1` for the audit
- `--config <path>` — audit named routes and states from a JSON file
- `--out <dir>` — output directory for `report.md`, `report.json`, `report.html`, and PNGs (default `./ui-gate-out`)
- `--themes light,dark` / `--viewports desktop,mobile` — subset the 4-view matrix
- `--dark-class <name>` / `--dark-attr <name>` — root class/attribute hooks (defaults `dark` and `data-theme`)
- `--wait-ms <n>` / `--timeout-ms <n>` — settle & navigation timeouts
- `--min-tap-px <n>` — mobile tap-target warning threshold (default `40`)
- `--full-page` — capture full scrollable height instead of viewport fold
- `--fail-on-warn` / `--json` — strict CI mode or machine-readable stdout

#### Catch the bug after the click

The page can be spotless until somebody opens the menu. Put the closed and open states in `ui-gate.json` and let the gate grab both.

```json
{
  "routes": [
    { "name": "account", "path": "/account/" },
    {
      "name": "menu-open",
      "path": "/account/",
      "steps": [
        { "action": "click", "selector": "#account-menu-button" },
        { "action": "waitFor", "selector": "#account-menu", "timeoutMs": 1500 }
      ]
    }
  ]
}
```

```sh
npx ui-gate http://localhost:3000 --config ui-gate.json
npx ui-gate --serve ./dist --config ui-gate.json
```

Each route starts fresh in each view. Relative paths resolve against the base URL. Omit `path` to reuse the base page. Use absolute HTTP(S) `url` entries to run with `--config` alone. Route names form the filename prefix, as in `menu-open--desktop-dark.png`, and must produce distinct IDs.

Steps run in order with Playwright locators. Use `click`, `focus`, and `waitFor` (wait until visible). Each step defaults to five seconds or the navigation timeout if it is shorter. Set `timeoutMs` from 1 to 30,000 to override it. If a step can't complete in any selected view, the invocation exits `2` and names the view and step.

#### Make an exception you can find later

Stuck with a vendor menu you can't patch today? Add a `policy` block next to `routes`.

```json
{
  "policy": {
    "failOnWarn": true,
    "ignore": [
      {
        "rule": "dark-mode-leak",
        "route": "menu-open",
        "view": "desktop-dark",
        "selector": "#account-menu",
        "reason": "Vendor theme patch is pending. Desktop waiver approved for this menu."
      }
    ]
  }
}
```

Every exception needs a reason and either an `id` or both `route` and `view`. All fields you give must match exactly. For one finding, copy its `findingId` into `id`. Use `root` as the route for a single-page run. Here, `mobile-dark` still fails. The reports keep suppressed findings and their reasons and list exceptions that matched nothing. The CLI flag `--fail-on-warn` can also enable strict mode.

#### Run it on GitHub Actions

After checkout and your site's build, add this step to the same job.

```yaml
- uses: jordnlvr/ui-gate@v0.2.1
  with:
    serve-dir: ./dist
    config: ui-gate.json
    fail-on-warn: "true"
```

Use `url` for a running site. Leave out `config` for a single-page audit. The action sets up Node 22 by default, writes a short job summary, and exposes `exit-code` and `artifact-name` for later steps. Set `upload-artifact: "false"` to upload only when active errors or warnings are reported. The default `"true"` uploads every completed report with its HTML, Markdown, JSON, and screenshots.

#### Programmatic API

```ts
import { runGate } from "ui-gate";

const report = await runGate({
  url: "http://localhost:3000",
  outDir: "./ui-gate-report",
  failOnWarn: true,
});

if (report.summary.status !== "PASS") process.exit(1);
```

Using it with Claude Code, Codex, Gemini, or Cloudroom? Drop [`skills/ui-gate/SKILL.md`](./skills/ui-gate/SKILL.md) into your skills folder so agents verify their own UI changes before reporting done.

---

### Reporting issues

Use the [issue chooser](https://github.com/jordnlvr/ui-gate/issues/new/choose) to report a bug or request a feature. For security vulnerabilities, see the [security policy](./SECURITY.md).

---

[![CI](https://github.com/jordnlvr/ui-gate/actions/workflows/ci.yml/badge.svg)](https://github.com/jordnlvr/ui-gate/actions/workflows/ci.yml) · MIT License · Node 22+

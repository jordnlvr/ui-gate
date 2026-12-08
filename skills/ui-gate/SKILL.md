---
name: ui-gate
description: Audit a running web page or static build for dark-mode leaks, contrast, overflow, broken images, small tap targets, and browser errors. Use after changing frontend layout, themes, controls, or assets, and before calling the UI ready.
---

# Run ui-gate

Use Node.js 22+ with Playwright Chromium installed. If Chromium is missing, run `npx playwright install chromium` (`--with-deps` on Linux CI if system libraries are missing).

Start the project's dev server and audit the affected route. For a static build, let ui-gate serve the output directory.

```sh
npx ui-gate http://localhost:3000 --out ./ui-gate-report
npx ui-gate --serve ./dist --out ./ui-gate-report
```

By default, the gate checks desktop and mobile in light and dark mode. If dark mode needs a class or attribute, pass the app's actual hook with `--dark-class dark` or `--dark-attr data-theme`. Use `--wait-ms` if the page needs time to settle.

To check a menu, dialog, or other state that starts hidden, describe it in `ui-gate.json` and pass `--config ui-gate.json` alongside the URL or `--serve`. For example:

```json
{
  "routes": [
    { "name": "menu-open", "path": "/account/", "steps": [
      { "action": "click", "selector": "#menu-trigger" },
      { "action": "waitFor", "selector": "#account-menu", "timeoutMs": 1500 }
    ]}
  ]
}
```

Each view starts fresh. Steps accept `click`, `focus`, and `waitFor` (visible). A failed step exits `2` and names the view and step. Use `url` instead of `path` for a route with its own absolute URL.

1. Read `ui-gate-report/report.md` first. Use the finding ID, rule, route, view, selector, and metrics to locate the issue. Expand the row in `report.html` and use **Show screenshot** to jump to the capture and highlight the element when it appears there.
2. Fix errors first, then address warnings. Change the source behind the finding and keep the affected view in the final audit. If every warning must be resolved, use `--fail-on-warn`.
3. Re-run the same command after each fix and continue until the full affected view matrix reports `PASS`. Exit code `0` means pass, `1` means findings failed the gate, and `2` means the invocation or target needs fixing. Report the final verdict and any remaining warnings.

For an approved exception, add a `policy.ignore` entry with a non-empty `reason` and either copy the reported `findingId` into `id` or supply both `route` and `view`. Add `rule` and `selector` to narrow a route-and-view exception. Check that sibling views are still gated and read **Suppressed by policy** when reviewing a pass. Use `policy.failOnWarn: true` to enable strict mode in the config.

In GitHub Actions, use `jordnlvr/ui-gate@v0.2.0` after the site build. Supply `serve-dir` or `url` and pass `config` for route states.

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

By default, the gate checks desktop and mobile in light and dark mode. If dark mode needs a class or attribute, pass the app's actual hook with `--dark-class dark` or `--dark-attr data-theme=dark`. Use `--wait-ms` if the page needs time to settle.

1. Read `ui-gate-report/report.md` first. Use the rule, view, selector, and metrics to locate each issue. Open the screenshot for that view to see it in context. Use `report.html` to browse the captures and findings together.
2. Fix errors first, then address warnings. Change the source behind the finding and keep the affected view in the final audit. If every warning must be resolved, use `--fail-on-warn`.
3. Re-run the same command after each fix and continue until the full affected view matrix reports `PASS`. Exit code `0` means pass, `1` means findings failed the gate, and `2` means the invocation or target needs fixing. Report the final verdict and any remaining warnings.

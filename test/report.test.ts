import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { formatHtmlReport } from "../dist/report-html.js";
import { formatMarkdownReport } from "../dist/report-md.js";
import { DEFAULT_VIEWPORTS } from "../dist/types.js";
import type { Finding, GateReport, ViewResult } from "../src/types.js";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a728AAAAASUVORK5CYII=";

function makeReport(failing = false): GateReport {
  const views: ViewResult[] = Object.values(DEFAULT_VIEWPORTS).flatMap((viewport) =>
    (["light", "dark"] as const).map((theme) => ({
      id: `${viewport.name}-${theme}`,
      viewId: `${viewport.name}-${theme}`,
      routeName: "root",
      viewport,
      theme,
      screenshotPath: "",
      screenshotRelPath: `${viewport.name}-${theme}.png`,
      pageBackgroundHex: theme === "dark" ? "#101010" : "#ffffff",
      pageLuminance: theme === "dark" ? 0.005 : 1,
      durationMs: 200,
      findings: [],
      errorCount: 0,
      warnCount: 0,
    })),
  );
  const summary: GateReport["summary"] = {
    status: failing ? "FAIL" : "PASS",
    viewsChecked: views.length,
    viewsPassed: views.length,
    errorCount: 0,
    warnCount: 0,
    byRule: {},
  };
  if (failing) {
    const samples: Array<[number, Omit<Finding, "theme" | "viewport" | "viewId" | "findingId" | "routeName">]> = [
      [0, { rule: "broken-image", severity: "warn", selector: "img.logo", message: "Image failed to load" }],
      [1, { rule: "dark-mode-leak", severity: "error", selector: "#search", message: "Light input in dark mode", metrics: { elementBgHex: "#ffffff" }, hint: "Use the dark surface token." }],
      [1, { rule: "contrast-wcag", severity: "error", selector: ".muted", message: "Text contrast is too low", metrics: { ratio: 2.1, requiredRatio: 4.5, fgHex: "#666666", bgHex: "#101010" }, snippet: "<span>Text</span>", hint: "Use a lighter foreground." }],
      [2, { rule: "horizontal-overflow", severity: "error", selector: ".toolbar", message: "Page overflows horizontally", metrics: { overflowPx: 24 } }],
      [2, { rule: "tap-target-size", severity: "warn", selector: "button.icon", message: "Tap area is too small", metrics: { width: 20, height: 20 } }],
      [3, { rule: "console-error", severity: "error", message: "Could not load configuration" }],
    ];
    for (const [index, sample] of samples) {
      const view = views[index];
      view.findings.push({
        ...sample, theme: view.theme, viewport: view.viewport.name, viewId: view.id, routeName: view.routeName,
        findingId: `${sample.rule}:root:${view.id}:01234567`,
      });
      summary.byRule[sample.rule] = (summary.byRule[sample.rule] ?? 0) + 1;
      if (sample.severity === "error") {
        view.errorCount++;
        summary.errorCount++;
      } else {
        view.warnCount++;
        summary.warnCount++;
      }
    }
    summary.viewsPassed = views.filter((view) => view.errorCount === 0).length;
  }
  return {
    schemaVersion: 1,
    tool: "ui-gate",
    version: "0.2.0",
    targetUrl: "http://localhost:3000",
    timestamp: "2026-01-01T10:00:00.000Z",
    totalDurationMs: 850,
    summary,
    views,
    suppressedFindings: [],
  };
}

test("Markdown summarizes a clean four-view pass without empty sections", () => {
  const markdown = formatMarkdownReport(makeReport());
  assert.match(markdown, /^# ui-gate — PASS\n/);
  assert.match(markdown, /http:\/\/localhost:3000.*4\/4 views passed.*0 errors.*0 warnings.*850 ms/);
  assert.equal(markdown.match(/^- `(?:desktop|mobile)-(?:light|dark)` \*\*PASS\*\*/gm)?.length, 4);
  assert.match(markdown, /bg `#101010` · `mobile-dark.png`/);
  assert.match(markdown, /All views passed with 0 errors and 0 warnings\./);
  assert.doesNotMatch(markdown, /^## /m);
  assert.ok(markdown.trimEnd().split("\n").length <= 10);
});

test("Markdown groups all six checks by severity and shows selectors, measurements and fixes", () => {
  const markdown = formatMarkdownReport(makeReport(true));
  assert.match(markdown, /^# ui-gate — FAIL\n/);
  assert.match(markdown, /1\/4 views passed.*4 errors.*2 warnings/);
  const errors = markdown.slice(markdown.indexOf("## Errors"), markdown.indexOf("## Warnings"));
  const warnings = markdown.slice(markdown.indexOf("## Warnings"));
  for (const rule of ["dark-mode-leak", "contrast-wcag", "horizontal-overflow", "console-error"]) {
    assert.ok(errors.includes(`[${rule}]`), rule);
  }
  for (const rule of ["broken-image", "tap-target-size"]) {
    assert.ok(warnings.includes(`[${rule}]`), rule);
  }
  assert.match(errors, /\[contrast-wcag\] \(desktop-dark\) `\.muted` — Text contrast is too low/);
  assert.match(errors, /2\.1:1 < 4\.5:1 · fgHex=#666666 · bgHex=#101010/);
  assert.match(errors, /overflowPx=24 px/);
  assert.match(errors, /Fix: Use a lighter foreground\./);
  assert.match(markdown, /- `desktop-light` \*\*PASS\*\* · 0 errors · 1 warnings/);
});

test("Markdown preserves backticks in a single safe code span and flattens finding text", () => {
  const report = makeReport(true);
  report.views[0].findings[0].selector = '[data-value="`"]\n> span';
  report.views[3].findings[0].snippet = "`chunk`\n## Injected";
  report.views[3].findings[0].message += "\n<script>hello</script>";
  const markdown = formatMarkdownReport(report);
  assert.ok(markdown.includes('``[data-value="`"] > span``'));
  assert.ok(markdown.includes("`` `chunk` ## Injected ``"));
  assert.match(markdown, /configuration &lt;script&gt;hello&lt;\/script&gt;/);
  assert.doesNotMatch(markdown, /^## Injected/m);
});

test("Markdown marks warning-only views as failed when warnings fail the gate", () => {
  const report = makeReport(true);
  report.summary.viewsPassed = 0;
  assert.match(formatMarkdownReport(report), /- `desktop-light` \*\*FAIL\*\* · 0 errors · 1 warnings/);
});

test("HTML shows the offline viewer, four captures and a passing verdict", () => {
  const html = formatHtmlReport(makeReport());
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /data-theme="dark"/);
  assert.match(html, /class="pill pass">PASS/);
  assert.match(html, /id="theme-toggle">Light mode/);
  assert.match(html, /Views Passed<\/dt><dd>4 \/ 4/);
  assert.match(html, /Rules Triggered<\/dt><dd>0/);
  assert.match(html, /No findings\./);
  assert.match(html, /2026-01-01T10:00:00.000Z/);
  assert.match(html, /850 ms/);
  for (const view of ["Desktop · Light", "Desktop · Dark", "Mobile · Light", "Mobile · Dark"]) {
    assert.ok(html.includes(`>${view}</button>`), view);
  }
  assert.equal(html.match(/<img src="(?:desktop|mobile)-(?:light|dark)\.png"/g)?.length, 4);
  assert.doesNotMatch(html, /<(?:style|script)\b[^>]*\b(?:href|src)\s*=/i);
  assert.doesNotMatch(html, /<link\b[^>]*\bhref\s*=\s*["'](?!data:)/i);
  assert.doesNotMatch(html, /@import|url\(\s*["']?https?:/i);
});

test("HTML shows errors, warnings, selectors, measurements and swatches for a failure", () => {
  const report = makeReport(true);
  report.views[1].captureBounds = { x: 0, y: 200, width: 1000, height: 500 };
  report.views[1].findings[0].box = { x: 50, y: 250, width: 100, height: 100 };
  report.views[1].findings[1].box = { x: 50, y: 750, width: 100, height: 100 };
  const html = formatHtmlReport(report);
  assert.match(html, /class="pill fail">FAIL/);
  assert.match(html, /Rules Triggered<\/dt><dd>6/);
  assert.equal(html.match(/data-severity="error"/g)?.length, 4);
  assert.equal(html.match(/data-severity="warn"/g)?.length, 2);
  assert.match(html, /<code class="selector">\.muted<\/code>/);
  assert.match(html, /<details class="finding"/);
  assert.match(html, /contrast-wcag:root:desktop-dark:01234567/);
  assert.match(html, /<dt>Contrast ratio<\/dt><dd><code>2\.10:1<\/code>/);
  assert.match(html, /data-show-capture="1" data-box="5\.000,10\.000,10\.000,20\.000">Show screenshot/);
  assert.match(html, /data-show-capture="1" data-outside-capture="true">Show screenshot/);
  assert.match(html, /<dt>overflowPx<\/dt><dd><code>24<\/code>/);
  assert.match(html, /<strong>Fix<\/strong> Use a lighter foreground\./);
  for (const color of ["#666666", "#101010", "#ffffff"]) {
    assert.ok(html.includes(`style="--swatch:${color}"`), color);
  }
  assert.match(html, /<option value="warn">Warnings<\/option>/);
  assert.match(html, /data-filter-view="all" aria-pressed="true">All views/);
});

test("HTML escapes report text and attributes and excludes absolute screenshot URLs", () => {
  const report = makeReport(true);
  const script = "<script>alert(1)</script>";
  const attribute = `"><img onerror='alert(2)' src=x>&`;
  const escapedScript = "&lt;script&gt;alert(1)&lt;/script&gt;";
  const escapedAttribute = "&quot;&gt;&lt;img onerror=&#39;alert(2)&#39; src=x&gt;&amp;";
  report.targetUrl = script;
  report.timestamp = attribute;
  report.views[0].pageBackgroundHex = script;
  report.views[0].screenshotRelPath = `screenshots/${attribute}.png`;
  report.views[1].screenshotRelPath = "https://example.test/remote.png";
  report.views[2].screenshotRelPath = "\\\\example.test\\remote.png";
  report.views[3].screenshotRelPath = "javascript:alert(3)";
  const finding = report.views[0].findings[0];
  Object.assign(finding, {
    viewId: attribute,
    selector: script,
    message: attribute,
    snippet: `${script}${attribute}`,
    hint: attribute,
    metrics: { [attribute]: script, fgHex: attribute },
  });
  const html = formatHtmlReport(report);
  assert.ok(html.includes(`<code>${escapedScript}</code>`));
  assert.ok(html.includes(`<time>${escapedAttribute}</time>`));
  assert.ok(html.includes(`<code class="selector">${escapedScript}</code>`));
  assert.ok(html.includes(`<span class="finding-message">${escapedAttribute}</span>`));
  assert.ok(html.includes(`<pre><code>${escapedScript}${escapedAttribute}</code></pre>`));
  assert.ok(html.includes(`<strong>Fix</strong> ${escapedAttribute}`));
  assert.ok(html.includes(`<dt>${escapedAttribute}</dt><dd><code>${escapedScript}</code>`));
  assert.ok(html.includes(`<dt>Foreground</dt><dd><code>${escapedAttribute}</code>`));
  assert.ok(html.includes(`src="screenshots/${escapedAttribute}.png"`));
  assert.doesNotMatch(html, /example\.test|javascript:|alert\(3\)/);
  assert.ok(!html.includes(script) && !html.includes(attribute));
  assert.equal(html.match(/<script>/g)?.length, 1);
  assert.equal(html.match(/<img /g)?.length, 1);
});

test("HTML and Markdown show suppressed IDs and escaped policy reasons", () => {
  const report = makeReport();
  report.suppressedFindings.push({
    findingId: "dark-mode-leak:menu-open:desktop-dark:12345678",
    routeName: "Menu <Open>", viewId: "menu-open--desktop-dark", viewport: "desktop", theme: "dark",
    severity: "error", rule: "dark-mode-leak", selector: "#account-menu", message: "Light surface on a dark page.",
    reason: "Vendor fix <pending> & tracked.",
  });
  const html = formatHtmlReport(report);
  assert.match(html, /<details class="suppressed"><summary>Suppressed by policy \(1\)/);
  assert.match(html, /Menu &lt;Open&gt;/);
  assert.match(html, /Vendor fix &lt;pending&gt; &amp; tracked\./);
  assert.match(formatMarkdownReport(report), /## Suppressed by policy[\s\S]*12345678[\s\S]*Vendor fix &lt;pending&gt; &amp; tracked\./);
});

test("HTML embeds a readable PNG and falls back to relative paths for missing files", () => {
  const directory = mkdtempSync(join(tmpdir(), "ui-gate-report-test-"));
  try {
    const report = makeReport();
    report.views[0].screenshotPath = join(directory, "available.png");
    report.views[1].screenshotPath = join(directory, "missing.png");
    writeFileSync(report.views[0].screenshotPath, Buffer.from(png, "base64"));

    const embedded = formatHtmlReport(report, { embedImages: true });
    assert.ok(embedded.includes(`src="data:image/png;base64,${png}"`));
    assert.match(embedded, /src="desktop-dark\.png"/);
    assert.ok(!embedded.includes(directory));
    assert.match(formatHtmlReport(report, { embedImages: false }), /src="desktop-light\.png"/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

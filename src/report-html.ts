import { readFileSync } from "node:fs";
import type { Finding, GateReport, ViewResult } from "./types.js";

export interface HtmlReportOptions {
  embedImages?: boolean;
}

function escapeHtml(value: string | number | boolean): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function screenshotSource(view: ViewResult, embedImages: boolean | undefined): string {
  if (embedImages && view.screenshotPath) {
    try {
      return `data:image/png;base64,${readFileSync(view.screenshotPath).toString("base64")}`;
    } catch {
      // The report may have been moved or the screenshot may no longer be readable.
    }
  }

  const relative = view.screenshotRelPath.trim().replace(/\\/g, "/");
  // A URL scheme or leading slash can point outside the report's local assets.
  return /^[\u0000-\u0020]*\/|^[^/]*:|[\u0000-\u001f]/.test(relative) ? "" : relative;
}

function viewLabel(view: ViewResult): string {
  const size = view.viewport.name === "desktop" ? "Desktop" : "Mobile";
  const theme = view.theme === "light" ? "Light" : "Dark";
  return `${size} · ${theme}`;
}

function renderMetrics(metrics: NonNullable<Finding["metrics"]>): string {
  const colors: Record<string, string> = {
    fgHex: "Foreground",
    bgHex: "Background",
    elementBgHex: "Element background",
  };
  return Object.entries(metrics).map(([name, value]) => {
    const isColor = Object.hasOwn(colors, name);
    const swatch = isColor && typeof value === "string" && /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)
      ? `<span class="swatch" style="--swatch:${escapeHtml(value)}" aria-hidden="true"></span>`
      : "";
    return `<div><dt>${escapeHtml(isColor ? colors[name] : name)}</dt><dd>${swatch}<code>${escapeHtml(value)}</code></dd></div>`;
  }).join("");
}

function renderFinding(finding: Finding, viewIndex: number): string {
  const severity = finding.severity === "error" ? "error" : "warn";
  const metrics = finding.metrics ? renderMetrics(finding.metrics) : "";
  return `<article class="finding" data-view="${viewIndex}" data-severity="${severity}">
  <div class="finding-meta">
    <span class="pill ${severity}">${severity === "error" ? "Error" : "Warning"}</span>
    <span class="rule">${escapeHtml(finding.rule)}</span>
    <span class="view-id">${escapeHtml(finding.viewId)}</span>
  </div>
  ${finding.selector ? `<code class="selector">${escapeHtml(finding.selector)}</code>` : ""}
  <p>${escapeHtml(finding.message)}</p>
  ${metrics ? `<dl class="metrics">${metrics}</dl>` : ""}
  ${finding.hint ? `<p class="hint"><strong>Fix</strong> ${escapeHtml(finding.hint)}</p>` : ""}
  ${finding.snippet ? `<details><summary>Snippet</summary><pre><code>${escapeHtml(finding.snippet)}</code></pre></details>` : ""}
</article>`;
}

function renderScreenshot(view: ViewResult, index: number, options?: HtmlReportOptions): string {
  const source = screenshotSource(view, options?.embedImages);
  const label = viewLabel(view);
  return `<figure class="capture" data-view="${index}" data-size="${view.viewport.name === "mobile" ? "mobile" : "desktop"}">
  <figcaption>
    <strong>${label}</strong>
    <span>${escapeHtml(view.viewport.width)} × ${escapeHtml(view.viewport.height)} · bg <code>${escapeHtml(view.pageBackgroundHex)}</code></span>
  </figcaption>
  <div class="capture-image" role="region" aria-label="${label} screenshot">
    ${source ? `<img src="${escapeHtml(source)}" alt="${label} screenshot" decoding="async">` : ""}
    <p class="image-empty"${source ? " hidden" : ""}>Screenshot unavailable.</p>
  </div>
</figure>`;
}

export function formatHtmlReport(report: GateReport, options?: HtmlReportOptions): string {
  const { summary, views } = report;
  const verdict = summary.status === "PASS" ? "pass" : "fail";
  const filters = views.map((view, index) =>
    `<button type="button" data-filter-view="${index}" aria-pressed="false">${viewLabel(view)}</button>`,
  ).join("");
  const screenshots = views.map((view, index) => renderScreenshot(view, index, options)).join("");
  const findings = views.flatMap((view, index) => view.findings.map((finding) => ({ finding, index })));
  const cards = ["error", "warn"].flatMap((severity) => findings
    .filter(({ finding }) => finding.severity === severity)
    .map(({ finding, index }) => renderFinding(finding, index)),
  ).join("");
  const ruleCount = Object.values(summary.byRule).filter((count) => count > 0).length;

  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="color-scheme" content="dark light">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' rx='3' fill='%23111215'/%3E%3Cpath d='M3.5 8.5l3 3 6-6.5' fill='none' stroke='%238aebbe' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E">
<title>ui-gate — ${escapeHtml(summary.status)}</title>
<style>
:root {
  color-scheme: dark;
  --canvas: #111215; --surface: #1a1b20; --inset: #141519; --hover: #25272e;
  --line: #363842; --text: #f0f1f3; --muted: #afb3be; --selected: #343742;
  --focus: #a7baff; --pass: #8aebbe; --pass-bg: #19392d;
  --error: #ffaec0; --error-bg: #492733; --warn: #f8d48a; --warn-bg: #45351f;
}
:root[data-theme="light"] {
  color-scheme: light;
  --canvas: #f3f4f6; --surface: #fff; --inset: #ebedf1; --hover: #eef0f4;
  --line: #d3d6df; --text: #191b23; --muted: #535968; --selected: #e0e4ee;
  --focus: #3156af; --pass: #086244; --pass-bg: #d8f4e7;
  --error: #942040; --error-bg: #fce4ec; --warn: #744700; --warn-bg: #fceecf;
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; background: var(--canvas); color: var(--text); font: 15px/1.5 system-ui, sans-serif; }
button, select { font: inherit; color: var(--text); }
button { cursor: pointer; }
button, select {
  min-height: 40px; min-width: 40px; border: 1px solid var(--line); border-radius: 7px;
  padding: 6px 12px; background: var(--surface);
}
button:hover, select:hover { background: var(--hover); }
button[aria-pressed="true"] { background: var(--selected); border-color: var(--muted); }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 3px; }
code, .rule, .view-id { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
code, pre, .target, .finding, .capture { overflow-wrap: anywhere; min-width: 0; }
.topbar { background: var(--surface); border-bottom: 1px solid var(--line); }
.topbar > div, main { width: min(1320px, calc(100% - 48px)); margin-inline: auto; }
.topbar > div { min-height: 62px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.brand { font: 700 17px ui-monospace, SFMono-Regular, Consolas, monospace; }
main { padding-block: 34px 52px; }
h1, h2, p, dl, figure { margin: 0; }
h1 { font-size: clamp(26px, 4vw, 42px); line-height: 1.12; letter-spacing: -.04em; }
h2 { font-size: 19px; letter-spacing: -.02em; }
.headline, .run-meta, .finding-meta { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.run-meta { color: var(--muted); margin-top: 10px; font-size: 13px; }
.target { margin-top: 10px; font-size: 14px; }
.pill { display: inline-flex; width: fit-content; border-radius: 999px; padding: 3px 9px; font-size: 12px; font-weight: 700; }
.pass { background: var(--pass-bg); color: var(--pass); }
.fail, .error { background: var(--error-bg); color: var(--error); }
.warn { background: var(--warn-bg); color: var(--warn); }
.kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin-block: 22px 26px; }
.kpis, .panel, .finding, .capture { border: 1px solid var(--line); border-radius: 12px; background: var(--surface); }
.kpis > div { padding: 12px 16px; }
.kpis > div + div { border-inline-start: 1px solid var(--line); }
.kpis dt, .capture figcaption span, .view-id, .metrics dt, summary { color: var(--muted); font-size: 12px; }
.kpis dd { margin: 2px 0 0; font-size: 24px; font-weight: 650; font-variant-numeric: tabular-nums; }
.filters { display: flex; flex-wrap: wrap; gap: 12px 20px; justify-content: space-between; align-items: center; margin-bottom: 14px; }
.view-filters { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; }
.severity-filter { display: flex; gap: 8px; align-items: center; font-size: 13px; }
.columns { display: grid; grid-template-columns: minmax(0, 1.14fr) minmax(0, 1fr); align-items: start; gap: 14px; }
.panel { padding: 16px; min-width: 0; }
.panel h2 { margin-bottom: 12px; }
.gallery, .findings { display: grid; gap: 10px; }
.gallery[data-mode="all"] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.capture { overflow: hidden; background: var(--inset); }
.capture figcaption { display: grid; gap: 2px; padding: 8px 10px; background: var(--surface); font-size: 13px; }
.capture-image { overflow: auto; }
.capture-image:focus-visible { outline-offset: -2px; }
.gallery:not([data-mode="all"]) .capture-image { max-height: min(60vh, 680px); }
.capture img { display: block; width: 100%; height: auto; margin-inline: auto; border-top: 1px solid var(--line); }
.capture[data-size="mobile"] img { max-width: 390px; }
.gallery[data-mode="all"] img { height: 190px; object-fit: contain; object-position: center top; }
.image-empty, .empty { color: var(--muted); padding: 12px; background: var(--inset); }
.empty { border-radius: 8px; }
.finding { padding: 12px; }
.finding-meta { gap: 6px 8px; }
.finding .rule { font-size: 12px; font-weight: 650; }
.finding .selector { display: block; width: fit-content; max-width: 100%; padding: 3px 7px; background: var(--inset); border-radius: 5px; font-size: 13px; }
.finding > * + * { margin-top: 8px; }
.metrics { display: flex; flex-wrap: wrap; gap: 6px; }
.metrics > div { padding: 3px 8px; border: 1px solid var(--line); border-radius: 6px; min-width: 0; }
.metrics dd { margin: 0; display: flex; align-items: center; gap: 6px; font-size: 12px; }
.swatch { width: 13px; height: 13px; flex: none; border: 1px solid var(--muted); border-radius: 3px; background: var(--swatch); }
.hint { color: var(--muted); font-size: 13px; }
.hint strong { color: var(--text); margin-inline-end: 4px; }
summary { cursor: pointer; width: fit-content; }
pre { white-space: pre-wrap; margin: 5px 0 0; padding: 8px; background: var(--inset); border-radius: 6px; }
@media (max-width: 780px) {
  .columns { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 480px) {
  .topbar > div, main { width: calc(100% - 24px); }
  main { padding-top: 22px; }
  .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .kpis > div:nth-child(n+3) { border-top: 1px solid var(--line); }
  .kpis > div:nth-child(3) { border-inline-start: 0; }
  .gallery[data-mode="all"] img { height: 128px; }
  .gallery:not([data-mode="all"]) .capture-image { max-height: 34vh; }
}
</style>
</head>
<body>
<header class="topbar"><div><span class="brand">ui-gate</span><button type="button" id="theme-toggle">Light mode</button></div></header>
<main>
  <div class="headline"><h1>Audit report</h1><span class="pill ${verdict}">${escapeHtml(summary.status)}</span></div>
  <p class="target"><code>${escapeHtml(report.targetUrl)}</code></p>
  <div class="run-meta"><time>${escapeHtml(report.timestamp)}</time><span>·</span><span>${escapeHtml(report.totalDurationMs)} ms</span></div>
  <dl class="kpis">
    <div><dt>Views Passed</dt><dd>${escapeHtml(summary.viewsPassed)} / ${escapeHtml(summary.viewsChecked)}</dd></div>
    <div><dt>Errors</dt><dd>${escapeHtml(summary.errorCount)}</dd></div>
    <div><dt>Warnings</dt><dd>${escapeHtml(summary.warnCount)}</dd></div>
    <div><dt>Rules Triggered</dt><dd>${ruleCount}</dd></div>
  </dl>
  <div class="filters">
    <div class="view-filters" role="group" aria-label="Filter by view">
      <button type="button" data-filter-view="all" aria-pressed="true">All views</button>${filters}
    </div>
    <label class="severity-filter">Severity
      <select id="severity"><option value="all">All</option><option value="error">Errors</option><option value="warn">Warnings</option></select>
    </label>
  </div>
  <div class="columns">
    <section class="panel" aria-labelledby="gallery-heading">
      <h2 id="gallery-heading">Screenshots</h2>
      <div class="gallery" data-mode="all">${screenshots || '<p class="empty">No views checked.</p>'}</div>
    </section>
    <section class="panel" aria-labelledby="findings-heading">
      <h2 id="findings-heading">Findings</h2>
      <div class="findings">${cards}<p id="empty-findings" class="empty" role="status"${cards ? " hidden" : ""}>${cards ? "No findings match these filters." : "No findings."}</p></div>
    </section>
  </div>
</main>
<script>
  const root = document.documentElement;
  const themeToggle = document.getElementById("theme-toggle");
  themeToggle.addEventListener("click", () => {
    const light = root.dataset.theme === "dark";
    root.dataset.theme = light ? "light" : "dark";
    themeToggle.textContent = light ? "Dark mode" : "Light mode";
  });

  const viewButtons = document.querySelectorAll("[data-filter-view]");
  const gallery = document.querySelector(".gallery");
  const captures = gallery.querySelectorAll(".capture");
  const findings = document.querySelectorAll(".finding");
  const severityFilter = document.getElementById("severity");
  const empty = document.getElementById("empty-findings");
  let view = "all";

  function applyFilters() {
    gallery.dataset.mode = view;
    for (const capture of captures) {
      capture.hidden = view !== "all" && capture.dataset.view !== view;
      const frame = capture.querySelector(".capture-image");
      frame.tabIndex = view === "all" ? -1 : 0;
    }
    const severity = severityFilter.value;
    let visible = 0;
    for (const finding of findings) {
      finding.hidden = (view !== "all" && finding.dataset.view !== view)
        || (severity !== "all" && finding.dataset.severity !== severity);
      if (!finding.hidden) visible++;
    }
    empty.hidden = visible > 0;
  }

  for (const button of viewButtons) {
    button.addEventListener("click", () => {
      view = button.dataset.filterView;
      for (const tab of viewButtons) {
        tab.setAttribute("aria-pressed", String(tab === button));
      }
      applyFilters();
    });
  }
  severityFilter.addEventListener("change", applyFilters);

  for (const image of gallery.querySelectorAll("img")) {
    const showFallback = () => {
      image.hidden = true;
      image.nextElementSibling.hidden = false;
    };
    image.addEventListener("error", showFallback);
    if (image.complete && !image.naturalWidth) showFallback();
  }
</script>
</body>
</html>
`;
}

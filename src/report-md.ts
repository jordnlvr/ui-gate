import type { Finding, GateReport, Severity } from "./types.js";

function singleLine(value: string): string {
  return value.replace(/[\u0000-\u0020\u007f-\u009f\u2028\u2029]+/g, " ").trim();
}

function prose(value: string): string {
  return singleLine(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]~]/g, "\\$&");
}

function code(value: string): string {
  const clean = singleLine(value);
  const runs = clean.match(/`+/g) ?? [];
  const fence = "`".repeat(1 + runs.reduce((longest, run) => Math.max(longest, run.length), 0));
  const padding = clean.startsWith("`") || clean.endsWith("`") ? " " : "";
  return fence + padding + clean + padding + fence;
}

function formatMetrics(metrics: NonNullable<Finding["metrics"]>): string {
  const { ratio, contrastRatio, requiredRatio, minRatio, threshold, ...other } = metrics;
  const actual = ratio ?? contrastRatio;
  const required = requiredRatio ?? minRatio ?? threshold;
  const entries = Object.entries(
    typeof actual === "number" && typeof required === "number"
      ? other
      : metrics,
  ).map(([name, value]) => {
    const unit = typeof value === "number" && name.endsWith("Px") ? " px" : "";
    return `${prose(name)}=${prose(String(value))}${unit}`;
  });
  if (typeof actual === "number" && typeof required === "number") {
    const relation = actual < required ? "<" : actual === required ? "=" : ">";
    entries.unshift(`${actual.toFixed(2).replace(/0$/, "")}:1 ${relation} ${required}:1`);
  }
  return entries.join(" · ");
}

export function formatMarkdownReport(report: GateReport): string {
  const { summary, views, suppressedFindings = [], unmatchedIgnores = [] } = report;
  const findings = views.flatMap((view) => view.findings);
  const warningsFail = views.filter((view) => view.errorCount === 0).length > summary.viewsPassed;
  const lines = [
    `# ui-gate — ${prose(summary.status)}`,
    "",
    `${code(report.targetUrl)} · ${summary.viewsPassed}/${summary.viewsChecked} views passed · ${summary.errorCount} errors · ${summary.warnCount} warnings · ${report.totalDurationMs} ms`,
    "",
  ];

  for (const view of views) {
    const status = view.errorCount > 0 || (warningsFail && view.warnCount > 0) ? "FAIL" : "PASS";
    const screenshot = view.screenshotRelPath ? ` · ${code(view.screenshotRelPath)}` : "";
    lines.push(`- ${code(view.id)} **${status}** · ${view.errorCount} errors · ${view.warnCount} warnings · bg ${code(view.pageBackgroundHex)}${screenshot}`);
  }

  if (summary.status === "PASS" && findings.length === 0) {
    lines.push("", "All views passed with 0 errors and 0 warnings.");
  }

  const groups = [["Errors", "error"], ["Warnings", "warn"]] as const satisfies readonly [string, Severity][];
  for (const [heading, severity] of groups) {
    const group = findings.filter((finding) => finding.severity === severity);
    if (group.length === 0) continue;
    lines.push("", `## ${heading}`, "");
    for (const finding of group) {
      const selector = finding.selector ? ` ${code(finding.selector)}` : "";
      const metrics = finding.metrics ? formatMetrics(finding.metrics) : "";
      const snippet = finding.snippet && !finding.selector ? code(finding.snippet) : "";
      lines.push(`- [${prose(finding.rule)}] (${prose(finding.viewId)})${selector} — ${prose(finding.message)}`);
      const details = [finding.findingId && code(finding.findingId), metrics, snippet,
        finding.hint && `Fix: ${prose(finding.hint)}`].filter(Boolean);
      if (details.length > 0) lines.push(`  · ${details.join(" · ")}`);
    }
  }

  if (suppressedFindings.length) {
    lines.push("", "## Suppressed by policy", "");
    for (const finding of suppressedFindings) {
      const selector = finding.selector ? ` ${code(finding.selector)}` : "";
      lines.push(`- ${code(finding.findingId)} (${prose(finding.routeName)} · ${prose(finding.viewId)})${selector} — ${prose(finding.message)}`);
      lines.push(`  · Reason: ${prose(finding.reason)}`);
    }
  }

  if (unmatchedIgnores.length) {
    lines.push("", "## Unmatched policy exceptions", "");
    for (const { reason, ...scope } of unmatchedIgnores) {
      const match = Object.entries(scope).map(([field, value]) => code(`${field}=${value}`)).join(" · ");
      lines.push(`- ${match} — ${prose(reason)}`);
    }
  }

  return lines.join("\n") + "\n";
}

import type { GateReport } from "./types.js";

export interface HtmlReportOptions {
  embedImages?: boolean;
}

export function formatHtmlReport(report: GateReport, _options?: HtmlReportOptions): string {
  return `<!doctype html><html><body><h1>ui-gate ${report.summary.status}</h1></body></html>`;
}

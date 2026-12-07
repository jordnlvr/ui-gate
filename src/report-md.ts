import type { GateReport } from "./types.js";

export function formatMarkdownReport(report: GateReport): string {
  return `# ui-gate ${report.summary.status}\n`;
}

export type ThemeMode = "light" | "dark";
export type ViewportName = "desktop" | "mobile";
export type Severity = "error" | "warn";

export type CheckRuleId =
  | "dark-mode-leak"
  | "contrast-wcag"
  | "horizontal-overflow"
  | "broken-image"
  | "tap-target-size"
  | "console-error"
  | "page-error"
  | "network-error";

export interface ViewportSpec {
  name: ViewportName;
  width: number;
  height: number;
  hasTouch: boolean;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Finding {
  rule: CheckRuleId;
  severity: Severity;
  viewId: string;
  viewport: ViewportName;
  theme: ThemeMode;
  message: string;
  selector?: string;
  snippet?: string;
  hint?: string;
  metrics?: Record<string, string | number | boolean>;
  box?: BoundingBox;
}

export interface ViewResult {
  id: string;
  viewport: ViewportSpec;
  theme: ThemeMode;
  screenshotPath: string;
  screenshotRelPath: string;
  pageBackgroundHex: string;
  pageLuminance: number;
  durationMs: number;
  findings: Finding[];
  errorCount: number;
  warnCount: number;
}

export interface GateSummary {
  status: "PASS" | "FAIL";
  viewsChecked: number;
  viewsPassed: number;
  errorCount: number;
  warnCount: number;
  byRule: Record<string, number>;
}

export interface GateReport {
  schemaVersion: 1;
  tool: "ui-gate";
  version: string;
  targetUrl: string;
  timestamp: string;
  totalDurationMs: number;
  summary: GateSummary;
  views: ViewResult[];
}

export interface GateOptions {
  url: string;
  outDir: string;
  themes: ThemeMode[];
  viewports: ViewportSpec[];
  timeoutMs: number;
  waitMs: number;
  failOnWarn: boolean;
  darkClass: string;
  darkAttr: string;
  minTapTargetPx: number;
  maxFindingsPerRule: number;
  fullPage: boolean;
}

export const DEFAULT_VIEWPORTS: Record<ViewportName, ViewportSpec> = {
  desktop: { name: "desktop", width: 1440, height: 900, hasTouch: false },
  mobile: { name: "mobile", width: 390, height: 844, hasTouch: true },
};

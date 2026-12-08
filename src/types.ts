export type ThemeMode = "light" | "dark";
export type ViewportName = "desktop" | "mobile";
export type Severity = "error" | "warn";

export const CHECK_RULE_IDS = [
  "dark-mode-leak", "contrast-wcag", "horizontal-overflow", "broken-image",
  "tap-target-size", "console-error", "page-error", "network-error",
] as const;
export type CheckRuleId = typeof CHECK_RULE_IDS[number];

export interface RouteStep {
  action: "click" | "focus" | "waitFor";
  selector: string;
  timeoutMs?: number;
}

export interface GateRoute {
  name: string;
  path?: string;
  url?: string;
  steps?: RouteStep[];
}

export interface PolicyException {
  id?: string;
  rule?: CheckRuleId;
  route?: string;
  view?: string;
  selector?: string;
  reason: string;
}

export interface GateConfig {
  routes?: GateRoute[];
  policy?: {
    failOnWarn?: boolean;
    ignore?: PolicyException[];
  };
}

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
  findingId: string;
  rule: CheckRuleId;
  severity: Severity;
  routeName: string;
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

export interface SuppressedFinding extends Finding {
  reason: string;
}

export interface ViewResult {
  id: string;
  viewId: string;
  routeName: string;
  viewport: ViewportSpec;
  theme: ThemeMode;
  screenshotPath: string;
  screenshotRelPath: string;
  captureBounds?: BoundingBox;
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
  suppressedFindings: SuppressedFinding[];
  unmatchedIgnores?: PolicyException[];
}

export interface GateOptions {
  url: string;
  config?: GateConfig;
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

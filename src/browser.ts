import { errors, chromium } from "playwright";
import type { Page } from "playwright";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { stat, readFile, realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { auditPage, safeResourceUrl } from "./audit.js";
import { routeSlug, validateConfig } from "./config.js";
import { formatHtmlReport } from "./report-html.js";
import { formatMarkdownReport } from "./report-md.js";
import { DEFAULT_VIEWPORTS } from "./types.js";
import type {
  CheckRuleId, Finding, GateConfig, GateOptions, GateReport, RouteStep, SuppressedFinding, ViewResult,
} from "./types.js";

export const VERSION: string = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

function isContained(root: string, candidate: string): boolean {
  const subpath = relative(root, candidate);
  return subpath !== ".." && !subpath.startsWith(".." + sep) && !isAbsolute(subpath);
}

export async function startStaticServer(dirPath: string): Promise<{ url: string; close: () => Promise<void> }> {
  const root = await realpath(dirPath);
  if (!(await stat(root)).isDirectory()) throw new Error("--serve requires a directory.");

  const server = createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    let pathname: string;
    try {
      pathname = decodeURIComponent((req.url ?? "/").split("?")[0]);
      if (!pathname.startsWith("/") || /[\\\0]/.test(pathname)) throw new Error("Invalid path");
    } catch {
      res.writeHead(400).end("Bad request");
      return;
    }

    try {
      const requestedPath = resolve(root, "." + pathname);
      if (!isContained(root, requestedPath)) {
        res.writeHead(403).end("Forbidden");
        return;
      }
      const requestedFile = await realpath(requestedPath);
      if (!isContained(root, requestedFile)) {
        res.writeHead(403).end("Forbidden");
        return;
      }
      let filePath = requestedFile;
      if ((await stat(filePath)).isDirectory()) {
        if (!pathname.endsWith("/")) {
          const location = "/" + pathname.split("/").filter(Boolean).map(encodeURIComponent).join("/") + "/";
          res.writeHead(308, { Location: location }).end();
          return;
        }
        filePath = await realpath(join(filePath, "index.html"));
      }
      if (!isContained(root, filePath)) {
        res.writeHead(403).end("Forbidden");
        return;
      }
      const info = await stat(filePath);
      if (!info.isFile()) {
        res.writeHead(404).end("Not found");
        return;
      }
      const headers = { "Content-Type": MIME_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream" };
      if (req.method === "HEAD") {
        res.writeHead(200, { ...headers, "Content-Length": info.size }).end();
        return;
      }
      const contents = await readFile(filePath);
      res.writeHead(200, { ...headers, "Content-Length": contents.length }).end(contents);
    } catch {
      res.writeHead(404).end("Not found");
    }
  });

  await new Promise<void>((ready, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      ready();
    });
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((done, reject) =>
      server.close((error) => error && (error as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING"
        ? reject(error) : done())),
  };
}

async function navigate(page: Page, url: string, timeout: number): Promise<void> {
  try {
    await page.goto(url, { waitUntil: "networkidle", timeout });
  } catch (error) {
    if (!(error instanceof errors.TimeoutError)) throw error;
    if (page.url() === "about:blank") {
      await page.goto(url, { waitUntil: "load", timeout });
    } else {
      await page.waitForLoadState("load", { timeout });
    }
  }
}

function eventMessage(raw: string): string {
  return raw.replace(/(?:https?|file):\/\/[^\s<>"']+/giu, safeResourceUrl)
    .replace(/\s+/gu, " ").trim().slice(0, 300);
}

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch (primaryError) {
    const msg = primaryError instanceof Error ? primaryError.message : String(primaryError);
    if (!/executable doesn't exist|please run the following command/i.test(msg)) {
      throw primaryError;
    }
    for (const channel of ["chrome", "msedge"] as const) {
      try {
        return await chromium.launch({ headless: true, channel });
      } catch {
        // Try next available system browser channel.
      }
    }
    throw primaryError;
  }
}

function httpUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Provide a valid HTTP or HTTPS URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only HTTP and HTTPS URLs are supported.");
  }
  return url;
}

function resolveRoutes(config: GateConfig | undefined, base: URL | undefined) {
  if (!config?.routes) {
    if (!base) throw new Error("Provide an HTTP(S) URL, --serve <dir>, or config routes with URLs.");
    return [{ name: "root", prefix: "", target: base, steps: [] }];
  }
  return config.routes.map(({ name, path, url, steps = [] }) => {
    let target = url === undefined ? base : httpUrl(url);
    if (!target) throw new Error(`Route "${name}" needs a base URL, --serve <dir>, or its own url.`);
    if (path !== undefined) {
      const resolved = new URL(path, target);
      if (resolved.origin !== target.origin || /^(?:[a-z][a-z\d+.-]*:|[\\/]{2})/i.test(path.trim())) {
        throw new Error(`Route "${name}" path must be relative to the base URL. Use url for an absolute URL.`);
      }
      target = resolved;
    }
    return { name, prefix: `${routeSlug(name)}--`, target, steps };
  });
}

async function applySteps(page: Page, steps: RouteStep[], viewId: string, defaultTimeout: number) {
  for (const [index, { action, selector, timeoutMs }] of steps.entries()) {
    try {
      const locator = page.locator(selector);
      const timeout = timeoutMs ?? Math.min(defaultTimeout, 5000);
      if (action === "waitFor") await locator.waitFor({ state: "visible", timeout });
      else if (action === "click") await locator.click({ timeout });
      else await locator.focus({ timeout });
    } catch (error) {
      const reason = error instanceof Error ? eventMessage(error.message.split("\n")[0]) : "Interaction failed";
      throw new Error(`${viewId} step ${index + 1} (${action} ${selector}) failed. ${reason}`, { cause: error });
    }
  }
}

export async function runGate(partialOptions: Partial<GateOptions>): Promise<GateReport> {
  const { config, url } = partialOptions;
  if (config !== undefined) validateConfig(config);
  const base = url === undefined ? undefined : httpUrl(url);
  const routes = resolveRoutes(config, base);
  const target = base ?? routes[0].target;

  const options: GateOptions = {
    url: target.href,
    outDir: "./ui-gate-out",
    themes: ["light", "dark"],
    viewports: [DEFAULT_VIEWPORTS.desktop, DEFAULT_VIEWPORTS.mobile],
    timeoutMs: 15000,
    waitMs: 250,
    darkClass: "dark",
    darkAttr: "data-theme",
    minTapTargetPx: 40,
    maxFindingsPerRule: 15,
    fullPage: false,
    ...partialOptions,
    failOnWarn: !!(partialOptions.failOnWarn || config?.policy?.failOnWarn),
  };
  mkdirSync(options.outDir, { recursive: true });

  const began = Date.now();
  const views: ViewResult[] = [];
  const suppressedFindings: SuppressedFinding[] = [];
  const ignores = config?.policy?.ignore ?? [];
  const unmatched = new Set(ignores);
  const matrix = options.viewports.flatMap((viewport) => options.themes.map((theme) => ({ viewport, theme })));
  const deviceScaleFactor = 2;
  const browser = await launchBrowser();
  try {
    for (const { name: routeName, prefix, target: endpoint, steps } of routes) {
      for (const { viewport, theme } of matrix) {
        const viewBegan = Date.now();
        const matrixId = `${viewport.name}-${theme}`;
        const id = prefix + matrixId;
        const context = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
          hasTouch: viewport.hasTouch,
          colorScheme: theme,
          deviceScaleFactor,
        });
        try {
          const page = await context.newPage();
          page.setDefaultTimeout(options.timeoutMs);
          const view = { viewId: id, routeName, viewport: viewport.name, theme };
          const active: Finding[] = [];
          const suppressed: SuppressedFinding[] = [];
          const counts = new Map<CheckRuleId, number>();
          const collect = (candidate: Omit<Finding, keyof typeof view | "findingId">) => {
            const { rule, selector, message } = candidate;
            const count = counts.get(rule) ?? 0;
            if (count >= options.maxFindingsPerRule && !ignores.length) return;
            // Loopback static servers get a new port on every run.
            const identityMessage = message.replaceAll(endpoint.origin + "/", "/");
            const hash = createHash("sha256").update(JSON.stringify([selector ?? "", identityMessage]))
              .digest("hex").slice(0, 8);
            const findingId = `${rule}:${prefix.slice(0, -2) || "root"}:${matrixId}:${hash}`;
            const finding = { ...view, ...candidate, findingId };
            const exception = ignores.find((ignore) =>
              (ignore.id === undefined || ignore.id === findingId) &&
              (ignore.rule === undefined || ignore.rule === rule) &&
              (ignore.route === undefined || ignore.route === routeName) &&
              (ignore.view === undefined || ignore.view === id || ignore.view === matrixId) &&
              (ignore.selector === undefined || ignore.selector === selector),
            );
            if (exception) {
              unmatched.delete(exception);
              suppressed.push({ ...finding, reason: exception.reason });
              return;
            }
            if (count < options.maxFindingsPerRule) {
              counts.set(rule, count + 1);
              active.push(finding);
            }
          };
          const record = (rule: CheckRuleId, message: string, metrics?: Finding["metrics"]) => {
            collect({ rule, severity: "error", message: eventMessage(message), metrics });
          };
          page.on("console", (msg) => {
            if (msg.type() === "error") record("console-error", msg.text());
          });
          page.on("pageerror", (error) => record("page-error", error.message));
          page.on("response", (response) => {
            if (response.status() < 400) return;
            const url = safeResourceUrl(response.url());
            record("network-error", `HTTP ${response.status()} for ${url}`, { url, status: response.status() });
          });
          page.on("requestfailed", (request) => {
            const failure = request.failure()?.errorText ?? "Request failed";
            if (request.isNavigationRequest() && failure.includes("ERR_ABORTED")) return;
            const url = safeResourceUrl(request.url());
            record("network-error", `${failure} for ${url}`, { url });
          });

          try {
            await navigate(page, endpoint.href, options.timeoutMs);
          } catch (error) {
            const reason = error instanceof Error ? eventMessage(error.message.split("\n")[0]) : "Navigation failed";
            throw new Error(`Could not load ${safeResourceUrl(endpoint.href)}. ${reason}`, { cause: error });
          }
          await page.evaluate(({ theme, darkClass, darkAttr }) => {
            if (darkClass) document.documentElement.classList.toggle(darkClass, theme === "dark");
            if (darkAttr) document.documentElement.setAttribute(darkAttr, theme);
          }, { theme, darkClass: options.darkClass, darkAttr: options.darkAttr });
          if (options.waitMs > 0) await new Promise((done) => setTimeout(done, options.waitMs));
          if (steps.length) {
            await applySteps(page, steps, id, options.timeoutMs);
            if (options.waitMs > 0) await new Promise((done) => setTimeout(done, options.waitMs));
          }

          const screenshotRelPath = `${id}.png`;
          const origin = options.fullPage ? { x: 0, y: 0 } :
            await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
          const screenshot = await page.screenshot({
            path: join(options.outDir, screenshotRelPath), fullPage: options.fullPage,
          });
          const captureBounds = {
            ...origin, width: screenshot.readUInt32BE(16) / deviceScaleFactor,
            height: screenshot.readUInt32BE(20) / deviceScaleFactor,
          };
          const audit = await auditPage(page, theme, options, viewport.hasTouch);
          audit.findings.forEach(collect);
          const findings = [...active];
          for (const finding of suppressed) suppressedFindings.push(finding);
          const errorCount = findings.filter(({ severity }) => severity === "error").length;
          views.push({
            id, viewId: id, routeName, viewport, theme, screenshotPath: screenshotRelPath, screenshotRelPath,
            captureBounds,
            pageBackgroundHex: audit.pageBackgroundHex,
            pageLuminance: audit.pageLuminance,
            durationMs: Date.now() - viewBegan,
            findings, errorCount, warnCount: findings.length - errorCount,
          });
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }

  const byRule: Record<string, number> = {};
  let errorCount = 0;
  let warnCount = 0;
  let viewsPassed = 0;
  for (const view of views) {
    errorCount += view.errorCount;
    warnCount += view.warnCount;
    if (view.errorCount === 0 && (!options.failOnWarn || view.warnCount === 0)) viewsPassed++;
    for (const finding of view.findings) byRule[finding.rule] = (byRule[finding.rule] ?? 0) + 1;
  }
  const report: GateReport = {
    schemaVersion: 1,
    tool: "ui-gate",
    version: VERSION,
    targetUrl: safeResourceUrl(target.href),
    timestamp: new Date(began).toISOString(),
    totalDurationMs: Date.now() - began,
    summary: {
      status: errorCount > 0 || (options.failOnWarn && warnCount > 0) ? "FAIL" : "PASS",
      viewsChecked: views.length, viewsPassed, errorCount, warnCount, byRule,
    },
    views,
    suppressedFindings,
    ...(unmatched.size ? { unmatchedIgnores: [...unmatched] } : {}),
  };
  // Give the HTML formatter absolute paths for embedding. Report paths stay portable.
  const htmlReport = {
    ...report,
    views: views.map((view) => ({ ...view, screenshotPath: resolve(options.outDir, view.screenshotRelPath) })),
  };
  await Promise.all([
    writeFile(join(options.outDir, "report.json"), JSON.stringify(report, null, 2) + "\n"),
    writeFile(join(options.outDir, "report.md"), formatMarkdownReport(report)),
    writeFile(join(options.outDir, "report.html"), formatHtmlReport(htmlReport, { embedImages: true })),
  ]);
  return report;
}

import { errors, chromium } from "playwright";
import type { Page } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { stat, readFile, realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { auditPage, capFindings, safeResourceUrl } from "./audit.js";
import { formatHtmlReport } from "./report-html.js";
import { formatMarkdownReport } from "./report-md.js";
import { DEFAULT_VIEWPORTS } from "./types.js";
import type { CheckRuleId, Finding, GateOptions, GateReport, ViewResult } from "./types.js";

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

export async function runGate(partialOptions: Partial<GateOptions> & { url: string }): Promise<GateReport> {
  let target: URL;
  try {
    target = new URL(partialOptions.url);
  } catch {
    throw new Error("Provide a valid HTTP or HTTPS URL.");
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new Error("Only HTTP and HTTPS URLs are supported.");
  }

  const options: GateOptions = {
    outDir: "./ui-gate-out",
    themes: ["light", "dark"],
    viewports: [DEFAULT_VIEWPORTS.desktop, DEFAULT_VIEWPORTS.mobile],
    timeoutMs: 15000,
    waitMs: 250,
    failOnWarn: false,
    darkClass: "dark",
    darkAttr: "data-theme",
    minTapTargetPx: 40,
    maxFindingsPerRule: 15,
    fullPage: false,
    ...partialOptions,
  };
  mkdirSync(options.outDir, { recursive: true });

  const began = Date.now();
  const views: ViewResult[] = [];
  const browser = await launchBrowser();
  try {
    for (const viewport of options.viewports) {
      for (const theme of options.themes) {
        const viewBegan = Date.now();
        const id = `${viewport.name}-${theme}`;
        const context = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
          hasTouch: viewport.hasTouch,
          colorScheme: theme,
          deviceScaleFactor: 2,
        });
        try {
          const page = await context.newPage();
          page.setDefaultTimeout(options.timeoutMs);
          const view = { viewId: id, viewport: viewport.name, theme };
          const events: Finding[] = [];
          const eventCounts = new Map<CheckRuleId, number>();
          const record = (rule: CheckRuleId, message: string, metrics?: Finding["metrics"]) => {
            const count = (eventCounts.get(rule) ?? 0) + 1;
            if (count > options.maxFindingsPerRule) return;
            eventCounts.set(rule, count);
            events.push({ ...view, rule, severity: "error", message: eventMessage(message), metrics });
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
            await navigate(page, target.href, options.timeoutMs);
          } catch (error) {
            const reason = error instanceof Error ? eventMessage(error.message.split("\n")[0]) : "Navigation failed";
            throw new Error(`Could not load ${safeResourceUrl(target.href)}. ${reason}`, { cause: error });
          }
          await page.evaluate(({ theme, darkClass, darkAttr }) => {
            if (darkClass) document.documentElement.classList.toggle(darkClass, theme === "dark");
            if (darkAttr) document.documentElement.setAttribute(darkAttr, theme);
          }, { theme, darkClass: options.darkClass, darkAttr: options.darkAttr });
          if (options.waitMs > 0) await new Promise((done) => setTimeout(done, options.waitMs));

          const screenshotRelPath = `${id}.png`;
          await page.screenshot({ path: join(options.outDir, screenshotRelPath), fullPage: options.fullPage });
          const audit = await auditPage(page, view, options, viewport.hasTouch);
          const findings = capFindings([...events, ...audit.findings], options.maxFindingsPerRule);
          const errorCount = findings.filter(({ severity }) => severity === "error").length;
          views.push({
            id, viewport, theme, screenshotPath: screenshotRelPath, screenshotRelPath,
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

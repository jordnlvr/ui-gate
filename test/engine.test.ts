import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { contrastRatio, DEFAULT_VIEWPORTS, runGate, startStaticServer } from "../dist/index.js";
import type { GateConfig, GateReport } from "../src/types.js";

const fixtures = fileURLToPath(new URL("./fixtures/", import.meta.url));
const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const exec = promisify(execFile);

async function tempDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ui-gate-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("passes the clean dashboard and writes screenshots and all three reports", async (t) => {
  const outDir = await tempDir(t);
  const server = await startStaticServer(fixtures);
  try {
    const report = await runGate({ url: server.url + "/good.html", outDir });
    assert.deepEqual(report.summary, {
      status: "PASS", viewsChecked: 4, viewsPassed: 4, errorCount: 0, warnCount: 0, byRule: {},
    });
    const shots = ["desktop-light.png", "desktop-dark.png", "mobile-light.png", "mobile-dark.png"];
    assert.deepEqual(report.views.map((view) => view.screenshotRelPath), shots);
    assert.deepEqual((await readdir(outDir)).sort(), [...shots, "report.html", "report.json", "report.md"].sort());
    for (const view of report.views) {
      const png = await readFile(join(outDir, view.screenshotRelPath));
      assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      assert.equal(png.readUInt32BE(16), view.viewport.width * 2);
      assert.equal(png.readUInt32BE(20), view.viewport.height * 2);
      assert.equal(view.pageBackgroundHex, view.theme === "dark" ? "#101923" : "#edf2f6");
    }
    assert.deepEqual(JSON.parse(await readFile(join(outDir, "report.json"), "utf8")), report);
    assert.match(await readFile(join(outDir, "report.md"), "utf8"), /PASS/);
    assert.match(await readFile(join(outDir, "report.html"), "utf8"), /PASS/);
  } finally {
    await server.close();
  }
});

test("finds all eight rules on the broken dashboard", async (t) => {
  const outDir = await tempDir(t);
  const server = await startStaticServer(fixtures);
  try {
    const report = await runGate({ url: server.url + "/broken.html", outDir, waitMs: 0 });
    assert.equal(report.summary.status, "FAIL");
    assert.equal(report.summary.viewsPassed, 0);
    const findings = report.views.flatMap((view) => view.findings);
    const rules = Object.keys(report.summary.byRule).sort();
    assert.deepEqual(rules, [
      "broken-image", "console-error", "contrast-wcag", "dark-mode-leak", "horizontal-overflow",
      "network-error", "page-error", "tap-target-size",
    ]);
    const leaks = findings.filter((finding) => finding.rule === "dark-mode-leak");
    assert.equal(leaks.length, 4);
    assert.deepEqual([...new Set(leaks.map((finding) => finding.selector))], ["#query", "#status"]);
    assert.ok(leaks.every((finding) => finding.theme === "dark" && finding.metrics?.elementBgHex === "#ffffff"));
    assert.ok(findings.some((finding) => finding.rule === "contrast-wcag" && finding.selector === "#empty-state"));
    const overflow = findings.filter((finding) => finding.rule === "horizontal-overflow");
    assert.ok(overflow.some((finding) => finding.selector === "#activity" && Number(finding.metrics?.overflowPx) > 200));
    assert.ok(overflow.every((finding) => finding.viewport === "mobile"));
    const taps = findings.filter((finding) => finding.rule === "tap-target-size");
    assert.equal(taps.length, 2);
    assert.ok(taps.every((finding) => finding.viewport === "mobile" && finding.selector === "#dismiss" &&
      finding.severity === "error" && finding.metrics?.width === 18));
    assert.ok(findings.some((finding) => finding.rule === "broken-image" &&
      finding.selector === "#logo" && finding.metrics?.src === server.url + "/missing-logo.png"));
    assert.ok(findings.some((finding) => finding.rule === "network-error" && finding.metrics?.status === 404));
    assert.ok(findings.some((finding) => finding.rule === "console-error" && finding.message === "simulated runtime failure"));
    assert.ok(findings.some((finding) => finding.rule === "page-error" && finding.message === "simulated uncaught exception"));
  } finally {
    await server.close();
  }
});

test("composites nested backgrounds, applies large-text thresholds, skips hidden elements, and caps worst contrast first", async (t) => {
  const dir = await tempDir(t);
  await writeFile(join(dir, "index.html"), `<!doctype html>
    <link rel="icon" href="data:,">
    <style>
      html { background: white; }
      body { background: black; color: white; }
      section { background: rgb(255 255 255 / 50%); }
      div.tint { background: rgb(0 0 0 / 50%); }
      .hidden { display: none; }
      .invisible { visibility: hidden; }
      .clear { opacity: 0; }
      .sr-only { position: absolute; left: -10000px; }
    </style>
    <h1 style="font: bold 19px sans-serif; color: #666">Large heading</h1>
    <section><div class="tint"><p id="worst" style="color: #404040">Low contrast</p></div></section>
    <p style="color: #555">Another finding</p>
    <p style="color: #666">Normal-size borderline text</p>
    <p style="color: #707070">Capped finding</p>
    <div class="hidden"><p style="color: black">Hidden</p></div>
    <p class="invisible" style="color: black">Hidden</p>
    <div class="clear"><p style="color: black">Hidden</p></div>
    <p class="sr-only" style="color: black">Screen reader only</p>`);
  const server = await startStaticServer(dir);
  try {
    const report = await runGate({ url: server.url, outDir: join(dir, "out"), themes: ["dark"],
      viewports: [DEFAULT_VIEWPORTS.desktop], maxFindingsPerRule: 3, waitMs: 0 });
    const [view] = report.views;
    assert.equal(view.pageBackgroundHex, "#000000");
    assert.equal(view.findings.length, 3);
    assert.deepEqual(view.findings.map((finding) => finding.snippet),
      ["Low contrast", "Another finding", "Normal-size borderline text"]);
    assert.deepEqual(view.findings[0].metrics, {
      ratio: contrastRatio({ r: 64, g: 64, b: 64 }, { r: 63.75, g: 63.75, b: 63.75 }),
      threshold: 4.5, fgHex: "#404040", bgHex: "#404040", fontSizePx: 16,
    });
    assert.equal(view.findings[1].selector, "body > p:nth-of-type(1)");
  } finally {
    await server.close();
  }
});

test("warns for a 32px mobile target, ignores an inline prose link, and honors failOnWarn", async (t) => {
  const dir = await tempDir(t);
  await writeFile(join(dir, "index.html"), `<!doctype html><link rel="icon" href="data:,">
    <p>Read the <a href="#details">details</a> before continuing.</p>
    <button id="action" style="width: 32px; height: 32px" aria-label="Continue">→</button>`);
  const server = await startStaticServer(dir);
  try {
    const options = { url: server.url, themes: ["light"] as const, viewports: [DEFAULT_VIEWPORTS.mobile], waitMs: 0 };
    const cases = [{}, { failOnWarn: true }, { config: { policy: { failOnWarn: true } } }];
    for (const [index, policy] of cases.entries()) {
      const report = await runGate({ ...options, themes: [...options.themes], ...policy,
        outDir: join(dir, "out") });
      assert.equal(report.summary.status, index === 0 ? "PASS" : "FAIL");
      assert.equal(report.summary.errorCount, 0);
      assert.equal(report.summary.warnCount, 1);
      const [finding] = report.views[0].findings;
      assert.equal(finding.rule, "tap-target-size");
      assert.equal(finding.severity, "warn");
      assert.equal(finding.selector, "#action");
    }
  } finally {
    await server.close();
  }
});

test("click opens a white popover and a scoped exception leaves mobile dark failing", async (t) => {
  const dir = await tempDir(t);
  const configPath = join(dir, "ui-gate.json");
  const outDir = join(dir, "report");
  const config: GateConfig = {
    routes: [
      { name: "Menu closed", path: "interactive-menu.html" },
      {
        name: "Menu open", path: "interactive-menu.html",
        steps: [
          { action: "click", selector: "#menu-trigger" },
          { action: "focus", selector: "#menu-item" },
          { action: "waitFor", selector: "#menu-item:focus", timeoutMs: 1000 },
        ],
      },
    ],
  };
  const invoke = async () => {
    await writeFile(configPath, JSON.stringify(config));
    try {
      await exec(process.execPath, [cli, "--serve", fixtures, "--config", configPath, "--out", outDir,
        "--themes", "dark", "--wait-ms", "0", "--json"], { timeout: 30000 });
    } catch (error) {
      assert.equal(error.code, 1, error.stderr);
      return JSON.parse(error.stdout) as GateReport;
    }
    assert.fail("The open popover should fail at least one dark view.");
  };

  const baseline = await invoke();
  const [closedDesktop, closedMobile, openDesktop, openMobile] = baseline.views;
  assert.deepEqual(baseline.views.map(({ viewId, routeName }) => [viewId, routeName]), [
    ["menu-closed--desktop-dark", "Menu closed"], ["menu-closed--mobile-dark", "Menu closed"],
    ["menu-open--desktop-dark", "Menu open"], ["menu-open--mobile-dark", "Menu open"],
  ]);
  assert.deepEqual([closedDesktop.errorCount, closedMobile.errorCount, openDesktop.errorCount, openMobile.errorCount],
    [0, 0, 1, 1]);
  const [leak] = openDesktop.findings;
  assert.equal(leak.rule, "dark-mode-leak");
  assert.equal(leak.selector, "#account-menu");
  assert.equal(leak.metrics?.elementBgHex, "#ffffff");
  assert.match(leak.findingId, /^dark-mode-leak:menu-open:desktop-dark:[a-f0-9]{8}$/);

  const reason = "The vendor menu is approved on desktop pending a theme patch.";
  config.policy = { ignore: [
    { id: openMobile.findings[0].findingId, view: "desktop-dark", reason: "This conflicting scope must never match." },
    { rule: "dark-mode-leak", route: "Menu open", view: "desktop-dark", selector: "#account-menu", reason },
  ] };
  const scoped = await invoke();
  assert.deepEqual(scoped.suppressedFindings, [{ ...leak, reason }]);
  assert.deepEqual(scoped.unmatchedIgnores, [config.policy.ignore![0]]);
  assert.equal(scoped.views[2].findings.length, 0);
  assert.deepEqual(scoped.views[3].findings, openMobile.findings);
  assert.equal(scoped.summary.viewsPassed, 3);
  assert.equal(scoped.summary.errorCount, 1);
  assert.deepEqual(scoped.summary.byRule, { "dark-mode-leak": 1 });
  assert.match(await readFile(join(outDir, "report.html"), "utf8"), /Suppressed by policy \(1\)/);
  assert.match(await readFile(join(outDir, "report.md"), "utf8"), /## Unmatched policy exceptions/);
});

test("ignoring a repeated runtime finding by ID leaves room for a different error under the cap", async (t) => {
  const dir = await tempDir(t);
  await writeFile(join(dir, "index.html"), `<!doctype html><link rel="icon" href="data:,">
    <script>
      console.error("Approved vendor error");
      console.error("Approved vendor error");
      console.error("Real blocker");
    </script><h1>Runtime errors</h1>`);
  const server = await startStaticServer(dir);
  t.after(() => server.close());
  const options = { url: server.url, outDir: join(dir, "out"), themes: ["light" as const],
    viewports: [DEFAULT_VIEWPORTS.desktop], maxFindingsPerRule: 1, waitMs: 0 };
  const baseline = await runGate(options);
  const [approved] = baseline.views[0].findings;
  assert.equal(approved.message, "Approved vendor error");
  const reason = "The vendor has an open issue.";
  const scoped = await runGate({ ...options, config: { policy: { ignore: [{ id: approved.findingId, reason }] } } });
  assert.equal(scoped.summary.status, "FAIL");
  assert.deepEqual(scoped.suppressedFindings.map(({ findingId, reason }) => [findingId, reason]),
    [[approved.findingId, reason], [approved.findingId, reason]]);
  assert.deepEqual(scoped.views[0].findings.map(({ message }) => message), ["Real blocker"]);
});

test("an absolute route works without a base and a failed step names its view and exits 2", async (t) => {
  const dir = await tempDir(t);
  const configPath = join(dir, "ui-gate.json");
  const server = await startStaticServer(fixtures);
  t.after(() => server.close());
  const url = server.url + "/interactive-menu.html";
  const config: GateConfig = { routes: [{ name: "Menu", url }] };
  const invoke = async () => {
    await writeFile(configPath, JSON.stringify(config));
    return exec(process.execPath, [cli, "--config", configPath, "--out", join(dir, "out"),
      "--viewports", "desktop", "--themes", "dark", "--wait-ms", "0", "--json"], { timeout: 30000 });
  };
  const { stdout } = await invoke();
  assert.equal(JSON.parse(stdout).summary.status, "PASS");
  config.routes![0].steps = [{ action: "waitFor", selector: "#account-menu", timeoutMs: 50 }];
  await assert.rejects(invoke(), { code: 2, stderr: /menu--desktop-dark step 1 \(waitFor #account-menu\) failed/ });
});

test("CLI exits 0 for PASS with --serve, 1 for FAIL, and 2 for invalid or unreachable targets", async (t) => {
  const dir = await tempDir(t);
  const site = join(dir, "site");
  await mkdir(site);
  await copyFile(join(fixtures, "good.html"), join(site, "index.html"));
  const flags = ["--viewports", "mobile", "--themes", "dark", "--wait-ms", "0", "--out", join(dir, "out")];
  const invoke = (...args: string[]) => exec(process.execPath, [cli, ...flags, ...args], { timeout: 30000 });

  const packageVersion = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")).version;
  const passed = await invoke("--serve", site, "--json");
  const report: GateReport = JSON.parse(passed.stdout);
  assert.equal(report.summary.status, "PASS");
  assert.equal(report.version, packageVersion);
  assert.equal((await invoke("--version")).stdout.trim(), packageVersion);
  const server = await startStaticServer(fixtures);
  try {
    await assert.rejects(invoke(server.url + "/broken.html"), { code: 1, stdout: /FAIL/ });
  } finally {
    await server.close();
  }
  await assert.rejects(invoke("file:///example.html"), { code: 2, stderr: /Only HTTP and HTTPS/ });
  await assert.rejects(invoke(server.url, "--timeout-ms", "3000"), { code: 2, stderr: /Could not load/ });
  await assert.rejects(invoke(), { code: 2, stderr: /Provide an HTTP/ });
  await assert.rejects(invoke("--serve", join(dir, "missing")), { code: 2, stderr: /ENOENT/ });
  await assert.rejects(invoke("--unknown"), { code: 2, stderr: /Unknown option/ });
  const configPath = join(dir, "ui-gate.json");
  await writeFile(configPath, "{");
  await assert.rejects(invoke("--serve", site, "--config", configPath), { code: 2, stderr: /Invalid JSON config/ });
  await writeFile(configPath, JSON.stringify({ policy: { ignore: [{ rule: "dark-mode-leak", reason: " " }] } }));
  await assert.rejects(invoke("--serve", site, "--config", configPath), { code: 2, stderr: /policy\.ignore\[0\]\.reason/ });
  await writeFile(configPath, JSON.stringify({ policy: { ignore: [{ view: "desktop-dark", reason: "Too broad." }] } }));
  await assert.rejects(invoke("--serve", site, "--config", configPath), { code: 2, stderr: /include id or both route and view/ });
});

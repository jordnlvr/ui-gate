#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { runGate, startStaticServer, VERSION } from "./browser.js";
import { formatMarkdownReport } from "./report-md.js";
import { DEFAULT_VIEWPORTS } from "./types.js";
import type { ThemeMode, ViewportName } from "./types.js";

const help = `Usage: ui-gate <url> [options]
       ui-gate --serve <dir> [options]
       ui-gate --config <path> [options]

Options:
  --serve <dir>         Serve a local directory on loopback
  --config <path>       JSON routes, state steps, and finding policy
  --out <dir>           Output directory (default: ./ui-gate-out)
  --themes <list>       light,dark
  --viewports <list>    desktop,mobile
  --timeout-ms <n>      Navigation timeout (default: 15000)
  --wait-ms <n>         Wait after applying theme (default: 250)
  --fail-on-warn        Fail when warnings are present
  --dark-class <name>   Root class used in dark mode (default: dark)
  --dark-attr <name>    Root attribute set to the theme (default: data-theme)
  --min-tap-px <n>      Tap target warning threshold (default: 40)
  --full-page           Capture the entire page
  --json                Print the JSON report
  --help                Show this help
  --version             Print the version
`;

function choices<T extends string>(raw: string, allowed: readonly T[], flag: string): T[] {
  const values = raw.split(",").map((value) => value.trim());
  if (!values.every((value): value is T => allowed.some((choice) => choice === value))) {
    throw new Error(`--${flag} must use a comma-separated list from ${allowed.join(", ")}.`);
  }
  return [...new Set(values)];
}

function integer(raw: string, flag: string, minimum: number): number {
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < minimum || value > 2_147_483_647) {
    throw new Error(`--${flag} must be an integer between ${minimum} and 2147483647.`);
  }
  return value;
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      serve: { type: "string" },
      config: { type: "string" },
      out: { type: "string", default: "./ui-gate-out" },
      themes: { type: "string", default: "light,dark" },
      viewports: { type: "string", default: "desktop,mobile" },
      "timeout-ms": { type: "string", default: "15000" },
      "wait-ms": { type: "string", default: "250" },
      "fail-on-warn": { type: "boolean", default: false },
      "dark-class": { type: "string", default: "dark" },
      "dark-attr": { type: "string", default: "data-theme" },
      "min-tap-px": { type: "string", default: "40" },
      "full-page": { type: "boolean", default: false },
      json: { type: "boolean" },
      help: { type: "boolean" },
      version: { type: "boolean" },
    },
  });
  if (values.help) {
    process.stdout.write(help);
    return 0;
  }
  if (values.version) {
    process.stdout.write(VERSION + "\n");
    return 0;
  }

  if (positionals.length > 1 || (values.serve !== undefined && (positionals.length || !values.serve)) ||
      (positionals.length === 0 && values.serve === undefined && values.config === undefined)) {
    throw new Error("Provide an HTTP(S) URL, --serve <dir>, or --config <path> with route URLs. See --help.");
  }
  const themes = choices<ThemeMode>(values.themes, ["light", "dark"], "themes");
  const names = choices<ViewportName>(values.viewports, ["desktop", "mobile"], "viewports");
  const timeoutMs = integer(values["timeout-ms"], "timeout-ms", 1);
  const waitMs = integer(values["wait-ms"], "wait-ms", 0);
  const minTapTargetPx = integer(values["min-tap-px"], "min-tap-px", 1);
  if (/\s/u.test(values["dark-class"])) throw new Error("--dark-class must be a single CSS class name.");
  if (values["dark-attr"] && !/^[a-z_][\w.:-]*$/i.test(values["dark-attr"])) {
    throw new Error("--dark-attr must be an attribute name.");
  }

  let config;
  if (values.config !== undefined) {
    const json = await readFile(values.config, "utf8");
    try {
      config = JSON.parse(json);
    } catch (error) {
      throw new Error(`Invalid JSON config in ${values.config}.`, { cause: error });
    }
  }

  const server = values.serve === undefined ? undefined : await startStaticServer(values.serve);
  try {
    const report = await runGate({
      url: server?.url ?? positionals[0],
      config,
      outDir: values.out,
      themes,
      viewports: names.map((name) => DEFAULT_VIEWPORTS[name]),
      timeoutMs,
      waitMs,
      failOnWarn: values["fail-on-warn"],
      darkClass: values["dark-class"],
      darkAttr: values["dark-attr"],
      minTapTargetPx,
      fullPage: values["full-page"],
    });
    process.stdout.write(values.json ? JSON.stringify(report, null, 2) + "\n" : formatMarkdownReport(report));
    return report.summary.status === "PASS" ? 0 : 1;
  } finally {
    await server?.close();
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(`ui-gate: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 2;
}

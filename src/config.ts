import { createHash } from "node:crypto";
import { CHECK_RULE_IDS } from "./types.js";
import type { GateConfig } from "./types.js";

function object(value: unknown, label: string, keys: string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new Error(`${label} has an unknown field: ${key}.`);
  }
  return value as Record<string, unknown>;
}

function array(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array.`);
  return value;
}

function nonEmpty(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label} must be a non-empty string.`);
}

export function routeSlug(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug && slug.length <= 64 ? slug : `route-${createHash("sha256").update(name).digest("hex").slice(0, 12)}`;
}

export function validateConfig(value: unknown): asserts value is GateConfig {
  const { routes, policy } = object(value, "Config", ["routes", "policy"]);
  if (routes !== undefined) {
    const entries = array(routes, "routes");
    if (entries.length === 0) throw new Error("routes must include at least one route.");
    const slugs = new Set<string>();
    for (const [index, raw] of entries.entries()) {
      const label = `routes[${index}]`;
      const { name, path, url, steps } = object(raw, label, ["name", "path", "url", "steps"]);
      nonEmpty(name, `${label}.name`);
      const slug = routeSlug(name);
      if (slugs.has(slug)) throw new Error(`${label}.name must produce a unique route ID: ${slug}.`);
      slugs.add(slug);
      if (path !== undefined) nonEmpty(path, `${label}.path`);
      if (url !== undefined) nonEmpty(url, `${label}.url`);
      if (path !== undefined && url !== undefined) throw new Error(`${label} can use either path or url.`);
      if (steps === undefined) continue;
      for (const [stepIndex, rawStep] of array(steps, `${label}.steps`).entries()) {
        const stepLabel = `${label}.steps[${stepIndex}]`;
        const { action, selector, timeoutMs } = object(rawStep, stepLabel, ["action", "selector", "timeoutMs"]);
        if (action !== "click" && action !== "focus" && action !== "waitFor") {
          throw new Error(`${stepLabel}.action must be click, focus, or waitFor.`);
        }
        nonEmpty(selector, `${stepLabel}.selector`);
        if (timeoutMs !== undefined &&
            (typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000)) {
          throw new Error(`${stepLabel}.timeoutMs must be an integer between 1 and 30000.`);
        }
      }
    }
  }
  if (policy !== undefined) {
    const { failOnWarn, ignore } = object(policy, "policy", ["failOnWarn", "ignore"]);
    if (failOnWarn !== undefined && typeof failOnWarn !== "boolean") {
      throw new Error("policy.failOnWarn must be a boolean.");
    }
    if (ignore === undefined) return;
    for (const [index, raw] of array(ignore, "policy.ignore").entries()) {
      const label = `policy.ignore[${index}]`;
      const { reason, ...matchers } = object(raw, label, ["id", "rule", "route", "view", "selector", "reason"]);
      nonEmpty(reason, `${label}.reason`);
      const fields = Object.entries(matchers);
      for (const [key, matcher] of fields) nonEmpty(matcher, `${label}.${key}`);
      if (matchers.id === undefined && (matchers.route === undefined || matchers.view === undefined)) {
        throw new Error(`${label} must include id or both route and view.`);
      }
      if (matchers.rule !== undefined && !CHECK_RULE_IDS.some((rule) => rule === matchers.rule)) {
        throw new Error(`${label}.rule must be a known check rule.`);
      }
    }
  }
}

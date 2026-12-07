import type { Page } from "playwright";
import { compositeOver, contrastRatio, parseCssColor, relativeLuminance, rgbToHex } from "./color.js";
import type { Rgba } from "./color.js";
import type { CheckRuleId, Finding, GateOptions } from "./types.js";

export function safeResourceUrl(value: string): string {
  if (!value) return "(no source)";
  try {
    const url = new URL(value);
    if (url.protocol === "http:" || url.protocol === "https:") {
      return (url.origin + url.pathname).slice(0, 250);
    }
    return `[${url.protocol} URL]`;
  } catch {
    return "[invalid URL]";
  }
}

export function capFindings(findings: Finding[], limit: number): Finding[] {
  const count = new Map<CheckRuleId, number>();
  return findings.filter(({ rule }) => {
    const next = (count.get(rule) ?? 0) + 1;
    count.set(rule, next);
    return next <= limit;
  });
}

export async function auditPage(
  page: Page,
  view: Pick<Finding, "viewId" | "viewport" | "theme">,
  options: Pick<GateOptions, "minTapTargetPx">,
  hasTouch: boolean,
) {
  const dom = await page.evaluate(({ isDark, hasTouch }) => {
    const root = document.documentElement;
    const probe = document.createElement("span");
    probe.style.setProperty("color", "Canvas", "important");
    probe.style.setProperty("display", "none", "important");
    root.append(probe);
    const canvasColor = getComputedStyle(probe).color;
    probe.remove();

    const colorCache = new Map<string, string>();
    const colorContext = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    function srgb(color: string): string {
      if (!colorContext || /^(rgba?\(|#|transparent$)/i.test(color)) return color;
      const cached = colorCache.get(color);
      if (cached) return cached;
      colorContext.clearRect(0, 0, 1, 1);
      colorContext.fillStyle = color;
      colorContext.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = colorContext.getImageData(0, 0, 1, 1).data;
      const rgb = `rgba(${r}, ${g}, ${b}, ${a / 255})`;
      colorCache.set(color, rgb);
      return rgb;
    }

    const selectors = new Map<Element, string>();
    const matchCounts = new Map<string, number>();
    function selector(el: Element): string {
      const known = selectors.get(el);
      if (known) return known;
      const tag = CSS.escape(el.localName);
      const classes = Array.from(el.classList).sort().slice(0, 3).map((name) => "." + CSS.escape(name));
      let result = el.id ? "#" + CSS.escape(el.id) : tag + classes.join("");
      let matches = matchCounts.get(result);
      if (matches === undefined) {
        matches = document.querySelectorAll(result).length;
        matchCounts.set(result, matches);
      }
      if (matches !== 1) {
        const parent = el.parentElement;
        if (parent) {
          const index = Array.from(parent.children).filter((child) =>
            child.localName === el.localName && child.namespaceURI === el.namespaceURI
          ).indexOf(el) + 1;
          result = `${selector(parent)} > ${tag}:nth-of-type(${index})`;
        } else {
          result = tag;
        }
      }
      selectors.set(el, result);
      return result;
    }

    function directText(el: Element): string {
      return Array.from(el.childNodes).filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent ?? "").join(" ").replace(/\s+/gu, " ").trim();
    }

    function inInlineProse(el: Element, style: CSSStyleDeclaration): boolean {
      if (!style.display.startsWith("inline") || !el.matches("a[href], [role='link'], button, [role='button']")) {
        return false;
      }
      const container = el.parentElement?.closest("p, li, dd, dt, td, blockquote") ?? el.parentElement;
      return !!container && (directText(container) !== "" ||
        Array.from(container.children).some((child) =>
          child !== el && !child.contains(el) &&
          child.matches("span:not([role]), em, strong, small, b, i") && directText(child) !== ""
        ));
    }

    const lightSurface = 'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]), select, textarea, [role="combobox"], [role="listbox"], [role="dialog"], [popover]:popover-open, .modal, .modal-content';
    const target = 'a[href], button, input, select, textarea, [role="button"], [role="link"]';
    const width = window.innerWidth;
    const pageOverflows = root.scrollWidth > width + 1;
    const elements = Array.from(document.querySelectorAll("*"));
    const indices = new Map(elements.map((el, index) => [el, index]));
    const layers = elements.map((el) => {
      const style = getComputedStyle(el);
      const layer = {
        parent: el.parentElement ? indices.get(el.parentElement)! : -1,
        background: srgb(style.backgroundColor),
        opacity: Number(style.opacity),
      };
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return layer;

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return layer;
      if (rect.width <= 1 && rect.height <= 1 &&
          (/^(absolute|fixed)$/.test(style.position) || style.clip !== "auto" || style.clipPath !== "none")) {
        return layer;
      }
      if (/^(absolute|fixed)$/.test(style.position) && (rect.right < 0 || rect.bottom < 0)) return layer;

      const box = { x: rect.left + window.scrollX, y: rect.top + window.scrollY, width: rect.width, height: rect.height };
      const overflow = pageOverflows ? Math.max(box.x + box.width - width, -box.x) : 0;
      const brokenSrc = el instanceof HTMLImageElement && (!el.complete || el.naturalWidth === 0)
        ? el.currentSrc || (el.getAttribute("src") ? el.src : "") : undefined;
      const tap = hasTouch && el.matches(target) && !inInlineProse(el, style);
      const darkSurface = isDark && el.matches(lightSurface);

      let text = directText(el);
      let textStyle = style;
      if (el instanceof HTMLInputElement && /^(text|search|email|url|tel|password|number|button|submit|reset)$/.test(el.type)) {
        text = el.type === "password" ? "•".repeat(Math.min(el.value.length, 60)) : el.value;
        if (!text && el.placeholder) {
          text = el.placeholder;
          textStyle = getComputedStyle(el, "::placeholder");
        }
      } else if (el instanceof HTMLTextAreaElement) {
        text = el.value || el.placeholder;
        if (!el.value && el.placeholder) textStyle = getComputedStyle(el, "::placeholder");
      } else if (el instanceof HTMLSelectElement) {
        text = el.selectedOptions[0]?.label ?? "";
      }
      const sample = rect.width >= 2 && rect.height >= 2 ? text.trim().slice(0, 60) : "";
      if (!sample && overflow <= 1 && brokenSrc === undefined && !tap && !darkSurface) return layer;

      return {
        ...layer,
        candidate: {
          selector: selector(el), box, overflow, brokenSrc, tap, darkSurface,
          text: sample ? {
            snippet: sample,
            color: srgb(textStyle.color),
            fontSize: Number.parseFloat(textStyle.fontSize),
            fontWeight: Number.parseInt(textStyle.fontWeight, 10),
          } : undefined,
        },
      };
    });

    return { layers, canvasColor: srgb(canvasColor), root: indices.get(root)!, body: indices.get(document.body) };
  }, { isDark: view.theme === "dark", hasTouch });

  const white = { r: 255, g: 255, b: 255, a: 1 };
  const clear = { r: 0, g: 0, b: 0, a: 0 };
  const backgrounds = dom.layers.map(({ background }) => parseCssColor(background) ?? clear);
  const canvas = parseCssColor(dom.canvasColor) ?? white;
  // A transparent root lets the body paint the canvas, including outside the body's box.
  const bodyPaintsCanvas = backgrounds[dom.root].a === 0 && dom.body !== undefined;
  const canvasBackground = compositeOver(backgrounds[bodyPaintsCanvas ? dom.body! : dom.root], canvas);

  function effectiveColor(index: number, ink = clear): Rgba {
    let color = ink;
    for (let layer = index; layer !== -1; layer = dom.layers[layer].parent) {
      if (layer === dom.root || (bodyPaintsCanvas && layer === dom.body)) continue;
      color = compositeOver(color, backgrounds[layer]);
      color.a *= dom.layers[layer].opacity;
    }
    return compositeOver(color, canvasBackground);
  }

  const pageBackground = effectiveColor(dom.body ?? dom.root);
  const pageBackgroundHex = rgbToHex(pageBackground);
  const pageLuminance = relativeLuminance(pageBackground);

  type Details = Omit<Finding, "viewId" | "viewport" | "theme" | "selector" | "box">;
  const findings: Finding[] = [];
  const contrast: Finding[] = [];
  dom.layers.forEach((layer, index) => {
    if (!("candidate" in layer)) return;
    const { candidate } = layer;
    const { selector, box, brokenSrc, darkSurface, overflow, tap, text } = candidate;
    const emit = (details: Details, list = findings) => list.push({ ...view, selector, box, ...details });

    const background = darkSurface || text ? effectiveColor(index) : clear;
    if (darkSurface && pageLuminance < 0.22) {
      const luminance = relativeLuminance(background);
      if (luminance > 0.72) emit({
        rule: "dark-mode-leak", severity: "error", message: "Light surface on a dark page.",
        hint: "Set a dark-theme background on this control or overlay.",
        metrics: { elementBgHex: rgbToHex(background), elementLuminance: luminance, pageBgHex: pageBackgroundHex },
      });
    }
    if (text) {
      const ink = parseCssColor(text.color);
      if (ink) {
        const foreground = effectiveColor(index, ink);
        const ratio = contrastRatio(foreground, background);
        const threshold = text.fontSize >= 24 || (text.fontSize >= 18.66 && text.fontWeight >= 700) ? 3 : 4.5;
        if (ratio < threshold) emit({
          rule: "contrast-wcag", severity: "error",
          message: `Text contrast is ${ratio.toFixed(2)}:1. The minimum is ${threshold}:1.`,
          snippet: text.snippet,
          hint: "Adjust the text color or its background to reach the minimum contrast.",
          metrics: { ratio, threshold, fgHex: rgbToHex(foreground), bgHex: rgbToHex(background), fontSizePx: text.fontSize },
        }, contrast);
      }
    }
    if (overflow > 1) emit({
      rule: "horizontal-overflow", severity: "error",
      message: `Element extends ${Math.round(overflow)}px beyond the viewport.`,
      metrics: { overflowPx: overflow },
      hint: "Constrain this element to the available viewport width.",
    });
    if (brokenSrc !== undefined) emit({
      rule: "broken-image", severity: "error", message: "Image did not load.",
      metrics: { src: safeResourceUrl(brokenSrc) },
      hint: "Check that the image URL resolves and returns a supported image.",
    });
    const targetSize = Math.min(box.width, box.height);
    if (tap && (targetSize < 24 || targetSize < options.minTapTargetPx)) {
      const minimum = targetSize < 24;
      const threshold = minimum ? 24 : options.minTapTargetPx;
      emit({
        rule: "tap-target-size", severity: minimum ? "error" : "warn",
        message: `Tap target is smaller than ${threshold}px.`,
        metrics: { width: box.width, height: box.height, threshold },
        hint: "Increase the clickable area with padding or minimum dimensions.",
      });
    }
  });

  contrast.sort((a, b) => Number(a.metrics?.ratio) - Number(b.metrics?.ratio));
  return { pageBackgroundHex, pageLuminance, findings: findings.concat(contrast) };
}

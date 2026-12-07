import assert from "node:assert/strict";
import { test } from "node:test";
import { compositeOver, contrastRatio, parseCssColor, relativeLuminance, rgbToHex } from "../dist/index.js";

const black = { r: 0, g: 0, b: 0, a: 1 };
const white = { r: 255, g: 255, b: 255, a: 1 };
const clear = { ...black, a: 0 };

test("parses hexadecimal and transparent colors", () => {
  assert.deepEqual(parseCssColor(" #AbC "), { r: 170, g: 187, b: 204, a: 1 });
  assert.deepEqual(parseCssColor("#123456"), { r: 18, g: 52, b: 86, a: 1 });
  assert.deepEqual(parseCssColor("#12345680"), { r: 18, g: 52, b: 86, a: 128 / 255 });
  assert.deepEqual(parseCssColor("transparent"), clear);
});

test("parses legacy and modern RGB with alpha, percentages, and CSS clamping", () => {
  assert.deepEqual(parseCssColor("RGB(12, 34, 56)"), { r: 12, g: 34, b: 56, a: 1 });
  assert.deepEqual(parseCssColor("rgba(12, 34, 56, .5)"), { r: 12, g: 34, b: 56, a: 0.5 });
  assert.deepEqual(parseCssColor("rgb(12 34 56 / 25%)"), { r: 12, g: 34, b: 56, a: 0.25 });
  assert.deepEqual(parseCssColor("rgb(0% 50% 100%)"), { r: 0, g: 127.5, b: 255, a: 1 });
  assert.deepEqual(parseCssColor("rgb(-2 5 300 / 120%)"), { r: 0, g: 5, b: 255, a: 1 });
});

test("rejects malformed or unsupported colors", () => {
  for (const value of ["", "red", "#12", "#aabbcg", "rgb(1 2)", "rgb(1, 2, 3 / .5)", "rgb(1 2 3 / )",
    "rgb(1 2 3 / .5 / .5)", "rgba(1, 2, 3, nope)", "rgb(0x10 2 3)", "rgb(1 2 3) extra"]) {
    assert.equal(parseCssColor(value), null, value);
  }
});

test("composites source over opaque, translucent, and transparent backgrounds", () => {
  assert.deepEqual(compositeOver(clear, clear), clear);
  assert.deepEqual(compositeOver(clear, white), white);
  assert.deepEqual(compositeOver(black, white), black);
  assert.deepEqual(compositeOver({ ...black, a: 0.5 }, white), { r: 127.5, g: 127.5, b: 127.5, a: 1 });
  assert.deepEqual(
    compositeOver({ r: 255, g: 0, b: 0, a: 0.5 }, { r: 0, g: 0, b: 255, a: 0.5 }),
    { r: 170, g: 0, b: 85, a: 0.75 },
  );
});

test("computes WCAG luminance on both sides of the sRGB breakpoint", () => {
  assert.equal(relativeLuminance(black), 0);
  assert.equal(relativeLuminance(white), 1);
  assert.equal(relativeLuminance({ r: 255, g: 0, b: 0 }), 0.2126);
  assert.ok(Math.abs(relativeLuminance({ r: 10, g: 10, b: 10 }) - 0.00303526983549) < 1e-12);
  assert.ok(Math.abs(relativeLuminance({ r: 11, g: 11, b: 11 }) - 0.00334653576390) < 1e-12);
});

test("computes symmetric WCAG contrast ratios", () => {
  assert.equal(contrastRatio(white, black), 21);
  assert.equal(contrastRatio(black, white), 21);
  assert.equal(contrastRatio(black, black), 1);
  assert.ok(Math.abs(contrastRatio({ r: 119, g: 119, b: 119 }, white) - 4.478089453577214) < 1e-12);
});

test("formats lowercase, zero-padded hex with rounded channels", () => {
  assert.equal(rgbToHex({ r: 1, g: 10, b: 255 }), "#010aff");
  assert.equal(rgbToHex({ r: 127.5, g: -8, b: 300 }), "#8000ff");
});

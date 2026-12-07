export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface Rgba extends Rgb {
  a: number;
}

function clamp(value: number, max: number): number {
  return Math.min(max, Math.max(0, value));
}

function component(token: string, max: number): number {
  if (!/^[+-]?(?:\d*\.\d+|\d+\.?)(?:e[+-]?\d+)?%?$/.test(token)) return NaN;
  return token.endsWith("%")
    ? clamp(Number(token.slice(0, -1)) / 100 * max, max)
    : clamp(Number(token), max);
}

export function parseCssColor(input: string): Rgba | null {
  const value = input.trim().toLowerCase();
  if (value === "transparent") return { r: 0, g: 0, b: 0, a: 0 };

  if (/^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/.test(value)) {
    const hex = value.length === 4
      ? value.slice(1).replace(/./g, (digit) => digit + digit)
      : value.slice(1);
    return {
      r: Number.parseInt(hex.slice(0, 2), 16),
      g: Number.parseInt(hex.slice(2, 4), 16),
      b: Number.parseInt(hex.slice(4, 6), 16),
      a: hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1,
    };
  }

  const match = /^rgba?\(\s*(.*?)\s*\)$/s.exec(value);
  if (!match) return null;
  const args = match[1];
  let channels: string[];
  let alpha: string | undefined;
  if (args.includes(",")) {
    channels = args.split(",").map((token) => token.trim());
    if (channels.length === 4) alpha = channels.pop();
  } else {
    const parts = args.split("/");
    if (parts.length > 2) return null;
    channels = parts[0].trim().split(/\s+/);
    alpha = parts[1]?.trim();
  }
  if (channels.length !== 3) return null;
  const [r, g, b] = channels.map((token) => component(token, 255));
  const a = alpha === undefined ? 1 : component(alpha, 1);
  return [r, g, b, a].every(Number.isFinite) ? { r, g, b, a } : null;
}

export function compositeOver(fg: Rgba, bg: Rgba): Rgba {
  const remainder = bg.a * (1 - fg.a);
  const a = fg.a + remainder;
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: (fg.r * fg.a + bg.r * remainder) / a,
    g: (fg.g * fg.a + bg.g * remainder) / a,
    b: (fg.b * fg.a + bg.b * remainder) / a,
    a,
  };
}

export function relativeLuminance({ r, g, b }: Rgb): number {
  const linear = (channel: number) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function contrastRatio(fg: Rgb, bg: Rgb): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function rgbToHex({ r, g, b }: Rgb): string {
  return "#" + [r, g, b].map((channel) =>
    Math.round(clamp(channel, 255)).toString(16).padStart(2, "0")
  ).join("");
}

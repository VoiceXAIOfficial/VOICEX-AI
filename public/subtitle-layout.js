// Where subtitles go. The Mini App preview and the exported video both use this, so they match.

// Text height as a share of the video's shorter side.
export const SIZES = { small: 0.042, medium: 0.055, large: 0.085 };
// x is the centre of the subtitle and y its bottom edge, as shares of the frame.
export const DEFAULTS = { x: 0.5, y: 0.95, size: "medium", width: 0.88, align: "center" };
export const ALIGNMENTS = ["left", "center", "right"];

const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

/** A choice from untrusted values; anything missing or invalid becomes the default. */
export function placement(x, y, size, width, align) {
  const share = (v, fallback) => (v !== null && v !== "" && Number.isFinite(Number(v)) ? clamp(Number(v), 0, 1) : fallback);
  const boxWidth = width !== null && width !== "" && Number.isFinite(Number(width)) ? clamp(Number(width), 0.08, 1) : DEFAULTS.width;
  return {
    x: share(x, DEFAULTS.x),
    y: share(y, DEFAULTS.y),
    size: Object.hasOwn(SIZES, size) ? size : DEFAULTS.size,
    width: boxWidth,
    align: ALIGNMENTS.includes(align) ? align : DEFAULTS.align,
  };
}

/** The exported video's size: at most 1280px on the long side, with even dimensions for H.264. */
export function outputSize(width, height) {
  const scale = Math.min(1, 1280 / Math.max(width, height));
  return { width: 2 * Math.round((width * scale) / 2), height: 2 * Math.round((height * scale) / 2) };
}

/** Fit a choice to a frame, keeping two rows of text inside it. */
export function layout(width, height, choice = DEFAULTS) {
  const fontSize = Math.round(Math.min(width, height) * SIZES[choice.size]);
  const outline = Math.max(2, Math.round(fontSize / 12));
  const requestedWidth = Number(choice.width);
  const boxWidth = clamp(Number.isFinite(requestedWidth) ? requestedWidth : DEFAULTS.width, 0.08, 1);
  const x = clamp(choice.x, boxWidth / 2, 1 - boxWidth / 2);
  const y = clamp(choice.y, (2 * fontSize + outline) / height, 1 - outline / height);
  const maxChars = Math.max(2, Math.floor((boxWidth * width) / (fontSize * 0.75)));
  const align = ALIGNMENTS.includes(choice.align) ? choice.align : DEFAULTS.align;
  return { x, y, fontSize, outline, maxChars, boxWidth, align };
}

/** Resize one side of the subtitle box while keeping its opposite edge fixed. */
export function resizeSubtitleBox(choice, side, delta) {
  const width = clamp(Number.isFinite(Number(choice.width)) ? Number(choice.width) : DEFAULTS.width, 0.08, 1);
  const rawX = Number.isFinite(Number(choice.x)) ? Number(choice.x) : DEFAULTS.x;
  const center = clamp(rawX, width / 2, 1 - width / 2);
  const left = center - width / 2;
  const right = center + width / 2;
  const movement = Number.isFinite(Number(delta)) ? Number(delta) : 0;

  if (side === "left") {
    const nextLeft = clamp(left + movement, 0, right - 0.08);
    return { ...choice, x: (nextLeft + right) / 2, width: right - nextLeft };
  }
  if (side === "right") {
    const nextRight = clamp(right + movement, left + 0.08, 1);
    return { ...choice, x: (left + nextRight) / 2, width: nextRight - left };
  }
  throw new RangeError("Subtitle resize side must be left or right.");
}

export function subtitlePosition(width, height, choice = DEFAULTS) {
  const at = layout(width, height, choice);
  const anchor = { left: 1, center: 2, right: 3 }[at.align];
  const left = (at.x - at.boxWidth / 2) * width;
  const right = (at.x + at.boxWidth / 2) * width;
  const x = at.align === "left" ? left : at.align === "right" ? right : at.x * width;
  return { anchor, x, y: at.y * height, left, right };
}

/** Myanmar has few spaces, so wrap rows ourselves. */
export function wrap(text, max) {
  const graphemes = (s) => [...new Intl.Segmenter("my").segment(s)].length;
  const words = new Intl.Segmenter("my", { granularity: "word" });
  // Keep space-separated phrases whole; only a phrase wider than a row is cut between words.
  const pieces = text
    .trim()
    .split(/\s+/)
    .flatMap((phrase) => (graphemes(phrase) <= max ? [` ${phrase}`] : [...words.segment(phrase)].map((w, i) => (i ? "" : " ") + w.segment)));
  const rows = [""];
  for (const piece of pieces) {
    const row = rows[rows.length - 1];
    // Punctuation never starts a row.
    if (row && graphemes((row + piece).trim()) > max && !/^[၊။.,!?]+$/.test(piece)) rows.push(piece.trim());
    else rows[rows.length - 1] = row + piece;
  }
  return rows.map((r) => r.trim()).filter(Boolean);
}

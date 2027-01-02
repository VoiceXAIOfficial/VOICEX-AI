// Where subtitles go. The Mini App preview and the exported video both use this, so they match.

// Text height as a share of the video's shorter side.
export const SIZES = { small: 0.042, medium: 0.055, large: 0.085 };
// Shared line height used by both CSS preview and layout() row fitting.
export const LINE_HEIGHT = 1.35;
// libass scales Fontsize to (usWinAscent + usWinDescent) instead of CSS em-square.
// Measured from NotoSansMyanmar-Regular.ttf / Bold.ttf: (1324 + 860) / 1000 = 2.184.
export const ASS_FONT_SCALE = 2.184;
export const POSITIONS = ["top", "middle", "bottom"];
export const DEFAULTS = {
  x: 0.5,
  y: 0.8,
  size: "medium",
  fontScale: 1,
  width: 0.8,
  height: 0.2,
  align: "center",
  position: "bottom",
  visible: true,
};
export const ALIGNMENTS = ["left", "center", "right"];
export const DEFAULT_STYLE = "classic";
export const SUBTITLE_STYLES = {
  classic: {
    id: "classic",
    label: "Classic",
    primary: "&H00FFFFFF",
    outline: "&H00000000",
    back: "&H80000000",
    bold: 0,
    borderStyle: 1,
    shadow: 1,
  },
  highlight: {
    id: "highlight",
    label: "Highlight",
    primary: "&H004DE1FF",
    outline: "&H00000000",
    back: "&H80000000",
    bold: 1,
    borderStyle: 1,
    shadow: 2,
  },
  box: {
    id: "box",
    label: "Box",
    primary: "&H00FFFFFF",
    outline: "&H331C1412",
    back: "&H331C1412",
    bold: 0,
    borderStyle: 3,
    shadow: 0,
  },
  ice: {
    id: "ice",
    label: "Ice",
    primary: "&H00261710",
    outline: "&H14FFF7F0",
    back: "&H14FFF7F0",
    bold: 1,
    borderStyle: 3,
    shadow: 0,
  },
};
export const STYLE_NAMES = Object.keys(SUBTITLE_STYLES);
export const SNAP_THRESHOLD = 0.025;

export function normalizeSubtitleStyle(value) {
  return Object.hasOwn(SUBTITLE_STYLES, value) ? value : DEFAULT_STYLE;
}

/** Snap box center coordinates to the horizontal or vertical video center when close. */
export function snapToCenter(x, y, threshold = SNAP_THRESHOLD) {
  const snapX = Math.abs(x - 0.5) <= threshold;
  const snapY = Math.abs(y - 0.5) <= threshold;
  return { x: snapX ? 0.5 : x, y: snapY ? 0.5 : y, snapX, snapY };
}

/** Scale subtitle box size from a two-finger pinch ratio while keeping its center fixed. */
export function scaleSubtitlePinch(choice, scaleRatio) {
  const ratio = clamp(numberOr(scaleRatio, 1), 0.35, 3);
  const width = clamp(numberOr(choice.width, DEFAULTS.width), MIN_BOX_SIZE, 1);
  const height = clamp(numberOr(choice.height, DEFAULTS.height), MIN_BOX_SIZE, 1);
  const x = clamp(numberOr(choice.x, DEFAULTS.x), width / 2, 1 - width / 2);
  const y = clamp(numberOr(choice.y, positionCenter(choice.position)), height / 2, 1 - height / 2);
  const maxWidth = Math.min(1, x * 2, (1 - x) * 2);
  const maxHeight = Math.min(1, y * 2, (1 - y) * 2);
  return {
    ...choice,
    x,
    y,
    width: clamp(width * ratio, MIN_BOX_SIZE, maxWidth),
    height: clamp(height * ratio, MIN_BOX_SIZE, maxHeight),
  };
}

const clamp = (v, min, max) => Math.min(Math.max(v, min), max);
const MIN_BOX_SIZE = 0.08;
export const positionCenter = (position) => ({ top: 0.2, middle: 0.5, bottom: 0.8 })[position] ?? DEFAULTS.y;
const numberOr = (value, fallback) =>
  value !== null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : fallback;

/** A choice from untrusted values; anything missing or invalid becomes the default. */
export function placement(x, y, size, width, align, height, position, visible, fontScale) {
  const boxWidth = clamp(numberOr(width, DEFAULTS.width), MIN_BOX_SIZE, 1);
  const boxHeight = clamp(numberOr(height, DEFAULTS.height), MIN_BOX_SIZE, 1);
  const selectedSize = Object.hasOwn(SIZES, size) ? size : DEFAULTS.size;
  const legacyScale = SIZES[selectedSize] / SIZES.medium;
  const normalizedPosition = POSITIONS.includes(position) ? position : DEFAULTS.position;
  return {
    x: clamp(numberOr(x, DEFAULTS.x), boxWidth / 2, 1 - boxWidth / 2),
    y: clamp(numberOr(y, positionCenter(normalizedPosition)), boxHeight / 2, 1 - boxHeight / 2),
    size: selectedSize,
    fontScale: clamp(numberOr(fontScale, legacyScale), 0.5, 2),
    width: boxWidth,
    height: boxHeight,
    align: ALIGNMENTS.includes(align) ? align : DEFAULTS.align,
    position: normalizedPosition,
    visible: visible !== false && visible !== "false" && visible !== "0",
  };
}

/** The exported video's size: at most 1280px on the long side, with even dimensions for H.264. */
export function outputSize(width, height) {
  const scale = Math.min(1, 1280 / Math.max(width, height));
  return { width: 2 * Math.round((width * scale) / 2), height: 2 * Math.round((height * scale) / 2) };
}

/** Fit a subtitle box and its text to a frame. */
export function layout(width, height, choice = DEFAULTS) {
  const legacyScale = SIZES[Object.hasOwn(SIZES, choice.size) ? choice.size : DEFAULTS.size] / SIZES.medium;
  const fontScale = clamp(numberOr(choice.fontScale, legacyScale), 0.5, 2);
  const fontSize = Math.round(Math.min(width, height) * SIZES.medium * fontScale);
  const outline = Math.max(2, Math.round(fontSize / 12));
  const boxWidth = clamp(numberOr(choice.width, DEFAULTS.width), MIN_BOX_SIZE, 1);
  const boxHeight = clamp(numberOr(choice.height, DEFAULTS.height), MIN_BOX_SIZE, 1);
  const x = clamp(numberOr(choice.x, DEFAULTS.x), boxWidth / 2, 1 - boxWidth / 2);
  const y = clamp(numberOr(choice.y, positionCenter(choice.position)), boxHeight / 2, 1 - boxHeight / 2);
  const maxChars = Math.max(2, Math.floor((boxWidth * width) / (fontSize * 0.85)));
  const align = ALIGNMENTS.includes(choice.align) ? choice.align : DEFAULTS.align;
  const position = POSITIONS.includes(choice.position) ? choice.position : DEFAULTS.position;
  const maxRows = Math.max(1, Math.floor((boxHeight * height) / (fontSize * LINE_HEIGHT)));
  return { x, y, fontSize, fontScale, outline, maxChars, maxRows, boxWidth, boxHeight, align, position };
}

export function nearestPosition(y) {
  return y < 1 / 3 ? "top" : y > 2 / 3 ? "bottom" : "middle";
}

/** Adjust one box dimension while keeping its center fixed. */
export function setSubtitleBoxDimension(choice, dimension, value) {
  if (dimension !== "width" && dimension !== "height") {
    throw new RangeError("Subtitle box dimension must be width or height.");
  }
  const width = clamp(numberOr(choice.width, DEFAULTS.width), MIN_BOX_SIZE, 1);
  const height = clamp(numberOr(choice.height, DEFAULTS.height), MIN_BOX_SIZE, 1);
  const x = clamp(numberOr(choice.x, DEFAULTS.x), width / 2, 1 - width / 2);
  const y = clamp(numberOr(choice.y, positionCenter(choice.position)), height / 2, 1 - height / 2);
  const center = dimension === "width" ? x : y;
  const maxSize = Math.min(1, center * 2, (1 - center) * 2);
  const nextSize = clamp(numberOr(value, dimension === "width" ? width : height), MIN_BOX_SIZE, maxSize);
  return { ...choice, x, y, width: dimension === "width" ? nextSize : width, height: dimension === "height" ? nextSize : height };
}

/** Resize symmetrically around the subtitle box center. */
export function resizeSubtitleBox(choice, handle, deltaX, deltaY) {
  if (!/^(n|e|s|w|ne|nw|se|sw)$/.test(handle)) {
    throw new RangeError("Subtitle resize handle is invalid.");
  }
  const width = clamp(numberOr(choice.width, DEFAULTS.width), MIN_BOX_SIZE, 1);
  const height = clamp(numberOr(choice.height, DEFAULTS.height), MIN_BOX_SIZE, 1);
  const x = clamp(numberOr(choice.x, DEFAULTS.x), width / 2, 1 - width / 2);
  const y = clamp(numberOr(choice.y, positionCenter(choice.position)), height / 2, 1 - height / 2);
  const dx = numberOr(deltaX, 0);
  const dy = numberOr(deltaY, 0);
  const maxWidth = Math.min(1, x * 2, (1 - x) * 2);
  const maxHeight = Math.min(1, y * 2, (1 - y) * 2);
  const nextWidth = /e/.test(handle) ? width + 2 * dx : /w/.test(handle) ? width - 2 * dx : width;
  const nextHeight = /s/.test(handle) ? height + 2 * dy : /n/.test(handle) ? height - 2 * dy : height;
  return {
    ...choice,
    x,
    y,
    width: clamp(nextWidth, MIN_BOX_SIZE, maxWidth),
    height: clamp(nextHeight, MIN_BOX_SIZE, maxHeight),
  };
}

export function subtitlePosition(width, height, choice = DEFAULTS) {
  const at = layout(width, height, choice);
  const horizontalAnchor = { left: 1, center: 2, right: 3 }[at.align];
  const verticalAnchor = { bottom: 0, middle: 3, top: 6 }[at.position];
  const left = (at.x - at.boxWidth / 2) * width;
  const right = (at.x + at.boxWidth / 2) * width;
  const top = (at.y - at.boxHeight / 2) * height;
  const bottom = (at.y + at.boxHeight / 2) * height;
  const x = at.align === "left" ? left : at.align === "right" ? right : at.x * width;
  const y = at.position === "top" ? top : at.position === "bottom" ? bottom : at.y * height;
  return { anchor: verticalAnchor + horizontalAnchor, x, y, left, top, right, bottom };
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

// Where subtitles go. The Mini App preview and the exported video both use this, so they match.

// Text height as a share of the video's shorter side.
export const SIZES = { small: 0.042, medium: 0.055, large: 0.085 };
// x is the centre of the subtitle and y its bottom edge, as shares of the frame.
export const DEFAULTS = { x: 0.5, y: 0.95, size: "medium" };

const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

/** A choice from untrusted values; anything missing or invalid becomes the default. */
export function placement(x, y, size) {
  const share = (v, fallback) => (v !== null && v !== "" && Number.isFinite(Number(v)) ? clamp(Number(v), 0, 1) : fallback);
  return { x: share(x, DEFAULTS.x), y: share(y, DEFAULTS.y), size: Object.hasOwn(SIZES, size) ? size : DEFAULTS.size };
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
  // A character is at most about half the font size wide. Rows get shorter towards the
  // sides so they stay in the frame, but never below ten characters.
  const char = 0.5 * fontSize;
  const narrowest = Math.min(0.88, (10 * char) / width);
  const x = clamp(choice.x, narrowest / 2 + 0.02, 0.98 - narrowest / 2);
  const box = clamp(2 * Math.min(x, 1 - x) - 0.04, narrowest, 0.88);
  const y = clamp(choice.y, (2 * fontSize + outline) / height, 1 - outline / height);
  const longest = Math.max(12, Math.floor((width * 0.88) / (fontSize * 0.75)));
  const maxChars = Math.max(10, Math.min(longest, Math.floor((box * width) / char + 0.001)));
  return { x, y, fontSize, outline, maxChars };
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

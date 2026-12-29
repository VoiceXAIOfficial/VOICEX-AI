export const MAX_BLUR_REGIONS = 20;
export const MIN_BLUR_SIZE = 0.04;
export const DEFAULT_BLUR_STRENGTH = 12;

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
const number = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

export function normalizeBlurRegions(regions) {
  if (!Array.isArray(regions)) return [];
  return regions.slice(0, MAX_BLUR_REGIONS).map((region) => {
    const width = clamp(number(region?.width, 0.28), MIN_BLUR_SIZE, 1);
    const height = clamp(number(region?.height, 0.24), MIN_BLUR_SIZE, 1);
    const x = clamp(number(region?.x, 0.36), 0, 1 - width);
    const y = clamp(number(region?.y, 0.35), 0, 1 - height);
    const strength = clamp(Math.round(number(region?.strength, DEFAULT_BLUR_STRENGTH)), 1, 40);
    return { x, y, width, height, strength };
  });
}

export function videoFilterGraph(width, height, inputRegions = [], burn = false) {
  const w = Math.max(2, Math.round(width));
  const h = Math.max(2, Math.round(height));
  const regions = normalizeBlurRegions(inputRegions);
  const filters = [];
  let current = "base0";

  if (!regions.length) {
    filters.push(`[0:v:0]scale=${w}:${h},setsar=1[${current}]`);
  } else {
    const splitOutputs = [`[${current}]`, ...regions.map((_, i) => `[source${i}]`)].join("");
    filters.push(`[0:v:0]scale=${w}:${h},setsar=1,split=${regions.length + 1}${splitOutputs}`);
    for (const [i, region] of regions.entries()) {
      const x = Math.min(Math.round(region.x * w), w - 2);
      const y = Math.min(Math.round(region.y * h), h - 2);
      const cropWidth = Math.max(2, Math.min(Math.round(region.width * w), w - x));
      const cropHeight = Math.max(2, Math.min(Math.round(region.height * h), h - y));
      const blurred = `blur${i}`;
      const next = `base${i + 1}`;
      filters.push(`[source${i}]crop=${cropWidth}:${cropHeight}:${x}:${y},gblur=sigma=${region.strength}:steps=2[${blurred}]`);
      filters.push(`[${current}][${blurred}]overlay=${x}:${y}:shortest=1[${next}]`);
      current = next;
    }
  }

  filters.push(`[${current}]${burn ? "ass=subtitles.ass," : ""}format=yuv420p[video]`);
  return filters.join(";");
}

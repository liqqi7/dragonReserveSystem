// Sample the visible band between the navigation and the invitation title.
// One 50 × 31 sample covers 14%–76% of the aspectFill artwork.
const WIDTH = 50;
const HEIGHT = 31;

function tone(hue, saturation, target) {
  // Keep the luminance of each stop stable for white text, even on bright artwork.
  let low = 0, high = 1, rgb;
  for (let i = 0; i < 16; i++) {
    const light = (low + high) / 2;
    const amplitude = saturation * Math.min(light, 1 - light);
    rgb = [0, 8, 4].map(offset => {
      const k = (offset + hue * 12) % 12;
      return light - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    });
    const [r, g, b] = rgb.map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    if (.2126 * r + .7152 * g + .0722 * b < target) low = light;
    else high = light;
  }
  return "#" + rgb.map(v => Math.round(v * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
}

function paletteFromPixels(pixels) {
  const bins = new Array(36).fill(0);
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const delta = max - min, light = (max + min) / 510;
    if (delta / 255 < .07 || light < .08 || light > .93) continue;
    const sector = max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
    const y = 15 + 2 * (Math.floor(i / (4 * WIDTH)) % HEIGHT);
    const weight = (delta / 255) ** .6 * (1 - Math.abs(y - 53) / 65) * pixels[i + 3] / 255;
    bins[Math.round(6 * sector + 36) % 36] += weight;
  }
  // Smooth nearby hues instead of averaging opposite colours into grey.
  const scores = bins.map((v, i) => bins[(i + 35) % 36] + 2 * v + bins[(i + 1) % 36]);
  const peak = scores.indexOf(Math.max(...scores));
  const offset = (bins[(peak + 1) % 36] - bins[(peak + 35) % 36]) / (scores[peak] || 1);
  const hue = ((peak + offset + 36) % 36) / 36;
  const frames = pixels.length / (4 * WIDTH * HEIGHT);
  const strength = Math.min(1, bins.reduce((a, b) => a + b, 0) / (400 * frames));
  return [[.43, .065], [.39, .040], [.34, .020], [.30, .010]]
    .map(([saturation, target]) => tone(hue, saturation * strength, target));
}

const palettes = new Map();
const pending = new Map();

function paletteKey(src, home) {
  return home ? "home:" + src : src;
}

function sampleCover(src, homeSampler) {
  const key = paletteKey(src, homeSampler);
  if (palettes.has(key)) return Promise.resolve(palettes.get(key));
  if (pending.has(key)) return pending.get(key);
  const task = new Promise(resolve => {
    let canvas, image, done = false;
    const finish = palette => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (image) image.onload = image.onerror = null;
      if (canvas) canvas.width = canvas.height = 0;
      if (palette) {
        if (palettes.size >= 24) palettes.delete(palettes.keys().next().value);
        palettes.set(key, palette);
      }
      resolve(palette);
    };
    const timer = setTimeout(() => finish(null), 2500);
    try {
      canvas = wx.createOffscreenCanvas({ type: "2d", width: WIDTH, height: homeSampler ? 43 : HEIGHT });
      image = canvas.createImage();
      image.onerror = () => finish(null);
      image.onload = () => {
        if (done) return;
        try {
          const { width, height } = image;
          if (!(width > 0 && height > 0)) return finish(null);
          const scale = Math.min(width / 750, height / 711.54);
          const w = 750 * scale, h = 711.54 * scale;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(image, (width - w) / 2, height / 2 - .36 * h, w, .62 * h, 0, 0, WIDTH, HEIGHT);
          const { data } = ctx.getImageData(0, 0, WIDTH, HEIGHT);
          if (data.length !== WIDTH * HEIGHT * 4) return finish(null);
          if (!homeSampler) return finish(paletteFromPixels(data));
          // Home poster samples span 4%–90% of its visible height.
          const unit = Math.min(width / 316, height / 347);
          ctx.clearRect(0, 0, WIDTH, 43);
          ctx.drawImage(image, (width - 316 * unit) / 2, height / 2 - .46 * 347 * unit,
            316 * unit, .86 * 347 * unit, 0, 0, WIDTH, 43);
          finish(homeSampler(data, ctx.getImageData(0, 0, WIDTH, 43).data));
        } catch (_) { finish(null); }
      };
      image.src = src;
    } catch (_) { finish(null); }
  }).finally(() => pending.delete(key));
  pending.set(key, task);
  return task;
}

module.exports = { tone, paletteFromPixels, sampleCover, cachedPalette: (src, home) => palettes.get(paletteKey(src, home)) };

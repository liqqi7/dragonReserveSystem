// Home uses the invitation crop for the main hue and the visible 316 × 347
// poster crop to distinguish coloured ink from white paper.
const { paletteFromPixels, tone, sampleCover, cachedPalette } = require("./invitePalette");

function hsl(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const delta = max - min, light = (max + min) / 510;
  const sector = !delta ? 0 : max === r ? (g - b) / delta :
    max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
  return [((sector + 6) % 6) / 6, delta / (255 * (1 - Math.abs(2 * light - 1)) || 1), light];
}

function smooth(bins, weight) {
  return bins.map((v, i) => v + weight * (bins[(i + 1) % 36] + bins[(i + 35) % 36]));
}

function paperPalette(pixels) {
  const bins = Array(36).fill(0);
  let white = 0, total = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3] / 255;
    total += alpha;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const min = Math.min(r, g, b), delta = Math.max(r, g, b) - min;
    if (min > 216 && delta < 40) white += alpha;
    if (delta < 25) continue;
    const [h, s, l] = hsl(r, g, b);
    if (l < .095 || l > .92) continue;
    // Reduce the influence of muted shadows and yellows that darken to olive.
    const weight = (delta / 255) ** .22 * (h > .09 && h < .19 ? .55 : 1)
      * (.08 + .92 * Math.min(1, Math.max(0, (s - .16) / .17)));
    bins[Math.round(h * 36) % 36] += weight * alpha;
  }
  if (!total || white / total < .55) return null;
  const scores = smooth(bins, .56);
  const best = Math.max(...scores), peak = scores.indexOf(best);
  if (best < total * .003) return null;
  const h = (peak + (bins[(peak + 1) % 36] - bins[(peak + 35) % 36]) * .56 / best) / 36;
  const accents = scores.map((v, i) => Math.abs(i - peak) > 3 && Math.abs(i - peak) < 33 ? v : 0);
  const second = Math.max(...accents);
  const accent = second > best * .18 ? accents.indexOf(second) / 36 : h + .074;
  const shift = h < .105 || h > .93 ? -.065 : .055;
  const s = .68 + Math.min(.11, best / total);
  return [tone(h + shift * .44, s * .78, .032), tone(h, s, .206),
    tone(h + shift * .3, s * .92, .104), tone(h + shift * .66, s * .78, .047),
    tone(h + shift, s * .61, .012), tone(h + shift * .54, s * .85, .059),
    tone(h + shift, s * .76, .025), tone(accent, .88, .33)];
}

function homePalette(pixels, poster) {
  const paper = paperPalette(poster);
  if (paper) return paper;
  const primary = paletteFromPixels(pixels)[0];
  const [h, saturation] = hsl(...primary.slice(1).match(/../g).map(hex => parseInt(hex, 16)));
  const bins = Array(36).fill(0);
  for (let i = 0; i < pixels.length; i += 4) {
    const [a, b, l] = hsl(pixels[i], pixels[i + 1], pixels[i + 2]);
    const d = Math.abs(a - h);
    if (b < .12 || l < .09 || l > .94 || Math.min(d, 1 - d) < .082) continue;
    bins[Math.round(a * 36) % 36] += b * (1 - Math.abs(l - .55)) * pixels[i + 3] / 255;
  }
  const scores = smooth(bins, .5), peak = Math.max(...scores);
  const accent = peak > pixels.length / 4 * .025 ? scores.indexOf(peak) / 36 : h;
  const distance = ((accent - h + 1.5) % 1) - .5;
  const shift = distance * Math.max(0, 1 - Math.abs(distance) * 2);
  const s = Math.min(.7, .26 + .9 * saturation);
  return [tone(h, s, .036), tone(h, s * .90, .202),
    tone(h + shift * .30, s * .90, .104), tone(h + shift * .45, s * .81, .044),
    tone(h + shift * .6, s * .65, .012), tone(h + shift * .2, s * .87, .064),
    tone(h + shift * .5, s * .80, .028), tone(accent, s, .325)];
}

const presets = require("./homeColors");
const fallback = ["#36273E", "#805268", "#53384F", "#35233D", "#191625", "#4E3046", "#2B2039", "#CA877F"];

function homeTheme(id, src) {
  const palette = (Object.prototype.hasOwnProperty.call(presets, id) && presets[id]) ||
    (src && cachedPalette(src, true)) || fallback;
  const [top, light, middle, low, base, shade, foot, glow] = palette;
  return {
    homeGlow: 'radial-gradient(circle at 98% 21%, ' + glow + '89 0%, ' + glow + '00 48%)',
    homeLight: 'radial-gradient(circle at 2% 60%, ' + light + '89 0%, ' + light + '00 40%)',
    homeWash: 'linear-gradient(180deg, ' + top + ' 0%, ' + light + ' 32%, ' + middle + ' 54%, ' + low + ' 81%, ' + base + ' 100%)',
    homeShade: 'linear-gradient(180deg, ' + foot + '22 0%, ' + shade + '00 33%, ' + shade +
      '18 47%, ' + shade + '72 60%, ' + shade + 'DA 74%, ' + shade + 'FA 90%, ' + shade + ' 98%)',
    homeFoot: 'linear-gradient(180deg, ' + shade + ' 0%, ' + foot + 'F5 100%)',
    homeBase: shade,
    homeEdge: foot
  };
}

function sampleHomeCover(src) {
  return sampleCover(src, homePalette);
}

module.exports = { homePalette, paperPalette, homeTheme, sampleHomeCover, presets };

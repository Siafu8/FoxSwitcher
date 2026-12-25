// Значок в трее: лиса и полоска остатка. Рисуется точками под каждый масштаб экрана.
'use strict';
const path = require('node:path');

const SCALES = [[1, 16], [1.25, 20], [1.5, 24], [2, 32], [3, 48]];
const LEVELS = { good: [0xff, 0x8a, 0x1f], low: [0xff, 0x5a, 0x52] };

// Полоска снизу: сколько осталось у активного аккаунта. bitmap идёт в порядке BGRA.
function drawLevel(bitmap, size, left) {
  if (left == null) return bitmap;
  const out = Buffer.from(bitmap), thick = Math.max(2, Math.round(size / 7)), top = size - thick, edge = Math.round(size * Math.max(0, Math.min(100, left)) / 100), color = left < 15 ? LEVELS.low : LEVELS.good;
  for (let y = top - 1; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    if (y < top) { out[i + 3] = 0; continue; } // просвет между лисой и полоской
    const [r, g, b] = x < Math.max(left > 0 ? 1 : 0, edge) ? color : [0x55, 0x5d, 0x69];
    out[i] = b; out[i + 1] = g; out[i + 2] = r; out[i + 3] = 0xff;
  }
  return out;
}

function trayImage(nativeImage, left) {
  const image = nativeImage.createEmpty();
  for (const [scaleFactor, size] of SCALES) {
    const base = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'tray', `fox-${size}.png`));
    if (base.isEmpty()) continue;
    image.addRepresentation({ scaleFactor, width: size, height: size, buffer: nativeImage.createFromBitmap(drawLevel(base.toBitmap(), size, left), { width: size, height: size }).toPNG() });
  }
  return image;
}

// Цветная точка аккаунта для меню.
function dotImage(nativeImage, hex) {
  const image = nativeImage.createEmpty(), value = parseInt(hex.slice(1), 16);
  for (const [scaleFactor, size] of SCALES) {
    const buffer = Buffer.alloc(size * size * 4), c = (size - 1) / 2, r = size * .34;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const cover = Math.max(0, Math.min(1, r + .5 - Math.hypot(x - c, y - c))), i = (y * size + x) * 4; buffer[i] = (value & 255) * cover; buffer[i + 1] = (value >> 8 & 255) * cover; buffer[i + 2] = (value >> 16) * cover; buffer[i + 3] = 255 * cover; }
    image.addRepresentation({ scaleFactor, width: size, height: size, buffer: nativeImage.createFromBitmap(buffer, { width: size, height: size }).toPNG() });
  }
  return image;
}

module.exports = { trayImage, dotImage, drawLevel };

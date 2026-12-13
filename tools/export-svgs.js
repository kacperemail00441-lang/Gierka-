#!/usr/bin/env node
/* Exports every vehicle in js/models.js as a standalone SVG (assets/models/*.svg)
 * plus a preview sheet (assets/models/sheet.svg).  Usage:  node tools/export-svgs.js
 * Import the SVGs into Figma / Inkscape / Blender (as curves) or use them as <img> sprites.
 */
const fs = require('fs');
const path = require('path');
const Models = require('../classic/js/models.js');

const SIZE = { car: [44, 84], police: [44, 84], ambulance: [48, 100], truck: [52, 132], bus: [54, 156] };
const COLORS = { car: '#3b82f6', police: '#1d2026', ambulance: '#f4f6f8', truck: '#22c55e', bus: '#f5b82e' };
const outDir = path.join(__dirname, '..', 'assets', 'models');
fs.mkdirSync(outDir, { recursive: true });

const f = n => +n.toFixed(2);
function group(type, ox = 0, oy = 0, k = 1) {
  const [w, h] = SIZE[type], sx = (w / 2.2) * k, sy = (h / 2) * k;
  return Models.build(type, COLORS[type], 0)
    .map(q => `    <polygon points="${q.p.map(([x, y]) => `${f(ox + x * sx)},${f(oy + y * sy)}`).join(' ')}" fill="${q.fill}" stroke="${q.fill}" stroke-width="0.6"/>`)
    .join('\n');
}

for (const type of Models.TYPES) {
  const k = 3, [w, h] = SIZE[type], W = Math.ceil(w * k) + 20, H = Math.ceil(h * k) + 20;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">\n  <title>${type} (top-down, front is up)</title>\n  <g>\n${group(type, W / 2, H / 2, k)}\n  </g>\n</svg>\n`;
  fs.writeFileSync(path.join(outDir, `${type}.svg`), svg);
}

// sheet
const k = 2, W = 560, H = 360;
let sheet = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">\n  <rect width="${W}" height="${H}" fill="#3c414c"/>\n`;
Models.TYPES.forEach((t, i) => { sheet += `  <g>\n${group(t, 60 + i * 110, 190, k)}\n  </g>\n`; });
sheet += '</svg>\n';
fs.writeFileSync(path.join(outDir, 'sheet.svg'), sheet);
console.log('Wrote', Models.TYPES.length, 'SVGs + sheet.svg to', outDir);

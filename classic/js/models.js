/* Low-poly vehicle models.
 * Every vehicle is a list of flat-shaded polygons in a normalised box:
 * x in [-1, 1] (left..right), y in [-1, 1] (front..rear). Front is at y = -1.
 * Models.build(type, color, t) -> [{ p: [[x,y],...], fill: 'rgb(...)' }, ...]
 * Works in the browser (global `Models`) and in Node (module.exports) for SVG export.
 */
const Models = (() => {
  const hex = c => { c = c.replace('#', ''); return [0, 2, 4].map(i => parseInt(c.slice(i, i + 2), 16)); };
  const shade = (c, s) => {
    const [r, g, b] = hex(c).map(v => Math.max(0, Math.min(255, Math.round(v * s))));
    return `rgb(${r},${g},${b})`;
  };
  const mir = p => p.map(([x, y]) => [-x, y]);

  const GLASS = '#2b3a4a', GLASS_L = '#41576d', TIRE = '#15181d';
  const HEAD = '#ffe9a0', TAIL = '#ff3b3b';

  function build(type, color = '#3b82f6', t = 0) {
    const out = [];
    const add = (p, c, s = 1) => out.push({ p, fill: shade(c, s) });
    // symmetric pair: left side lit, right side darker
    const pair = (p, c, sl = 1.15, sr = 0.88) => { add(p, c, sl); add(mir(p), c, sr); };
    const wheels = (ys, hl) => ys.forEach(y => pair([[-1.13, y - hl], [-0.95, y - hl], [-0.95, y + hl], [-1.13, y + hl]], TIRE, 1, 1));
    const lights = (fy, ry) => {
      pair([[-0.92, fy], [-0.55, fy - 0.02], [-0.55, fy + 0.1], [-0.92, fy + 0.12]], HEAD, 1, 1);
      pair([[-0.92, ry], [-0.5, ry - 0.02], [-0.5, ry - 0.1], [-0.92, ry - 0.1]], TAIL, 1, 1);
    };

    // shared car-like body (hatchback silhouette)
    const carBody = (c, roofC = c, roofL = 1.2, roofR = 0.95) => {
      wheels([-0.6, 0.55], 0.17);
      add([[-1, -0.7], [-0.7, -1], [0.7, -1], [1, -0.7], [1, 0.8], [0.75, 1], [-0.75, 1], [-1, 0.8]], c, 1);
      add([[-1, -0.7], [-0.7, -1], [0, -1], [0, -0.55]], c, 1.12);
      add([[0, -1], [0.7, -1], [1, -0.7], [0, -0.55]], c, 0.88);
      add([[-0.8, -0.5], [0.8, -0.5], [0.7, -0.2], [-0.7, -0.2]], GLASS_L);
      add([[-0.8, -0.2], [0, -0.2], [0, 0.45], [-0.8, 0.45]], roofC, roofL);
      add([[0, -0.2], [0.8, -0.2], [0.8, 0.45], [0, 0.45]], roofC, roofR);
      add([[-0.75, 0.45], [0.75, 0.45], [0.85, 0.7], [-0.85, 0.7]], GLASS);
      add([[-0.85, 0.7], [0.85, 0.7], [0.75, 1], [-0.75, 1]], c, 0.82);
      lights(-0.96, 0.95);
    };

    switch (type) {
      case 'car':
        carBody(color);
        break;

      case 'police': {
        carBody('#1d2026', '#f2f4f7', 1, 0.86);
        const on = Math.floor(t * 6) % 2 === 0;
        add([[-0.6, -0.12], [-0.02, -0.12], [-0.02, 0.06], [-0.6, 0.06]], on ? '#ff2b2b' : '#661111');
        add([[0.02, -0.12], [0.6, -0.12], [0.6, 0.06], [0.02, 0.06]], on ? '#1a2a66' : '#3b6bff');
        break;
      }

      case 'ambulance': {
        carBody('#f4f6f8', '#ffffff', 1, 0.9);
        add([[-1, 0.62], [1, 0.62], [1, 0.8], [-1, 0.8]], '#d83b3b');
        add([[-0.14, -0.05], [0.14, -0.05], [0.14, 0.4], [-0.14, 0.4]], '#2f7fd6');
        add([[-0.4, 0.1], [0.4, 0.1], [0.4, 0.24], [-0.4, 0.24]], '#2f7fd6');
        const on = Math.floor(t * 6) % 2 === 0;
        add([[-0.8, -0.38], [-0.05, -0.38], [-0.05, -0.24], [-0.8, -0.24]], on ? '#ff2b2b' : '#661111');
        add([[0.05, -0.38], [0.8, -0.38], [0.8, -0.24], [0.05, -0.24]], on ? '#3b6bff' : '#1a2a66');
        break;
      }

      case 'truck': {
        wheels([-0.8], 0.1); wheels([0.25, 0.75], 0.1);
        add([[-1, -1], [1, -1], [1, -0.5], [-1, -0.5]], '#e9edf2');
        add([[-1, -1], [0, -1], [0, -0.7], [-1, -0.7]], '#e9edf2', 1.05);
        add([[0, -1], [1, -1], [1, -0.7], [0, -0.7]], '#e9edf2', 0.85);
        add([[-0.85, -0.8], [0.85, -0.8], [0.8, -0.6], [-0.8, -0.6]], GLASS_L);
        add([[-1, -0.45], [0, -0.45], [0, 1], [-1, 1]], color, 1.12);
        add([[0, -0.45], [1, -0.45], [1, 1], [0, 1]], color, 0.86);
        add([[-0.06, -0.45], [0.06, -0.45], [0.06, 1], [-0.06, 1]], color, 1.35);
        add([[-1, -0.45], [1, -0.45], [1, -0.38], [-1, -0.38]], color, 0.65);
        lights(-0.98, 0.97);
        break;
      }

      case 'bus': {
        wheels([-0.7, 0.55], 0.09);
        add([[-1, -0.95], [-0.92, -1], [0.92, -1], [1, -0.95], [1, 0.95], [0.92, 1], [-0.92, 1], [-1, 0.95]], color, 1);
        add([[-0.88, -0.93], [0.88, -0.93], [0.8, -0.78], [-0.8, -0.78]], GLASS_L);
        add([[-0.85, -0.74], [0, -0.74], [0, 0.9], [-0.85, 0.9]], color, 1.15);
        add([[0, -0.74], [0.85, -0.74], [0.85, 0.9], [0, 0.9]], color, 0.92);
        pair([[-1, -0.7], [-0.86, -0.7], [-0.86, 0.8], [-1, 0.8]], GLASS, 1, 0.85);
        add([[-0.45, -0.45], [0.45, -0.45], [0.45, -0.25], [-0.45, -0.25]], color, 1.3);
        add([[-0.45, 0.2], [0.45, 0.2], [0.45, 0.4], [-0.45, 0.4]], color, 1.3);
        add([[-0.85, 0.9], [0.85, 0.9], [0.92, 1], [-0.92, 1]], color, 0.78);
        lights(-0.98, 0.97);
        break;
      }
      default: throw new Error('Unknown model: ' + type);
    }
    return out;
  }

  return { build, shade, TYPES: ['car', 'truck', 'bus', 'ambulance', 'police'] };
})();

if (typeof module !== 'undefined') module.exports = Models;

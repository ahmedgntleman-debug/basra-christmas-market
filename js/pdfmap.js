// PDF floor plans: render page 1 to an image for the map, and find tables (a round or square shape
// with small chair shapes around it) so they can be added to the map with their number of chairs.
const loaded = {};
function loadScript(src) {
  return loaded[src] ||= new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => { delete loaded[src]; rej(new Error('تعذر تحميل قارئ PDF')); };
    document.head.append(s);
  });
}
async function lib() {
  if (typeof window === 'undefined') return globalThis.pdfjsLib;
  await loadScript('vendor/pdf.min.js');
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.js', location.href).href;
  return window.pdfjsLib;
}
export const isPdf = file => file && (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || ''));

// ---- geometry extraction from the operator list ----
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
export function extractShapes(opList, OPS, viewportTransform, tol = 0.4) {
  const shapes = [], strokes = [];
  let ctm = [1, 0, 0, 1, 0, 0]; const stack = [];
  let pending = null;
  const PAINT = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const tp = (x, y) => { const m = mul(viewportTransform, ctm); return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; };
  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i], args = opList.argsArray[i];
    if (fn === OPS.save) { stack.push(ctm); continue; }
    if (fn === OPS.restore) { ctm = stack.pop() || [1, 0, 0, 1, 0, 0]; continue; }
    if (fn === OPS.transform) { ctm = mul(ctm, args); continue; }
    if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm); if (args?.[0]) ctm = mul(ctm, args[0]); continue; }
    if (fn === OPS.paintFormXObjectEnd) { ctm = stack.pop() || [1, 0, 0, 1, 0, 0]; continue; }
    if (fn === OPS.constructPath) {
      const [ops, coords] = args; let c = 0; const sub = []; let cur = null; let curves = 0;
      for (const op of ops) {
        if (op === OPS.moveTo) { cur = [tp(coords[c], coords[c + 1])]; sub.push(cur); c += 2; }
        else if (op === OPS.lineTo) { (cur ||= (sub.push([]), sub[sub.length - 1])).push(tp(coords[c], coords[c + 1])); c += 2; }
        else if (op === OPS.curveTo) { cur?.push(tp(coords[c], coords[c + 1]), tp(coords[c + 2], coords[c + 3]), tp(coords[c + 4], coords[c + 5])); c += 6; curves++; }
        else if (op === OPS.curveTo2 || op === OPS.curveTo3) { cur?.push(tp(coords[c], coords[c + 1]), tp(coords[c + 2], coords[c + 3])); c += 4; curves++; }
        else if (op === OPS.rectangle) {
          const [x, y, w, hh] = coords.slice(c, c + 4); cur = [tp(x, y), tp(x + w, y), tp(x + w, y + hh), tp(x, y + hh)]; sub.push(cur); c += 4;
        }
      }
      const pts = sub.flat();
      if (pending && pending.length) pending.push(...pts); else pending = pts;
      pending.curves = (pending.curves || 0) + curves;
      continue;
    }
    if (PAINT.has(fn) || fn === OPS.endPath) {
      const isStroke = fn === OPS.stroke || fn === OPS.closeStroke;
      if (pending && pending.length >= 2 && isStroke) { strokes.push(pending); pending = null; continue; }
      if (pending && pending.length >= 3 && fn !== OPS.endPath) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const [x, y] of pending) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
        shapes.push({ x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, curves: pending.curves || 0 });
      }
      pending = null;
    }
  }
  // CAD exports draw every line on its own: join strokes that share end points into one shape
  const parent = strokes.map((_, i) => i);
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const ends = new Map(); const k = (x, y) => Math.round(x / tol) + ',' + Math.round(y / tol);
  strokes.forEach((p, i) => {
    for (const q of [p[0], p[p.length - 1]]) {
      const kk = k(q[0], q[1]);
      if (ends.has(kk)) parent[find(i)] = find(ends.get(kk)); else ends.set(kk, i);
    }
  });
  const groups = new Map();
  strokes.forEach((p, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(p); });
  for (const g of groups.values()) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, curves = 0;
    for (const p of g) { curves += p.curves || 0; for (const [x, y] of p) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; } }
    // closed loop = every end point used twice
    shapes.push({ x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, curves: curves || (g.length >= 8 ? 2 : 0), segs: g.length });
  }
  return shapes;
}

// ---- symbol finder: CAD plans repeat the same table block (a table with chairs around it) many times.
// 1) join nearby small parts into symbols  2) group identical symbols  3) a symbol with a centre part and
// 2–16 parts around it is a table, and those parts are its chairs.
export function findSymbols(shapes, { unit = 1 } = {}) {
  const small = shapes.filter(s => s.w + s.h > 0.6 * unit && Math.max(s.w, s.h) < 18 * unit);
  const n = small.length, parent = small.map((_, i) => i);
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const cell = 6 * unit, grid = new Map(), key = (x, y) => Math.floor(x / cell) + ',' + Math.floor(y / cell);
  small.forEach((s, i) => { const k = key(s.cx, s.cy); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); });
  const gap = 0.9 * unit;
  small.forEach((a, i) => {
    const gx = Math.floor(a.cx / cell), gy = Math.floor(a.cy / cell);
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) for (const j of grid.get((gx + dx) + ',' + (gy + dy)) || []) {
      if (j <= i) continue; const b = small[j];
      if (a.x0 - gap <= b.x1 && b.x0 - gap <= a.x1 && a.y0 - gap <= b.y1 && b.y0 - gap <= a.y1) parent[find(i)] = find(j);
    }
  });
  const groups = new Map();
  small.forEach((s, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(s); });
  const syms = [];
  for (const parts of groups.values()) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of parts) { x0 = Math.min(x0, p.x0); y0 = Math.min(y0, p.y0); x1 = Math.max(x1, p.x1); y1 = Math.max(y1, p.y1); }
    const w = x1 - x0, h = y1 - y0; if (Math.max(w, h) > 22 * unit || Math.max(w, h) < 2.5 * unit) continue;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    // centre part = the one nearest the middle and biggest; chairs = other parts away from the centre
    parts.sort((a, b) => Math.hypot(a.cx - cx, a.cy - cy) - Math.hypot(b.cx - cx, b.cy - cy) || (b.w * b.h) - (a.w * a.h));
    const core = parts[0], cs = Math.max(core.w, core.h);
    const around = parts.slice(1).filter(p => Math.hypot(p.cx - core.cx, p.cy - core.cy) > cs * 0.42 && Math.max(p.w, p.h) < cs * 0.95);
    const merged = [];
    for (const p of around) { const a = Math.atan2(p.cy - core.cy, p.cx - core.cx); if (!merged.some(m => Math.abs(angDiff(m, a)) < 0.35)) merged.push(a); }
    const cd = around.length ? median(around.map(p => Math.hypot(p.cx - core.cx, p.cy - core.cy))) : 0;
    const chs = around.length ? median(around.map(p => Math.max(p.w, p.h))) : 0;
    const sig = [Math.round(Math.min(w, h) / (0.35 * unit)), Math.round(Math.max(w, h) / (0.35 * unit)), parts.length].join('x');
    syms.push({ x0, y0, x1, y1, w, h, cx: core.cx, cy: core.cy, sig, chairs: merged.length, round: core.curves >= 2, parts: parts.length, cs, cw: core.w, ch: core.h, cd, chs });
  }
  // group identical symbols
  const by = new Map();
  for (const s of syms) { if (!by.has(s.sig)) by.set(s.sig, []); by.get(s.sig).push(s); }
  const kinds = [...by.values()].filter(list => list.length >= 2).map(list => {
    const chairs = mode(list.map(s => s.chairs));
    return { sig: list[0].sig, count: list.length, chairs, w: median(list.map(s => s.w)), h: median(list.map(s => s.h)), round: list.filter(s => s.round).length > list.length / 2, items: list,
      table: chairs >= 2 && chairs <= 16 && Math.max(median(list.map(s => s.w)), median(list.map(s => s.h))) >= 4.5 * unit && Math.max(...[median(list.map(s => s.w)), median(list.map(s => s.h))]) <= 2.2 * Math.min(median(list.map(s => s.w)), median(list.map(s => s.h))) };
  });
  // merge kinds that are the same table drawn with a different number of parts
  const tk = [];
  for (const k of kinds.filter(k => k.table)) {
    const t = tk.find(o => o.chairs === k.chairs && Math.abs(o.w - k.w) < 0.6 * unit && Math.abs(o.h - k.h) < 0.6 * unit);
    if (t) { t.items.push(...k.items); t.count = t.items.length; } else tk.push({ ...k, items: [...k.items] });
  }
  // template search: the same table core with chairs at the same distance, even where it touches other drawings
  for (const k of tk) {
    const cw = median(k.items.map(s => s.cw)), ch = median(k.items.map(s => s.ch)), cd = median(k.items.map(s => s.cd)), chs = median(k.items.map(s => s.chs));
    k.core = { cw, ch, cd, chs };
    for (const s of shapes) {
      if (Math.abs(s.w - cw) > 0.22 * cw || Math.abs(s.h - ch) > 0.22 * ch) continue;
      if (k.items.some(o => Math.hypot(o.cx - s.cx, o.cy - s.cy) < cd * 0.8)) continue;
      const ring = shapes.filter(c => c !== s && Math.abs(Math.hypot(c.cx - s.cx, c.cy - s.cy) - cd) < cd * 0.3 && Math.max(c.w, c.h) < chs * 1.6 && Math.max(c.w, c.h) > chs * 0.5);
      const angs = [];
      for (const c of ring) { const a = Math.atan2(c.cy - s.cy, c.cx - s.cx); if (!angs.some(m => Math.abs(angDiff(m, a)) < 0.35)) angs.push(a); }
      if (angs.length >= Math.max(2, k.chairs - 1)) k.items.push({ cx: s.cx, cy: s.cy, w: k.w, h: k.h, chairs: angs.length, x0: s.cx - k.w / 2, y0: s.cy - k.h / 2, x1: s.cx + k.w / 2, y1: s.cy + k.h / 2 });
    }
    k.count = k.items.length;
  }
  tk.sort((a, b) => b.count * b.chairs - a.count * a.chairs);
  return tk;
}
const mode = a => { const m = new Map(); a.forEach(v => m.set(v, (m.get(v) || 0) + 1)); return [...m].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 0; };
const median = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] || 0; };
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

// render page 1 to a PNG blob (long side ≈ target px) and find tables, in image pixels
export async function readPdfPlan(file, { target = 3000, detect = true } = {}) {
  const pdfjs = await lib();
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  const page = await doc.getPage(1);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(6, target / Math.max(base.width, base.height));
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas'); canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
  let tables = [];
  if (detect) {
    try {
      const ops = await page.getOperatorList();
      const shapes = extractShapes(ops, pdfjs.OPS, vp.transform, 0.4 * scale);
      tables = findSymbols(shapes, { unit: scale });
    } catch (e) { console.warn('table detection failed', e); }
  }
  return { blob, w: canvas.width, h: canvas.height, tables, pages: doc.numPages, name: (file.name || 'map').replace(/\.pdf$/i, '') + '.png' };
}

'use strict';
// Sets a form box's text the way a reader would draw it: the box's size, colour, alignment and font size (0 = fit the
// box), comb cells, wrapping for multi-line boxes. Sizes come in points; CSS draws 96 px to the inch, so pt × 4 / 3.
(() => {
const PX = 96 / 72, box = document.getElementById('t');
const ALIGN = ['left', 'center', 'right'];
const graphemes = s => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)].map(g => g.segment);

async function fontsReady(text) {
  try { await document.fonts.load('16px "Noto Sans Khmer"', text || 'ក'); } catch {}
  try { await document.fonts.ready; } catch {}
}
// The form's own font (Khmer OS Content…) when this PC has it installed, else the page's own stack (Noto Sans Khmer).
const STACK = "'Noto Sans Khmer', 'IBM Plex Sans', 'Khmer UI', sans-serif";

window.layout = async o => {
  const w = o.width * PX, h = o.height * PX, pad = o.padding * PX;
  box.textContent = '';
  const fams = (o.families || []).map(f => `"${String(f).replace(/["\\]/g, '')}"`);
  Object.assign(box.style, { width: w + 'px', height: h + 'px', color: `rgb(${o.color.map(c => Math.round(c * 255)).join(',')})`,
    fontFamily: fams.length ? fams.join(', ') + ', ' + STACK : '' });
  await fontsReady(o.text);
  const inner = { w: Math.max(1, w - 2 * pad), h: Math.max(1, h - 2 * pad) };

  if (o.comb > 0 && !o.multiline) {
    const cell = w / o.comb, chars = graphemes(o.text.replace(/\r?\n/g, ' ')).slice(0, o.comb);
    const size = o.fontSize > 0 ? o.fontSize * PX : Math.min(h - 2 * pad, cell) * 0.8;
    const start = o.align === 1 ? Math.floor((o.comb - chars.length) / 2) : o.align === 2 ? o.comb - chars.length : 0;
    chars.forEach((c, i) => {
      const el = document.createElement('div');
      el.className = 'cell'; el.textContent = c;
      Object.assign(el.style, { left: (start + i) * cell + 'px', width: cell + 'px', fontSize: size + 'px' });
      box.appendChild(el);
    });
    return true;
  }

  const el = document.createElement('div');
  el.className = o.multiline ? 'many' : 'one';
  el.textContent = o.multiline ? o.text : o.text.replace(/\r?\n/g, ' ');
  Object.assign(el.style, { textAlign: ALIGN[o.align] || 'left', paddingLeft: pad + 'px', paddingRight: pad + 'px' });
  box.appendChild(el);
  const setSize = px => { el.style.fontSize = px + 'px'; };

  if (o.multiline) {
    el.style.paddingTop = pad + 'px';
    let size = o.fontSize > 0 ? o.fontSize * PX : 12 * PX;
    setSize(size);
    if (!(o.fontSize > 0)) while (size > 4 * PX && el.scrollHeight > h) setSize(size *= 0.92);   // auto: shrink until it fits
    return true;
  }
  let size = o.fontSize > 0 ? o.fontSize * PX : inner.h / 1.2;   // auto: as tall as the box allows…
  setSize(size);
  if (!(o.fontSize > 0)) while (size > 4 * PX && el.scrollWidth > w) setSize(size *= 0.92);   // …then narrow enough
  el.style.top = Math.max(0, (h - el.offsetHeight) / 2) + 'px';   // one line sits in the middle, as readers draw it
  return true;
};
})();

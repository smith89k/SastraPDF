// Sastra PDF — the look of form boxes whose font can't show what was typed (Khmer, above all). pdf.js saves the values
// and draws each box's look itself, but for text its font can't encode (a Khmer value in a WinAnsi font) it draws
// nothing and sets /NeedAppearances: then the box would print blank, and Acrobat would redraw it with a font that has no
// Khmer. So Sastra draws those boxes: the text is set by Chromium (Noto Sans Khmer, shaped correctly) into a one-page PDF
// (main.js 'text-pdf', app/textbox.html), which becomes the box's appearance. No DOM here: node --test works.
(() => {
'use strict';
const root = typeof window !== 'undefined' ? window : globalThis;

// What WinAnsiEncoding (and, near enough, Standard) can hold: Latin-1 and Windows-1252's extra signs.
const EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const fits = ch => { const c = ch.codePointAt(0); return (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || c === 9 || c === 10 || c === 13 || EXTRA.includes(ch); };
// font = { subtype: 'Type1' | 'TrueType' | 'Type0' | …, encoding: name or null } → true when pdf.js can't draw the value.
function needsOwnLook(value, font) {
  if (!value || !font || font.subtype === 'Type0') return false;
  for (const ch of value) if (!fits(ch)) return true;
  return false;
}

const search = (bytes, word) => {
  const first = word.charCodeAt(0);
  for (let i = bytes.indexOf(first); i !== -1 && i <= bytes.length - word.length; i = bytes.indexOf(first, i + 1)) {
    let k = 1; while (k < word.length && bytes[i + k] === word.charCodeAt(k)) k++;
    if (k === word.length) return true;
  }
  return false;
};

/* ---------- reading a box's style ---------- */
const str = o => (o && typeof o.decodeText === 'function' ? o.decodeText() : null);
// A key on the widget, else on its field and the field's parents, else on the AcroForm.
function inherited(dict, key, acro) {
  const { PDFName } = PDFLib;
  for (let d = dict, n = 0; d && n < 32; d = d.lookup(PDFName.of('Parent')), n++) { const v = d.lookup(PDFName.of(key)); if (v !== undefined) return v; }
  return acro.lookup(PDFName.of(key));
}
function parseDA(da) {
  const font = /\/([^\s/]+)\s+(-?[\d.]+)\s+Tf/.exec(da || '');
  const cols = [...(da || '').matchAll(/((?:-?[\d.]+\s+){0,3}-?[\d.]+)\s+(g|rg|k)\b/g)].pop();
  let color = [0, 0, 0];
  if (cols) {
    const n = cols[1].trim().split(/\s+/).map(Number);
    color = cols[2] === 'g' ? [n[0], n[0], n[0]] : cols[2] === 'rg' ? n.slice(0, 3) : n.length === 4 ? [0, 1, 2].map(i => (1 - n[i]) * (1 - n[3])) : [0, 0, 0];
  }
  return { font: font ? font[1] : null, size: font ? Math.abs(+font[2]) : 0, color: color.map(v => Math.max(0, Math.min(1, v || 0))) };
}
function fontInfo(name, dict, acro) {
  const { PDFName, PDFDict } = PDFLib;
  if (!name) return null;
  const dr = inherited(dict, 'DR', acro), fonts = dr instanceof PDFDict ? dr.lookup(PDFName.of('Font')) : null;
  const f = fonts instanceof PDFDict ? fonts.lookup(PDFName.of(name)) : null;
  if (!(f instanceof PDFDict)) return { subtype: 'Type1', encoding: null, families: familyNames(name) };   // a standard font the reader supplies
  const sub = f.lookup(PDFName.of('Subtype')), enc = f.lookup(PDFName.of('Encoding'));
  return { subtype: sub ? sub.asString().slice(1) : 'Type1', encoding: enc instanceof PDFName ? enc.asString().slice(1) : enc ? 'Differences' : null,
    families: familiesOf(f, name) };
}

/* ---------- the form's own font, on screen and in our look ---------- */
// A box asks for a font by name (Khmer OS Content on the Cambodian tax forms). The copy inside the PDF can't be used to
// type with: it is cut down to the letters already drawn, or has no rules for stacking Khmer letters. So the box uses
// the font of that name installed on this PC, as Acrobat does; a PC without it gets Arial for Latin and Noto Sans Khmer
// for Khmer. Acrobat's short names (Helv, TiRo…) and the standard 14 fonts are left to Arial, as before.
const SHORT = /^(helv|hebo|heob|hebi|heit|cour|cobo|coit|cobi|tiro|tibo|tiit|tibi|symb|zadb)$/i;
const STANDARD = /^(helvetica|times|courier|symbol|zapfdingbats|arial)/i;
function familyNames(...names) {
  const out = [];
  for (let n of names) {
    if (typeof n !== 'string') continue;
    n = n.replace(/^[A-Z]{6}\+/, '').replace(/[,-](regular|roman|book|normal)$/i, '').replace(/["\\\u0000-\u001f]/g, '').trim();
    if (!n || SHORT.test(n) || STANDARD.test(n.replace(/[\s,_-]/g, ''))) continue;
    // "KhmerOSContent" → also "Khmer OS Content", the name Windows lists the font under
    const spaced = n.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
    for (const v of [n, spaced]) if (!out.some(o => o.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  return out;
}
// A font dictionary (pdf-lib) → its family names: the descriptor's /FontFamily first, then /BaseFont, then the DR key.
function familiesOf(f, key) {
  const { PDFName, PDFDict, PDFArray } = PDFLib;
  const nameOf = o => (o instanceof PDFName ? o.decodeText() : null);
  let desc = f.lookup(PDFName.of('FontDescriptor'));
  const kids = f.lookup(PDFName.of('DescendantFonts'));
  if (!(desc instanceof PDFDict) && kids instanceof PDFArray) desc = kids.lookup(0)?.lookup?.(PDFName.of('FontDescriptor'));
  const fam = desc instanceof PDFDict ? str(desc.lookup(PDFName.of('FontFamily'))) : null;
  return familyNames(fam, nameOf(f.lookup(PDFName.of('BaseFont'))), key);
}
const FALLBACK = 'Arial, "Noto Sans Khmer", "Khmer UI", sans-serif';
const cssStack = families => [...(families || []).map(f => `"${f}"`), FALLBACK].join(', ');
// bytes → Map of the AcroForm's font names (its /DR keys) → family names. Empty when pdf-lib can't read the file.
async function formFonts(bytes) {
  const { PDFDocument, PDFName, PDFDict } = PDFLib, out = new Map();
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
    const acro = doc.catalog.lookup(PDFName.of('AcroForm')), dr = acro instanceof PDFDict ? acro.lookup(PDFName.of('DR')) : null;
    const fonts = dr instanceof PDFDict ? dr.lookup(PDFName.of('Font')) : null;
    if (fonts instanceof PDFDict) for (const k of fonts.keys()) {
      const f = fonts.lookup(k), key = k.decodeText();
      out.set(key, f instanceof PDFDict ? familiesOf(f, key) : familyNames(key));
    }
  } catch (e) { console.warn('form fonts:', e); }
  return out;
}
const nums = a => (a && a.asArray ? a.asArray().map(n => (n.asNumber ? n.asNumber() : 0)) : null);
function colour(a) {
  const n = nums(a); if (!n || !n.length) return null;
  return n.length === 1 ? [n[0], n[0], n[0]] : n.length === 3 ? n : n.length === 4 ? [0, 1, 2].map(i => (1 - n[i]) * (1 - n[3])) : null;
}
const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16); };
const fmt = n => String(Math.round(n * 1000) / 1000);

// bytes (as pdf.js saved them) → bytes with Sastra's look in the boxes pdf.js couldn't draw. textPdf(style) → one-page
// PDF bytes, or null when it can't. Returns the same bytes when nothing needed drawing.
async function fix(bytes, textPdf) {
  if (!textPdf || !search(bytes, '/NeedAppearances true')) return bytes;   // pdf.js sets it only when a box got no look
  // Rewriting a signed file breaks its signature, and pdf-lib can't write a protected one: those stay as pdf.js left them.
  if (search(bytes, '/Encrypt') || search(bytes, '/ByteRange')) return bytes;
  // pdf-lib can't read every file pdf.js can: then the file stays as pdf.js saved it (readers draw the boxes), and saving works
  try { return await drawLooks(bytes, textPdf); } catch (e) { console.warn('form looks:', e); return bytes; }
}
async function drawLooks(bytes, textPdf) {
  const { PDFDocument, PDFName, PDFDict, PDFString, PDFTextField, PDFNumber, decodePDFRawStream } = PDFLib;
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const form = doc.getForm(), acro = form.acroForm.dict;
  let drawn = 0, missed = 0;
  for (const field of form.getFields()) {
    if (!(field instanceof PDFTextField)) continue;
    let text = ''; try { text = field.getText() || ''; } catch { continue; }
    if (!text) continue;
    const fdict = field.acroField.dict;
    for (const w of field.acroField.getWidgets()) {
      const da = parseDA(str(w.dict.lookup(PDFName.of('DA'))) ?? str(inherited(fdict, 'DA', acro)));
      // pdf.js left it with no look at all (a form that came with NeedAppearances true): drawn here too, Latin or not
      const noLook = !w.dict.lookup(PDFName.of('AP'))?.lookup?.(PDFName.of('N'));
      const fi = fontInfo(da.font, w.dict.lookup(PDFName.of('DR')) ? w.dict : fdict, acro);
      if (!noLook && !needsOwnLook(text, fi)) continue;
      const r = w.getRectangle(), mk = w.getAppearanceCharacteristics(), rot = ((mk?.getRotation() || 0) % 360 + 360) % 360;
      const bw = w.getBorderStyle()?.getWidth() ?? 1, side = rot % 180 !== 0;
      const q = inherited(w.dict, 'Q', acro);
      const style = {
        text, width: side ? r.height : r.width, height: side ? r.width : r.height, fontSize: da.size, color: da.color,
        align: q instanceof PDFNumber ? q.asNumber() : 0, multiline: field.isMultiline(),
        comb: field.isCombed() ? field.getMaxLength() || 0 : 0, padding: (mk?.getBorderColor() ? bw : 0) + 2,
        families: fi?.families || []
      };
      const key = hash(JSON.stringify(style));
      const cur = w.dict.lookup(PDFName.of('AP'))?.lookup?.(PDFName.of('N'));
      if (cur?.dict && str(cur.dict.lookup(PDFName.of('SastraLook'))) === key) { drawn++; continue; }   // drawn by an earlier save
      let pdf = null; try { pdf = await textPdf(style); } catch (e) { console.warn(e); }
      let page, body, sxRes, sxM;
      try {
        if (!pdf || !pdf.length) throw new Error('no text page');
        [page] = await doc.embedPdf(pdf, [0]);
        await page.embed();   // now, so its drawing can be copied into the look below
        const sx = doc.context.lookup(page.ref); body = decodePDFRawStream(sx).decode();
        sxRes = sx.dict.get(PDFName.of('Resources')); sxM = sx.dict.lookup(PDFName.of('Matrix'))?.asArray?.().map(n => n.asNumber());
        doc.context.delete(page.ref);
      } catch (e) { if (pdf) console.warn(e); missed++; continue; }   // that box is left to readers (the flag stays)
      const tw = style.width, th = style.height;
      // the box's own background and border (as pdf.js draws them), then the text page, its top at the box's top
      let ops = '';
      const bg = colour(mk?.getBackgroundColor?.() ? w.dict.lookup(PDFName.of('MK')).lookup(PDFName.of('BG')) : null);
      const bc = colour(mk?.getBorderColor?.() ? w.dict.lookup(PDFName.of('MK')).lookup(PDFName.of('BC')) : null);
      if (bg) ops += `${bg.map(fmt).join(' ')} rg 0 0 ${fmt(tw)} ${fmt(th)} re f\n`;
      if (bc && bw > 0) ops += `${fmt(bw)} w ${bc.map(fmt).join(' ')} RG ${fmt(bw / 2)} ${fmt(bw / 2)} ${fmt(tw - bw)} ${fmt(th - bw)} re S\n`;
      // The text page's own drawing, written out inside the text part (clipped to the box). Not a Do of the page as a
      // drawing of its own: Acrobat throws such a look away and draws the box again with the form's font — blank for Khmer.
      ops += `/Tx BMC q 0 0 ${fmt(tw)} ${fmt(th)} re W n 1 0 0 1 0 ${fmt(th - page.height)} cm${sxM ? ' ' + sxM.map(fmt).join(' ') + ' cm' : ''}\n`;
      const end = '\nQ EMC', enc = t => Uint8Array.from(t, c => c.charCodeAt(0));
      const all = new Uint8Array(ops.length + body.length + end.length);
      all.set(enc(ops)); all.set(body, ops.length); all.set(enc(end), ops.length + body.length);
      const matrix = rot === 90 ? [0, 1, -1, 0, r.width, 0] : rot === 180 ? [-1, 0, 0, -1, r.width, r.height] : rot === 270 ? [0, -1, 1, 0, 0, r.height] : [1, 0, 0, 1, 0, 0];
      const xo = doc.context.flateStream(all, {
        Type: 'XObject', Subtype: 'Form', BBox: [0, 0, tw, th], Matrix: matrix, Resources: sxRes, SastraLook: PDFString.of(key)
      });
      w.dict.set(PDFName.of('AP'), doc.context.obj({ N: doc.context.register(xo) }));
      drawn++;
    }
  }
  if (!drawn) return bytes;
  // The flag goes only when every box has a look. Else a reader still has to draw the rest: the boxes we couldn't, and
  // on a form that came with the flag, every box pdf.js changed (it writes no look for any of them then).
  // Empty text boxes and push buttons with no look are normal (nothing to draw); a box holding something isn't.
  const holds = f => { try { return f instanceof PDFTextField ? !!f.getText() : !(f instanceof PDFLib.PDFButton); } catch { return true; } };
  const allDrawn = form.getFields().every(f => !holds(f) || f.acroField.getWidgets().every(w => w.dict.lookup(PDFName.of('AP'))?.lookup?.(PDFName.of('N'))));
  if (!missed && allDrawn) acro.delete(PDFName.of('NeedAppearances'));
  return doc.save({ updateFieldAppearances: false });
}

root.SastraFormLook = { needsOwnLook, fix, parseDA, familyNames, cssStack, formFonts };
})();

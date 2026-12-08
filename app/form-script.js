/* A PDF form's own scripts (number style, totals, keys a box refuses), as Acrobat runs them: pdf.js's QuickJS sandbox
   (vendor/pdf.sandbox.min.mjs + vendor/pdfjs/wasm/quickjs-eval.*), sealed inside WebAssembly. One sandbox per open
   document that has scripts. pdf.js makes the sandbox talk to `window`; each one gets its own stand-in instead, so what
   a sandbox sends (new values, a message, a timer) reaches only its own document, and its alert/confirm/prompt never
   become Windows message boxes. */
(function (root) {
  'use strict';
  let lib = null;
  const url = p => new URL('vendor/' + p, document.baseURI).href;
  root.__sastraSandboxes = 0;

  // ui = { alert(msg) } (the app's own box, not waited for), send(detail) (what the sandbox tells the document)
  function standIn(ui) {
    const w = window;
    return {
      setTimeout: (f, ms) => w.setTimeout(f, ms), clearTimeout: id => w.clearTimeout(id),
      setInterval: (f, ms) => w.setInterval(f, ms), clearInterval: id => w.clearInterval(id),
      alert: msg => { ui.alert(String(msg)); },   // synchronous callers can't wait for our box: Acrobat's OK
      confirm: () => false, prompt: () => null,
      URL: w.URL, CustomEvent: w.CustomEvent, console: { error: (...a) => console.warn(...a) },
      dispatchEvent: e => { if (e?.type === 'updatefromsandbox') ui.send(e.detail); return true; }
    };
  }

  // → { dispatch(detail), destroy() } or null when the sandbox can't start (the boxes still work, without scripts).
  async function create({ objects, calcOrder, docInfo, ui }) {
    try {
      lib ??= import(url('pdf.sandbox.min.mjs'));
      const m = await lib;
      const QuickJS = m.QuickJSSandbox || root.pdfjsSandbox?.QuickJSSandbox;
      const sb = await QuickJS(url('pdfjs/wasm/'));
      if (!sb.support || !('win' in sb.support)) throw new Error('pdf.js sandbox changed: no support.win');
      sb.support.win = standIn(ui);
      sb.create({ objects, calculationOrder: calcOrder, appInfo: { platform: navigator.platform, language: navigator.language }, docInfo });
      root.__sastraSandboxes++;
      let alive = true;
      return {
        dispatch(detail) { if (alive) sb.dispatchEvent(detail); },
        destroy() { if (!alive) return; alive = false; root.__sastraSandboxes--; try { sb.nukeSandbox(); } catch {} }
      };
    } catch (e) { console.warn('Form scripts are off for this file:', e); return null; }
  }

  root.SastraFormScript = { create };
})(window);

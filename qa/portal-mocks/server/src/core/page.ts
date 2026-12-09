/** The HTML shell every mock page shares: the MOCKED banner, base styles and in-page helpers. */
import { esc } from './http.ts';
/** A full page: the portal's stylesheet, the test-fixture banner, and the body. */
export function page(title: string, css: string, body: string, script = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title.startsWith('MOCKED') ? title : `MOCKED - ${title}`)}</title>
<style>${BASE_CSS}${css}</style><link rel="stylesheet" href="/mock/assets/fidelity.css"></head><body>
<div class="fixture"><strong>MOCKED</strong>: local test fixture for automation testing. Not affiliated with any real portal. No real data.</div>
${body}<script src="/mock/ui.js"></script>${script ? `<script>${script}</script>` : ''}</body></html>`;
}

/** Styles every mock page shares, before the portal adds its own. */
export const BASE_CSS = `*{box-sizing:border-box}body{margin:0;font:14px/1.45 system-ui,sans-serif;color:#1d2433;background:#f4f6f9}
.fixture{position:sticky;top:0;z-index:100;background:#fee4e2;color:#7a271a;font-size:12px;padding:5px 12px;text-align:center;letter-spacing:.02em;border-bottom:1px solid #f5a3a3}
.fixture strong{font-size:13px;letter-spacing:.08em}
label{display:block;font-weight:600;margin:12px 0 4px}input,select,textarea{font:inherit;padding:7px 9px;border:1px solid #9aa4b2;border-radius:4px;width:100%;max-width:420px;background:#fff}
textarea{max-width:640px;min-height:90px}button,.btn{font:inherit;cursor:pointer;padding:8px 16px;border-radius:4px;border:1px solid transparent;display:inline-block;text-decoration:none}
.err{color:#b42318;margin:8px 0}.ok{color:#067647}.muted{color:#5b6576}.card{background:#fff;border:1px solid #d8dde6;border-radius:6px;padding:20px;margin:16px 0}
table{border-collapse:collapse;width:100%;background:#fff}th,td{border:1px solid #d8dde6;padding:6px 8px;text-align:left;vertical-align:top}th{background:#eef1f6}
.wrap{max-width:980px;margin:0 auto;padding:16px}.ta{position:relative;max-width:420px}.ta ul{position:absolute;z-index:5;left:0;right:0;top:100%;margin:0;padding:0;list-style:none;background:#fff;border:1px solid #9aa4b2;border-top:0;max-height:220px;overflow:auto}
.ta li{padding:7px 9px;cursor:pointer}.ta li:hover,.ta li[aria-selected=true]{background:#e6efff}.hidden{display:none!important}
.modal{position:fixed;inset:0;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;z-index:50}.modal>div{background:#fff;border-radius:8px;padding:20px 24px;max-width:460px;width:92%}
.badge{display:inline-block;font-size:12px;padding:1px 8px;border-radius:10px;background:#e7f6ec;color:#067647;margin-left:6px}.badge.warn{background:#fef0c7;color:#93370d}
.row{display:flex;gap:16px;flex-wrap:wrap}.row>div{flex:1;min-width:220px}.spin{color:#5b6576;font-style:italic}`;
/** The browser-side helpers every mock page loads: typeaheads and async checks. */
export const UI_JS = `
window.mock = {
  // A typeahead that draws its list over the field, the way portal widgets do.
  typeahead(input, source, onPick) {
    const box = input.closest('.ta'); const list = document.createElement('ul'); list.setAttribute('role','listbox'); list.className='hidden'; box.appendChild(list);
    let t; input.setAttribute('role','combobox'); input.setAttribute('autocomplete','off');
    input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(async () => {
      const q = input.value.trim(); if (q.length < 2) return list.classList.add('hidden');
      const items = await (await fetch(source + encodeURIComponent(q))).json();
      list.innerHTML = items.length ? '' : '<li aria-disabled="true">No matches</li>';
      for (const it of items) { const li = document.createElement('li'); li.setAttribute('role','option'); li.textContent = it.label;
        li.addEventListener('mousedown', (e) => { e.preventDefault(); input.value = it.label; list.classList.add('hidden'); onPick && onPick(it); }); list.appendChild(li); }
      list.classList.remove('hidden'); }, 250); });
    input.addEventListener('blur', () => setTimeout(() => list.classList.add('hidden'), 150));
  },
  // A pause, so fields that the server "checks" read invalid for a moment.
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  post: async (url, body) => (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json(),
};`;

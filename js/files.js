// Opening and saving finished files, shared by every tool and by History.
// - viewFile: full-screen viewer for pictures, PDFs (every page, drawn on this device), videos and sound.
// - saveAs:   asks for a file name first, then lets people choose where it goes when the device allows it.
import { esc, download, canShare, share, pdfjs, fmtBytes } from './util.js';

const extOf = n => (n.match(/\.[^.\s]+$/) || [''])[0];
const touch = () => matchMedia('(pointer: coarse)').matches;

// ---------- saving

let saveDlg;
function buildSave() {
  saveDlg = document.createElement('dialog');
  saveDlg.className = 'sheet save-sheet';
  saveDlg.setAttribute('aria-labelledby', 'save-title');
  saveDlg.innerHTML = `
    <form method="dialog">
      <h2 id="save-title">Save file</h2>
      <label class="field">File name
        <span class="name-row"><input type="text" name="n" autocomplete="off" spellcheck="false" enterkeyhint="done"><span class="ext"></span></span>
      </label>
      <p class="hint save-where"></p>
      <p class="status bad save-err" role="alert"></p>
      <div class="save-btns">
        <button class="btn primary" value="save" data-a="save">Save</button>
        <button class="btn" value="share" data-a="share" type="button">Save to Files or Drive…</button>
        <button class="btn ghost" value="cancel" data-a="cancel" type="button" formnovalidate>Cancel</button>
      </div>
    </form>`;
  document.body.appendChild(saveDlg);
}

/** Cleans a typed file name: no slashes or characters that file systems reject. */
const cleanBase = s => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 120);

/** Asks for a name (and, where possible, a place), then saves. Resolves to true if saved or shared. */
export function saveAs(blob, name) {
  if (!saveDlg) buildSave();
  const ext = extOf(name), base = name.slice(0, name.length - ext.length);
  const input = saveDlg.querySelector('input'), err = saveDlg.querySelector('.save-err');
  const picker = 'showSaveFilePicker' in window && window.self === window.top;
  const sharable = canShare([{ blob, name }]);
  input.value = base;
  saveDlg.querySelector('.ext').textContent = ext;
  saveDlg.querySelector('[data-a=save]').textContent = picker ? 'Choose where to save…' : 'Save';
  saveDlg.querySelector('[data-a=share]').hidden = picker || !sharable;
  saveDlg.querySelector('.save-where').textContent = picker
    ? 'Next, pick the folder to save it in.'
    : touch() && sharable
      ? 'Save puts it in your Downloads folder. To pick another place, like Files or Google Drive, use Save to Files or Drive.'
      : 'It goes to your Downloads folder. If your browser asks where to save, you can pick a folder there.';
  err.textContent = '';

  return new Promise(resolve => {
    const finalName = () => `${cleanBase(input.value) || base}${ext}`;
    const finish = ok => { saveDlg.onclick = null; saveDlg.onsubmit = null; saveDlg.oncancel = null; if (saveDlg.open) saveDlg.close(); resolve(ok); };

    saveDlg.onsubmit = async e => {
      e.preventDefault();
      const fname = finalName();
      if (!picker) { download(blob, fname); finish(true); return; }
      try {
        const opts = { suggestedName: fname };
        if (blob.type && ext) opts.types = [{ description: ext.slice(1).toUpperCase(), accept: { [blob.type]: [ext] } }];
        const handle = await window.showSaveFilePicker(opts);
        const w = await handle.createWritable();
        await w.write(blob); await w.close();
        finish(true);
      } catch (x) {
        if (x.name === 'AbortError') return;                       // they closed the folder picker: stay here
        download(blob, fname); finish(true);                         // picker not allowed here: fall back to Downloads
      }
    };
    saveDlg.onclick = async e => {
      const a = e.target.closest('button[data-a]')?.dataset.a;
      if (a === 'cancel') finish(false);
      if (a === 'share') {
        try { if (await share([{ blob, name: finalName() }])) finish(true); }
        catch (x) { err.textContent = x.message; }
      }
    };
    saveDlg.oncancel = e => { e.preventDefault(); finish(false); };
    saveDlg.showModal();
    if (!touch()) { input.focus(); input.select(); } else document.activeElement?.blur();
  });
}

// ---------- viewing

let viewDlg, cleanup = () => {};
function buildView() {
  viewDlg = document.createElement('dialog');
  viewDlg.className = 'viewer';
  viewDlg.setAttribute('aria-label', 'File viewer');
  viewDlg.innerHTML = `
    <header class="view-top">
      <span class="view-title"><b class="view-name"></b><small class="view-info"></small></span>
      <button class="btn sm" data-a="save">Save</button>
      <button class="btn sm" data-a="close">Close</button>
    </header>
    <div class="view-body"></div>`;
  document.body.appendChild(viewDlg);
  viewDlg.addEventListener('close', () => { cleanup(); cleanup = () => {}; viewDlg.querySelector('.view-body').innerHTML = ''; });
}

/** Shows a file full screen. PDFs are drawn page by page here, so they open on any phone. */
export async function viewFile(blob, name) {
  if (!viewDlg) buildView();
  const body = viewDlg.querySelector('.view-body'), info = viewDlg.querySelector('.view-info');
  const type = blob.type || '';
  viewDlg.querySelector('.view-name').textContent = name;
  info.textContent = fmtBytes(blob.size);
  viewDlg.querySelector('[data-a=save]').onclick = () => saveAs(blob, name);
  viewDlg.querySelector('[data-a=close]').onclick = () => viewDlg.close();
  body.className = 'view-body';
  body.innerHTML = '';
  viewDlg.showModal();
  document.activeElement?.blur();

  const url = URL.createObjectURL(blob);
  cleanup = () => URL.revokeObjectURL(url);
  if (type.startsWith('image/')) body.innerHTML = `<img src="${url}" alt="${esc(name)}">`;
  else if (type.startsWith('video/')) body.innerHTML = `<video src="${url}" controls playsinline autoplay></video>`;
  else if (type.startsWith('audio/')) body.innerHTML = `<audio src="${url}" controls autoplay></audio>`;
  else if (type === 'application/pdf' || /\.pdf$/i.test(name)) await showPdf(blob, body, info);
  else body.innerHTML = `<p class="view-msg">This file can’t be shown here. Use Save to keep it.</p>`;
}

async function showPdf(blob, body, info) {
  body.classList.add('pdf');
  body.innerHTML = '<p class="view-msg">Opening…</p>';
  let pdf, io;
  const prev = cleanup;
  cleanup = () => { prev(); io?.disconnect(); pdf?.destroy(); };
  try {
    const lib = await pdfjs();
    pdf = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  } catch {
    body.innerHTML = '<p class="view-msg">This PDF couldn’t be opened. It may be password-protected.</p>';
    return;
  }
  if (!viewDlg.open) return;
  info.textContent += ` · ${pdf.numPages} page${pdf.numPages === 1 ? '' : 's'}`;
  body.innerHTML = '';
  const width = Math.min(body.clientWidth - 40, 900);   // leave room for the scroll bar
  const first = await pdf.getPage(1), vp1 = first.getViewport({ scale: 1 });
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const fig = document.createElement('figure');
    fig.className = 'pg';
    fig.dataset.n = n;
    fig.style.width = `${width}px`;
    fig.style.aspectRatio = `${vp1.width} / ${vp1.height}`;            // corrected once the page is drawn
    fig.innerHTML = `<figcaption>${n} / ${pdf.numPages}</figcaption>`;
    body.appendChild(fig);
    pages.push(fig);
  }
  // Draw pages as they scroll into view, so long PDFs open quickly and use little memory.
  const drawn = new Set();
  io = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting && !drawn.has(e.target)) { drawn.add(e.target); draw(e.target); }
  }, { root: body, rootMargin: '600px 0px' });
  pages.forEach(p => io.observe(p));

  async function draw(fig) {
    try {
      const page = await pdf.getPage(+fig.dataset.n), vp0 = page.getViewport({ scale: 1 });
      const dpr = Math.min(2, devicePixelRatio || 1), scale = (width / vp0.width) * dpr;
      const vp = page.getViewport({ scale });
      const c = document.createElement('canvas');
      c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      fig.style.aspectRatio = `${vp0.width} / ${vp0.height}`;
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      fig.prepend(c);
      page.cleanup();
    } catch { /* closed while drawing */ }
  }
}

// Video: shrink/convert (re-recorded in real time by the browser), GIF, and sound as WAV.
import { $, $$, hookPicker, hookDrop, isVideo, showResults, ui, fmtBytes, fmtTime, baseName, makeCanvas, once } from './util.js';

let root, U, file = null, url = null, dur = 0, mode = 'convert', busy = false, cancelled = false, stopNow = null;
const prev = () => $('#vid-preview');

// What the browser can record: MP4 on Safari / recent Chrome, otherwise WebM.
const MIME = typeof MediaRecorder === 'undefined' ? null : [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4',
  'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm',
].find(t => MediaRecorder.isTypeSupported(t));
const EXT = MIME?.startsWith('video/mp4') ? 'mp4' : 'webm';

export function init(el) {
  root = el;
  U = ui($('.panel', root));
  hookPicker(root, isVideo, f => open(f[0]));
  hookDrop($('#vid-drop'), isVideo, f => open(f[0]));
  $('#vid-mode').onclick = e => { const b = e.target.closest('button'); if (b) setMode(b.dataset.v); };
  const start = $('#vid-start'), end = $('#vid-end');
  start.oninput = () => { if (+start.value > +end.value - 0.1) start.value = Math.max(0, +end.value - 0.1); prev().currentTime = +start.value; sync(); };
  end.oninput = () => { if (+end.value < +start.value + 0.1) end.value = Math.min(dur, +start.value + 0.1); prev().currentTime = +end.value; sync(); };
  $$('[data-set]', root).forEach(b => b.onclick = e => {
    e.preventDefault();
    const t = prev().currentTime;
    if (b.dataset.set === 'start') start.value = Math.min(t, +end.value - 0.1); else end.value = Math.max(t, +start.value + 0.1);
    sync();
  });
  $('#vid-all').onclick = () => { start.value = 0; end.value = dur; sync(); };
  ['vid-fps', 'vid-gw'].forEach(id => $(`#${id}`).onchange = sync);
  $('#vid-go').onclick = run;
  $('#vid-cancel').onclick = () => { cancelled = true; stopNow?.(); };
  $('#vid-fmt-hint').textContent = MIME
    ? `Saves as ${EXT.toUpperCase()}${EXT === 'webm' ? ' (plays in Chrome, Firefox, Android and VLC)' : ''}. Converting plays the clip in the background, so a 1-minute clip takes about a minute. Keep this screen open.`
    : 'This browser can’t convert videos. Try Chrome or Safari, or use GIF or Sound.';
  setMode('convert');
}

export function receive(files) { const f = files.find(isVideo); if (f) open(f); }

async function open(f) {
  U.clear();
  if (url) URL.revokeObjectURL(url);
  file = f; url = URL.createObjectURL(f);
  const v = prev();
  v.src = url;
  try { await once(v, 'loadedmetadata'); }
  catch { U.say(`${f.name} can’t be played in this browser, so it can’t be converted here.`, true); file = null; sync(); return; }
  dur = v.duration;
  if (!isFinite(dur)) {   // some recordings don't store their length: seek to the end to find it
    v.currentTime = 1e9; await once(v, 'seeked').catch(() => {});
    dur = isFinite(v.duration) ? v.duration : v.currentTime; v.currentTime = 0;
  }
  for (const el of [$('#vid-start'), $('#vid-end')]) el.max = dur.toFixed(2);
  $('#vid-start').value = 0; $('#vid-end').value = dur;
  $('#vid-drop').hidden = true; $('#vid-main').hidden = false;
  $('#vid-info').textContent = `${f.name} · ${v.videoWidth} × ${v.videoHeight} · ${fmtTime(dur)} · ${fmtBytes(f.size)}`;
  sync();
}

function setMode(m) {
  mode = m;
  $$('#vid-mode button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === m));
  $('#vid-convert-opts').hidden = m !== 'convert';
  $('#vid-gif-opts').hidden = m !== 'gif';
  $('#vid-audio-opts').hidden = m !== 'audio';
  U.clear(); sync();
}

const range = () => [+$('#vid-start').value, +$('#vid-end').value];

function sync() {
  const [a, b] = range(), len = Math.max(0, b - a), all = a <= 0.05 && b >= dur - 0.05;
  $('#vid-start-t').textContent = fmtTime(a);
  $('#vid-end-t').textContent = fmtTime(b);
  $('#vid-keep').textContent = file ? `Keeping ${fmtTime(len)} of ${fmtTime(dur)}` : '';
  $('#vid-all').hidden = all;
  const frames = Math.round(len * +$('#vid-fps').value);
  $('#vid-gif-hint').textContent = frames > 300
    ? `That’s ${frames} frames; GIFs stop at 300. Trim to a shorter part for a smaller file.`
    : `${frames} frames. Clips under 10 seconds make the best GIFs.`;
  const go = $('#vid-go');
  go.disabled = !file || busy || (mode === 'convert' && !MIME);
  go.textContent = busy ? 'Working…' : { convert: 'Convert video', gif: 'Make GIF', audio: 'Save sound' }[mode];
  $('#vid-cancel').hidden = !busy;
}

async function run() {
  if (!file || busy) return;
  busy = true; cancelled = false; U.clear(); U.progress(0); sync();
  prev().pause();
  const [a, b] = range();
  try {
    let out;
    if (mode === 'convert') out = await convert(a, b);
    if (mode === 'gif') out = await gif(a, b);
    if (mode === 'audio') out = await audio(a, b);
    if (cancelled) { U.say('Cancelled.'); return; }
    U.say(`Ready: ${out.name} · ${fmtBytes(out.blob.size)}${mode === 'convert' ? ` (was ${fmtBytes(file.size)})` : ''}`);
    showResults(U.results, [out], `Your ${mode === 'audio' ? 'sound file' : mode === 'gif' ? 'GIF' : 'video'}`);
  } catch (e) {
    U.say(cancelled ? 'Cancelled.' : e.message || 'Something went wrong.', !cancelled);
  } finally { busy = false; stopNow = null; U.progress(null); sync(); }
}

/** A hidden copy of the video for processing, so the preview stays usable. */
async function worker(muted) {
  const v = document.createElement('video');
  Object.assign(v, { src: url, muted, playsInline: true, preload: 'auto' });
  v.setAttribute('playsinline', '');
  Object.assign(v.style, { position: 'fixed', width: '2px', height: '2px', opacity: '0', pointerEvents: 'none', left: '0', top: '0' });
  document.body.appendChild(v);
  await once(v, 'loadedmetadata');
  return v;
}
async function seek(v, t) { if (Math.abs(v.currentTime - t) < 0.001) return; v.currentTime = t; await once(v, 'seeked'); }

async function convert(a, b) {
  const mute = $('#vid-mute').checked, target = +$('#vid-size').value, q = +$('#vid-quality').value;
  const v = await worker(mute);
  let actx;
  try {
    const sw = v.videoWidth, sh = v.videoHeight, short = Math.min(sw, sh);
    const k = target && short > target ? target / short : 1;
    const w = Math.round(sw * k / 2) * 2, h = Math.round(sh * k / 2) * 2;
    const c = makeCanvas(w, h), ctx = c.getContext('2d');
    const stream = c.captureStream(30);
    if (!mute) {
      actx = new (window.AudioContext || window.webkitAudioContext)();
      const dest = actx.createMediaStreamDestination();
      actx.createMediaElementSource(v).connect(dest);   // recorded, not played aloud
      dest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
      await actx.resume();
    }
    const rec = new MediaRecorder(stream, { mimeType: MIME, videoBitsPerSecond: Math.round(w * h * 30 * q), audioBitsPerSecond: 128000 });
    const chunks = [];
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    await seek(v, a);
    ctx.drawImage(v, 0, 0, w, h);
    const done = new Promise(res => { rec.onstop = res; });
    let finished = false;
    const finish = () => { if (finished) return; finished = true; v.pause(); if (rec.state !== 'inactive') rec.stop(); };
    stopNow = finish;
    const frame = () => {
      if (finished) return;
      ctx.drawImage(v, 0, 0, w, h);
      U.progress((v.currentTime - a) / (b - a));
      if (v.currentTime >= b || v.ended) finish();
      else if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(frame); else requestAnimationFrame(frame);
    };
    v.onended = finish;
    rec.start(500);
    await v.play();
    frame();
    await done;
    if (cancelled) return null;
    return { blob: new Blob(chunks, { type: MIME.split(';')[0] }), name: `${baseName(file.name)} ${k < 1 ? `${target}p` : 'converted'}.${EXT}` };
  } finally { actx?.close(); v.remove(); }
}

async function gif(a, b) {
  const { GIFEncoder, quantize, applyPalette } = await import('../vendor/gifenc.esm.js');
  const v = await worker(true);
  try {
    const fps = +$('#vid-fps').value, gw = Math.min(+$('#vid-gw').value, v.videoWidth);
    const w = Math.round(gw / 2) * 2, h = Math.round(v.videoHeight * gw / v.videoWidth / 2) * 2;
    const c = makeCanvas(w, h), ctx = c.getContext('2d', { willReadFrequently: true });
    const n = Math.max(1, Math.min(300, Math.round((b - a) * fps)));
    const enc = GIFEncoder();
    for (let i = 0; i < n; i++) {
      if (cancelled) return null;
      await seek(v, Math.min(a + i / fps, b - 0.01));
      ctx.drawImage(v, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;
      const palette = quantize(data, 256);
      enc.writeFrame(applyPalette(data, palette), w, h, { palette, delay: Math.round(1000 / fps) });
      U.progress((i + 1) / n);
    }
    enc.finish();
    const blob = new Blob([enc.bytes()], { type: 'image/gif' });
    return { blob, name: `${baseName(file.name)}.gif`, thumb: URL.createObjectURL(blob) };
  } finally { v.remove(); }
}

async function audio(a, b) {
  U.progress(0.1);
  const actx = new (window.AudioContext || window.webkitAudioContext)();
  let buf;
  try { buf = await actx.decodeAudioData(await file.arrayBuffer()); }
  catch { throw new Error('No sound could be read from this video. It may be silent, or too large for this device.'); }
  finally { actx.close(); }
  U.progress(0.7);
  const rate = buf.sampleRate, ch = Math.min(2, buf.numberOfChannels);
  const s0 = Math.floor(a * rate), s1 = Math.min(buf.length, Math.floor(b * rate)), n = Math.max(0, s1 - s0);
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o, t) => [...t].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVEfmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true); out.setUint32(24, rate, true);
  out.setUint32(28, rate * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true);
  str(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const chans = [...Array(ch)].map((_, i) => buf.getChannelData(i));
  for (let i = 0, o = 44; i < n; i++) for (let c = 0; c < ch; c++, o += 2) {
    const x = Math.max(-1, Math.min(1, chans[c][s0 + i]));
    out.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  U.progress(1);
  return { blob: new Blob([out], { type: 'audio/wav' }), name: `${baseName(file.name)} sound.wav` };
}

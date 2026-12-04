// SPDX-License-Identifier: GPL-3.0-only
// Library > Samples (docs/ledger/samples.md D-1607, D-1615): the samples the Sampler plays. "Edit" makes one: open an
// audio file (or a bundled sample, sample-bank.ts), keep part of it, place its start, loop and release points on the
// waveform (dragged by their handles or put where it is clicked, snapped to a zero crossing so a loop does not click),
// set its root note, hear it as it was and as the FM-1 will store it, then Save keeps it in this browser (the editor's
// engine plays it) and Send to FM-1 stores it in free slots.
// "Samples" lists numbers 1..8 in this browser and on the FM-1: Edit opens one, Copy from FM-1 takes the FM-1's into this
// browser, Delete removes it from one or the other. sample-edit.ts and sample-marks.ts hold the workings.
import { adpcmDecode, adpcmEncode, HALF_RATE, readSample, SAMPLE_MAX, SAMPLE_RATE } from './adpcm';
import type { LibrarySection } from './bank';
import type { DeviceLink } from './device';
import { NOTE_NAMES } from './patch';
import { slotCount, slotLabel } from './protocol';
import { BUNDLED_SAMPLES, bundledEdit } from './sample-bank';
import { costOf, editOf, freeSlots, loadLocalSamples, mixdown, packEdit, parseSlots, resample, saveLocalSamples, snapZero, specOf, toPcm16, type LocalSample, type SampleEdit } from './sample-edit';
import type { SampleInfo } from './sample-link';
import { hitMark, keyMove, layoutHandles, MARK_TEXT, MARKS, moveMark, shownMarks, snapMark, snapRadius, TAB_H, TAB_LABEL, TAB_W, type Mark, type MarkPoints } from './sample-marks';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props as Record<string, unknown>;
  if (cls) e.className = String(cls);
  Object.assign(e, rest);
  e.append(...kids);
  return e;
}

export interface SamplesEvents {
  /** sample num (its pieces, null: none) to the editor's engines (main.ts: AudioHost.setSample and the page's engine) */
  setSample(num: number, pieces: Uint8Array[] | null): void;
}

/** each point's colour: a brand token by kind (style.css .sample-wave --mark-*: the trims, start, the loop, release) */
const MARK_COLOR: Record<Mark, string> = { from: '--mark-trim', start: '--mark-start', loopStart: '--mark-loop', loopEnd: '--mark-loop', release: '--mark-release', to: '--mark-trim' };
/** how near (CSS pixels) a pointer finds a point's handle: a mouse, and a finger or a pen */
const SLOP_MOUSE = 10, SLOP_TOUCH = 20;

/** Library > Samples, built into `root` */
export function buildSamplesSection(root: HTMLElement, device: DeviceLink, ev: SamplesEvents): LibrarySection {
  let local: LocalSample[] = loadLocalSamples();
  /** the FM-1's samples as last read; null: not read since it connected */
  let onFm1: SampleInfo[] | null = null;
  let busy = false;
  let edit: SampleEdit | null = null;
  let place: Mark = 'loopStart';
  let ctx: AudioContext | null = null;
  let playing: AudioBufferSourceNode | null = null;
  /** a point being dragged: by which pointer, the points where it started (Escape and a cancelled touch go back to them),
   *  and the pointer's x and the point's frame then; `moved` once it has gone past a jitter's width */
  let drag: { mark: Mark; id: number; base: MarkPoints; x0: number; f0: number; moved: boolean } | null = null;
  /** the point under the mouse (its handle drawn lit) */
  let hover: Mark | null = null;

  for (const s of local) ev.setSample(s.num, s.pieces);

  const status = el('p', { class: 'muted lib-status' });
  const stateEl = el('span', { class: 'lib-state' });
  const listEl = el('div', { class: 'bank-list' });
  const file = el('input', { type: 'file', accept: 'audio/*,.wav,.aif,.aiff,.mp3,.ogg,.flac', hidden: true });
  const openBtn = el('button', { textContent: 'Open audio file…', title: 'A WAV (or any audio file the browser can read): mixed to mono and resampled to 22,059 Hz, the FM-1’s sample rate' });
  const bundled = el('select', { title: 'Start from a sample that comes with the editor' },
    el('option', { value: '', textContent: 'Bundled sample…' }), ...BUNDLED_SAMPLES.map((b, i) => el('option', { value: String(i), textContent: b.label })));
  const normalize = el('input', { type: 'checkbox', checked: true, title: 'Bring an opened file’s peak to −1 dB' });
  const numSel = el('select', { title: 'The number the Sampler’s sample row picks it by' }, ...Array.from({ length: SAMPLE_MAX }, (_, i) => el('option', { value: String(i + 1), textContent: `Sample ${i + 1}` })));
  const nameIn = el('input', { type: 'text', maxLength: 20, placeholder: 'Name', title: 'Its name on the FM-1 (20 characters)' });
  const rootSel = el('select', { title: 'The note at which it plays at its own speed' }, ...NOTE_NAMES.map((n, i) => el('option', { value: String(i), textContent: n })));
  const loopChk = el('input', { type: 'checkbox', title: 'While the key is held, go back to loop start at loop end' });
  const relChk = el('input', { type: 'checkbox', title: 'When the key is let go, jump to the release point and play to the end' });
  const halfChk = el('input', { type: 'checkbox', title: 'Store it at 11,029 Hz, half the usual rate: twice the seconds a slot and about half the CPU, with nothing above about 5 kHz' });
  const snapChk = el('input', { type: 'checkbox', checked: true, title: 'Put start, loop and release points where the sound crosses zero, so the loop does not click. Hold Alt (Option) while dragging to do the other' });
  const placeBtns = MARKS.map((m) => el('button', { type: 'button', textContent: MARK_TEXT[m], title: `Choose ${MARK_TEXT[m].toLowerCase()}: click the waveform to put it there, or drag its handle` }));
  const canvas = el('canvas', { class: 'sample-wave', width: 900, height: 140, tabIndex: 0, role: 'slider',
    title: 'Drag a point by its tab or its line. Click elsewhere to put the chosen point there. Arrow keys nudge the chosen point, [ and ] choose another' });
  const pointsEl = el('p', { class: 'muted' });
  const costEl = el('p', { class: 'muted' });
  const playOrig = el('button', { textContent: '▶ Original', title: 'Play the kept part as it is' });
  const playComp = el('button', { textContent: '▶ As stored', title: 'Play it compressed as the FM-1 stores it: from its start, round its loop for two seconds if the loop is on, then from the release point' });
  const stopBtn = el('button', { textContent: '■', title: 'Stop' });
  const saveBtn = el('button', { class: 'primary', textContent: 'Save in this browser', title: 'Keep it in this browser under its number: the editor’s Sampler plays it' });
  const slotsIn = el('input', { type: 'text', placeholder: 'slots, e.g. 46 47 48', title: 'The FM-1 slots its pieces go into, one each (empty slots, or this sample’s own). Filled in with free ones from the top of the bank' });
  const sendBtn = el('button', { class: 'primary', textContent: 'Send to FM-1', title: 'Store it on the FM-1 in these slots (and in this browser)' });
  const readBtn = el('button', { textContent: 'Read again', title: 'Read the FM-1’s samples again' });

  const connected = (): boolean => device.connected && device.hasSamples;
  const ready = (): boolean => !busy;

  const run = async (what: string, fn: () => Promise<void>): Promise<void> => {
    if (busy) return;
    busy = true;
    refresh();
    try {
      await fn();
    } catch (e) {
      status.textContent = `${what} failed: ${(e as Error).message}`;
    } finally {
      busy = false;
      refresh();
    }
  };


  // ---------------------------------------------------------------- the edit

  const ms = (frames: number, half = false): string => `${((frames * 1000) / (half ? HALF_RATE : SAMPLE_RATE)).toFixed(0)} ms`;
  const setEdit = (e: SampleEdit | null): void => {
    edit = e;
    if (e) {
      numSel.value = String(e.num);
      nameIn.value = e.name;
      rootSel.value = String(e.root);
      loopChk.checked = e.loop;
      relChk.checked = e.releaseOn;
      halfChk.checked = !!e.half;
    }
    suggestSlots();
    refresh();
  };
  /** the form's values into the edit */
  const fromForm = (): void => {
    if (!edit) return;
    edit.num = Number(numSel.value);
    edit.name = nameIn.value.slice(0, 20);
    edit.root = Number(rootSel.value);
    edit.loop = loopChk.checked;
    edit.releaseOn = relChk.checked;
    edit.half = halfChk.checked;
  };
  /** an audio file opened: decoded by the browser, mixed to mono, resampled; its points where a sustained sound has them */
  const openAudio = async (data: ArrayBuffer, name: string): Promise<void> => {
    const ac = new OfflineAudioContext(1, 1, 44100);
    const buf = await ac.decodeAudioData(data);
    const pcm = toPcm16(resample(mixdown(buf), buf.sampleRate), normalize.checked);
    const n = pcm.length;
    setEdit({ num: Number(numSel.value), name: name.replace(/\.[a-z0-9]+$/i, '').toUpperCase().slice(0, 20), pcm, from: 0, to: n, start: 0,
      loopStart: snapZero(pcm, Math.floor(n * 0.4)), loopEnd: snapZero(pcm, Math.floor(n * 0.7)), release: snapZero(pcm, Math.floor(n * 0.7)),
      root: 60, loop: false, releaseOn: false });
    status.textContent = `"${name}": ${(n / SAMPLE_RATE).toFixed(2)} s at ${SAMPLE_RATE} Hz. Trim it and place its points.`;
  };

  /** the waveform's size in CSS pixels (its box without the border; as made when it is not laid out) */
  const waveSize = (): { W: number; H: number } => ({ W: canvas.clientWidth || 900, H: canvas.clientHeight || 140 });
  const framesPerPx = (): number => (edit ? edit.pcm.length / waveSize().W : 1);
  /** point `m` put at `frame` from `base` (as made the edit's points; a drag's: where it started), snapped when `snap`
   *  says so; the others keep their order (sample-marks.ts moveMark) */
  const placeAt = (m: Mark, frame: number, snap: boolean, base: MarkPoints | null = edit): void => {
    if (!edit || !base) return;
    const f = snap ? snapMark(edit.pcm, m, frame, snapRadius(framesPerPx())) : frame;
    Object.assign(edit, moveMark(base, edit.pcm.length, m, f));
  };
  const handles = () => (edit ? layoutHandles(edit, edit.pcm.length, shownMarks(edit), waveSize().W, waveSize().H) : []);

  const draw = (): void => {
    const g = canvas.getContext('2d');
    if (!g) return;
    const { W, H } = waveSize(), dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const style = getComputedStyle(canvas), token = (name: string): string => style.getPropertyValue(name).trim();
    const ink = style.color;
    if (!edit) {
      g.fillStyle = ink;
      g.fillText('Open an audio file or a bundled sample', 12, H / 2);
      return;
    }
    const n = edit.pcm.length, x = (f: number): number => (f / n) * W;
    // what the trims cut, shaded; the loop, tinted its points' colour
    g.globalAlpha = 0.14;
    g.fillStyle = token('--mark-cut');
    g.fillRect(0, 0, x(edit.from), H);
    g.fillRect(x(edit.to), 0, W - x(edit.to), H);
    if (edit.loop) {
      g.fillStyle = token('--mark-loop');
      g.fillRect(x(edit.loopStart), 0, x(edit.loopEnd) - x(edit.loopStart), H);
    }
    g.globalAlpha = 1;
    g.strokeStyle = ink;
    g.beginPath();
    for (let px = 0; px < W; px++) {
      let lo = 0, hi = 0;
      for (let i = Math.floor((px / W) * n), e = Math.floor(((px + 1) / W) * n); i < e; i++) {
        lo = Math.min(lo, edit.pcm[i]);
        hi = Math.max(hi, edit.pcm[i]);
      }
      g.moveTo(px + 0.5, H / 2 - (hi / 32768) * (H / 2));
      g.lineTo(px + 0.5, H / 2 - (lo / 32768) * (H / 2) + 1);
    }
    g.stroke();
    // each shown point's line, then its tab (so no line crosses a tab), the chosen one last (on top); a line on the first
    // or the last frame is drawn inside the waveform. The chosen point: a thicker line and a ring inside its tab; the one
    // under the mouse or being dragged, a thin ring
    const hs = handles().sort((a, b) => Number(a.mark === place) - Number(b.mark === place));
    for (const h of hs) {
      const lw = h.mark === place ? 3 : 1.5;
      g.strokeStyle = token(MARK_COLOR[h.mark]);
      g.lineWidth = lw;
      g.beginPath();
      g.moveTo(Math.max(lw / 2, Math.min(W - lw / 2, h.x)), 0);
      g.lineTo(Math.max(lw / 2, Math.min(W - lw / 2, h.x)), H);
      g.stroke();
    }
    g.font = '600 10px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const tabInk = token('--mark-ink');
    for (const h of hs) {
      const ring = h.mark === place ? 2 : h.mark === hover || h.mark === drag?.mark ? 1 : 0;
      g.fillStyle = token(MARK_COLOR[h.mark]);
      g.fillRect(h.tabX, h.tabY, TAB_W, TAB_H);
      if (ring) {
        g.strokeStyle = tabInk;
        g.lineWidth = ring;
        g.strokeRect(h.tabX + 1 + ring / 2, h.tabY + 1 + ring / 2, TAB_W - 2 - ring, TAB_H - 2 - ring);
      }
      g.fillStyle = tabInk;
      g.fillText(TAB_LABEL[h.mark], h.tabX + TAB_W / 2, h.tabY + TAB_H / 2 + 0.5);
    }
    g.lineWidth = 1;
  };

  // ---------------------------------------------------------------- hearing it

  const stop = (): void => {
    try { playing?.stop(); } catch { /* (already over) */ }
    playing = null;
  };
  const play = (pcm: ArrayLike<number>, rate = SAMPLE_RATE): void => {
    stop();
    ctx ??= new AudioContext();
    void ctx.resume();
    const b = ctx.createBuffer(1, Math.max(1, pcm.length), rate);
    b.getChannelData(0).set(Float32Array.from(pcm, (v: number) => v / 32768));
    playing = ctx.createBufferSource();
    playing.buffer = b;
    playing.connect(ctx.destination);
    playing.start();
  };
  /** the kept part compressed and decoded again, played as the Sampler plays a held note let go after two seconds; at
   *  its stored rate */
  const asStored = (): { pcm: Int16Array; rate: number } | null => {
    if (!edit) return null;
    const s = specOf(edit), rate = s.half ? HALF_RATE : SAMPLE_RATE, d = adpcmDecode(adpcmEncode(s.pcm).bytes, s.pcm.length);
    const parts: Int16Array[] = [d.subarray(s.start, s.loop ? s.loopEnd : d.length)];
    if (s.loop) {
      for (let held = s.loopEnd - s.start; held < 2 * rate; held += s.loopEnd - s.loopStart) parts.push(d.subarray(s.loopStart, s.loopEnd));
      if (s.releaseOn) parts.push(d.subarray(s.release));
    }
    const out = new Int16Array(parts.reduce((a, p) => a + p.length, 0));
    parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
    return { pcm: out, rate };
  };

  // ---------------------------------------------------------------- saving and sending

  const keepLocal = (s: LocalSample): void => {
    local = [...local.filter((x) => x.num !== s.num), s].sort((a, b) => a.num - b.num);
    if (!saveLocalSamples(local)) status.textContent = 'This browser’s storage refused the sample (full or blocked): the editor plays it until the page reloads';
    ev.setSample(s.num, s.pieces);
  };
  const dropLocal = (num: number): void => {
    local = local.filter((x) => x.num !== num);
    saveLocalSamples(local);
    ev.setSample(num, null);
  };
  /** free slots for the edit's pieces: empty ones from the top of the bank, else this number's own */
  const suggestSlots = (): void => {
    if (!edit || !onFm1) return;
    const used = new Set<number>(onFm1.filter((s) => s.whole && s.num !== edit!.num).flatMap((s) => s.slots));
    for (const s of slotsUsed) used.add(s);
    const own = onFm1.find((s) => s.num === edit!.num && s.whole)?.slots ?? [];
    const need = costOf(specOf(edit).pcm.length).slots;   // (piecesFor counts stored values: a half-rate spec's are halved)
    const pick = freeSlots(new Set([...used, ...own]), slotCount(device.info), need) ?? freeSlots(used, slotCount(device.info), need);
    slotsIn.value = pick ? pick.map((s) => s + 1).join(' ') : '';
  };
  /** the slots that hold patches, read with the samples */
  let slotsUsed: number[] = [];
  const readPatchSlots = async (): Promise<void> => {
    const out: number[] = [];
    for (let s = 0; s < slotCount(device.info); s++) if ((await device.readSlot(s)).used) out.push(s);
    slotsUsed = out;
  };
  const save = (): void => {
    if (!edit) return;
    fromForm();
    try {
      const { spec, pieces } = packEdit(edit, slotCount(device.info));
      keepLocal({ num: spec.num, name: spec.name, pieces });
      status.textContent = `Sample ${spec.num}, "${spec.name}", is in this browser: the editor’s Sampler plays it`;
    } catch (e) {
      status.textContent = (e as Error).message;
    }
    refresh();
  };
  const send = (): void => {
    if (!edit) return;
    fromForm();
    void run('Sending the sample', async () => {
      const { spec, pieces } = packEdit(edit!, slotCount(device.info));
      const slots = parseSlots(slotsIn.value, slotCount(device.info));
      if (!slots) throw new Error('type the slots its pieces go into, one each (as 46 47 48)');
      if (slots.length !== pieces.length) throw new Error(`it takes ${pieces.length} slot${pieces.length === 1 ? '' : 's'}; ${slots.length} were given`);
      await device.sendSample(spec.num, spec.name, pieces, slots);
      keepLocal({ num: spec.num, name: spec.name, pieces });
      onFm1 = await device.listSamples();
      status.textContent = `Sample ${spec.num}, "${spec.name}", is on the FM-1 in slot${slots.length === 1 ? '' : 's'} ${slots.map(slotLabel).join(', ')}`;
    });
  };

  // ---------------------------------------------------------------- the list

  const row = (num: number): HTMLElement => {
    const mine = local.find((s) => s.num === num), there = onFm1?.find((s) => s.num === num && s.whole);
    const desc = (frames: number, half: boolean): string => { const c = costOf(frames, half); return `${c.seconds.toFixed(2)} s${half ? ' at half rate' : ''} · ${c.slots} slot${c.slots === 1 ? '' : 's'}`; };
    const mineSmp = mine ? readSample(mine.pieces) : null;
    return el('div', { class: 'bank-row sample-row' },
      el('span', { class: 'mtag src', textContent: String(num) }),
      el('span', { class: 'grow', textContent: mine ? `${mine.name} (${desc(mineSmp?.frames ?? 0, !!mineSmp?.half)})` : '—', title: 'In this browser: what the editor’s Sampler plays' }),
      ...(connected() ? [el('span', { class: 'grow muted', textContent: !onFm1 ? 'FM-1: not read' : there ? `FM-1: ${there.name} (${desc(there.frames, there.half)}), slots ${there.slots.map(slotLabel).join(' ')}` : 'FM-1: —' })] : []),
      el('button', { textContent: 'Edit', disabled: !mineSmp || !ready(), title: 'Open this browser’s copy in the editor above', onclick: () => { const e = mine && editOf(num, mine.name, mine.pieces); if (e) setEdit(e); } }),
      el('button', { textContent: 'From FM-1', disabled: !there || !ready(), title: 'Read the FM-1’s sample into this browser (the editor’s Sampler then plays it too)', onclick: () => void run('Reading the sample', async () => {
        const pieces = await device.readSample(num, there!.slots.length);
        keepLocal({ num, name: there!.name, pieces });
        status.textContent = `Sample ${num}, "${there!.name}", copied into this browser`;
      }) }),
      el('button', { class: 'delete', textContent: 'Remove', disabled: !mine || !ready(), title: 'Remove it from this browser (the FM-1 keeps its own)', onclick: () => {
        if (window.confirm(`Remove sample ${num}, "${mine!.name}", from this browser?`)) { dropLocal(num); refresh(); }
      } }),
      el('button', { class: 'delete', textContent: 'Delete on FM-1', disabled: !there || !ready() || !connected(), title: 'Delete it on the FM-1: its slots become empty patch slots', onclick: () => {
        if (!window.confirm(`Delete sample ${num}, "${there!.name}", on the FM-1? Its slots ${there!.slots.map(slotLabel).join(', ')} become empty.`)) return;
        void run('Deleting the sample', async () => {
          await device.deleteSample(num);
          onFm1 = await device.listSamples();
          status.textContent = `Sample ${num} deleted on the FM-1`;
        });
      } }),
    );
  };

  /** what the edit's points show: the Place buttons, the points' and the cost's lines, the waveform (a drag and a nudge
   *  redraw only these) */
  const refreshEdit = (): void => {
    placeBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(MARKS[i] === place)));
    if (edit) {
      const s = specOf(edit), c = costOf(s.pcm.length, !!s.half), rate = s.half ? HALF_RATE : SAMPLE_RATE;
      pointsEl.textContent = `Kept ${ms(s.pcm.length, s.half)} · start ${ms(s.start, s.half)} · loop ${edit.loop ? `${ms(s.loopStart, s.half)} to ${ms(s.loopEnd, s.half)}` : 'off'} · release ${edit.releaseOn ? ms(s.release, s.half) : 'off'}`;
      costEl.textContent = `${c.seconds.toFixed(2)} s at ${Math.round(rate)} Hz, compressed to ${(c.bytes / 1024).toFixed(1)} KB: ${c.slots} slot${c.slots === 1 ? '' : 's'} on the FM-1 (about ${s.half ? '0.7' : '0.35'} s a slot)`;
      canvas.ariaLabel = `${MARK_TEXT[place]} (the chosen point)`;
      canvas.ariaValueMin = '0';
      canvas.ariaValueMax = String(edit.pcm.length);
      canvas.ariaValueNow = String(edit[place]);
      canvas.ariaValueText = `${MARK_TEXT[place]} at ${ms(edit[place])}`;
    } else {
      pointsEl.textContent = '';
      costEl.textContent = '';
      canvas.ariaLabel = 'Waveform';
      canvas.ariaValueText = 'no sample open';
    }
    draw();
  };
  const refresh = (): void => {
    stateEl.textContent = !device.connected ? 'not connected' : !device.hasSamples ? 'its firmware has no samples' : busy ? 'working…' : '';
    listEl.replaceChildren(...Array.from({ length: SAMPLE_MAX }, (_, i) => row(i + 1)));
    for (const b of [playOrig, playComp, stopBtn, saveBtn]) b.disabled = !edit;
    sendBtn.disabled = !edit || !connected() || !ready();
    readBtn.disabled = !connected() || !ready();
    refreshEdit();
  };

  // ---------------------------------------------------------------- wiring

  openBtn.onclick = () => file.click();
  file.onchange = () => {
    const f = file.files?.[0];
    file.value = '';
    if (f) void run('Opening the file', async () => openAudio(await f.arrayBuffer(), f.name));
  };
  bundled.onchange = () => {
    const b = BUNDLED_SAMPLES[Number(bundled.value)];
    bundled.value = '';
    if (!b) return;
    void run('Opening the sample', async () => {
      setEdit(await bundledEdit(b, Number(numSel.value)));
      status.textContent = `${b.label}: ${b.source}`;
    });
  };
  for (const c of [numSel, nameIn, rootSel, loopChk, relChk, halfChk]) c.addEventListener('change', () => { fromForm(); suggestSlots(); refresh(); });
  placeBtns.forEach((b, i) => (b.onclick = () => { place = MARKS[i]; refresh(); }));

  // the waveform: a point's tab or line grabbed (within SLOP_* pixels) and dragged; a press anywhere else puts the chosen
  // point there and drags it on from there. Snapping as the box says, Alt (Option) held the other way
  const pointerX = (e: PointerEvent): { x: number; y: number } => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left - canvas.clientLeft, y: e.clientY - r.top - canvas.clientTop };
  };
  const snapOn = (e: PointerEvent): boolean => snapChk.checked !== e.altKey;
  canvas.onpointerdown = (e) => {
    if (!edit || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    canvas.focus({ preventScroll: true });
    const { x, y } = pointerX(e), base = { ...edit };
    const hit = hitMark(handles(), x, y, e.pointerType === 'mouse' ? SLOP_MOUSE : SLOP_TOUCH, place);
    if (hit) place = hit;
    else placeAt(place, x * framesPerPx(), snapOn(e), base);
    drag = { mark: place, id: e.pointerId, base, x0: x, f0: hit ? edit[place] : x * framesPerPx(), moved: !hit };
    canvas.setPointerCapture(e.pointerId);
    hover = null;
    canvas.style.cursor = 'ew-resize';
    refreshEdit();
  };
  canvas.onpointermove = (e) => {
    if (!edit) return;
    const { x, y } = pointerX(e);
    if (drag) {
      if (e.pointerId !== drag.id) return;
      // (a grabbed point stays put until the pointer has gone past a jitter's width, so grabbing one never moves it)
      if (!drag.moved && Math.abs(x - drag.x0) < (e.pointerType === 'mouse' ? 2 : 5)) return;
      drag.moved = true;
      placeAt(drag.mark, drag.f0 + (x - drag.x0) * framesPerPx(), snapOn(e), drag.base);
      refreshEdit();
      return;
    }
    const h = e.pointerType === 'mouse' ? hitMark(handles(), x, y, SLOP_MOUSE, place) : null;
    canvas.style.cursor = h ? 'ew-resize' : '';
    if (h !== hover) {
      hover = h;
      draw();
    }
  };
  /** the drag over: its points kept, or (`keep` false: a touch the browser took, Escape) back where it started */
  const endDrag = (keep: boolean): void => {
    const d = drag;
    if (!d) return;
    drag = null;
    canvas.style.cursor = '';
    if (canvas.hasPointerCapture(d.id)) canvas.releasePointerCapture(d.id);
    if (!keep && edit) Object.assign(edit, d.base);
    suggestSlots();
    refresh();
  };
  canvas.onpointerup = (e) => { if (e.pointerId === drag?.id) endDrag(true); };
  canvas.onpointercancel = (e) => { if (e.pointerId === drag?.id) endDrag(false); };
  canvas.onlostpointercapture = (e) => { if (e.pointerId === drag?.id) endDrag(true); };
  canvas.onpointerleave = () => {
    if (drag || !hover) return;
    hover = null;
    draw();
  };
  canvas.onkeydown = (e) => {
    if (!edit || e.ctrlKey || e.metaKey) return;
    if (drag) {
      if (e.key === 'Escape') { e.preventDefault(); endDrag(false); }
      return;
    }
    if (e.key === '[' || e.key === ']') {
      const shown = shownMarks(edit), i = shown.indexOf(place);
      place = shown[i < 0 ? 0 : (i + (e.key === ']' ? 1 : shown.length - 1)) % shown.length];
    } else {
      const q = keyMove(edit, edit.pcm, place, e, framesPerPx(), snapChk.checked);
      if (!q) return;
      Object.assign(edit, q);
      suggestSlots();
    }
    e.preventDefault();
    refreshEdit();
  };
  new ResizeObserver(() => draw()).observe(canvas);

  playOrig.onclick = () => edit && play(edit.pcm.subarray(Math.round(edit.from), Math.round(edit.to)));
  playComp.onclick = () => { const p = asStored(); if (p) play(p.pcm, p.rate); };
  stopBtn.onclick = stop;
  saveBtn.onclick = save;
  sendBtn.onclick = send;
  readBtn.onclick = () => void run('Reading the FM-1', async () => { await readPatchSlots(); onFm1 = await device.listSamples(); suggestSlots(); });

  const lab = (text: string, ...kids: Node[]): HTMLElement => el('label', { class: 'sample-field' }, `${text} `, ...kids);
  root.append(
    el('div', { class: 'lib-cols' },
      el('section', { class: 'card lib-col sample-editor', ariaLabel: 'Edit a sample' },
        el('h2', {}, el('span', { class: 'mtag src', textContent: 'SAMPLE' }), 'Edit'),
        el('p', { class: 'muted', textContent: 'Open an audio file or a bundled sample. Drag a point by its tab or its line to move it, or click a point’s button, then the waveform, to put it there. The arrow keys nudge the chosen point (with snap on, to the next zero crossing; Shift goes further, Alt one frame), and [ and ] choose another. Hold Alt (Option) while dragging to switch snapping for that drag. The Sampler plays from Start; with the loop on it goes round Loop start to Loop end while the key is held, and with the release on it jumps to Release when the key is let go. The FM-1 stores samples at 22,059 Hz in 4 bits a value (a quarter of 16-bit size), about 0.35 s a slot; at half rate, 11,029 Hz, about 0.7 s a slot, with nothing above about 5 kHz.' }),
        el('div', { class: 'toolbar' }, openBtn, file, bundled, lab('normalize', normalize)),
        canvas,
        el('div', { class: 'toolbar' }, ...placeBtns, lab('snap to zero', snapChk)),
        pointsEl,
        el('div', { class: 'toolbar' }, numSel, nameIn, lab('root', rootSel), lab('loop', loopChk), lab('release', relChk), lab('half rate', halfChk)),
        el('div', { class: 'toolbar' }, playOrig, playComp, stopBtn),
        costEl,
        el('div', { class: 'toolbar lib-foot' }, saveBtn, slotsIn, sendBtn),
      ),
      el('section', { class: 'card lib-col', ariaLabel: 'Samples' },
        el('h2', {}, el('span', { class: 'mtag util', textContent: 'FM-1' }), 'Samples', stateEl),
        el('p', { class: 'muted', textContent: 'Numbers 1 to 8, as the Sampler’s sample row picks them, in this browser and on the FM-1. Samples live on the FM-1, shared by every patch, each in whole patch slots.' }),
        el('div', { class: 'toolbar' }, readBtn),
        listEl,
        status,
      ),
    ),
  );
  refresh();
  const enter = (): void => {
    refresh();
    if (connected()) void run('Reading the FM-1', async () => { await readPatchSlots(); onFm1 = await device.listSamples(); suggestSlots(); });
  };
  return {
    refresh,
    enter,
    deviceChanged(shown) {
      onFm1 = null;
      slotsUsed = [];
      refresh();
      if (shown) enter();
    },
  };
}

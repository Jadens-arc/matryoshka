// SPDX-License-Identifier: GPL-3.0-only
import { recordTarget, recordInput } from './step-grid';
// first of all: at the pages.dev address with no data, site-move.ts sends the visitor on to matryoshka.lol and stops
// everything else; then migrate.ts notes which storage keys the page found before anything here writes one
import './site-move';
import { openDeviceSettings } from './device-settings';
import { openMasterEq } from './master-eq';
import { MPE_MODES, type MpeMode } from './mpe-input';
import { renderFm1Help } from './controls-help';
import { ControlsStrip, stripPatch, type StripPatch } from './controls-strip';
import { addUserPreset, capturePreset, deletePreset, exportPresets, importPresets, MIGRATION_FAILED_TEXT, migrateUserPresets, presetsOf, userPresets, type Preset } from './device-presets';
import { fm1EntryName, presetEngines, presetsSaved, soundName } from './snapshot-presets';
import { chipStar, soundLabel } from './sound-names';
import { factoryRestored, fm1Takes, presetsSaved as syncSaved, sendToFm1, updateOlder, type PresetChange } from './preset-sync';
import { CandidateStore, idbBackend, legacySet, LEGACY_STORE, memoryBackend, SET_STORE } from './candidate-store';
import { armedFromMask, armMask } from './arm';
import './factory-presets'; // the factory engines' presets (#193)
import { assemblyOf, chainHelpers, rackOf } from './assembly';
import { FEATURE_FX_PRESETS, FX_BYPASS_PARAM } from './protocol';
import { applyImport, backupFile, backupKeys, collectKeys, importSummary, receiveMigration } from './migrate';
import { moveOffer, onPagesDev } from './move-offer';
import { cardCosts, cardCostTitle, CPU, CPU_WARN, cpuSettings, velLevelUse } from './cpu';
import { closeFloat, openFloat, setupPopoverPositioning } from './popover';
import { AudioHost } from './audio';
import type { HostMsg } from './worklet';
import { chipState, DeviceLink, deviceIndex, deviceLayoutKey, IGNORED_NOW, liveSync, sandboxChip, storeFullText, syncLine, syncOnConnect, syncsWith, syncUpdateNotice, type ChipState, type DeviceEvent } from './device';
import { fm1Label } from './fm1-choice';
import { chooseFm1 } from './fm1-pick';
import { SITE_URL } from './site';
import { sandboxKey, sandboxPage, sandboxStep, sandboxTempoTurn } from './sandbox-mode';
import { editorSkips, LIVE_MS, PAD_ROWS, panelOffBy, slotLabel, withPad, type DevicePresetEntry, type FactoryInfo, type PadMap, type PaletteEntry, type PanelState, type SlotInfo } from './protocol';
import { chooseSlot } from './store-slot';
import { Fm1View } from './fm1-view';
import { panelPlay, EmuKeys } from './emu-keys';
import { keysDrumRows, keysHarm, SandboxKeys } from './sandbox-keys';
import { LinkedHarmKeys } from './linked-harm-keys';
import { Editor, NOTHING_TO_MOVE, ZOOM_MAX, ZOOM_MIN, type OpenHow, type PresetGlide } from './editor';
import { navKey, WHEEL_SETTINGS, type NavKey, type WheelSetting } from './canvas-nav';
import { CANDIDATE_LIMIT, originText, paletteName, snapshotKey, type CandidateSet, type Snapshot, type SnapshotKey } from './snapshots';
import { ScopeScreens } from './scope-view';
import { OUTPUT_SCOPE_KEY, OutputScope } from './output-scope';
import { FxMeters } from './fx-meter';
import { candidateTitle, countText, generateText, renderList, renderProgress, renderRail, SnapSidebar, type SideActions, type SideView } from './snap-side';
import { OutputLoudness } from './loudness-view';
import { LimiterMeters } from './limit-view';
import { EnvScreens } from './env-view';
import { addToBank, bankCandidates, bankPatches, buildPatchesSection, deviceName, inBank, type LibrarySection as LibraryPane } from './bank';
import { askUpdatePalette } from './update-palette-view';
import { planSavedUpdate, updateNote, type SavedUpdatePlan } from './palette-update';
import { drawerClash, olderOnFm1, olderOnFm1Text, updateOlderOnFm1 } from './fm1-older-presets';
import { Palette, type Chip as PaletteChip, type SlotOrigin } from './palette';
import { entryOf as paletteEntryOf, fm1Presets } from './preset-fit';
import { saveCandidate } from './candidate-save';
import { saveBase, saveOpenPatch } from './patch-save';
import { ON_THE_FM1, PaletteView, renderPaletteRail, type PaletteActions, type PaletteMode } from './palette-view';
import { patchDragSource, type PatchDragItem } from './patch-drag';
import { idbBackend as paletteBackend, isPaletteFile, memoryBackend as paletteMemory, paletteFile, paletteFileName, readPaletteFile, SavedPaletteStore, soundChip, soundOf, type PaletteSound, type SavedPalette } from './saved-palettes';
import { buildPalettesSection, SAVED_UPDATE_TITLE, type PalettesSection } from './library-palettes';
import { askName } from './name-prompt';
import { buildPresetsSection } from './library-presets';
import { buildSamplesSection } from './sample-library';
import { setStoredSample } from './adpcm';
import { buildPatternsSection } from './pattern-library';
import { legacyFactoryStore, payloadHash, portablePatch } from './pattern-store';
import { restoreBankBackup, savedSlots } from './bank-backup';
import { PATTERNS_MAX, READ_ONLY_ID, type PatternLink } from './track';
import { bindPatchPresetTransfer } from './patch-presets';
import { buildCommunitySection, migrateArchivedTitles } from './library-community';
import { differsFromSaved, isSaved, onSavedChange, putBackSaved, removeSaved, restoreSaved, savedPatches, savePatch as keepPatch, unsavedChanges, type SavedPatch } from './saved';
import { catchUpOffer, convertOpen, convertSaved, drawerOpen, updateOpen, type CatchUpPorts } from './catch-up';
import { showAction, showToast, showUndo } from './toast';
import { popMenu, type MenuItem } from './menu';
import type { CapabilityInspector } from './capability-inspector';
import { initStatusline, offerStatus, pinStatus } from './statusline';
import { buildAssembliesSection, setLibraryEffectMode, storeAssembly, storeTutorialAssembly } from './assemblies';
import { AssemblyBrowser } from './browser';
import { keyOf, runFor, searchCommands, type Command } from './commands';
import { loadBlueprints, type Catalog } from './quick-patch';
import { QuickPatch } from './quick-patch-view';
import { CATEGORIES, MUTATE_AMOUNTS, PROFILES, type Category } from './mutate';
import { filterRound, OVERSAMPLE, PASS, probePhrase, PROBE_HOLD, PROBE_RENDER } from './mutate-render';
import { buildFlashTab } from './flasher';
import { attachKeyboard, attachMidi, editorCc, followOctave, isFm1In, isOpenSelect, isTextEntry } from './input';
import { bindingOfRow, learnFirst, sourceName } from './midi-learn';
import { playsNothing, watchIgnoredFm1s, type IgnoredFm1s } from './ignored-fm1s';
import { Piano } from './piano';
import { sliderJack } from './slider-jack';
import { PANEL_BUTTONS } from './modules';
import { switches } from './buttons';
import { copySave, Fm1Mirror, identifyFm1, installOffer } from './mirror';
import { BUTTONS, ENCODERS } from './fm1-ui';
import type { Firmware, PanelInput } from './fm1-profiles';
import { longName, moduleKeywords, moduleName } from './labels';
import { DeckControls } from './deck';
import { releaseFocusAfterPointer } from './focus';
import { DEFS, METERS } from './modules';
import { voiceBytes, voiceHex } from './dx7-voice';
import { addModule, newPatch, NOTE_NAMES, trackLabel, validatePatch, type Patch, type SideKey } from './patch';
import { diffCount, diffLines, diffPatches } from './diff';
import { loadLibrary, summary } from './assemblies';
import { assembliesOf, assemblyById, drawerOf, parentOf, type AssemblyDef, type AssemblyInst } from './assembly';
import { addToDrawer, buildEffectsDialog, buildEffectsSection, currentInstrument, drawerName, effectCatalog, entryOf, modeOf, ownerTarget, renamedModuleEffects, type EffectActions, type EffectSource } from './library-effects';
import { CHAIN_MODE_LABELS, effectModes } from './fx-drawer';
import { drawerScope, resolveEffects } from './fx-preset';
import { drawerPresetInfo, drawerPresetValues, splitDrawerValues } from './fx-preset-format';
import { drawerPresetStructure } from './structure';
import { defIsEngine, feedsOutput } from './engines';
import { EngineStart } from './engine-start';
import { encodeShare, handOut, isShareLink, openShareLink, shareCodeOf } from './share';
import { addedTitles, loadCommunity, onAddedChange, unlinkSaved } from './community';
import { chipEl, sandboxCardDue, sandboxWords, showSandboxCard, type Chip } from './sandbox';
import { ShareSheet } from './share-sheet';
import { fileStem, savePatchCard } from './patch-card';
import { Audition } from './audition';
import { PHRASES } from './phrases';
import { resample, WAV_RATE } from './wav';
import { starterPatch } from './starter';
import { recordKey, recordOff } from './step-grid';
import { Tutorial } from './tutorial/tutorial';
import { synthLink } from './tutorial/link';
import { factoryShape, PRESETS, shapeOf } from './presets';
import { inlineWordmarks } from './brand';
import { clipText, parseClip, type Clip } from './clipboard';
import { isGlobalTempo, patchTempo, readTempo, tempo, TEMPO_KEY, tempoNow } from './tempo';
import { addableModules, assemblyShelves, openableByValue, openableGroups } from './catalog';
import { binaryPage, deviceBudget, editorPage, encodePatch, FORMAT_1_33, kb, linesAdvice, overText, POLY_ROW, POLY_ROW_PARAMS, SANITY_CAPS, SLIM, stutilBytes, toQ16, type BudgetStore } from './patchbin';
import { WT_BUILTIN } from './wt-custom';
import { UploadGate } from './upload-gate';
import { drawerPickPlan, presetLivePlan } from './preset-live';
import { ALLOC, deviceView } from './poly';
import { AboutCard } from './about';
import { whatsNew } from './whats-new';
import { demoPatch } from './demo';
import { renamedKey } from './storage-key';
import { ClockOut, isFm1Out, portLabels } from './clock-out';
import { currentTheme, onThemeChange, setTheme, themeChoice, toggleTheme } from './theme';
import { INSTALL_VERSION, installLabel } from './version';
import { runningVersion, updateOffer } from './fm1-version';
import { factoryLine, factoryOffer, fetchFactoryImage, loadFactorySets, pickSet, type FactorySet } from './factory-content';
import { PinnedBanner } from './pinned-banner';
import { fetchFont, fontOffer } from './font-content';
import { PanelAlign } from './panel-align';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const STORE = renamedKey('matryoshka.patch', 'modular-1.patch');
/** the address's fragment as the page opened (a share link's #p=, stripped once loaded): the reload after an import opens it again */
const openedHash = location.hash;

/** the candidates of the last 8 patches opened (D-972): this browser's IndexedDB, never in the patch itself */
const candidateStore = new CandidateStore(idbBackend() ?? memoryBackend(), (p) => validatePatch(p, DEFS));
/** the remembered patch's text as the page opened (today's candidates record, LEGACY_STORE, is tied to it) */
let savedText: string | null = null;

function loadSaved(): Patch | null {
  try {
    savedText = localStorage.getItem(STORE);
    return savedText ? validatePatch(JSON.parse(savedText), DEFS) : null;
  } catch {
    return null;
  }
}

/** remember the patch, the candidate heard (D-1425: every exit takes it), and with it its candidates and which set they
 *  are, so a reload brings them back (D-972) */
function save(p: Patch): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(p));
    if (p === editor.patch) localStorage.setItem(SET_STORE, editor.snaps.id);
  } catch {
    /* private mode or storage blocked: the patch just isn't remembered */
  }
  if (p === editor.patch) keepSet(editor.exportSet());
}

/** keep a set of candidates (candidate-store.ts); `opened`: it was opened just now (the 8 kept are the most recently
 *  opened). The oldest set it pushes out is said in a toast that can bring it back */
function keepSet(set: CandidateSet, opened = false): void {
  const gone = candidateStore.save(set, { opened });
  if (opened && set.id === editor.snaps.id) editor.snaps.opened = set.opened;
  if (!gone) return;
  const n = gone.list.length;
  showUndo(`Put away for good: the ${n} candidate${n === 1 ? '' : 's'} of "${gone.name || 'Untitled'}" (8 patches keep theirs)`, () => {
    candidateStore.restore(gone);
    status.textContent = `the candidates of "${gone.name || 'Untitled'}" are kept again`;
  });
}

const host = new AudioHost();
const status = $('audio-status');
host.onError = (m) => (status.textContent = m); // the worklet says "audio: …" itself

/** 'patch' in the PATCH and EMU views (the patch's own: the shortcuts and the keys act on it), 'library' in LIBRARY */
let currentTab: 'patch' | 'library' = 'patch';
let saveTimer = 0;
/** set while a patch from a link is loaded: it must not replace the remembered patch until the user acts */
let suppressSave = false;
const queueSave = (p: Patch): void => {
  if (suppressSave) return;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    save(editor.patch);   // (as it is then: a switch in between makes another candidate the patch heard)
    renderSnapshots();   // (each candidate's count of changes, whether it is tweaked, and its name's live asterisk)
    if (palette && curChipStar(palette.chips()) !== chipStarShown) renderPalette();   // (the playing chip's, N7)
  }, 300);
};

const device = new DeviceLink();
// several FM-1s answered Connect FM-1 and none is remembered (D-965): the user chooses
device.choose = (found, first) => chooseFm1($<HTMLDialogElement>('fm1-pick'), found, first);
/** the linked FM-1's name in the status line and on Connect FM-1 (D-965): the test rig, its name, the end of its serial */
const fm1Name = (): string => (device.connected && device.identity ? fm1Label(device.identity) : 'FM-1');
/** the patch fits the FM-1 (deviceBudget); one that does not plays only in the browser and is never sent */
let fitsDevice = true;
/** the pattern store the budget last counted with (patchbin.ts BudgetStore: `every` while an FM-1 that stores every pattern
 *  is connected, #1202) */
let budgetStore: BudgetStore = 'assume';
/** the budget's cost list (#942, showBudget): its order, and whether every module is listed or the first CPU_ROWS */
let cpuSort: 'cost' | 'name' = 'cost';
let cpuAll = false;
const CPU_ROWS = 6;
/** Live sync is on (setLive: the connect dialog, the chip, FM-1 & MIDI's Sync / Stop syncing) */
let liveOn = false;
const live = (): boolean => liveSync.syncs(device.connected, liveOn, fitsDevice);
/** the FM-1 plays the editor's patch as uploaded (set by an upload; an FM-1 without LIVE, #185, may load a slot of its own
 * under it, which clears it) */
let onEditorPatch = false;
/** Live with an FM-1 on the editor's patch that reports its knobs and pages exactly (PARAM_NOW / FOCUS_NOW, feature bit 4):
 * a knob turn names its module and parameter, so it cannot land on another row (#185); otherwise (Live off, another firmware)
 * the mirror's K1..K4 positions turn the rows of the editor's page in focus */
const exactKnobs = (): boolean => live() && onEditorPatch && device.hasPages;
// while Live is on, the FM-1 holds PRESET and program change (LIVE, #185; it lapses 5 s after the last); with the patch over
// the budget too, paused (#200): nothing is sent, but PRESET still waits and the FM-1 says why
const sayLive = (): void => {
  const f = liveSync.frame(device.connected, liveOn, fitsDevice);
  if (f) device.live(f.paused);
};
window.setInterval(sayLive, LIVE_MS);
/** sandbox mode: the patch is a sandbox patch while Live is on (LIVE paused): the FM-1 is its controller. The editor
 *  follows its panel (the mirror, as Follow its panel does) and sends it the page in focus (SANDBOX) whenever that page or
 *  a row's value changed; a 1.3 FM-1 mutes itself and draws it */
const sandboxOn = (): boolean => liveSync.sandbox(device.connected, liveOn, fitsDevice);
/** sandbox mode as last seen (sandboxCheck), whether it started following the FM-1 (it stops it again), the page last sent */
let sandboxWas = false;
let sandboxFollows = false;
let sandboxSent = '';
function sandboxCheck(): void {
  const on = sandboxOn();
  if (on === sandboxWas) return;
  sandboxWas = on;
  sandboxSent = '';
  if (on) {
    // SANDBOX pages are discarded until LIVE paused arrives. Send the mode first, including on a fresh connection.
    device.live(true);
    if (!mirror.following) {
      sandboxFollows = true;
      void followFm1('matryoshka');
    }
    setPlaying(liveSync.sandboxRuns(device.running, editor.playing));   // (one transport: a sequence the FM-1 played goes on here)
    sandboxSend();
    return;
  }
  if (sandboxFollows && mirror.following) unfollowFm1('sandbox mode ended: not following the FM-1');
  sandboxFollows = false;
}
/** whether the patch has unsaved edits, for the FM-1's footer (" *"): read at most every UNSAVED_MS (it compares the
 *  patch with the saved one of its name) */
const UNSAVED_MS = 500;
let unsavedAt = -Infinity;
let unsavedNow = false;
const sandboxUnsaved = (): boolean => {
  const t = performance.now();
  if (t - unsavedAt >= UNSAVED_MS) {
    unsavedAt = t;
    unsavedNow = unsavedChanges(editor.patch, savedPatches());
  }
  return unsavedNow;
};
/** the page in focus to the FM-1, when it differs from the last one sent (checked every SANDBOX_MS while in sandbox mode) */
function sandboxSend(): void {
  if (!sandboxOn() || !device.hasSandbox) return;
  const pg = sandboxPage(editor.patch, editor.devices, editor.focus, { unsaved: sandboxUnsaved(), armed: editor.armedSet, globalTempo: tempo.global ? tempo.bpm : null });
  const key = sandboxKey(pg);
  if (key === sandboxSent) return;
  sandboxSent = key;
  device.sandboxPage(pg);
}
const SANDBOX_MS = 80;
window.setInterval(sandboxSend, SANDBOX_MS);
let uploadTimer = 0;
let uploading = false;
let dirty = false;
/** patches opened, and which of them the last finished upload sent (the emulator scenarios wait on it, __m1test, #588) */
let loadsSeen = 0;
let uploadedLoad = -1;
/** uploads finished, preset loads sent as PRESET_LIVE and drawer presets the FM-1 loaded itself (the emulator scenarios
 *  presetLive and drawerPick count them, __m1test, #1545, D-1698) */
let uploadsDone = 0;
let presetLives = 0;
let drawerPicks = 0;
/** the encoded patch the FM-1 holds under Live: a structural change that leaves it the same (a comment, the layout) sends
 *  nothing (upload-gate.ts) */
const uploadGate = new UploadGate();
/** each Stereo utility's line bytes as the FM-1 last got them (onParam: a delay that needs another size sends the patch again) */
const stuLines = new Map<number, number>();
let installedLayout: string | null = null;
/** Library > Patterns (#901), once built: it follows the patch's selected pattern and the FM-1's store */
let patternsPane: LibraryPane | null = null;
const pendingMutes = new Map<number, boolean>();
/** drum tracks' row mutes (#1510) made while the FM-1 could not take them by module index: sent after the upload */
const pendingRows = new Map<number, number[]>();
/** after edits that went out live, the gate learns the bytes the FM-1 now holds once they stop for a moment (encoding a
 *  big patch takes a few ms: not on every knob event) */
const GATE_MS = 250;
let gateTimer = 0;
function liveEdited(): void {
  if (!live()) return;
  uploadGate.edited();
  if (!uploadGate.stale) return;
  clearTimeout(gateTimer);
  gateTimer = window.setTimeout(() => {
    if (!live()) return uploadGate.forget();
    try { uploadGate.refresh(device.encodeFor(editor.patch)); } catch { uploadGate.forget(); }
  }, GATE_MS);
}
/** a structural change under Live: the patch goes to the FM-1 again only when its encoded bytes changed */
function structureChanged(): void {
  let bin: Uint8Array | null = null;
  try { bin = device.encodeFor(editor.patch); } catch { /* over the budget: sendPatch says so */ }
  if (bin && onEditorPatch && !uploadGate.needs(bin)) return;
  uploadGate.forget();   // (until the upload: the FM-1 holds the old bytes)
  queueUpload();
}
/** a preset's load under Live (#1545, D-1697): when the load changed only rows, the preset's name and its instrument's
 *  effect switches (preset-live.ts), and the FM-1 takes live edits (indexedLiveReady: its layout installed, nothing in
 *  flight), they go as one PRESET_LIVE, so the FM-1 glides the rows (D-1695) instead of loading the patch again. False:
 *  the load goes as a structural change */
function presetLive(p: Patch, g: PresetGlide): boolean {
  if (!onEditorPatch || !device.presetSmooth) return false;
  const plan = presetLivePlan(g.before, p, g.asm, (x) => device.encodeFor(x));
  if (!plan || !indexedLiveReady()) return false;
  const at = binaryPage(p, `a${g.asm}`, 0);
  if (!at || !device.presetLive(p, at[0], plan.rows, plan.switches, g.name)) return false;
  presetLives++;
  liveEdited();
  return true;
}
/** an FX drawer preset's load under Live that changes its instrument's drawer chain (D-1698): when the FM-1 takes
 *  PRESET_LOAD (feature bit 48, 1.36), holds the patch from before the load (its layout installed, nothing in flight) and
 *  its load of the preset's stored copy gives the editor's patch (preset-live.ts drawerPickPlan), the FM-1 gets the effects it
 *  lacks, the record when it has not got it, then PRESET_LOAD: it rebuilds the drawer with the palette's fades instead of
 *  taking the whole patch (and its gap). Until its DRAWER_NOW confirms the switch the link counts as busy (live edits wait
 *  for an upload after it); one it does not confirm goes as the whole patch after all. False: the load goes as a
 *  structural change */
function drawerPick(p: Patch, g: PresetGlide): boolean {
  if (!onEditorPatch || !device.presetLoad || linkBusy() || installedLayout !== deviceLayoutKey(g.before)) return false;
  const plan = drawerPickPlan(g.before, p, g.asm, g.preset, (x) => device.encodeFor(x));
  const at = plan && binaryPage(g.before, `a${g.asm}`, 0);
  if (!plan || !at) return false;
  const layout = deviceLayoutKey(p);
  uploading = true;   // (linkBusy: no live edit by the new indices before the FM-1 switched)
  uploadGate.forget();
  installedLayout = null;
  devStatus(`loading preset "${plan.name}" on the FM-1…`);
  void device.loadDrawerPreset(at[0], plan).then((ok) => {
    uploading = false;
    if (!live()) return;
    if (!ok) return queueUpload();
    installedLayout = layout;
    drawerPicks++;
    devStatus(`preset "${plan.name}" on the FM-1: it rebuilt the FX drawer`);
    if (dirty) queueUpload();   // (edited while it switched: those edits go with the patch)
  });
  return true;
}
const devStatus = (s: string): void => {
  $('dev-status').textContent = s;
  syncChip();
};
/** the factory sounds' offer and the FM-1's older presets' (Q16), pinned at the top (D-1503, offerFactoryContent,
 *  offerOlderPresets), stacked when both show */
const pinnedStack = document.createElement('div');
pinnedStack.className = 'pinned-stack';
document.body.append(pinnedStack);
const factoryBanner = new PinnedBanner(pinnedStack);
const olderBanner = new PinnedBanner(pinnedStack);
/** the connected FM-1's FACT_INFO and the set this site has for its firmware (null: not read, or no FM-1) */
let factoryNow: { info: FactoryInfo; set: FactorySet | null } | null = null;
let factoryBusy = false;
/** the FM-1 chip in the status line (#152, #171): not connected, synced, not synced, or the patch too big to sync. A click
 *  while not synced offers Live sync (offerSync); otherwise it opens FM-1 & MIDI. Every connect and disconnect reports
 *  through devStatus, and Live, the budget and the dialog's choice call it too; Release MIDI reloads the page. FM-1 & MIDI's
 *  sync line (#180) shows the same state, with Sync or Stop syncing. */
const fm1Chip = $<HTMLButtonElement>('fm1-chip');
const fm1State = (): ChipState => chipState(device.connected, liveOn, fitsDevice);
/** Connect FM-1 over the canvas: connects (connectFm1, as FM-1 & MIDI's Connect); connected, it says so and opens FM-1 & MIDI */
const fm1Connect = $<HTMLButtonElement>('fm1-connect');
const syncChip = (): void => {
  const s = fm1State();
  for (const el of [fm1Chip, fm1Connect]) {
    el.classList.toggle('on', s === 'synced');
    el.classList.toggle('idle', s === 'not synced');
    el.classList.toggle('over', s === 'patch too big to sync');
    el.classList.toggle('sandbox', s === 'sandbox controller');
  }
  fm1Connect.classList.toggle('connected', device.connected);
  fm1Connect.querySelector('.fm1-connect-text')!.textContent = device.connected ? `${fm1Name()} connected` : 'Connect FM-1';
  fm1Connect.title = device.connected ? `${fm1Name()} ${s}: FM-1 & MIDI (send, store, sync, follow its panel)` : 'Connect the FM-1 over USB MIDI';
  fm1Chip.querySelector('.sl-chip-text')!.textContent = `${fm1Name()} \u00b7 ${s}`;
  const does = s === 'not synced' ? 'sync with the FM-1' : 'open FM-1 & MIDI';
  fm1Chip.setAttribute('aria-label', `${fm1Name()} ${s}: ${does}`);
  $('dev-choose').hidden = !(device.connected && (device.identity?.count ?? 0) > 1);
  fm1Chip.title = s === 'not synced' ? 'Sync with the FM-1: it plays the editor\'s patch, and changes on either side follow the other'
    : s === 'patch too big to sync' ? 'The patch is over the FM-1 budget: it plays here only (the budget beside says what is over). FM-1 & MIDI'
    : 'FM-1 & MIDI: connect, send, store, follow its panel';
  if (s === 'sandbox controller') {   // (sandbox mode: the FM-1 drives the browser's patch)
    const c = sandboxChip({ hasSandbox: device.hasSandbox, midiOut: device.info?.midiOut ?? null });
    fm1Chip.querySelector('.sl-chip-text')!.textContent = c.text;
    fm1Chip.setAttribute('aria-label', `${c.text}: open FM-1 & MIDI`);
    fm1Chip.title = fm1Connect.title = c.title;
  }
  const line = syncLine(s);
  $('dev-sync-text').textContent = line.text;
  const btn = $<HTMLButtonElement>('dev-sync-btn');
  btn.hidden = $('dev-sync-sep').hidden = !line.action;
  btn.textContent = line.action === 'stop' ? 'Stop syncing' : 'Sync';
  btn.title = line.action === 'stop' ? 'The FM-1 keeps the patch it has; edits here stay in the browser'
    : s === 'patch too big to sync' ? 'The FM-1 becomes this sandbox patch\'s controller: the browser plays it. Once the patch fits, the FM-1 plays it and changes on either side follow the other'
    : 'The FM-1 plays the editor\'s patch, and changes on either side follow the other';
  sandboxCheck();
};
fm1Chip.onclick = () => {
  if (fm1State() === 'not synced') offerSync(true);
  else $<HTMLDialogElement>('device-bar').showModal();
};
fm1Connect.onclick = async () => {
  if (device.connected) return $<HTMLDialogElement>('device-bar').showModal();
  await toastResult(connectFm1)();   // a refusal goes to FM-1 & MIDI's status, which is closed: shown in a toast too
  if (!device.connected) void offerInstall();
};
/** Connect FM-1 got no answer from Matryoshka: the FM-1 is asked who it is (M-VAVE's identity handshake, as the Install
 *  panel asks), and one on other firmware, or waiting in its update loader, gets Install Matryoshka in a toast */
async function offerInstall(): Promise<void> {
  const text = installOffer(await identifyFm1());
  if (!text) return;
  devStatus(text);   // (FM-1 & MIDI's Connect: its status line)
  showAction(text, 'Install Matryoshka', openInstall, 12000);
}
syncChip();
device.onStatus = (msg) => {
  devStatus(msg);
  showPads();
  if (!device.connected) {
    clearDevicePatternOrigins(); installedLayout = null;
    readFm1Vel();   // (reserved again: no FM-1)
    showBudget(); libraryDeviceChanged();
    factoryGone();
  }
};
/** the connected FM-1's global pad map as its last PADS_NOW said (showPads): null before that, and once it is gone */
let padMap: PadMap | null = null;
// the FM-1 on its own (#65): while Live is on, its knobs and patch buttons move the editor's, and the status line follows its slot
let fromDevice = false;
/** the armed set is the FM-1's own (ARMS_NOW, #191): it routes the editor's notes to it, so they keep going there */
let armFromDevice = false;
/** the connected FM-1 reports its armed set (an ARMS_NOW came, #191): then the FM-1 tab's copy of the panel logic, which
 * replays the FM-1's buttons, no longer sets the editor's armed set; it is pulled to the editor's instead */
let armsReported = false;
/** an ARMS_NOW being applied: the FM-1 tab gets the set from its own replay of the press, not pushed (no double toggle) */
let armsApplying = false;
/** the change comes from the FM-1 tab's emulator (fm1-view.ts): not sent back to it, but on to a Live FM-1 */
let fromEmu = false;
/** the device page the FM-1 last reported (FOCUS_NOW) and when (#504): under Live it alone moves the editor's focus, and a
 *  replayed turn just after it puts the FM-1 tab's copy of the panel back there */
let focusNow: { device: number; page: number; at: number } | null = null;
let deviceSlot: { slot: number; name: string } | null = null;
/** the FM-1 slot the open patch came from (the palette opened it, or Store wrote it there): Update FX drawer writes it
 *  too (catch-up.ts drawerOpen); null none. Every other open clears it */
let fm1Origin: SlotOrigin | null = null;
/** the palette (#1196): made with the Sound design sidebar; null until then */
let palette: Palette | null = null;
/** the catch-up offer's pending work-out (showCatchUp): declared before the first budget shows it */
let catchUpTimer = 0;
/** Library › Palettes (#1236): made with the Library's sections; null until then */
let palettesPane: PalettesSection | null = null;
/** the FM-1's panel state as it last reported it (GUIDE_NOW, #549; the controls strip follows it, #554), null: not reported */
let fm1Panel: PanelState | null = null;
/** the connected FM-1's VEL TO LEVEL (GLO › PANEL 2/2, D-1460) as the CPU estimate counts it (D-1461): its % (0 off) as it
 *  last reported it, 'old' when its firmware cannot report it, null when no FM-1 is connected or it has not answered. Unless
 *  it is a number, the estimate reserves the cost (cpu.ts cpuSettings). No message says when it changes there: it is read
 *  again on connect, when the FM-1 leaves its menu, when the budget opens and when the editor's own Velocity changes */
let fm1Vel: number | 'old' | null = null;
cpuSettings.velLevel = null;   // (no FM-1 yet: reserved)
let fm1VelAsk = 0;
function readFm1Vel(): void {
  const ask = ++fm1VelAsk;
  const set = (v: number | 'old' | null): void => {
    if (ask !== fm1VelAsk || v === fm1Vel) return;
    fm1Vel = v;
    cpuSettings.velLevel = typeof v === 'number' ? v : null;
    showBudget();
  };
  if (!device.connected) return set(null);
  device.deviceVelLevel().then((v) => set(v ?? 'old'), () => set(null));
}
/** the reports are ignored, as from older firmware (the emulator scenarios' check of the old path) */
let panelIgnored = false;
/** the FM-1 tab's copy put back where the FM-1 is (#549): how often, and what differed the last time */
let panelAligns = 0;
let panelLastOff: string[] = [];
/** the followed FM-1 reports the key edges its panel takes and its state (KEYS_NOW / GUIDE_NOW, feature bit 18, #549):
 *  its keys go through the FM-1 tab's copy too, and the copy is put back where the FM-1 is when they differ. Older
 *  firmware: neither, the copy replays the buttons alone (D-457) */
const panelReported = (): boolean => !panelIgnored && device.connected && device.reportsPanel && mirror.follows(device.input);
/** the copy compared with the FM-1's last GUIDE_NOW, ALIGN_MS after the last report or panel input the copy took (an
 *  input after a report: the report that follows it is awaited, panel-align.ts), and put back where it differs */
const panelAlign = new PanelAlign(() => {
  const copy = emu.ui?.guide();
  if (!copy || !fm1Panel || !panelReported()) return;
  const off = panelOffBy(copy, fm1Panel);
  if (!off.length) return;
  panelAligns++;
  panelLastOff = off;
  emu.align(fm1Panel);
});
/** a GUIDE_NOW, or one of the followed FM-1's panel inputs the copy took: the comparison waits for the last of them */
function alignSoon(): void {
  if (fm1Panel && panelReported()) panelAlign.soon();
}
device.onEvent = (e) => {
  if (e.kind === 'info') {
    if (editorSkips(device.info)) {   // (#702: set to ignore the editor while linked: the editor lets go of it, and of its panel)
      const port = device.input;
      device.release();
      if (mirror.following && mirror.follows(port)) unfollowFm1(IGNORED_NOW);
    }
    showBudget();
    // INFO changes capabilities, not the connection or its in-flight bank operations.
    for (const pane of Object.values(libraryPanes)) pane.refresh();
    showPads();
    void palette?.infoHeard();   // (another program's HELLO, which this INFO answers, stops the FM-1's unasked PALETTE_NOW)
    return syncChip();   // INFO also refreshes the memory rule for this device
  }
  if (e.kind === 'keys') {   // a key edge the FM-1's panel took (#549): through the copy too, as the FM-1 took it
    if (!panelReported()) return;
    void emu.ready().then(() => {
      fromDevice = true;     // (what the copy does with it is the FM-1's: its track edits come as TRACK_NOW, fm1Event)
      try {
        // (while the keys reach a Harmonizer the browser engine plays what the copy played, not the FM-1's notes: #1053)
        const plays = emu.keysNow(e.keys, e.held).map((p) => panelPlay(p, (index) => deviceView(editor.patch, true).patch.modules[index]?.id ?? -1));
        for (const m of linkedHarmKeys.copy(plays, fm1Harm())) sink.play(m);
      } finally { fromDevice = false; }
      alignSoon();
    });
    return;
  }
  if (e.kind === 'guide') {
    if (fm1Panel?.page === 5 && e.state.page !== 5) readFm1Vel();   // (out of its menu: VEL TO LEVEL may have changed there)
    fm1Panel = e.state;
    alignSoon();
    return;
  }
  if (e.kind === 'tempo') {   // the FM-1's TEMPO setting, global tempo (D-907) and time signature (#1011; older firmware
                              // sends none: the editor keeps its own): after HELLO and when changed there
    fromDevice = true;
    try { tempo.set({ mode: e.global ? 'global' : 'patch', ...(e.bpm ? { bpm: e.bpm } : {}), ...(e.meter !== undefined ? { meter: e.meter } : {}) }, 'device'); } finally { fromDevice = false; }
    return;
  }
  if (e.kind === 'slot') {
    palette?.slotNow();   // (a hold-save stored the patch as it is before this: the palette compares the slot with it)
    clearDevicePatternOrigins();
    installedLayout = null;
    if (!device.hasLive) onEditorPatch = false;   // (an FM-1 that takes LIVE loads no slot under Live: this is SAVE or a boot)
    deviceSlot = { slot: e.slot, name: e.name };
    devStatus(`FM-1 plays slot ${slotLabel(e.slot)} ${e.name}`);
    return;
  }
  // the panel itself (knobs, buttons, the focus) comes in as plain MIDI through the mirror (#120, fm1-profiles.ts), whatever
  // firmware runs; the FM-1's PARAM_NOW / FOCUS_NOW only while it plays the editor's patch under Live (exactKnobs, #185)
  if (e.kind === 'cc') return;
  if (e.kind === 'param' || e.kind === 'focus') {
    if (!exactKnobs()) return;
    if (e.kind === 'focus') {
      emu.ui?.focus(e.device, e.page);   // (the mirror's copy of the panel logic too)
      focusNow = { device: e.device, page: e.page, at: performance.now() };
    }
    fromDevice = true;
    try { fm1Event(e, 'device'); } finally { fromDevice = false; }
    return;
  }
  if (e.kind === 'maps') {   // MIDI learn on the FM-1 (#1067, MAP_NOW): its mappings come into the patch, as its knobs' values do
    if (!live() || linkBusy()) return;
    fromDevice = true;
    try { editor.takeDeviceMaps(e.maps, e.also); } finally { fromDevice = false; }
    return;
  }
  if (e.kind === 'pads') {   // the global pad map (PADS_NOW): the answer to a PADS, or a learn / clear / PAD MAP on the FM-1
    padMap = { on: e.on, notes: e.notes };
    showPads();
    return;
  }
  if (e.kind === 'presetStored') {   // a preset stored on the FM-1 (#195): under Live it comes into the editor's library
    if (!live()) return;
    // (a 1.34 FM-1's v2 record of a drawer instrument is keyed by its base structure: the record says its FXD1 one)
    void device.getPresetRecord(e.structure, e.name).then((r) => {
      const as = r && addUserPreset(r.structure, e.name, r.values, r.settings);
      if (!as) return;
      editor.rebuild();
      devStatus(`preset "${as}" stored on the FM-1: now in your presets too`);
    }).catch(() => {});
    return;
  }
  if (e.kind === 'drawerNow') {   // the FM-1 rebuilt a drawer loading a preset (DRAWER_NOW, Q1): the editor's copy the same, not sent back
    if (!live() || linkBusy()) return;
    const take = (record?: Preset): boolean => {
      if (!live() || linkBusy()) return true;   // (the FM-1 holds another patch by now: nothing to follow)
      fromDevice = true;
      try { return editor.drawerPresetFromDevice(e.device, e.key, e.name, record); } finally { fromDevice = false; }
    };
    if (take()) return;
    // (a preset the editor's lists have not got: as the FM-1 holds it, its effects found by structure)
    void device.getPresetRecord(e.key, e.name).then((r) => {
      if (!(r && take({ structure: r.structure, name: e.name, values: r.values, ...(r.settings ? { settings: r.settings } : {}) }))) devStatus(`The FM-1 loaded preset "${e.name}" and rebuilt its FX drawer; the editor could not rebuild its copy the same way`);
    }).catch(() => {});
    return;
  }
  if (e.kind === 'palette') return palette?.received(e.now);   // (a switch, a hold-save, a write on the FM-1: the chips follow)
  if (e.kind === 'paletteEntry') return;
  if (e.kind === 'link') {   // the FM-1's SEQ page loaded, saved or linked a stored pattern, or its SAVE wrote one (#901)
    patternsPane?.deviceChanged(currentView === 'library' && librarySection === 'patterns');
    if (live() && !linkBusy() && e.pattern >= 0 && e.pattern < PATTERNS_MAX) void linkFromDevice(e.pattern, e.id ? { id: e.id, hash: e.hash } : null);
    return;
  }
  if (!live()) return;
  fm1Event(e, 'device');
};
/** pattern p's link as the FM-1 has it now (PAT_LINK_NOW): followed; a pattern it loaded from its store comes over with it */
async function linkFromDevice(p: number, link: PatternLink | null): Promise<void> {
  const payload = link && payloadHash(editor.patch, p) !== link.hash ? await device.getPattern(link.id).catch(() => null) : null;
  fromDevice = true;
  try {
    if (payload) editor.loadStoredPattern(p, payload, link);
    else editor.setLink(p, link);
  } finally { fromDevice = false; }
}
/** after a STORE (#901): the FM-1's SAVE wrote each edited linked pattern over the stored one, so the links are clean
 *  again; the store's list is read again (a link the store has not got stays as it was: SAVE kept that pattern inline). An
 *  edited link to a factory entry went into a new stored entry (#923): the FM-1 says so (PAT_LINK_NOW) */
function linksStored(): void {
  const store = device.linkStore;
  for (const [k, l] of Object.entries(editor.links)) {
    const p = Number(k), hash = payloadHash(editor.patch, p);
    if (hash !== l.hash && l.id < READ_ONLY_ID && (typeof store !== 'object' || store.has(l.id))) editor.setLink(p, { id: l.id, hash });
  }
  if (!device.hasPatternStore) return;
  if (currentView === 'library' && librarySection === 'patterns') patternsPane?.deviceChanged(true);
  else void device.listPatterns().catch(() => {});
}
function clearDevicePatternOrigins(): void {
  const was = fromDevice;
  fromDevice = true;
  try { editor.clearPatternOrigins(); } finally { fromDevice = was; }
}
/** what an FM-1 did on its panel, the real one over USB or the emulated one: the editor follows */
function fm1Event(e: DeviceEvent, from: 'device' | 'emu'): void {
  const mark = (on: boolean): void => { if (from === 'device') fromDevice = on; else fromEmu = on; };
  if (e.kind === 'slot') return;
  if (e.kind === 'origins') {
    if (from === 'device' && (linkBusy() || installedLayout !== deviceLayoutKey(editor.patch))) return;
    const replay = from === 'emu' && fromDevice && panelReported();
    mark(true);
    try {
      if (!editor.originsFromDevice(e.update, replay) && from === 'device') device.invalidateOrigins();
    } finally { mark(false); }
    return;
  }
  // (by module or device index, while the FM-1 still holds the patch from before an upload: see linkBusy)
  if (from === 'device' && linkBusy() && ['track', 'voice', 'mute', 'locks', 'param', 'arms', 'focus', 'patternOp'].includes(e.kind)) return;
  // the copy's own edits while it replays an FM-1 that reports its panel (#549): the FM-1 sends its own (TRACK_NOW,
  // LOCKS_NOW, PATTERN_NOW, SONG_NOW, MUTE, PATTERN_OP, VOICE_NOW), under Live; the copy's would be the same edit twice, or
  // one the FM-1's patch did not take
  if (from === 'emu' && fromDevice && panelReported() && ['track', 'voice', 'locks', 'pattern', 'song', 'mute', 'patternOp'].includes(e.kind)) return;
  if (e.kind === 'voice') {   // a voice row turned on a DX7's FM-1 pages (#1338): into the patch and the card, an undo step
    const id = deviceView(editor.patch, true).patch.modules[e.module]?.id;
    if (id === undefined) return;
    mark(true);
    try { editor.setVoice(id, voiceHex(e.voice)); } finally { mark(false); }
    return;
  }
  if (e.kind === 'track' || e.kind === 'mute') {   // the FM-1's SEQ page (#83, #133): a track edited or recorded, a track muted
    const id = deviceView(editor.patch, true).patch.modules[e.module]?.id;   // (the compiled form the FM-1 got, as deviceIndex)
    if (id === undefined) return;
    mark(true);
    try {
      if (e.kind === 'track') editor.trackFromDevice(id, e.notes, e.pat);
      else {
        host.send({ t: 'mute', id, on: e.on });
        if (e.rows) host.send({ t: 'rmute', id, rows: e.rows });   // (its drum rows muted, from firmware that says, #1510)
        if (from === 'device') emu.ui?.mute(e.module, e.on);   // (the emulator's black key lights follow the FM-1's mute)
        if (from === 'device' && e.rows) emu.ui?.rowMutes(e.module, e.rows);
      }
    } finally { mark(false); }
    return;
  }
  if (e.kind === 'locks') {   // P-locks set on the FM-1's SEQ page (#524): into the patch, an undo step
    const dev = deviceView(editor.patch, true).patch;
    const id = dev.modules[e.module]?.id;
    if (id === undefined) return;
    const locks = e.locks.flatMap((l) => {
      const m = dev.modules[l.module];
      const pd = m ? DEFS[m.type]?.params[l.param] : undefined;
      return m && pd ? [{ at: l.at, module: m.id, param: pd.name, value: l.value }] : [];
    });
    mark(true);
    try { editor.locksFromDevice(id, locks, e.pat); } finally { mark(false); }
    return;
  }
  if (e.kind === 'arms') {   // the FM-1 armed or disarmed something on its panel (#191): the editor shows the same set
    if (from === 'device') armsReported = true;
    mark(true);                              // (not sent back: the FM-1 has it; an undo step no more than the editor's own ARM)
    armsApplying = from === 'device';
    try { editor.setArmed(armedFromMask(editor.patch, e.words)); } finally { mark(false); armsApplying = false; }
    return;
  }
  if (e.kind === 'pattern' || e.kind === 'song') {   // PRESET on the SEQ page, the SONG page (#375): the editor follows
    mark(true);
    try {
      if (e.kind === 'pattern') editor.patternFromDevice(e.pattern, e.song);
      else editor.songFromDevice(e.song, e.entries);
    } finally { mark(false); }
    return;
  }
  if (e.kind === 'patternOp') {   // SEQ held + SAVE / HOME / OCT / ALGO / SELECT on the SEQ page (#1177, #1178, D-838, D-848): the same command here, an undo step
    mark(true);
    try { editor.patternOpFromDevice(e.op, e.from, e.to, e.hash); } finally { mark(false); }
    return;
  }
  if (e.kind === 'param') {   // K1..K4 turned on a device page of the FM-1 tab's emulator
    const m = deviceView(editor.patch, true).patch.modules[e.module];
    if (e.param === FX_BYPASS_PARAM) {
      if (!m || (e.value !== 0 && e.value !== 1) || (from === 'device' && !(device.info && device.info.features & FEATURE_FX_PRESETS))) return;
      const off = e.value !== 0;
      const effect = rackOf(editor.patch).effects.find((x) => x.targets.includes(m.id));
      const a = effect && editor.patch.assemblies?.find((x) => x.id === effect.asm);
      // the FM-1 switched the whole effect (engine.c eng_fx_set): its card's ⏻, which never bypasses a helper (once: the
      // FM-1 tells each target, and a second off would keep every member off); a module card of its own (a single effect
      // module on the canvas, D-947): its own ⏻
      if (!a && assemblyOf(editor.patch, m.id)) return;
      if (a?.bypass && off) return;
      for (const id of a ? editor.setBypass([], off, a) : editor.setBypass([m.id], off)) {
        const module = editor.patch.modules.find(module => module.id === id)!;
        host.send({ t: 'bypass', id, on: !!module.bypass });
      }
      queueSave(editor.patch);
      return;
    }
    // a poly group's setting is the Voice allocator's parameter (the allocator's Part has its id: patchbin.ts rowParam)
    const name = m && (e.param & POLY_ROW ? POLY_ROW_PARAMS[e.param & 0x7f] : DEFS[m.type].params[e.param]?.name);
    if (!m || !name) return;
    mark(true);                              // (not sent back: the FM-1 already has it)
    try { editor.setParam(m.id, name, e.param & POLY_ROW ? Math.round(e.value) : e.value); } finally { mark(false); }
    return;
  }
  if (e.kind === 'focus') {   // the emulator (or the FM-1 it follows) shows another device page: the knobs follow
    // (not the FM-1 tab's replay of the FM-1's own turn while FOCUS_NOW reports the page: that moved the editor twice, #504)
    if (from === 'emu' && fromDevice && exactKnobs()) return;
    const f = editorPage(editor.patch, e.device, e.page);
    if (f) editor.focusFrom(f);
  }
}
/** upload the current patch; changes made meanwhile cause one more upload */
async function sendPatch(): Promise<boolean> {
  if (!fitsDevice) {
    uploadGate.forget();
    devStatus('over the FM-1 budget: not sent (the FM-1 budget in the status line says what is over)');
    return false;
  }
  if (uploading) {
    dirty = true; // the upload under way sends it
    return true;
  }
  uploading = true;
  try {
    do {
      dirty = false;
      devStatus('sending patch…');
      const load = loadsSeen;
      const layout = deviceLayoutKey(editor.patch);
      uploadGate.forget();
      installedLayout = null;
      // (to an FM-1 that stores every pattern, the patterns go into its store first: what it was sent comes back, #1202)
      const sent = await device.upload(editor.patch);
      uploadGate.took(sent.bin);
      installedLayout = layout;
      onEditorPatch = true;
      baseline = JSON.stringify(editor.patch);
      uploadedLoad = load;
      uploadsDone++;
      devStatus(sent.inline.length ? `patch on the FM-1. ${storeFullText(editor.patch.name, sent.inline)}` : 'patch on the FM-1');
      device.sendLiveName(deviceName(editor.patch.name.trim() || 'PATCH'));   // (a hold-save of it on the FM-1 names its slot so)
      if (dirty) continue;   // the next upload must finish before sending indices from the changed patch
      const at = editor.focus && binaryPage(editor.patch, editor.focus.device, editor.focus.page);
      if (at) device.focus(at[0], at[1]);   // the FM-1 opens on the page the knobs edit here
      // (a patch loaded disarms the FM-1: the editor's armed set again, #191)
      if (editor.armedSet.size) device.arms(armMask(editor.patch, editor.armedSet));
      for (const [id, on] of pendingMutes) device.mute(editor.patch, id, on);
      for (const [id, rows] of pendingRows) device.rowMutes(editor.patch, id, pendingMutes.get(id) ?? editor.trackMuted(id), rows);
      pendingMutes.clear();
      pendingRows.clear();
    } while (dirty);
  } catch (e) {
    devStatus(`${(e as Error).message}`);
    return false;
  } finally {
    uploading = false;
    device.reconcileOrigins();
  }
  return true;
}
const queueUpload = (): void => {
  device.invalidateOrigins();
  clearTimeout(uploadTimer);
  uploadTimer = 0;
  if (uploading) { dirty = true; return; }
  uploadTimer = window.setTimeout(() => { uploadTimer = 0; void sendPatch(); }, 150);
};
/** an upload is queued or under way: the FM-1 holds the patch from before the change, whose module indices can differ
 *  from the ones the editor's patch has now (device-compile.ts leaves out what no one hears, D-361), so no live edit goes
 *  out by module index (the upload carries it) and none that comes in by module index is taken (the upload replaces it) */
const linkBusy = (): boolean => uploading || uploadTimer !== 0;
/** Parameter edits can change which modules survive compilation or run once per voice. Never send their new indices
 * to the old installed layout; the whole patch carries the value and the new layout together. */
function indexedLiveReady(): boolean {
  if (linkBusy()) return false;
  if (installedLayout === deviceLayoutKey(editor.patch)) return true;
  showBudget();
  queueEmu();
  queueUpload();
  return false;
}
function muteTrack(id: number, on: boolean): void {
  host.send({ t: 'mute', id, on });
  if (live()) {
    if (indexedLiveReady()) device.mute(editor.patch, id, on);
    else pendingMutes.set(id, on);
  }
}
/** a drum track's rows muted (#1510, D-1551; the roll's M / S): the browser's engine, and a Live FM-1 whose firmware takes them */
function rowMuteTrack(id: number, rows: number[]): void {
  host.send({ t: 'rmute', id, rows });
  if (live()) {
    if (indexedLiveReady()) device.rowMutes(editor.patch, id, editor.trackMuted(id), rows);
    else pendingRows.set(id, rows);
  }
}
// ---- Live sync is the default on connect (#171): a patch that fits is offered (Sync / Not now), Not now holds for the visit
const SYNC_DECLINED = 'matryoshka.sync-declined';
const syncDeclined = (): boolean => {
  try {
    return sessionStorage.getItem(SYNC_DECLINED) === '1';
  } catch {
    return false; // storage blocked: every connect asks
  }
};
const declineSync = (on: boolean): void => {
  try {
    if (on) sessionStorage.setItem(SYNC_DECLINED, '1');
    else sessionStorage.removeItem(SYNC_DECLINED);
  } catch {
    /* storage blocked: Not now is not remembered */
  }
};
/** Live sync on or off: the one switch for the connect dialog, the chip and FM-1 & MIDI's sync line (on: the FM-1 gets the
 *  editor's patch) */
function setLive(on: boolean): void {
  if (on && device.connected && !syncsWith(device.info)) return sayUpdate();
  liveOn = on;
  syncChip();
  if (!on) return;
  sayLive();
  declineSync(false);
  if (fitsDevice) void sendPatch();   // (a sandbox patch is not sent: the FM-1 becomes its controller)
}
/** Incompatible patch formats: Live stays off, and the toast offers the matching update. */
function sayUpdate(): void {
  liveOn = false;
  const notice = syncUpdateNotice(device.info);
  devStatus(notice.message);
  showAction(notice.message, notice.label, notice.target === 'editor'
    ? () => { window.open(SITE_URL, '_blank', 'noopener'); } : openInstall, 12000);
}
const syncAsk = $<HTMLDialogElement>('sync-ask');
syncAsk.onclose = () => {
  if (syncAsk.returnValue === 'sync') return setLive(true);
  declineSync(true); // Not now, Esc: off, and a reconnect in this visit does not ask again
  setLive(false);
  devStatus('Live sync is off: the FM-1 chip in the status line, or Sync here, turns it on');
};
/**
 * Connecting the FM-1 (`asked`: or a click on the chip) offers Live sync (syncOnConnect). Already on, a reconnect sends the
 * patch again (the FM-1 may have restarted). The FM-1's own patch is not read: the protocol reads a slot's name and length
 * (SLOT_INFO), not its patch, so nothing can be compared or opened and it always asks.
 */
function offerSync(asked = false): void {
  if (!device.connected) return syncChip();
  if (!syncsWith(device.info)) return sayUpdate();
  if (liveOn && !asked) {
    if (fitsDevice) void sendPatch();
    return syncChip();
  }
  let editorBin: Uint8Array = new Uint8Array();
  if (fitsDevice) try { editorBin = device.encodeFor(editor.patch); } catch { /* (patterns its store has not got yet go whole: sendPatch says when that does not fit) */ }
  const d = syncOnConnect({ fits: fitsDevice, declined: !asked && syncDeclined(), editorBin, deviceBin: null });
  if (d === 'sync') return setLive(true);
  if (d === 'ask' && !syncAsk.open) {
    const name = editor.patch.name.trim() || 'Untitled';
    $('sync-ask-text').textContent = fitsDevice ? `The editor's patch "${name}" will play on the FM-1, and changes on either side follow the other.`
      : `"${name}" is a sandbox patch: the browser plays it, and the FM-1 becomes its controller (its keys, knobs and pages drive it here).`;
    syncAsk.returnValue = '';
    syncAsk.showModal();
  }
  syncChip();
}
/** the on-screen keyboard plays through the sink like the letter keys; Z / X and its buttons share the octave */
const piano = new Piano($('piano'), {
  on: (note, vel) => (audition.played({ t: 'on', note, vel }), sink.send({ t: 'on', note, vel }, true)),
  off: (note) => (audition.played({ t: 'off', note }), sink.send({ t: 'off', note }, true)),
  shift: (d) => noteKeys.shift(d),
});
/** the wheels: pitch bend and CC 1, shown in the dock under Main's bend and modulation jacks (the editor places them) */
const hands = new DeckControls(document.createElement('div'), {
  bend: (v) => sink.send({ t: 'bend', v }),
  mod: (v) => sink.send({ t: 'cc', n: 1, v: v * 127 }),
});
/** the FM-1's key notes in sandbox mode (sandbox-keys.ts) */
const sandboxKeys = new SandboxKeys();
/** the linked FM-1's keys while they reach a Harmonizer, outside sandbox mode (linked-harm-keys.ts, #1053) */
const linkedHarmKeys = new LinkedHarmKeys();
const fm1Harm = (): boolean => !sandboxOn() && !!keysHarm(editor.patch, editor.armedSet);
/** notes go to the browser engine and, with Live on, to the FM-1. `fromPanel`: one of the keys the Emulator view takes as
 * the FM-1's own (the pill keys, the computer keyboard, the on-screen one), not MIDI */
const sink = {
  send(msg: HostMsg, fromPanel = false): void {
    // CC 16..19 from a MIDI controller turn Main's knobs; CC 80..86 press its patch buttons, through the editor (#1041)
    if (msg.t === 'cc' && editorCc(msg, editor)) return;
    if (msg.t === 'panic') {
      sandboxKeys.route(msg, editor.patch, editor.armedSet, 0);
      linkedHarmKeys.note(msg, false);
    }
    // the FM-1's keys in sandbox mode: it sends plain notes (D-232), and they play what its keys play on the editor's
    // patch (D-958: a Harmonizer's chord buttons on the seven lowest keys, else a Drum map's rows on black keys 1..8;
    // sandbox-keys.ts), at the FM-1's octave
    if (fromDevice && (msg.t === 'on' || msg.t === 'off') && (sandboxOn() || sandboxKeys.holds(msg.note))) {
      for (const m of sandboxKeys.route(msg, editor.patch, editor.armedSet, fm1Panel?.octave ?? emu.ui?.octave ?? 0)) sink.play(m);
      return;
    }
    // a followed FM-1 that reports its keys (#549): they reach the copy as KEYS_NOW, its notes only sound here; while
    // they reach a Harmonizer, the copy's chord buttons and roots sound instead (linked-harm-keys.ts, #1053)
    if (fromDevice && (msg.t === 'on' || msg.t === 'off') && panelReported()) {
      for (const m of linkedHarmKeys.note(msg, fm1Harm())) sink.play(m);
      return;
    }
    // the Emulator view in sandbox mode: its keys are the FM-1's, so they play as the FM-1's do here (above); the copy
    // still takes them (its lights), but it does not hold the patch
    if (fromPanel && (msg.t === 'on' || msg.t === 'off') && ((sandboxOn() && emu.shown) || sandboxKeys.holds(msg.note))) {
      emuKeys.route(msg, fromPanel);
      for (const m of sandboxKeys.route(msg, editor.patch, editor.armedSet, emu.ui?.octave ?? 0)) sink.play(m);
      return;
    }
    // the Emulator view: its keys play what the emulated FM-1 plays for them (#467, emu-keys.ts)
    for (const m of emuKeys.route(msg, fromPanel)) sink.play(m);
  },
  play(msg: HostMsg): void {
    if (msg.t === 'on') host.mute(false);
    // a Steps card's cursor entry (#127, #135: a chord when the first key is let go); it sounds too. Running, the engine
    // records instead (live overdub)
    const entry = currentTab === 'patch' && !editor.playing ? recordTarget() : null;
    if (msg.t === 'on' || msg.t === 'off') editor.rollHeld(msg.note, msg.t === 'on');   // (the roll's keys light, the #136 follow-up)
    if (entry && (msg.t === 'on' || msg.t === 'off')) host.send({ t: 'entry', ...entry, note: msg.note, vel: msg.t === 'on' ? msg.vel : 0, down: msg.t === 'on', ch: msg.ch, root: msg.root });
    else host.send(msg);
    piano.track(msg);
    hands.track(msg);
    if (msg.t === 'on') tutorial.noteOn();
    if (live() && !fromDevice)   // (what the FM-1 played itself is not sent back)
      // on the channel it came on (#1155); the keys of a device armed in the editor stay here unless the FM-1 takes the
      // editor's arm (ARMS, #191); a set the FM-1 armed itself hears them there, D-802
      device.play(msg, !editor.armedSet.size || armFromDevice || device.takesArms);
  },
};
/** what the armed devices play (Editor onArm), for the status line */
let armPlays: string[] = [];
/** the devices armed with the user's choice (#418: the key sources in front of an armed instrument), by name */
let armThrough: string[] = [];
/** the status line while devices are armed (#134, #190) or a track records (#135): what the keys play and what REC does now */
function showArmed(): void {
  const id = editor.armedTrack;
  if (!editor.armedSet.size) return pinStatus(null, 'arm');
  // (the key sources armed with the user's choice, #418: "through PATTERN, Arpeggiator (armed with it)")
  const through = armThrough.length ? ` through ${armThrough.join(', ')} (armed with it)` : '';
  if (id === null || editor.armedSet.size > 1 && !editor.recOn) {
    const list = armPlays.length ? armPlays.join(', ') : 'nothing yet';
    return pinStatus({ tag: `Armed: ${editor.armedSet.size}`, text: `Main’s keys play ${list}${through}; only armed devices hear them.${id === null ? '' : ' Shift+R records on the armed track.'} ARM again to disarm.` }, 'arm');
  }
  const name = trackLabel(editor.patch, id);
  if (!editor.recOn && !editor.armedSet.has(`m${id}`)) {
    // an instrument armed, its track with it: the keys go through the track to it
    const what = armPlays.length ? armPlays.join(', ') : 'nothing yet';
    return pinStatus({ tag: `Armed: ${what}`, text: `Main’s keys play ${what}${through}. Shift+R records on ${name}; ARM again gives Main its keys back.` }, 'arm');
  }
  const hear = armPlays.length ? `heard through ${armPlays.join(', ')}` : 'which plays nothing yet: cable its keys out (or trig / pitch) to an instrument';
  if (!editor.recOn) return pinStatus({ tag: `Armed: ${name}`, text: `Main’s keys play ${name}, ${hear}. Shift+R records; ARM again gives Main its keys back.` }, 'arm');
  pinStatus({ tag: `Rec: ${name}`, text: editor.playing
    ? `live: play along, notes land on the nearest step; each pass overdubs and is one undo step. Shift+R stops.`
    : `cursor entry: play a note or a chord into the cursor’s step; Backspace a rest, Enter a tie, ← → move. Shift+R or Esc stops.` }, 'arm');
}
// the demo video's script (web/dev/demo) plays its riff through the sink as the keys do, also while a dialog is open
// (the letter keys stop then); the dev server only
if (import.meta.env.DEV) (window as unknown as { __notes?: typeof sink }).__notes = sink;

let refreshAssemblies: () => void = () => {};
/** Library › Effects rereads the user's effect presets and the patch's drawers (built below) */
let refreshEffects: () => void = () => {};
/** the factory patches and the Patches page's own copies (the morph picker keeps those of the same structure; Commands loads any) */
let snapshotCandidates: () => { name: string; patch: Patch }[] = () => [];
/** (`like`: only a factory patch of its shape is built, presets.ts shapeOf; the others could not be of its structure) */
const patchCandidates = (like?: Patch): { name: string; patch: Patch }[] => {
  const seen = new Set<string>();
  const out: { name: string; patch: Patch }[] = [];
  const shape = like && shapeOf(like);
  const wanted = (name: string): boolean => !shape || factoryShape(name) === shape;
  for (const c of [...snapshotCandidates(), ...savedPatches(), ...bankPatches(wanted), ...Object.entries(PRESETS).filter(([name]) => wanted(name)).map(([name, make]) => ({ name, patch: make() }))])
    if (!seen.has(c.name)) {
      seen.add(c.name);
      out.push(c);
    }
  return out;
};
// Scope modules' screens: they stream while on screen and audio runs
const screens = new ScopeScreens((msg) => host.send(msg), () => host.running && !host.muted);
// the Output scope (#1029): a Scope screen of what is heard, at the top of the snapshot sidebar; its own screens, kept through rebuilds
const outScreens = new ScopeScreens((msg) => host.send(msg), () => host.running && !host.muted);
const outScope = new OutputScope($('output-scope'), outScreens);
// the level meters on the closed FX drawers' tabs (fx-meter.ts): a short stream of each drawer's outputs
const fxMeters = new FxMeters((msg) => host.send(msg));
host.onView = (key, chans, sr, voices) => {
  if (!fxMeters.receive(key, chans)) (key === OUTPUT_SCOPE_KEY ? outScreens : screens).receive(key, chans, sr, voices);
};
// the Output card's loudness readout (#940): the reading carries on through rebuilds, a patch opened starts it again
const loudness = new OutputLoudness();
host.onLoud = (steps) => loudness.push(steps);
// the Limiter cards' gain reduction readouts (#1019): each watches its card's gr output
const limiters = new LimiterMeters((msg) => host.send(msg));
// listening to one signal (#939): the chip over the canvas says what plays instead of the Output, and goes back
const listenChip = $('listen-chip');
const showListen = (label: string | null): void => {
  listenChip.hidden = !label;
  $('listen-name').textContent = label ?? '';
};
$('listen-stop').onclick = () => editor.stopListening();
// envelope shapes: drags edit through the editor (made below; used only after it exists)
const envs = new EnvScreens((msg) => host.send(msg), () => host.running && !host.muted, {
  set: (id, name, v) => editor.setParam(id, name, v),
  begin: () => editor.beginEdit(),
  limits: (type, name) => { const pd = DEFS[type].params.find((q) => q.name === name)!; return { min: pd.min, max: pd.max, def: pd.default }; },
});
host.onEnv = (key, states) => envs.receive(key, states);
host.onSteps = (view, pats) => editor.showSteps(view, pats);
host.onEntry = recordInput;
host.onRecorded = (took) => editor.recorded(took);
// the engine started or stopped its transport itself: play once (#632) after its count-in and at its end. The editor's
// transport, its MIDI clock out and the emulated FM-1 follow (an echo of the editor's own transport is no news)
host.onRun = (on) => {
  if (on === editor.playing) return;
  if (on) host.mute(false);
  editor.playing = on;
  if (liveSync.transports(device.connected, liveOn) && !fromDevice) device.transport(on);
  clockOut.transport(on);
  emu.ui?.transport(on);
  syncPlayBtn();
  showArmed();
};
/** the sidebar's sliders whose thumbs are jacks (cable slack, zoom): see sideSlider below; filled once the editor exists */
const sides = new Map<SideKey, SideSlider>();
/** the zoom slider's setting (the user's zoom; a source adds to it) */
let zoomBase = 1;
// the FM-1 tab's emulator (see "the FM-1 tab" below): made before the editor, whose first events reach it
/** the note each pill key started (the octave may change while it is held) */
const pillNote = new Map<number, number>();
/** the MASTER knob's level, kept per browser; it sets the output only while the FM-1 tab shows */
const MASTER_KEY = 'matryoshka.fm1-master';
const emuMaster = ((): number => { try { const v = Number(localStorage.getItem(MASTER_KEY)); return localStorage.getItem(MASTER_KEY) !== null && v >= 0 && v <= 1 ? v : 1; } catch { return 1; } })();
let emuLevel = emuMaster;
const emu = new Fm1View($('fm1-view'), `${import.meta.env.BASE_URL}fm1-ui.wasm`, {
  buttonNotes: (notes) => {
    if (!mirror.following) for (const p of notes) sink.play(panelPlay(p, index => deviceView(editor.patch, true).patch.modules[index]?.id ?? -1));
  },
  focus: (d, g) => fm1Event({ kind: 'focus', device: d, page: g }, 'emu'),
  param: (m, p, v) => fm1Event({ kind: 'param', module: m, param: p, value: v / 65536 }, 'emu'),
  preset: (d) => stepOpenList(d),
  save: copySave(() => mirror.following, () => void saveCurrent()),
  transport: (run) => {
    if (run === editor.playing) return;      // (the editor's own transport, passed to the copy: nothing new)
    // following a connected FM-1 (#549, D-457): the copy replays its panel and can guess wrong (SEL + a key on the SEQ
    // page reaches it as SEL tapped), so its PLAY or REC never drives the editor's transport, nor the FM-1's. The editor
    // follows the FM-1's own Start / Stop (mirrorInput); the copy is put back in line when they do not confirm it
    if (mirror.following) return emuRealign();
    fromEmu = true;
    try { setPlaying(run); } finally { fromEmu = false; }
  },
  // SEQ held + PLAY on the emulated FM-1 (#632): the browser engine plays once, with the count-in's click (following a
  // connected FM-1, its own play once plays and its Start / Stop drive the editor's transport)
  once: () => {
    if (mirror.following) return;
    host.playOnce();
    if (editor.playing) (editor.playing = false), clockOut.transport(false), syncPlayBtn();
  },
  // REC's count-in on the emulated FM-1 (D-803): the browser engine clicks on its beats (following a connected FM-1, its own
  // click plays there)
  cin: (bars) => {
    if (!mirror.following) host.countIn(bars);
  },
  origin: (m, pat, identity) => fm1Event({ kind: 'origins', update: { kind: 'change', record: { module: m, pattern: pat, identity } } }, 'emu'),
  track: (m, notes, pat) => fm1Event({ kind: 'track', module: m, notes, pat }, 'emu'),
  voice: (m, v) => fm1Event({ kind: 'voice', module: m, voice: v }, 'emu'),
  locks: (m, pat, locks) => fm1Event({ kind: 'locks', module: m, pat, locks }, 'emu'),
  pattern: (p, song) => fm1Event({ kind: 'pattern', pattern: p, song }, 'emu'),
  song: (k, entries) => fm1Event({ kind: 'song', song: k, entries }, 'emu'),
  mute: (m, on) => fm1Event({ kind: 'mute', module: m, on }, 'emu'),
  rowMutes: (m, on, rows) => fm1Event({ kind: 'mute', module: m, on, rows }, 'emu'),
  patternOp: (op, a, b, hash) => fm1Event({ kind: 'patternOp', op, from: a, to: b, hash }, 'emu'),
  tempo: (global, bpm, meter) => {           // the FM-1 tab's GLO > PANEL > TEMPO and TIME SIG, PLAY held + PRESET (D-907, #1011)
    fromEmu = true;
    try { tempo.set({ mode: global ? 'global' : 'patch', ...(bpm ? { bpm } : {}), ...(meter !== undefined ? { meter } : {}) }, 'emu'); } finally { fromEmu = false; }
  },
  // HOME + black key on the FM-1 tab (#1196): while it replays a connected FM-1's panel, the FM-1 switched or saved itself
  // (its PALETTE_NOW tells the editor), so the copy's result is dropped; alone, a tap opens the entry (and switches a
  // linked FM-1), and a hold saves the current patch there when an FM-1 keeps the palette
  paletteGo: (pos) => {
    if (!mirror.following) void palette?.click(pos);
  },
  paletteSave: (pos) => {
    if (mirror.following) return;
    if (!palette?.linked) return void (status.textContent = 'Connect an FM-1 with firmware 1.26 to save to its palette');
    const p = structuredClone(editor.patch);
    void palette.add(p.name.trim() || 'Untitled', p, { pos });
  },
  // REC held + a black key on the emulated FM-1 (#139): the editor arms the same track, so the keys the page plays (the
  // emulator's MIDI out) go through it as they do on the device
  arms: (words) => {
    if (armsReported && mirror.following) return emuArm();   // (the FM-1 itself says what is armed: its tab follows the editor)
    editor.setArmed(armedFromMask(editor.patch, words));
  },
  key: (k, down) => {                        // a pill key: the note at the emulated octave, through the sink (it sounds, and the emulator hears it)
    if (down) {
      const note = 53 + k + 12 * emu.octave;
      if (note < 0 || note > 127) return;
      pillNote.set(k, note);
      sink.send({ t: 'on', note, vel: 0.8 }, true);
    } else {
      const note = pillNote.get(k);
      pillNote.delete(k);
      if (note !== undefined) sink.send({ t: 'off', note }, true);
    }
  },
  master: (v) => { emuLevel = v; host.setMaster(v); try { localStorage.setItem(MASTER_KEY, String(v)); } catch { /* private mode */ } },
  used: () => { if (!host.running) void startAudio(); },
}, emuMaster);
emu.onReady = () => emuLoad();
// the controls strip under the emulated FM-1 (#554): the connected FM-1's panel state while it reports it (GUIDE_NOW,
// feature bit 18), else the Emu view's copy's (older firmware, or no FM-1)
const controlsStrip = new ControlsStrip();
emu.below(controlsStrip.el);
/** the patch the emulated FM-1 took last (its patch buttons and device pages' knob names, controls-strip.ts stripPatch):
 *  the strip's words for them; a refused patch leaves the last one's, which the emulator still shows */
let stripCtx: StripPatch | null = null;
let stripAt = 0;
emu.onFrame = () => {
  const now = performance.now();   // (twenty times a second: the copy's state asks its conditions, which read the preset store)
  if (now - stripAt < 50) return;
  stripAt = now;
  if (panelReported() && fm1Panel) controlsStrip.draw(fm1Panel, 'fm1', live() && onEditorPatch ? stripCtx : null);
  else controlsStrip.draw(emu.ui?.guide() ?? null, 'emu', stripCtx);
};
/** another patch opened (the emulator's focus starts at its first device) */
let emuFresh = true;
/** the name of the last patch the emulated FM-1 took (a refused one leaves it showing) */
let emuLoaded = '';
let emuTimer = 0;
/** the editor's notes as the emulated FM-1's keys while its view shows (emu-keys.ts) */
const emuKeys = new EmuKeys(emu, index => deviceView(editor.patch, true).patch.modules[index]?.id ?? -1);
const firstPatch = loadSaved() ?? starterPatch();
// once: the user's presets get their instrument identities, and the instruments of their patches that are no factory
// version have their rows recorded (D-1655); nothing moves: presets of other versions are translated as they load (D-1654)
// (storage full or blocked: nothing changed, it runs again next start, D-1655)
if (migrateUserPresets([firstPatch, ...savedPatches().map((s) => s.patch)]) === null) showToast(MIGRATION_FAILED_TEXT, 12000);
// once: the archived Community originals took titles with their release ("Monolith D v1.13", owner 2026-12-02); a copy of
// one saved under the bare name takes the title too
{
  const renamed = migrateArchivedTitles();
  if (renamed.length) showToast(`Your patches: ${renamed.map(([from, to]) => `"${from}" is now "${to}"`).join(', ')}, the Community instrument${renamed.length > 1 ? 's' : ''} from that release, not today's factory patch`, 8000);
}
// the global tempo setting (D-907, wired below) before the editor draws Main's tempo row; a first visit: Global, at this
// patch's tempo
tempo.set(readTempo((() => { try { return localStorage.getItem(TEMPO_KEY); } catch { return null; } })(), patchTempo(firstPatch)));
let capabilityInspector: CapabilityInspector | null = null;
const editor = new Editor($('canvas'), firstPatch, {
  onStructure(p, glide) {
    capabilityInspector?.sync();
    $<HTMLInputElement>('patch-name').value = p.name;
    syncSides();
    host.setPatch(p, glide?.members);
    queueSave(p);
    showBudget();
    patternsPane?.refresh();
    if (fromDevice) uploadGate.changedThere();   // (from the FM-1: P-locks set there, #524; it has them, its bytes are not known)
    else if (live() && !(glide && (presetLive(p, glide) || drawerPick(p, glide)))) structureChanged();
    if (!fromEmu) queueEmu();
    showLearned();
    showPads();   // (the open kit names the rows)
  },
  onAtt(id, index, value) {
    if (fromDevice) uploadGate.changedThere();   // (the FM-1 changed its patch itself, or the copy of its panel did: its bytes are not known)
    host.send({ t: 'att', id, index, value });
    queueEmu();
    queueSave(editor.patch);
    if (live() && indexedLiveReady()) { device.att(editor.patch, id, index, value); liveEdited(); }
    else if (live()) dirty = true;
  },
  onParam(id, name, value) {
    if (fromDevice) uploadGate.changedThere();
    // Main's tempo while the tempo is global: the patch's own (an undo, A/B) is only saved; the engines, the FM-1 and the
    // FM-1 tab play the global tempo, which tempo.listen sends
    if (isGlobalTempo(editor.patch.modules.find((m) => m.id === id)?.type, name)) return queueSave(editor.patch);
    host.send({ t: 'param', id, name, value });
    envs.changed();
    if (name === 'len') editor.refreshSteps(id);   // (a Steps module's grid follows its length)
    queueSave(editor.patch);
    if (editor.patch.modules.find((m) => m.id === id)?.type === ALLOC) {
      // a Voice allocator's setting changes the poly groups: the FM-1 takes the whole patch again
      showBudget();
      if (live() && !fromDevice) queueUpload();   // (from the FM-1: it changed its group itself)
      queueEmu();
      return;
    }
    // a parameter set when the patch loads (ParamDef.fixed: a Delay's length, the size of its line) changes the effect
    // a parameter set when the patch loads (ParamDef.fixed: a Delay's length, the size of its line), or a Stereo utility's
    // delay that needs another size of line (patchbin.ts stutilBytes, D-1269), changes the effect memory: the budget again,
    // and the FM-1 takes the whole patch again (it sizes the lines as it loads)
    const mod = editor.patch.modules.find((m) => m.id === id);
    const pd = DEFS[mod?.type ?? '']?.params.find((q) => q.name === name);
    if (fromDevice && pd?.since !== undefined) uploadGate.raised(pd.since);   // (set there, it raised its copy, D-1041)
    let resized = false;
    if (mod?.type === 'stutil' && (name === 'dl' || name === 'dr')) {
      const bytes = stutilBytes(mod.params);
      resized = stuLines.get(id) !== bytes;
      stuLines.set(id, bytes);
    }
    if (pd?.fixed || resized) {
      showBudget();
      if (live() && !fromDevice) queueUpload();
      queueEmu();
      return;
    }
    // a parameter with a browser-only stretch (ParamDef.browserMax; none today) can take the patch over the FM-1 budget or
    // back under it: the budget first, so Live pauses before the value would go out (and sends the patch again once it fits)
    if (pd?.browserMax !== undefined) {
      const was = fitsDevice;
      showBudget();
      if (!was && fitsDevice && live() && !fromDevice) queueUpload();
    }
    // a parameter appended in a format from SLIM on (ParamDef.since: the Harmonizer's `invkeys`, format 68) past the format
    // of the FM-1's copy: when the patch now encodes in another format, or the copy's format is not known (no upload since
    // the FM-1 was connected or switched patch), the FM-1 takes the whole patch again, as it cannot raise every older copy
    // itself (D-1041). The FM-1's own edits keep the format known (UploadGate.changedThere, raised). A Wavetable's custom
    // bank needs format 73 the same way (#1473, patchbin.ts usesWavetables)
    const held = uploadGate.format;
    const since = pd?.since ?? (mod?.type === 'wavetable' && name === 'bank' && Math.round(value) >= WT_BUILTIN ? FORMAT_1_33 : undefined);
    if (since !== undefined && since >= SLIM && (held === undefined || since > held) && live() && !fromDevice) {
      let v: number | undefined;
      try { v = device.encodeFor(editor.patch)[1]; } catch { /* over the budget: sendPatch says so */ }
      if (held === undefined || v !== held) {
        if (!fromEmu) emuParam(id, name, value);
        uploadGate.forget();
        queueUpload();
        return;
      }
    }
    if (!fromEmu) emuParam(id, name, value);
    if (fromDevice) return;
    if (live() && indexedLiveReady()) { device.param(editor.patch, id, name, value); liveEdited(); }
    else if (live()) dirty = true;
  },
  onVoice(id, voice) {   // a DX7's voice (#1338): the engines and a Live FM-1 take it live (VOICE), no reload
    if (fromDevice) uploadGate.changedThere();
    host.send({ t: 'voice', id, voice });
    if (!fromEmu) queueEmu();
    queueSave(editor.patch);
    if (fromDevice) return;
    if (live() && !device.hasVoice) { queueUpload(); return; }   // (firmware without VOICE: the whole patch again)
    if (live() && indexedLiveReady()) { device.voice(editor.patch, id, voiceBytes(voice)); liveEdited(); }
    else if (live()) dirty = true;
  },
  onTrack(id, notes, pat) {
    if (fromDevice) uploadGate.changedThere();
    host.send({ t: 'track', id, notes, pat });
    if (!fromEmu) queueEmu();
    queueSave(editor.patch);
    if (fromDevice) return;
    // (#1199: a step edit can fill the patch; the budget first, so one past the FM-1's bytes says PATCH FULL and stays here
    // instead of going out to be dropped)
    if (device.connected && liveOn) showBudget();
    if (live() && indexedLiveReady()) { device.track(editor.patch, id, notes, pat); liveEdited(); }
    else if (live()) dirty = true;
  },
  onPattern(pattern, song) {   // (#375) the patch's pattern / song: each track takes it at the end of its pass
    if (fromDevice) uploadGate.changedThere();
    host.send({ t: 'pattern', p: pattern });
    host.send({ t: 'song', n: song });
    patternsPane?.refresh();
    if (!fromEmu) queueEmu();
    queueSave(editor.patch);
    if (fromDevice) return;
    if (live() && !uploading) { device.pattern(pattern, song); liveEdited(); }
    else if (live()) dirty = true;
  },
  onSong(k, entries) {
    if (fromDevice) uploadGate.changedThere();
    host.send({ t: 'songs', songs: editor.songs() });
    if (!fromEmu) queueEmu();
    queueSave(editor.patch);
    if (fromDevice) return;
    if (live() && !uploading) { device.song(k, entries); liveEdited(); }
    else if (live()) dirty = true;
  },
  onArm(armed, plays, through) {
    armFromDevice = fromDevice && armed.length > 0;
    host.send({ t: 'arm', devices: armed });
    // the editor's own arming reaches a Live FM-1 that takes it (ARMS, #191): it routes its panel's keys and the editor's
    // notes by the same set. What the FM-1 reported (ARMS_NOW) is not sent back
    if (!fromDevice && live() && indexedLiveReady()) device.arms(armMask(editor.patch, editor.armedSet));
    if (!armsApplying) emuArm();
    armPlays = plays;
    armThrough = through;
    showArmed();
    showPads();   // (the armed set picks the rows the keys reach)
  },
  onRec(id, on) {
    host.send({ t: 'rec', id, on });
    showArmed();
  },
  onThru(id, note, vel) {
    host.mute(false);
    host.send({ t: 'thru', id, note, vel });
  },
  onMute: muteTrack,
  onRowMute: rowMuteTrack,
  onFill: (on) => host.send({ t: 'fill', on }),
  onBypass(id, on) {
    if (fromDevice) uploadGate.changedThere();
    if (chainHelpers(editor.patch).has(id)) { queueSave(editor.patch); return; }   // (an effect's helper: its switch leaves it running)
    host.send({ t: 'bypass', id, on });
    queueEmu();
    tutorial.bypassed();
    queueSave(editor.patch);
    if (live() && indexedLiveReady()) { device.bypass(editor.patch, id, on); liveEdited(); }
    else if (live()) dirty = true;
  },
  onRange(id, index, name, range) {
    if (fromDevice) uploadGate.changedThere();
    host.send({ t: 'range', id, index, name, range });
    queueEmu();
    queueSave(editor.patch);
    if (live() && indexedLiveReady()) { device.range(editor.patch, id, index, name, range); liveEdited(); }
    else if (live()) dirty = true;
  },
  onTransport(on) {
    setPlaying(on);
  },
  onFocus(key, page) {
    const at = live() || emu.ui ? binaryPage(editor.patch, key, page) : null;
    if (at && live() && indexedLiveReady()) device.focus(at[0], at[1]);
    if (at && !fromEmu) emu.ui?.focus(at[0], at[1]);
  },
  onButton(i, on) {
    host.send({ t: 'button', i, on });
    // the FM-1 takes CC 80..86 as presses (127) and releases (0) of its patch buttons: a switch is one press
    if (!live() || fromDevice) return;
    const toggles = switches(editor.patch.modules.find((m) => m.type === 'fm1')?.panel, PANEL_BUTTONS[i]);
    if (toggles) { device.cc(80 + i, 127); device.cc(80 + i, 0); }
    else device.cc(80 + i, on ? 127 : 0);
  },
  onFxMeters: (list) => fxMeters.sync(list),
  onScreens(list, envList) {
    screens.sync(list);
    envs.sync(envList);
    limiters.sync();
  },
  onListen(srcs, label) {
    host.listen(srcs);
    showListen(srcs ? label : null);
    if (srcs && !host.running) void startAudio();   // (asked to hear something: the audio starts, as Audio on does)
  },
  outputReadout: () => loudness.element(),
  limitReadout: (id) => limiters.element(id),
  onLayout(p) {
    capabilityInspector?.sync();
    queueSave(p);
    syncSides();
    showLearned();
  },
  onLearn(row) {   // (MIDI learn, #1067: a row waits for its source, or stopped waiting)
    pinStatus(row ? { tag: 'MIDI learn', text: `Move a knob, a fader, a pad’s axis or the pitch bend wheel of a MIDI controller, or play one of its notes: it will move ${row}. Esc cancels.`, more: { label: 'Cancel', run: () => void editor.learn.cancel() } } : null, 'learn');
  },
  onMaps() {   // (MIDI learn, #1067: the mappings changed in the editor: the FM-1's copy follows, MAP; one from the FM-1 is not sent back)
    if (!live() || fromDevice) return;
    if (indexedLiveReady() && device.hasMaps) { device.maps(editor.patch); liveEdited(); }
    else dirty = true;
  },
  onError(msg) {
    status.textContent = msg;
  },
  onPresetsSaved(saved, since) {
    void showPresetChange(syncSaved(saved, device, since));
  },
  onUpdatePreset(pr, clash) {   // (an older-version preset's Update in a card's menu, D-1658)
    const r = updateOlder(pr, device, clash);
    if (!r) return null;
    void showPresetChange(r.sent);
    return r.put;
  },
  onForked(name, copied, undo) {
    const line = `${name} is a new instrument${copied ? ` with ${copied} preset${copied === 1 ? '' : 's'} copied from the one it came from` : ''}: what you save on it from now on is its own`;
    status.textContent = line;
    libraryPanes.presets?.refresh();
    showUndo(line, () => {
      undo();
      status.textContent = `${name} is the instrument it came from again`;
      libraryPanes.presets?.refresh();
    });
  },
  onFactoryRestored(was, factory, since) {   // (the FM-1's copy goes too, one Undo for both: preset-sync.ts factoryRestored)
    void showPresetChange(factoryRestored(was, factory, device, since));
  },
  onAddEffect(drawer, at) {   // (a drawer's + slot: the + list of effects, into that drawer at that place)
    openCommands('', { drawer, at });
  },
  onSaveAssembly(def) {
    // a name already in the library is replaced at once, with Undo (#218: no confirm for what the browser keeps)
    const { result, undo } = storeAssembly(def);
    status.textContent = `"${def.name}" ${result === 'replaced' ? 'replaced in' : 'saved to'} the assembly library`;
    if (result === 'replaced') showUndo(`"${def.name}" replaced in your assemblies`, () => { undo(); refreshAssemblies(); tutorial.refresh(); });
    refreshAssemblies();
    tutorial.saved(def);
    tutorial.refresh();
  },
  onEffectMode(name, mode) {
    // the library's copy of that name is marked too: Library › Effects and Add effect list the user's marked ones
    const saved = setLibraryEffectMode(name, mode);
    status.textContent = !mode ? `"${name}" is no longer an effect`
      : `"${name}" goes into FX drawers: ${CHAIN_MODE_LABELS[mode]}${saved ? '. Library › Effects lists it' : '. Save it to the library to find it in Library › Effects'}`;
    if (saved) refreshAssemblies();
  },
  onLoad(p) {
    quick.close();   // (its cards and chain belong to the patch it was opened on)
    editor.learn.cancel();   // (a row of the patch left waits no more)
    loadsSeen++;
    device.invalidateOrigins();
    emuFresh = true;
    uploadGate.forget();   // (a patch opened always goes to the FM-1 whole: its mutes, arms and pattern start afresh too)
    installedLayout = null;
    pendingMutes.clear();
    pendingRows.clear();
    noteKeys.set(p.octave ?? 0); // every open starts the computer keyboard at the patch's own octave, never the last patch's (D-1456)
    loudness.reset();
  },
  onHistory(kind) {
    if (kind === 'undo') tutorial.undone();
    else tutorial.redone();
  },
  onSnapshots() {
    nameInput.value = editor.patch.name;   // (each candidate has its own name, D-970)
    renderSnapshots();
    queueSave(editor.patch);   // (the candidates are kept with the patch, D-972)
    palette?.findCopies();   // (a chip added from a candidate has its copy there)
    renderPalette();
    palettesPane?.refresh();   // (Library › Palettes lists the candidates to drag in)
  },
  onPutAway: (set) => keepSet(set),
  onSilence(p) {
    // a snapshot switch (D-970): both engines start the stop from silence. A Live FM-1 gets All Notes Off (MIDI CC 123), the
    // only silence the link has: it lets go of its notes, while its effect tails ring out unless the switch reloads it
    host.silence(p);
    if (live()) device.play({ t: 'panic' });
  },
  morphCandidates: patchCandidates,
}, $('dock'));
// ---- Quick patch (#1091, quick-patch-view.ts): Tab opens it on the canvas, C copies the card under the pointer
const quickCatalog = (): Catalog => ({
  modules: addableModules(DEFS).map((m) => ({ type: m.type, name: m.name, keywords: moduleKeywords(m.type, m.def.label) })),
  assemblies: assemblyShelves().filter((a, i, all) => all.findIndex((b) => b.def === a.def) === i).map((a) => ({ def: a.def, shelf: a.shelf, keywords: `${a.def.blurb ?? ''} ${summary(a.def)}` })),
  blueprints: loadBlueprints(),
});
const quick = new QuickPatch({ editor, say: (text) => { status.textContent = text; }, catalog: quickCatalog });
// the wheels stand beside the keyboard, each under its output's jack; the octave buttons under the dock's outputs
editor.wheelHost = $('wheels');
editor.dockWheels = hands.wheels;
editor.dockOctave = piano.octaveControls;
// the transport's Play switch, under the tempo in Main's clock column (kept across redraws; the id is the tutorial's target)
const arpBtn = document.createElement('button');
arpBtn.id = 'arp-btn';
arpBtn.type = 'button';
arpBtn.textContent = 'Play';
arpBtn.title = 'Transport: Main\u2019s run output and its clock (Space)';
arpBtn.setAttribute('aria-label', 'Transport play');
arpBtn.setAttribute('aria-pressed', 'false');
editor.dockPlay = arpBtn;
initStatusline($('statusline'));
editor.rebuild();
showBudget();
// the morph picker's B side offers the other candidates of the patch (D-970)
snapshotCandidates = () => editor.snaps.list.filter((s) => s.letter !== editor.snaps.current).map((s) => ({ name: `Candidate ${s.letter}`, patch: { ...JSON.parse(s.patch) as Patch, name: `Candidate ${s.letter}` } }));
host.setPatch(editor.patch);
const tutorial = new Tutorial({
  editor,
  audioOn: () => host.running && !host.muted,
  mute: (on) => host.mute(on),
  startAudio: () => startAudio(),
  preview: (p) => host.setPatch(p ?? editor.patch),
  load: (p) => { sink.send({ t: 'panic' }); loadNamed(p, { quiet: true, fresh: true }); },
  note: (on, note = 60, vel = 0.8) => sink.send(on ? { t: 'on', note, vel } : { t: 'off', note }),
  library: loadLibrary,
  saveAssembly: (def) => {
    storeTutorialAssembly(def);
    refreshAssemblies();
    status.textContent = `"${def.name}" saved to the assembly library`;
  },
  share: () => sharePatch(),
  arpPlay: (on) => setPlaying(on),
  bypass: (id, on) => { if (!editor.patch.modules.some((m) => m.id === id)) return; editor.setBypass([id], on); host.send({ t: 'bypass', id, on }); tutorial.bypassed(); queueSave(editor.patch); },
  bankSave: addToBank,
  rename: (name) => { editor.patch.name = name; nameInput.value = name; queueSave(editor.patch); },
  status: (msg) => { status.textContent = msg; },
});
editor.onZoom = (z, live) => {
  if (live) return;
  zoomBase = z;          // the user's zoom is the zoom slider's setting
  if (!editor.restoring) tutorial.zoomed(); // a patch opening at its own zoom is not a zoom gesture
  showSide('zoomFrom');
};
host.onValues = (values) => {
  editor.showParameterValues(values);
  envs.values(values);
};

// Sidebar
setupPopoverPositioning();
const presetSel = $<HTMLSelectElement>('preset');
/** the Open picker: Your patches (rebuilt on every save, and when a community patch is added or removed) and the factory
 *  patches (catalog.ts), each row with its chip, FM-1 · NN % or SANDBOX. Where the browser draws a select's options itself
 *  (appearance: base-select) the chip is a pill at the row's end; elsewhere the row reads "name — chip". Working a chip
 *  out costs the patch's whole FM-1 budget, so the rows are listed at once and their chips are worked out after, a few at a
 *  time while the page is idle, and every one still missing the moment the picker is focused or pressed (before it opens) */
let chipsDue: { slot: HTMLSpanElement; chip: () => Chip }[] = [];
const drawChip = ({ slot, chip }: { slot: HTMLSpanElement; chip: () => Chip }): void => slot.replaceWith(chipEl(chip()));
const chipsNow = (): void => { const due = chipsDue; chipsDue = []; due.forEach(drawChip); };
let chipsQueued = false;
const chipsWhenIdle = (): void => {
  if (chipsQueued || !chipsDue.length) return;
  chipsQueued = true;
  const step = (deadline?: IdleDeadline): void => {
    chipsQueued = false;
    do { const next = chipsDue.shift(); if (next) drawChip(next); } while (chipsDue.length && deadline && deadline.timeRemaining() > 4);
    chipsWhenIdle();
  };
  if ('requestIdleCallback' in window) requestIdleCallback(step, { timeout: 4000 });
  else setTimeout(step, 50);
};
presetSel.addEventListener('focus', chipsNow);
presetSel.addEventListener('pointerdown', chipsNow);
const fillPicker = (): void => {
  chipsDue = [];
  presetSel.replaceChildren(
    new Option('Open a patch…', ''),
    ...openableGroups(device.bufferAllocation, device.budgetStore).map(({ label, items }) => {
      const g = document.createElement('optgroup');
      g.label = label;
      g.append(...items.map((o) => {
        const opt = new Option('', o.value);
        const name = document.createElement('span');
        name.className = 'o-name';
        name.textContent = o.name;
        if (o.author) {
          const by = document.createElement('span');
          by.className = 'o-by';
          by.textContent = ` · ${o.author}`;
          name.append(by);
        }
        const sep = document.createElement('span');
        sep.className = 'o-sep';
        sep.textContent = ' — ';
        const slot = document.createElement('span');
        chipsDue.push({ slot, chip: o.chip });
        opt.append(name, sep, slot);
        return opt;
      }));
      return g;
    }),
  );
  if (document.activeElement === presetSel) chipsNow();
  else chipsWhenIdle();
};
fillPicker();
onSavedChange(() => { unlinkSaved(savedPatches().map((e) => e.name)); fillPicker(); });
onAddedChange(fillPicker);
void inlineWordmarks(); // the sidebar's wordmark in the theme's colours
presetSel.onchange = () => {
  const o = openableByValue(presetSel.value);
  if (o) { loadNamed(o.load(), { from: o.from }); closeSidebar(); }
  presetSel.value = '';
};
/** delete one of Your patches at once, with an Undo toast instead of a question (Library rows, the trash icon) */
function deleteSaved(name: string): void {
  const gone = removeSaved(name);
  if (!gone) return;
  showUndo(`"${name}" deleted from Your patches`, () => {
    status.textContent = restoreSaved(gone) ? `"${name}" is back in Your patches` : `"${name}" was saved again since: the deleted copy was not put back`;
  });
}
const nameInput = $<HTMLInputElement>('patch-name');
nameInput.value = editor.patch.name;
nameInput.oninput = () => {
  editor.patch.name = nameInput.value;
  queueSave(editor.patch);
};
const saveBtn = $<HTMLButtonElement>('save-patch-btn');
/** keep the open patch in Your patches (saved.ts) under its name, over the copy of that name (the one it was opened from,
 *  or another), always with Undo (owner 2026-11-30, D-1234): Save as…, and Save on a patch that is no factory patch and
 *  not yet the user's */
const keepCurrent = (): void => {
  if (!editor.patch.name.trim()) {
    nameInput.focus();
    status.textContent = 'name the patch first, then save';
    return;
  }
  const { msg, ok, replaced } = keepPatch(editor.patch);
  status.textContent = msg;
  const before = openedFrom;
  if (replaced) {
    showUndo(`"${replaced.name}" replaced in Your patches`, () => {
      openedFrom = before;
      status.textContent = putBackSaved(replaced) ? `the earlier "${replaced.name}" is back in Your patches` : `"${replaced.name}" could not be put back: the browser refused the storage`;
    });
  }
  if (ok) openedFrom = editor.patch.name.trim();
  flashSaved();
};
const flashSaved = (): void => {
  saveBtn.classList.add('saved');
  setTimeout(() => saveBtn.classList.remove('saved'), 900);
};
/**
 * The sidebar's Save (owner 2026-12-02, Q10, Q11a, Q12; patch-save.ts): on a factory patch, each device changed since it
 * opened is saved over the preset it had loaded, and a device that had none takes a new preset of a name asked once; a
 * patch of the user's is made only for what no preset holds (D-1661). On the user's own patch the devices are saved over
 * their presets and the patch is saved over too (D-1662). The tempo and the selected pattern stay out (D-1663). One
 * status line says what was saved, with one Undo; with nothing to keep it says so and saves nothing.
 */
const saveCurrent = async (): Promise<void> => {
  const base = editor.patch.name.trim() ? saveBase(editor.patch, openedFrom, savedPatches()) : null;
  if (!base) return keepCurrent();
  const before = openedFrom, wasName = editor.patch.name;
  const r = await saveOpenPatch(base, {
    patch: () => editor.patch,
    ask: (labels, initial) => askName({ title: `Name the new preset of ${labels.join(', ')}`, initial, anchor: saveBtn, ok: 'Save' }),
    askPatch: (initial) => askName({ title: 'Save to Your patches as', initial, anchor: saveBtn, ok: 'Save' }),
    grown: !!editor.snaps.shown.grown,
    askGrown: (id) => { const a = assemblyById(editor.patch, id); return a ? editor.askPresetName(a, { grown: true }) : Promise.resolve(null); },
    savePresets: (list) => editor.savePresetsOver(list),
    sync: (saved, since) => syncSaved(saved, device, since),
    keep: keepPatch, saved: savedPatches, putBack: putBackSaved, remove: removeSaved,
  });
  status.textContent = r.line;
  // (the patch a factory patch's save made, under the name asked: the editor's patch is that one now)
  const rename = (name: string): void => {
    if (editor.patch.name === name) return;
    editor.patch.name = name;
    nameInput.value = name;
    queueSave(editor.patch);
  };
  if (r.keptAs) {
    openedFrom = r.keptAs;
    rename(r.keptAs);
  }
  const undo = r.undo;
  if (!undo) return;
  showUndo(r.line, () => void undo().then((said) => {
    if (r.keptAs) {
      openedFrom = before;
      rename(wasName);
    }
    status.textContent = said;
    editor.rebuild();
    renderSnapshots();
    libraryPanes.presets?.refresh();
  }));
  renderSnapshots();
  libraryPanes.presets?.refresh();
  flashSaved();
};
/** Save as… (the patch menu): the open patch under a name the user gives, a new patch in Your patches (a name in use
 *  replaces that patch, with Undo, D-1234) */
async function saveCurrentAs(anchor: HTMLElement): Promise<void> {
  const name = await askName({ title: 'Save to Your patches as', initial: editor.patch.name.trim() || 'Untitled', anchor, ok: 'Save' });
  if (!name) return;
  editor.patch.name = name;
  nameInput.value = name;
  queueSave(editor.patch);
  keepCurrent();
}
saveBtn.onclick = () => void saveCurrent();
$('share-patch-btn').onclick = () => shareSheet.open();
// the patch menu (#152): the PATCH panel's ⋯ (beside New patch) and the mobile bar's Patch ⋯ reach what moves a patch in or out of the
// browser without Commands. Its results also show in a toast: the status line is narrow on a phone, and the FM-1
// answers in the FM-1 & MIDI dialog (#dev-status), which is closed.
const toastResult = (run: () => unknown) => async (): Promise<void> => {
  const records: MutationRecord[] = [];
  const seen = new MutationObserver((r) => records.push(...r));
  for (const el of [status, $('dev-status')]) seen.observe(el, { childList: true, characterData: true, subtree: true });
  try {
    await run();
  } finally {
    records.push(...seen.takeRecords());
    seen.disconnect();
    const last = records.at(-1)?.target;
    const text = last?.textContent?.trim();
    if (text) showToast(text);
  }
};
async function openCapabilityInspector(): Promise<void> {
  const { CapabilityInspector } = await import('./capability-inspector');
  capabilityInspector ??= new CapabilityInspector({ patch: () => editor.patch, load: p => editor.setPatch(p) });
  capabilityInspector.open();
}
const capabilityExperiment = new URLSearchParams(location.search).get('capabilities') === '1';
const patchMenu = (): MenuItem[] => {
  const name = editor.patch.name.trim();
  const items: MenuItem[] = [
    { text: 'Share\u2026', run: () => shareSheet.open() },
    { text: 'Save as\u2026', run: () => void saveCurrentAs($('patch-menu-btn')) },
    { text: 'Save as .json', run: () => savePatch() },
    { text: 'Load .json\u2026', run: () => $('load-file').click() },
    { text: 'Store to an FM-1 slot\u2026', run: toastResult(() => storeToSlot()) },
    { text: 'Add to palette', run: () => addCurrentToPalette($('patch-menu-btn')) },
    { text: 'Add to palette ▸', run: () => popMenu(paletteChoiceItems($('patch-menu-btn')), $('patch-menu-btn')) },
    { text: 'FM-1 & MIDI settings\u2026', run: () => $<HTMLDialogElement>('device-bar').showModal(), rule: true },
  ];
  if (capabilityExperiment) items.push({ text: 'Inspect assembly capabilities…', run: () => void openCapabilityInspector(), rule: true });
  // only while the open patch's name is one of Your patches; the open patch stays open
  if (name && isSaved(name)) items.push({ text: 'Delete from Your patches', run: () => deleteSaved(name), danger: true, rule: true });
  return items;
};
for (const id of ['patch-menu-btn', 'mobile-patch-menu']) {
  const btn = $<HTMLButtonElement>(id);
  btn.onclick = () => popMenu(patchMenu(), btn);
}
/** the FM-1 budget meter at the right of the status line: memory (the fullest limit) and CPU as bars; open, a card above the deck with every limit and the costliest modules */
/** a meter row: name, bar, percent; `near` / `over` colour it */
function meterRow(row: Element, name: string, frac: number, text: string): void {
  row.classList.toggle('over', frac > 1);
  row.classList.toggle('near', frac <= 1 && frac > CPU_WARN);
  row.querySelector('.budget-name')!.textContent = name;
  (row.querySelector('.budget-bar > span') as HTMLElement).style.width = `${Math.min(100, Math.round(frac * 100))}%`;
  row.querySelector('.budget-pct')!.textContent = text;
}

/** a line of the open meter: name, a small bar, the figure; `warn`: colour it when nearly full (not a one-slot line: the patch's one
 * delay fills it, which is fine) */
function budgetLine(name: string, frac: number, figure: string, title = '', warn = true): HTMLElement {
  const row = document.createElement('div');
  row.className = 'budget-item' + (frac > 1 ? ' over' : warn && frac > CPU_WARN ? ' near' : '');
  row.title = title;
  const n = document.createElement('span');
  n.textContent = name;
  const bar = document.createElement('span');
  bar.className = 'budget-mini';
  const fill = document.createElement('span');
  fill.style.width = `${Math.min(100, Math.round(frac * 100))}%`;
  bar.append(fill);
  const f = document.createElement('span');
  f.textContent = figure;
  row.append(n, bar, f);
  return row;
}

/** the CPU list's VEL TO LEVEL line (D-1460, D-1461) for a patch it scales: what the estimate counts for the FM-1's own
 *  setting (`us`, cpu.ts velLevelUs), and why */
function velLevelLines(us: number): HTMLElement[] {
  const use = velLevelUse(editor.patch);
  if (!use) return [];
  const knob = 'GLO › PANEL 2/2 › VEL TO LEVEL';
  const mine = 'The editor’s own FM-1 & MIDI › Velocity plays only here and does not count.';
  if (fm1Vel === 0) return [budgetLine('VEL TO LEVEL off on the FM-1', 0, '0 %', `The FM-1’s ${knob} is off, so the estimate leaves out the ${(100 * use).toFixed(1)} % it would cost this patch. ${mine}`, false)];
  const pct = `+${(100 * us / CPU.blockUs).toFixed(1)} %`;
  if (typeof fm1Vel === 'number') return [budgetLine('VEL TO LEVEL on the FM-1', us / CPU.blockUs, pct, `The FM-1’s ${knob} is at ${fm1Vel} %: it costs this patch about ${pct} of the FM-1’s CPU, counted in the figures above. ${mine}`, false)];
  const why = !device.connected ? 'FM-1 not connected' : fm1Vel === 'old' ? 'its firmware cannot report it' : 'the FM-1 has not reported it';
  return [budgetLine(`VEL TO LEVEL reserved: ${why}`, us / CPU.blockUs, pct, `The estimate counts the FM-1’s ${knob} as on (about ${pct} for this patch) until a connected FM-1 reports it off. ${mine}`, false)];
}
function showBudget(): void {
  const countChanged = editor.bufferAllocation !== device.bufferAllocation || budgetStore !== device.budgetStore;
  editor.bufferAllocation = device.bufferAllocation;
  budgetStore = device.budgetStore;
  if (countChanged) fillPicker();
  const b = deviceBudget(editor.patch, device.bufferAllocation, budgetStore);
  const was = fitsDevice;
  fitsDevice = b.fits;
  syncChip();
  const el = $('budget');
  el.classList.toggle('over', !b.fits);
  const memOver = b.over.filter((i) => i.key !== 'cpu' && i.key !== 'browser');
  const fullest = memOver[0] ?? b.fullest;
  const [mem, cpu] = el.querySelectorAll('.budget-row');
  meterRow(mem, 'MEM', memOver.length ? 1.01 : b.memory, memOver.length ? 'over' : `${Math.round(b.memory * 100)} %`);
  meterRow(cpu, 'CPU', b.cpu.use, `${Math.round(b.cpu.use * 100)} %`);
  const costs = cardCosts(editor.patch, b.cpu);
  editor.showCpu(costs);
  el.querySelector('summary')!.title = b.fits
    ? `Fits the FM-1. Memory: the fullest limit (${fullest?.label ?? 'none'}) is ${Math.round(b.memory * 100)} % used. CPU: about ${Math.round(b.cpu.use * 100)} % of the audio time, an estimate. Open for the details.`
    : `Over the FM-1 budget (${b.over.map((i) => i.label).join(', ')}): it plays here in the browser, the FM-1 cannot ${b.over.some((i) => i.key === 'cpu') ? 'keep up with' : 'load'} it.`;
  const list = el.querySelector('.budget-list')!;
  const head = (text: string): HTMLElement => {
    const h = document.createElement('div');
    h.className = 'budget-head';
    h.textContent = text;
    return h;
  };
  // what costs most (#942): every module, the costliest first or by name, the first six unless all are asked for; a click
  // selects the card. A poly module shows its share for all its voices and what one voice costs
  const rows = b.cpu.modules.flatMap((m) => {
    const mod = editor.patch.modules.find((x) => x.id === m.id);
    const c = costs.modules.get(m.id);
    return mod && c ? [{ mod, c, name: (mod.name ? `${mod.name} ` : '') + moduleName(m.type, DEFS[m.type].label) + (m.copies > 1 ? ` ×${m.copies}` : '') }] : [];
  });
  if (cpuSort === 'name') rows.sort((x, y) => x.name.localeCompare(y.name));
  const sortRow = document.createElement('div');
  sortRow.className = 'budget-sort';
  const sortBtn = (text: string, on: boolean, title: string, run: () => void): HTMLButtonElement => {
    const btn = document.createElement('button');
    btn.className = 'sm';
    btn.textContent = text;
    btn.title = title;
    btn.setAttribute('aria-pressed', String(on));
    btn.onclick = (e) => { e.preventDefault(); run(); showBudget(); };
    return btn;
  };
  sortRow.append(
    sortBtn('by cost', cpuSort === 'cost', 'The costliest first', () => { cpuSort = 'cost'; }),
    sortBtn('by name', cpuSort === 'name', 'In the order of their names', () => { cpuSort = 'name'; }),
    ...(rows.length > CPU_ROWS ? [sortBtn(cpuAll ? `top ${CPU_ROWS}` : `all ${rows.length}`, cpuAll, cpuAll ? `Only the first ${CPU_ROWS}` : 'Every module', () => { cpuAll = !cpuAll; })] : []),
  );
  const costly = [sortRow, ...(cpuAll ? rows : rows.slice(0, CPU_ROWS)).map(({ mod, c, name }) => {
    const figure = c.voices ? `${(100 * c.share).toFixed(1)} % · ${(100 * c.perVoice!).toFixed(1)}/v` : `${(100 * c.share).toFixed(1)} %`;
    const line = budgetLine(name, c.share, figure, `Select it. ${cardCostTitle(c)}`);
    line.classList.add('pick');
    line.addEventListener('click', () => editor.reveal(mod.id));
    return line;
  })];
  // the memory (#649): the total, then what takes it, largest first: the module copies, signal buffers and parameter
  // values, and each line-type module's lines (a click selects it)
  const lineLines = (): HTMLElement[] => {
    const lb = b.lines;
    const top = budgetLine('Memory', lb.fits ? lb.used / lb.max : Math.max(1.01, lb.used / lb.max), `${kb(lb.used)} / ${kb(lb.max)} KB`,
      lb.fits ? 'The FM-1\'s memory for a patch: its modules, their copies (one per voice in a poly assembly), signal buffers, parameter values, and the lines of the Delays, reverbs, choruses, strings, combs and the Granular. A Delay takes its length; ping-pong: half per side' : linesAdvice(editor.patch, undefined, device.bufferAllocation));
    const parts: { name: string; bytes: number; hint: string; id?: number }[] = [
      { name: `Modules ×${lb.nodes}`, bytes: lb.nodesBytes, hint: 'Each module\'s settings and connections' },
      { name: `Module copies ×${lb.pool.instances}`, bytes: lb.copiesBytes, hint: 'One per module, one per voice in a poly assembly' },
      { name: `Signal buffers ×${lb.pool.physicalBuffers ?? lb.pool.buffers}`, bytes: lb.buffersBytes, hint: lb.pool.physicalBuffers !== undefined ? 'Storage is reused after the last reader. Feedback and values read outside rendering keep their own storage.' : 'One per connected output (per voice), one per input that sums cables' },
      { name: `Parameter values ×${lb.pool.params}`, bytes: lb.paramsBytes, hint: 'Each module\'s values (twice with a morph B side), and each copy\'s' },
      ...lb.modules.map((u) => {
        const mod = editor.patch.modules.find((x) => x.id === u.id);
        return { name: moduleName(u.type, DEFS[u.type].label) + (mod?.name ? ` ${mod.name}` : '') + (u.copies > 1 ? ` ×${u.copies}` : ''), bytes: u.bytes, hint: 'Select it', id: mod?.id };
      }),
    ];
    return [top, ...parts.filter((x) => x.bytes > 0).sort((x, y) => y.bytes - x.bytes).map((u) => {
      const line = budgetLine(`\u2003${u.name}`, u.bytes / lb.max, `${kb(u.bytes)} KB`, u.hint, false);
      if (u.id !== undefined) {
        line.classList.add('pick');
        line.addEventListener('click', () => editor.reveal(u.id!));
      }
      return line;
    })];
  };
  list.replaceChildren(
    head('Memory'),
    ...b.items.filter((i) => i.used > 0 && (!SANITY_CAPS.has(i.key) || i.used > i.max)).flatMap((i) => (i.key === 'memory' ? lineLines() : [budgetLine(i.label, i.used / i.max, `${i.used} / ${i.max}`, '', i.max > 1)])),
    head('CPU, estimated'),
    ...costly,
    // #271: the FM-1's second core takes the odd parts of each poly group; the figure above is core 0's
    ...(b.cpu.splitGroups ? [budgetLine('Second core: poly parts', (b.cpu.oneCoreUs - b.cpu.us) / CPU.blockUs, `−${Math.round(100 * (b.cpu.oneCoreUs - b.cpu.us) / CPU.blockUs)} %`,
      `On one core this patch would be about ${Math.round(100 * b.cpu.oneCoreUs / CPU.blockUs)} %`, false)] : []),
    ...velLevelLines(b.cpu.velLevelUs),
    ...(b.over.some((i) => i.key === 'browser') ? [head('Browser only'), ...b.over.filter((i) => i.key === 'browser').map((i) => budgetLine(i.label, 1.01, 'over', '', false))] : []),
  );
  const note = document.createElement('p');
  note.className = 'muted';
  note.textContent = b.fits
    ? 'The CPU figures, the bar\'s, the cards\' and the list\'s, are estimates of the FM-1\'s first core, not measurements: counted on a model of its processor, calibrated on the factory patches measured on the FM-1. The second core plays half the parts of each poly group. Treat anything above 80 % as tight.'
    : 'A sandbox patch: it plays here in the browser with no FM-1 limits. It goes to the FM-1 once it fits under the bars; Library > Patches marks it SANDBOX.';
  list.append(note);
  showSandbox(b);
  if (was && !b.fits && device.connected) {
    // (#1199: an edit that fills the patch is never lost without a word: it plays here, and the FM-1 does not get it)
    const bytes = b.over.find((i) => i.key === 'bytes');
    const msg = !bytes ? 'over the FM-1 budget: Live paused until the patch fits'
      : `PATCH FULL: the patch takes ${bytes.used} of the FM-1's ${bytes.max} bytes, so the last change plays here and does not go to the FM-1. Live is paused until the patch fits.${device.spillsPatternOne ? '' : device.patternsStored ? ' Firmware 1.27 keeps pattern 1 in the pattern store too when the patch runs out of room.' : ' Firmware 1.27 keeps patterns 1–64 in the pattern store when the patch runs out of room.'}`;
    devStatus(msg);
    if (bytes) showToast(msg, 8000);
  }
  requestAnimationFrame(placeBudget);
}
// a sandbox patch (over the FM-1 budget, sandbox.ts): the status line's gold SANDBOX pill and its plain words; the first
// time in this browser the "No limits here" card shows, afterwards the pill opens it
function sandboxCard(): void {
  showSandboxCard({ costs: () => { ($('budget') as HTMLDetailsElement).open = true; } });
}
function showSandbox(b: ReturnType<typeof deviceBudget>): void {
  const pill = $<HTMLButtonElement>('sandbox-pill');
  pill.hidden = b.fits;
  pill.onclick = sandboxCard;
  pinStatus(b.fits ? null : { tag: '', text: sandboxWords(b), more: { label: 'What sandbox means', run: sandboxCard } });
  // after this turn, so a card the page load shows (the tutorial's welcome, what's new) is up first: the sandbox card does
  // not go over another card, and waits for the next sandbox patch
  if (!b.fits && sandboxCardDue()) setTimeout(() => { if (sandboxCardDue() && !document.querySelector('.tutorial-offer')) sandboxCard(); });
  showCatchUp();
}
// catching up an old patch (D-1665..D-1669, D-1238): the status line offers Update instrument on a patch with an older
// factory instrument, else Update FX drawer on one with an older factory FX drawer, else Convert on one that is a factory
// patch plus presets; never done on its own. In the line's own place for
// it (statusline.ts offerStatus), so the armed track's words patches open with do not hide it, nor it them. Worked out a
// moment after the last change (a knob turned does not compare on every step). An offer is for the patch it was worked
// out for: another opened since (a palette switch followed) takes it away at once (loadNamed), and a click that comes
// first works the offer out again instead (rig 2026-12-04: a click on the previous patch's offer updated the next one)
function showCatchUp(): void {
  clearTimeout(catchUpTimer);
  catchUpTimer = window.setTimeout(() => {
    const at = editor.patch, offer = catchUpOffer(at);
    const run = (): void => offer?.kind === 'update' ? updateOpen(catchUpPorts()) : void (offer?.kind === 'drawer' ? drawerOpen(catchUpPorts()) : convertOpen(catchUpPorts()));
    offerStatus(offer && { text: offer.text, more: { label: offer.label, run: () => (editor.patch === at ? run() : showCatchUp()) } });
  }, 400);
}
/** what the catch-up steps (catch-up.ts) need of the editor, the Library, the palettes and the FM-1 */
function catchUpPorts(): CatchUpPorts {
  return {
    patch: () => editor.patch,
    transact: (fn) => editor.transact(fn),
    undo: () => editor.undo(),
    openedFrom: () => (openedFrom && isSaved(openedFrom) ? openedFrom : ''),
    open: (p, from) => loadNamed(p, { from, quiet: true }),
    say: (line) => { status.textContent = line; },
    sayUndo: (line, undo) => { status.textContent = line; showUndo(line, undo); },
    askName: (initial) => askName({ title: 'Name for the new preset', initial, ok: 'Convert' }),
    palettes: paletteStore,
    device,
    palette: () => palette,
    refresh: () => { libraryPanes.patches?.refresh(); libraryPanes.presets?.refresh(); palettesPane?.refresh(); },
    fm1Slot: () => fm1Origin,
    setFm1Slot: (o) => { fm1Origin = o; },
  };
}
// the open budget is a card above the status line, over the meter, under the rule of every menu and popover (popover.ts):
// a click elsewhere, the meter again or Escape closes it
const budgetEl = $('budget') as HTMLDetailsElement;
function placeBudget(): void {
  const budgetEl = $('budget') as HTMLDetailsElement;
  if (!budgetEl.open) return;
  const list = budgetEl.querySelector<HTMLElement>('.budget-list')!;
  const r = budgetEl.getBoundingClientRect();
  list.style.left = `${Math.max(8, Math.min(innerWidth - list.offsetWidth - 8, r.left + r.width / 2 - list.offsetWidth / 2))}px`;
}
budgetEl.addEventListener('toggle', () => {
  if (!budgetEl.open) return closeFloat(false, budgetEl);
  readFm1Vel();   // (what the CPU estimate counts for VEL TO LEVEL, fresh while the card is open)
  openFloat(budgetEl.querySelector<HTMLElement>('.budget-list')!, { owner: budgetEl, anchor: budgetEl.querySelector('summary'), keep: true, onClose: () => { budgetEl.open = false; } });
  placeBudget();
});
addEventListener('resize', placeBudget);
const browser = new AssemblyBrowser((d) => { toPatch(); editor.insert(d); });

// ---- diff against the baseline (the patch as last loaded, uploaded or stored) and snapshots
let baseline = JSON.stringify(editor.patch);
const setBaseline = (): void => {
  baseline = JSON.stringify(editor.patch);
};
const diffPanel = $('diff');
const showDiff = (): void => {
  const d = diffPatches(JSON.parse(baseline) as Patch, editor.patch, DEFS);
  const lines = diffLines(d);
  diffPanel.replaceChildren();
  const h = document.createElement('h3');
  h.textContent = lines.length ? `${lines.length} change${lines.length === 1 ? '' : 's'} since the last load / upload` : 'no changes since the last load / upload';
  const x = document.createElement('button');
  x.textContent = '×';
  x.onclick = () => (diffPanel.hidden = true);
  h.append(x);
  const ul = document.createElement('ul');
  const cls = (s: string): string => (s.startsWith('+') ? 'add' : s.startsWith('−') ? 'rm' : s.includes(' → ') && !s.includes(':') ? 'o' : 'p');
  for (const s of lines) {
    const li = document.createElement('li');
    li.className = cls(s);
    li.textContent = s;
    ul.append(li);
  }
  diffPanel.append(h, ul);
  diffPanel.hidden = false;
};
// ---- candidates (#943, #1048, owner 2026-11-24; snapshots in the code): versions of the patch, all alike, the one heard
// the current patch (D-970, D-1425), kept per patch in this browser (candidate-store.ts, D-972). The Sound design sidebar
// at the canvas's right edge lists them under the Output scope; Alt+B or Alt+J goes down the list and round, Alt+K the
// other way (#1028), Shift+Alt+B duplicates the one heard, Alt+X deletes it, a drag puts one elsewhere in the list
const snapStrip = $('snapshot-strip');
// the sidebar: its width and its fold; the canvas gives up its width (style.css .snap-column)
const snapColumn = $('snap-column');
const snapSide = new SnapSidebar(snapColumn, (b) => popMenu(sideMenu(b), b));
// the sidebar runs the window's whole height at its right edge; the workspace (the canvas, the deck, Connect FM-1, ?) gives
// up its width (style.css .snap-column)
new ResizeObserver(() => document.documentElement.style.setProperty('--snap-col-w', `${snapColumn.offsetWidth}px`)).observe(snapColumn);
// ---- the palette (#1196, palette.ts): 8 chips at the bottom of the Sound design sidebar, headed ON THE FM-1, a copy in the
// Library (its rows are dragged onto it), a dot per position on the folded rail. Saved palettes (#1236, saved-palettes.ts,
// library-palettes.ts): kept in this browser, edited in Library › Palettes, sent to the FM-1 and saved from it
const paletteStore = new SavedPaletteStore(paletteBackend() ?? paletteMemory(), (p) => validatePatch(p, DEFS));
/** the Library's dock square now: hidden (a palette open in Library › Palettes shows its own chips), or the saved palette
 *  open there, which it shows in the other sections so their rows can be dropped into it (null: the FM-1's); set once the
 *  Library's sections are made */
let dockState = (): { hidden: boolean; saved: SavedPalette | null } | null => null;
/** the name a sound goes into a palette under (owner 2026-11-24: "saving to palette from the web editor, either by
 *  dragging chip or selecting a menu item, should prompt you to give it a name"): `initial` the automatic name */
const askPaletteName = (initial: string, anchor?: HTMLElement | null): Promise<string | null> =>
  // (a menu's closing can redraw the button it opened from, the candidate row's: the prompt opens by the one drawn now)
  askName({ title: 'Name it in the palette', initial, anchor: anchor && !anchor.isConnected && anchor.className ? document.querySelector<HTMLElement>(`.${[...anchor.classList].join('.')}`) : anchor });
/** chip `pos` of the square on screen (where a name prompt for it opens) */
const chipAt = (pos: number): HTMLElement | null => paletteShown()?.querySelector<HTMLElement>(`.pal-chip[data-pos="${pos}"]`) ?? null;
/**
 * The name sound `patch` goes into a palette under (owner 2026-11-30, D-1233; snapshot-presets.ts soundName): exactly
 * presets (this browser's, or the FM-1's when `fm1`), no question: a saved palette's sound takes their names; the FM-1's
 * palette entry names them anyway (D-1457) and the line says "uses preset X", so it gets its patch's name
 * (fm1EntryName), which names a patch the add has to store, never the candidate's letter (N4). Edited, asked, the preset
 * it was loaded from filled in.
 * `heard`: it is the editor's patch, whose edited engines then take presets of the name given, over a preset of that name
 * (saved and sent as Save preset does, with Undo), so the sound goes in under presets. The name and the patch to add, or
 * null when cancelled
 */
async function nameSound(patch: Patch, fallback: string, anchor: HTMLElement | null | undefined, o: { heard: boolean; fm1: boolean }): Promise<{ name: string; patch: Patch } | null> {
  const onFm1 = o.fm1 && device.connected && device.hasPresets ? await fm1Presets(patch, device).catch(() => []) : [];
  const n = soundName(patch, fallback, onFm1);
  if (!n.ask) return { name: o.fm1 ? fm1EntryName(patch, fallback) : n.name, patch };
  const name = await askPaletteName(n.initial, anchor);
  if (!name || !o.heard) return name ? { name, patch } : null;
  const r = editor.savePresetsNamed(presetEngines(editor.patch).map((a) => a.id), name);
  if (r) await showPresetChange(syncSaved(r.saved, device, r.since));
  return { name, patch: structuredClone(editor.patch) };
}
/** a patch dropped on a chip of the FM-1's palette: named as Add to palette names it (nameSound; a slot from the FM-1
 *  column is pointed at as it is, under its own name: no prompt). On a chip holding a sound it replaces it, with Undo */
const dropOnFm1 = async (pos: number, item: PatchDragItem): Promise<void> => {
  if (!palette) return;
  if (item.slot) return void palette.add(item.name, item.patch(), { pos, slot: item.slot });
  const patch = item.patch();
  if (!patch) return;
  const got = palette.linked ? await nameSound(patch, item.name, chipAt(pos), { heard: !!item.heard, fm1: true }) : { name: item.name, patch };
  if (got) await palette.add(got.name, got.patch, { pos });
};
/** a patch dropped on a chip of saved palette `id`, named as Add to palette names it (nameSound); on a chip holding a
 *  sound it replaces it, with Undo */
const dropOnSaved = async (id: string, pos: number, item: PatchDragItem, anchor: HTMLElement | null): Promise<void> => {
  const patch = item.patch();
  if (!patch) return void (status.textContent = `No copy of "${item.name}" in this browser: it cannot go into a saved palette`);
  const got = await nameSound(patch, item.name, anchor, { heard: !!item.heard, fm1: false });
  if (got) setSavedSound(id, pos, soundOf(got.name, got.patch));
};
/** position `pos` of saved palette `id` holds `sound`: what it held is replaced, with Undo (D-1233) */
function setSavedSound(id: string, pos: number, sound: PaletteSound): void {
  const p = paletteStore.get(id);
  const was = p?.sounds[pos] ?? null;
  if (!p || !paletteStore.setSound(id, pos, sound)) return;
  status.textContent = `"${sound.name}" is ${pos + 1} in ${p.name}${was ? `, replacing "${was.name}"` : ''}`;
  if (was) showUndo(status.textContent, () => {
    paletteStore.setSound(id, pos, was);
    status.textContent = `"${was.name}" is ${pos + 1} in ${p.name} again`;
  });
}
/** a saved palette's chip clicked: the sound opens in the editor by the candidates' open rules (it becomes the current
 *  patch, the candidates kept), with or without an FM-1; the FM-1's palette is not touched */
const hearSaved = (p: SavedPalette, pos: number): void => {
  const s = p.sounds[pos];
  if (!s) return void (status.textContent = `${pos + 1} of ${p.name} is empty: drag a patch or a candidate onto it`);
  loadNamed(structuredClone(s.patch), { from: '' });
};
const paletteActs: PaletteActions = {
  click: (pos) => void palette?.click(pos),
  remove: (pos) => void palette?.remove(pos),
  move: (from, to) => void palette?.move(from, to),
  drop: (pos, item) => void dropOnFm1(pos, item),
  save: () => void saveFm1Palette(),
  update: (anchor) => void updateFm1Palette(anchor),
};
/** the Library's dock: the FM-1's palette, or the saved palette open in Library › Palettes */
const dockActs: PaletteActions = {
  click: (pos) => { const p = dockState()?.saved; if (p) hearSaved(p, pos); else paletteActs.click(pos); },
  remove: (pos) => { const p = dockState()?.saved; if (p) paletteStore.setSound(p.id, pos, null); else paletteActs.remove(pos); },
  move: (from, to) => { const p = dockState()?.saved; if (p) paletteStore.move(p.id, from, to); else paletteActs.move(from, to); },
  drop: (pos, item) => { const p = dockState()?.saved; if (p) void dropOnSaved(p.id, pos, item, chipAt(pos)); else paletteActs.drop(pos, item); },
  save: paletteActs.save,
  update: (anchor) => { const p = dockState()?.saved; if (p) updateSavedPalette(p); else paletteActs.update?.(anchor); },
};
const paletteSide = new PaletteView(paletteActs);
snapColumn.querySelector('.snap-foot')!.after(paletteSide.el);
const paletteLib = new PaletteView(dockActs, 'lib-dock');
paletteLib.el.hidden = true;
$('tab-library').append(paletteLib.el);
const paletteRail = document.createElement('div');
paletteRail.className = 'pal-rail';
snapSide.rail.after(paletteRail);
/** the palette on screen: the Library's copy, the sidebar's square or the folded sidebar's dots (null: none shows) */
const paletteShown = (): HTMLElement | null =>
  [paletteLib.el, paletteSide.el, paletteRail].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }) ?? null;
/** how the chips work now: live with an FM-1 that keeps a palette, disabled with one whose firmware has none, read-only
 *  (the last palette read) with none */
const paletteMode = (): PaletteMode => (palette?.linked ? 'live' : device.connected && device.info ? 'old' : 'offline');
/** the playing chip's live asterisk as last drawn (N7) */
let chipStarShown = false;
/** the playing chip's live asterisk now: the editor plays its sound with an engine changed (sound-names.ts chipStar) */
const curChipStar = (chips: readonly PaletteChip[]): boolean => chips.some((c) => c.cur && chipStar(editor.patch, c.presets));
function renderPalette(): void {
  if (!palette) return;
  const chips = palette.chips(), mode = paletteMode();
  chipStarShown = curChipStar(chips);
  for (const c of chips) if (c.cur) c.star = chipStarShown;
  // ON THE FM-1, and after Send to FM-1 the saved palette it came from (its name now, when it is still kept)
  const from = palette.from;
  const sub = from ? `from ${paletteStore.get(from.id)?.name ?? from.name}` : '';
  const save = mode === 'old' || !palette.now ? null
    : palette.linked ? 'Save the FM-1’s palette as a new palette in Library › Palettes, each sound read back from the FM-1'
      : 'Save the palette as last read as a new palette in Library › Palettes, from the sounds this browser has copies of';
  // (Update palette, Q15: with an FM-1 that keeps a palette holding a sound and sends its slots back; the count of its
  // entries on older versions as last worked out, olderFm1Entries)
  const update = palette.linked && device.readsSlots && palette.now?.positions.some((p) => p.state === 1)
    ? 'Bring the palette’s entries onto today’s versions: older presets translated and sent, instruments in your patches updated, stored patches folded into presets where they now fit' : null;
  for (const v of [paletteSide, paletteLib]) {
    v.setHead(ON_THE_FM1, sub);
    v.setSave(save);
    v.setUpdate(update, update && fm1Older.n ? updateNote(fm1Older.n, 0) : null);
  }
  if (update) olderFm1Entries();
  paletteSide.render(chips, mode);
  const dock = dockState();
  if (dock) paletteLib.el.hidden = dock.hidden;
  if (dock?.saved) {
    paletteLib.setHead(dock.saved.name);
    paletteLib.setSave(null);
    const plan = savedPlan(dock.saved);
    paletteLib.setUpdate(plan.changes ? SAVED_UPDATE_TITLE : null, updateNote(plan.older, plan.changes));
    paletteLib.render(dock.saved.sounds.map(soundChip), 'saved');
  } else paletteLib.render(chips, mode);
  renderPaletteRail(paletteRail, chips, mode, paletteActs.click);
  // (the FM-1 tab's HOME-held overview shows the same palette, as the FM-1 has it or as last read, each entry by its first
  // preset's name and its patch's, D-942)
  emu.ui?.palette((palette.now?.positions ?? []).map((p, i) => ({ ...p, preset: chips[i]?.presets[0] ?? '' })), palette.now?.cur ?? null, palette.now?.next ?? null);
}
palette = new Palette({
  device,
  candidates: () => bankCandidates(),
  versions: () => editor.snaps.list.map((s) => editor.snapshotVersion(s)),
  live: () => live() && onEditorPatch,
  current: () => editor.patch,   // (what the FM-1 plays under Live: the candidate on screen, A or another)
  open(p, o) {
    // a switch keeps the candidates: the patch it replaces joins them (owner 2026-11-24, D-1321)
    if (!o.adopt) {
      loadNamed(p, { from: o.from, palette: true });
      fm1Origin = o.slot ?? null;
      return;
    }
    // the FM-1 switched under Live: it plays this patch already, so the editor takes it as the FM-1's (nothing is sent
    // back: a second upload would cost a second gap and make the FM-1's patch FROM EDITOR), and Live edits go to it
    fromDevice = true;
    try { loadNamed(p, { from: o.from, palette: true }); } finally { fromDevice = false; }
    fm1Origin = o.slot ?? null;
    uploadGate.forget();
    onEditorPatch = true;
    installedLayout = deviceLayoutKey(editor.patch);
  },
  kept(slot) {
    // the FM-1 saved the patch it plays from the editor into the palette (HOME + a black key held, #1244): nothing loads
    // there, so the editor keeps its patch, and Live edits go on to the FM-1's
    onEditorPatch = true;
    if (slot) fm1Origin = slot;
    installedLayout = deviceLayoutKey(editor.patch);
  },
  liveOff(why) {
    setLive(false);
    devStatus(why);
    showToast(why);
  },
  say: (text) => { status.textContent = text; },
  // Add to palette with every position taken (#1258): said just above the chips, where the user looks, and in the status
  // line; Replace… lists the positions, and the one picked takes the sound
  full(text, replace) {
    status.textContent = text;
    const at = paletteShown() ?? undefined;
    showAction(text, 'Replace…', () => popMenu(palette!.chips().map((c) => ({
      text: `${c.pos + 1} · ${c.state === 'empty' ? 'EMPTY' : c.state === 'missing' ? `${c.name} (MISSING)` : c.name}`,
      run: () => replace(c.pos),
    })), at ?? status), undefined, at);
  },
  changed: renderPalette,
  banked: () => libraryPanes.patches?.deviceChanged(currentView === 'library' && librarySection === 'patches'),
  inBank,
  // (the slot of its patch holds it from older factory sounds: the add stored a patch, and Update brings the newer set,
  // after which Consolidate makes that patch a preset on the slot, D-1503)
  factoryOlder(text) {
    showAction(text, 'Update', () => { if (factoryNow?.set) void installFactoryContent(factoryNow.set); }, 20000);
  },
  undoable(line, undo) {
    showUndo(line, () => void undo().then((t) => { status.textContent = t; showToast(t); editor.rebuild(); libraryPanes.presets?.refresh(); }));
  },
});
renderPalette();
/** the name the candidate heard goes into the palette under (D-1319): the patch's, with the candidate's name or letter */
const heardName = (): string => paletteName(editor.patch.name, editor.snaps.shown, editor.snaps.list.length);
/** the candidate heard into the FM-1's palette's first empty position, named as nameSound names it (no prompt when the
 *  palette cannot take it now: it says why) */
const addHeardToFm1 = async (anchor?: HTMLElement | null): Promise<void> => {
  if (!palette) return;
  const patch = structuredClone(editor.patch);   // (the candidate heard as the add began)
  if (!palette.linked) return void palette.add(heardName(), patch);
  const got = await nameSound(patch, heardName(), anchor, { heard: true, fm1: true });
  if (got) await palette.add(got.name, got.patch);
};
/** the candidate heard into saved palette `id`'s first empty position (null: a new palette), named as nameSound names it */
const addHeardToSaved = async (id: string | null, anchor?: HTMLElement | null): Promise<void> => {
  const got = await nameSound(structuredClone(editor.patch), heardName(), anchor, { heard: true, fm1: false });
  if (!got) return;
  const { name } = got;
  const sound = soundOf(name, got.patch);
  const p = id === null ? paletteStore.create(undefined, [sound]) : paletteStore.get(id);
  if (!p) return;
  const pos = id === null ? 0 : paletteStore.addSound(p.id, sound);
  if (pos === null) {
    status.textContent = `${p.name} is full: open it and drag onto a chip to replace`;
    return void showAction(status.textContent, 'Open', () => openSavedPalette(p.id));
  }
  status.textContent = `"${name}" is ${pos + 1} in ${p.name}`;
  showAction(status.textContent, 'Open', () => openSavedPalette(p.id));
};
/** Add to palette's choice (the ▾ beside the row's button, the patch menu's Add to palette ▸): the FM-1's palette, each
 *  saved palette, a new one */
const paletteChoiceItems = (anchor?: HTMLElement | null): MenuItem[] => {
  const saved = paletteStore.all();
  return [
    { text: palette?.linked ? 'The FM-1’s palette' : 'The FM-1’s palette (no FM-1 linked)', run: () => void addHeardToFm1(anchor) },
    ...saved.map((p, i) => ({ text: `${p.name} · ${p.sounds.filter(Boolean).length}/8`, run: () => void addHeardToSaved(p.id, anchor), rule: i === 0 })),
    { text: 'New palette', run: () => void addHeardToSaved(null, anchor), rule: !saved.length },
  ];
};
/** Add to palette (the row heard, the rail, the patch menu, Commands): the default, the FM-1's palette when one that keeps
 *  a palette is linked; without one, the choice */
const addCurrentToPalette = (anchor?: HTMLElement | null): void => {
  if (palette?.linked) return void addHeardToFm1(anchor);
  popMenu(paletteChoiceItems(anchor), anchor?.isConnected ? anchor : status);
};
/** Library › Palettes with saved palette `id` open */
function openSavedPalette(id: string): void {
  setLibrarySection('palettes');
  palettesPane?.open(id);
}
/**
 * Save from FM-1 (a linked FM-1: every sound read back) or the offline save (the greyed copy of the last palette read,
 * from the sounds this browser has copies of): a new saved palette, and which positions it could not include. False when
 * nothing was saved.
 */
async function saveFm1Palette(): Promise<boolean> {
  if (!palette) return false;
  const linked = palette.linked;
  const got = await palette.capture().catch((e: Error) => {
    status.textContent = `Reading the FM-1’s palette failed: ${e.message}`;
    showToast(status.textContent);
    return null;
  });
  if (!got) return false;
  const what = linked ? 'the FM-1’s palette' : 'the palette as last read';
  if (!got.sounds.some(Boolean)) {
    status.textContent = got.missed.length ? `Nothing saved: no sound of ${what} could be included (${got.missed.join(', ')})` : `Nothing saved: ${what} is empty`;
    showToast(status.textContent);
    return false;
  }
  const p = paletteStore.create(undefined, got.sounds);
  status.textContent = `Saved ${what} as ${p.name}${got.missed.length ? `. Not included: ${got.missed.join(', ')}` : ''}`;
  showAction(status.textContent, 'Open', () => openSavedPalette(p.id), got.missed.length ? 12000 : undefined);
  return true;
}
/** the FM-1's entries on older versions as last counted (Palette.olderEntries), for the palette as it was (`key`) */
const fm1Older = { key: '', n: 0, busy: false };
/** count the FM-1's entries on older versions again when its palette changed (slots read only as needed), then draw */
function olderFm1Entries(): void {
  const key = JSON.stringify(palette?.now?.positions.map((p) => [p.state, p.slot, p.name, p.len]) ?? []);
  if (!palette || fm1Older.busy || key === fm1Older.key) return;
  fm1Older.busy = true;
  void palette.olderEntries().catch(() => null).then((n) => {
    Object.assign(fm1Older, { key, n: n ?? 0, busy: false });
    if (n) renderPalette();
  });
}
/** Update palette on a saved palette (Q15) as planned for its sounds (planSavedUpdate), kept while they stay the same */
const savedPlans = new Map<string, { changed: number; plan: SavedUpdatePlan }>();
function savedPlan(p: SavedPalette): SavedUpdatePlan {
  const kept = savedPlans.get(p.id);
  if (kept?.changed === p.changed) return kept.plan;
  const plan = planSavedUpdate(p.sounds);
  savedPlans.set(p.id, { changed: p.changed, plan });
  return plan;
}
/** the summary of an Update palette: each entry's line, then the status line and a toast with Undo */
function sayUpdated(head: string, entries: readonly string[], undo: (() => Promise<string> | string) | null): void {
  status.textContent = `${head}${entries.length ? ` · ${entries.join(' · ')}` : ''}`;
  if (!undo) return void showToast(status.textContent);
  showUndo(status.textContent, () => void Promise.resolve(undo()).then((t) => { status.textContent = t; showToast(t); renderPalette(); libraryPanes.presets?.refresh(); }));
}
/** Update palette on saved palette `p` (owner 2026-12-02, Q15): each sound updated or folded (palette-update.ts), the
 *  rest kept, said per entry; one Undo puts every sound back */
function updateSavedPalette(p: SavedPalette): void {
  const plan = savedPlan(p), was = [...p.sounds];
  const entries = plan.updates.flatMap((u, pos) => (u && was[pos] ? [`${pos + 1} · ${was[pos]!.name}: ${u.says}`] : []));
  plan.updates.forEach((u, pos) => { if (u?.sound) paletteStore.setSound(p.id, pos, u.sound); });
  savedPlans.delete(p.id);
  if (!plan.changes) return sayUpdated(`${p.name} is up to date`, entries, null);
  sayUpdated(`Updated ${p.name}: ${plan.changes} entr${plan.changes === 1 ? 'y' : 'ies'} changed`, entries, () => {
    plan.updates.forEach((u, pos) => { if (u?.sound) paletteStore.setSound(p.id, pos, was[pos]); });
    savedPlans.delete(p.id);
    return `${p.name} is back as it was`;
  });
}
/** Update palette on the FM-1 (owner 2026-12-02, Q15, replacing Consolidate…, D-1441): what each entry needs, listed in
 *  one confirmation (Fold anyway and Widen unticked); the ones ticked are done, the summary says each entry, one Undo */
async function updateFm1Palette(anchor?: HTMLElement | null): Promise<void> {
  if (!palette) return;
  status.textContent = 'Comparing the FM-1’s palette with today’s versions…';
  const plan = await palette.planUpdate().catch((e: Error) => `Update palette failed: ${e.message}`);
  if (typeof plan === 'string') {
    status.textContent = plan;
    return void showToast(plan);
  }
  const left = plan.kept.length ? ` · ${plan.kept.join(' · ')}` : '';
  if (!plan.items.length) {
    status.textContent = `The FM-1’s palette is up to date${plan.current ? ` (${plan.current} entr${plan.current === 1 ? 'y' : 'ies'})` : ''}${left}`;
    return void showToast(status.textContent);
  }
  status.textContent = `${plan.items.length} palette entr${plan.items.length > 1 ? 'ies' : 'y'} can be updated${left}`;
  const chosen = await askUpdatePalette(plan.items.map((i) => i.row), { anchor });
  if (!chosen?.length) return void (status.textContent = 'Update palette cancelled: nothing changed');
  const r = await palette.update(chosen.map((i) => plan.items[i]));
  fm1Older.key = '';
  renderPalette();
  sayUpdated('Updated the FM-1’s palette', [...r.entries, ...plan.kept], r.undo);
}
/** Send to FM-1: saved palette `p` replaces the FM-1's whole palette, after a confirm that offers to save the FM-1's
 *  palette first (shown and ticked when it holds a sound) */
async function sendSavedPalette(p: SavedPalette): Promise<void> {
  if (!palette?.linked) {
    status.textContent = device.connected ? 'Sending a palette needs FM-1 firmware 1.26: update the FM-1' : 'Connect the FM-1 to send a palette to it';
    return void showToast(status.textContent);
  }
  const dlg = $<HTMLDialogElement>('palette-send'), first = $<HTMLInputElement>('palette-send-first');
  const holds = palette.chips().some((c) => c.state !== 'empty');
  $('palette-send-title').textContent = `Send ${p.name} to the FM-1?`;
  $('palette-send-keep').hidden = !holds;
  first.checked = holds;
  dlg.returnValue = '';
  const closed = new Promise((resolve) => dlg.addEventListener('close', resolve, { once: true }));
  dlg.showModal();
  await closed;
  if (dlg.returnValue !== 'send') return;
  if (holds && first.checked && !(await saveFm1Palette())) {
    status.textContent = `${status.textContent}. ${p.name} was not sent`;
    return void showToast(status.textContent);
  }
  const now = paletteStore.get(p.id) ?? p;
  if (await palette.send(now.sounds, { id: now.id, name: now.name })) showToast(status.textContent.split(' · ')[0]);
  renderPalette();
}
/** a saved palette as a file (.palette.json) */
const exportPalette = (p: SavedPalette): void => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([paletteFile(p)], { type: 'application/json' }));
  a.download = paletteFileName(p.name);
  a.click();
  URL.revokeObjectURL(a.href);
  status.textContent = `${p.name} saved as ${a.download}`;
};
/** a palette file read: a new saved palette with its name, opened */
const importPalette = (raw: unknown): void => {
  const got = readPaletteFile(raw, (x) => validatePatch(x, DEFS));
  const p = paletteStore.create(got.name || undefined, got.sounds);
  const replaced = paletteStore.replaced;
  openSavedPalette(p.id);
  status.textContent = `Imported ${p.name}${replaced ? ', replacing the palette of that name' : ''}${got.dropped ? `: ${got.dropped} sound${got.dropped > 1 ? 's' : ''} could not be read and ${got.dropped > 1 ? 'are' : 'is'} left empty` : ''}`;
  // (a name in use replaces that palette, with Undo, D-1234)
  if (!replaced) return void showToast(status.textContent);
  showUndo(status.textContent, () => {
    paletteStore.remove(p.id);
    paletteStore.putBack(replaced.id);
    openSavedPalette(replaced.id);
    status.textContent = `${replaced.name} is back as it was`;
  });
};
// the grip beside the patch name: the canvas's patch dragged onto a chip
const patchGrip = document.createElement('button');
patchGrip.type = 'button';
patchGrip.className = 'patch-grip';
patchGrip.textContent = '⠿';
patchGrip.title = 'Drag the patch onto a palette chip (the Sound design sidebar)';
patchGrip.setAttribute('aria-label', 'Drag the patch onto a palette chip');
patchDragSource(patchGrip, () => ({ name: heardName(), patch: () => structuredClone(editor.patch), heard: true }));
$('patch-name').after(patchGrip);
/** the Listen block's phrase plays (the rail's play button); its Audition is made further down */
let listenPlaying = (): boolean => false;
// Generate's count per round (#996): kept per browser, like Mutate's amount
const CANDIDATES = 'matryoshka.candidates';
const CANDIDATE_COUNTS = [2, 4, 6, 8] as const;
let candidates = 4;
function setCandidates(v: number): void {
  candidates = v;
  status.textContent = `Generate makes ${v} candidates at a time`;
  renderSnapshots();
  try {
    localStorage.setItem(CANDIDATES, String(v));
  } catch {
    /* storage blocked: the count lasts until the page is reloaded */
  }
}
try {
  const v = Number(localStorage.getItem(CANDIDATES));
  if ((CANDIDATE_COUNTS as readonly number[]).includes(v)) candidates = v;
} catch {
  /* storage blocked: the default count */
}
/** the picker of candidates per round, under `anchor` (the footer's ×N, the ⋯ menu) */
const pickCount = (anchor: HTMLElement): void => popMenu(CANDIDATE_COUNTS.map((c) => ({ text: `${c === candidates ? '✓ ' : ''}${c} per round`, run: () => setCandidates(c) })), anchor);
/** a pointer drag of a candidate's row is under way and has moved: the click that ends it does not switch */
let snapDragged = false;
/** a drag of a candidate's row up or down the list puts it there (#1040, D-970): the keys go through the candidates in
 *  the list's order and the letters stay. The row lifts and follows the pointer, its place fades, and a
 *  teal line shows where it lands; near the list's top or bottom the list scrolls */
function dragSnapshot(e: PointerEvent, row: HTMLElement, letter: string): void {
  if (e.button !== 0) return;
  snapDragged = false;
  const y0 = e.clientY, top0 = row.offsetTop, scroll0 = snapStrip.scrollTop;
  let to = -1;
  let lift: HTMLElement | null = null;
  const line = document.createElement('div');
  line.className = 'snap-drop';
  const rows = (): HTMLElement[] => [...snapStrip.querySelectorAll<HTMLElement>('.snap[data-letter]')];
  const move = (ev: PointerEvent): void => {
    if (!snapDragged && Math.abs(ev.clientY - y0) < 5) return;
    if (!lift) {
      snapDragged = true;
      lift = row.cloneNode(true) as HTMLElement;
      lift.classList.add('lifted');
      lift.removeAttribute('data-letter');
      snapStrip.append(lift);
      row.classList.add('ghost');
    }
    const box = snapStrip.getBoundingClientRect();
    if (ev.clientY < box.top + 24) snapStrip.scrollTop -= 8;
    else if (ev.clientY > box.bottom - 24) snapStrip.scrollTop += 8;
    lift.style.top = `${top0 + ev.clientY - y0 + snapStrip.scrollTop - scroll0}px`;
    const all = rows();
    const from = all.indexOf(row);
    // the place among the rows: how many of them have their middle above the pointer (the dragged one counted)
    const at = all.filter((r) => { const q = r.getBoundingClientRect(); return q.top + q.height / 2 < ev.clientY; }).length;
    to = at > from ? at - 1 : at;
    if (to === from) line.remove();
    else if (at < all.length) all[at].before(line);
    else all[all.length - 1].after(line);
  };
  const up = (): void => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', up);
    line.remove();
    lift?.remove();
    row.classList.remove('ghost');
    if (snapDragged && to >= 0) editor.moveSnapshot(letter, to);
    setTimeout(() => { snapDragged = false; });   // (after the click this release makes)
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
}
/** how many changes the candidate is from the one heard, counted as Show changes counts them */
const snapChanges = (s: Snapshot): number => diffCount(diffPatches(editor.patch, editor.snapshotVersion(s), DEFS));
const snapTitle = (s: Snapshot): string => candidateTitle(s.letter, s.name);
/** the Generate round rendering by ear now (a category, #1033), for the progress line and the row being judged */
let round: SideView['round'] = null;
/** the candidates picked as parents (⌘, Ctrl or Shift-click, D-987), in pick order: a selection, gone after a round and
 *  when another patch opens */
let picks: string[] = [];
/** the set the picks belong to */
let picksOf = '';
const sideActions: SideActions = {
  hear: (letter) => { if (!snapDragged) showStop(letter); },
  pick: (letter) => {
    if (snapDragged) return;
    picks = picks.includes(letter) ? picks.filter((l) => l !== letter) : [...picks, letter];
    renderSnapshots();
    status.textContent = picks.length ? `${generateText(picks)}: Generate makes candidates from ${picks.length > 1 ? 'the picked ones' : letter}` : 'no parent picked: Generate varies the candidate you hear';
  },
  remove: (letter) => removeCandidate(letter),
  putBack: (i) => putBack(i),
  revert: (letter) => revertCandidate(letter),
  savePreset: () => savePreset(),
  savePresetAs: (anchor) => savePresetAs(anchor),
  addToPalette: (anchor) => addCurrentToPalette(anchor),
  more: (s, anchor) => popMenu(snapshotMenu(s, anchor), anchor),
  drag: dragSnapshot,
  step: (dir) => cycleSnapshots(dir),
  generate: () => makeCandidates(),
  play: () => audition.toggle(),
};
function renderSnapshots(): void {
  if (picksOf !== editor.snaps.id) [picks, picksOf] = [[], editor.snaps.id];
  picks = picks.filter((l) => editor.snaps.get(l));
  const { list, current, deleted } = editor.snaps;
  // (the patch as saved, read once per drawing, for the candidates named after their patch, N4; one saved nowhere here, a
  // Community patch, as the set's first candidate opened)
  let saved: SavedPatch[] | null = null, opened: Patch | null = null;
  const openedText = list.find((x) => x.from === 'opened')?.original;
  const differs = (p: Patch): boolean => differsFromSaved(p, saved ??= savedPatches(), Object.hasOwn(PRESETS, p.name) ? PRESETS[p.name]() : null,
    opened ??= openedText ? JSON.parse(openedText) as Patch : null);
  const view: SideView = { list, current, tweaked: (s) => editor.tweaked(s), changes: snapChanges, label: (s) => soundLabel(editor.snapshotVersion(s), differs), picks, deleted, engines: presetEngines(editor.patch).length, saved: presetsSaved(editor.patch), round, count: candidates, playing: listenPlaying() };
  renderList(snapStrip, view, sideActions);
  renderRail(snapSide.rail, view, sideActions);
  renderProgress($('snap-progress'), round);
  $('cand-count').textContent = countText(list.length);
  $('snap-count').textContent = `×${candidates}`;
  $('snap-generate').textContent = generateText(picks);
}
$('snap-generate').onclick = () => makeCandidates();
$('snap-count').onclick = (e) => pickCount(e.currentTarget as HTMLElement);
$('snap-duplicate').onclick = () => duplicate();
$('snap-stop').onclick = () => { if (byEar) byEar.stop = true; };
/** the head's ⋯ menu (#1048): Mutate and its settings, candidates per round, then Duplicate and saving the one heard */
const sideMenu = (anchor: HTMLElement): MenuItem[] => [
  { text: 'Mutate', key: 'Alt+M', run: inPatch(() => void editor.mutate('mutate')) },
  { text: 'Randomize', run: inPatch(() => void editor.mutate('randomize')) },
  { text: 'Lock envelopes', run: inPatch(() => void editor.lockEnvelopes()) },
  { text: `Mutate amount: ±${Math.round(editor.mutateAmount * 100)} % …`, rule: true, run: () => popMenu(MUTATE_AMOUNTS.map((a) => ({ text: `${a === editor.mutateAmount ? '✓ ' : ''}±${Math.round(a * 100)} %`, run: () => setMutateAmount(a) })), anchor) },
  { text: `Mutate pitch: ${editor.mutatePitch ? 'on' : 'off'}`, run: () => setMutatePitch(!editor.mutatePitch) },
  { text: `Candidates per round: ${candidates} …`, run: () => pickCount(anchor) },
  { text: 'Duplicate', key: 'Shift+Alt+B', rule: true, run: () => duplicate() },
  { text: 'Save…', run: () => void saveSnapshot(editor.snaps.shown) },
];
/** a candidate's menu (right-click, double-click, ⋯ on the row heard), under `anchor` */
const snapshotMenu = (s: Snapshot, anchor: HTMLElement): MenuItem[] => {
  const heard = s.letter === editor.snaps.current;
  /** `run` on candidate `s` heard (one not heard is heard first, as Generate from it does) */
  const onHeard = (run: () => void) => (): void => { showStop(s.letter); run(); };
  return [
    { text: heard ? 'Generate from it' : 'Hear it, then Generate from it', key: heard ? 'Alt+N' : undefined, run: () => { picks = []; showStop(s.letter); makeCandidates(); } },
    { text: picks.includes(s.letter) ? 'Unpick as a parent' : 'Pick as a parent', key: '⌘/Shift-click', run: () => sideActions.pick(s.letter) },
    { text: 'Rename…', rule: true, run: () => {
      const to = window.prompt(`Name of candidate ${s.letter} (empty: none)`, s.name ?? '');
      if (to !== null) editor.renameSnapshot(s.letter, to.trim());
    } },
    ...(editor.tweaked(s) ? [{ text: 'Revert to how it was made', run: () => revertCandidate(s.letter) }] : []),
    ...(heard ? [{ text: 'Duplicate', key: 'Shift+Alt+B', run: () => duplicate() }] : []),
    // Add to palette: the default (the FM-1's palette when linked, else the choice); ▸ the choice (#1236): the FM-1's
    // palette, a saved palette or a new one. Both ask for the name
    { text: heard ? 'Add to palette' : 'Hear it, then Add to palette', run: onHeard(() => addCurrentToPalette(anchor)) },
    { text: heard ? 'Add to palette ▸' : 'Hear it, then Add to palette ▸', run: onHeard(() => popMenu(paletteChoiceItems(anchor), anchor.isConnected ? anchor : document.querySelector<HTMLElement>('#snapshot-strip .snap.shown .snap-more') ?? status)) },
    ...(presetEngines(editor.patch).length ? [{ text: heard ? 'Save preset as…' : 'Hear it, then Save preset as…', run: onHeard(() => savePresetAs(anchor)) }] : []),
    { text: 'Save…', run: () => void saveSnapshot(s) },
    { text: 'Delete', key: heard ? 'Alt+X' : undefined, danger: true, run: () => removeCandidate(s.letter) },
  ];
};
/** save candidate `s` to Your patches, under a name the user gives; `why`: the reason a device preset could not hold it
 *  (Save…) */
const saveSnapshotPatch = (s: Snapshot, why = ''): void => {
  const p = editor.snapshotVersion(s);
  const name = window.prompt(`${why ? `A preset can't hold candidate ${s.letter}: ${why}.\n\n` : ''}Save candidate ${s.letter} to Your patches as`, paletteName(p.name, s, Math.max(2, editor.snaps.list.length)))?.trim();
  if (!name) return;
  const { msg, replaced } = keepPatch({ ...p, name });
  status.textContent = `${msg}${why ? ` (a new patch, as ${why})` : ''}`;
  // (a name in use replaces that patch, with Undo, D-1234)
  if (replaced) showUndo(`"${replaced.name}" replaced in Your patches`, () => {
    status.textContent = putBackSaved(replaced) ? `the earlier "${replaced.name}" is back in Your patches` : `"${replaced.name}" could not be put back: the browser refused the storage`;
  });
};
/** the patch the open set's candidates are versions of: the first one opened, as it opened */
const setPatch = (): Patch => {
  const list = editor.snaps.list;
  return JSON.parse((list.find((x) => x.from === 'opened') ?? list[0]).original) as Patch;
};
/**
 * Save… (owner 2026-11-24, D-1426): candidate `s` as Add to palette decides (candidate-save.ts). Values device presets
 * carry: saved as presets, an existing one reused, a new one sent to a linked FM-1 too. The same as its patch: nothing.
 * Anything else: a new patch in Your patches, saying why.
 */
const saveSnapshot = async (s: Snapshot): Promise<void> => {
  const sound = editor.snapshotVersion(s);
  const name = paletteName(sound.name, s, Math.max(2, editor.snaps.list.length));
  const linked = device.connected && device.hasPresets;
  const onFm1 = linked ? await fm1Presets(sound, device).catch(() => []) : [];
  const since = Date.now();
  const r = saveCandidate(sound, setPatch(), name, (p) => encodePatch(p, true), onFm1, device.presetsOverFactory);
  if (r.kind === 'patch') return saveSnapshotPatch(s, r.why);
  if (r.kind === 'same' || !r.made.length) {
    status.textContent = r.line;
    return void showToast(r.line);
  }
  // (the presets it made reach a linked FM-1 too, with Undo, D-1231)
  const sync = await syncSaved(r.made, device, since);
  status.textContent = `${r.line}. ${sync.line}`;
  showUndo(status.textContent, () => void sync.undo().then((t) => { status.textContent = t; libraryPanes.presets?.refresh(); }));
  libraryPanes.presets?.refresh();
};
/** delete candidate `letter` (✕, its menu, Alt+X on the one heard): into Recently deleted, with Undo in a toast. The one
 *  heard hands over to the next */
const removeCandidate = (letter: string): void => {
  const heard = letter === editor.snaps.current;
  const d = editor.deleteSnapshot(letter);
  if (!d) return void (status.textContent = 'the last candidate stays: one is always the current patch');
  if (heard) switched();
  const title = snapTitle(d.s);
  status.textContent = `candidate ${title} deleted${heard ? `, you hear ${snapTitle(editor.snaps.shown)}` : ''} (Undo, or Recently deleted under the list, puts it back)`;
  showUndo(`Candidate ${title} deleted`, () => {
    const i = editor.snaps.deleted.findIndex((x) => x.s === d.s);
    if (i >= 0) putBack(i);
  });
};
/** Recently deleted's `i`th back in its place */
const putBack = (i: number): void => {
  const s = editor.putBack(i);
  status.textContent = s ? `candidate ${snapTitle(s)} is back` : `${CANDIDATE_LIMIT} candidates is the most for one patch: delete one first`;
};
/** revert (D-1425): candidate `letter` heard, then back to how it was made (one undo step of it) */
const revertCandidate = (letter: string): void => {
  showStop(letter);
  if (editor.revert()) status.textContent = `${snapTitle(editor.snaps.shown)} is back to how it was made (Ctrl/Cmd+Z undoes it)`;
};
/** Save preset (owner 2026-11-30, D-1232): each engine of the candidate heard edited since its preset is saved over it,
 *  or, on a Mutate result, asked a name (D-1508; Editor.savePresets); none edited: "Saved", nothing to do */
const savePreset = (): void => {
  const engines = presetEngines(editor.patch);
  if (!engines.length) return void (status.textContent = 'Save preset: this patch has no engine with presets');
  if (!editor.savePresets(engines.map((a) => a.id))) status.textContent = 'Saved: each engine plays its preset as stored';
};
/** Save preset as… (its ▾, the candidate's menu): one engine's Save dialog at once, with more a list under `anchor` */
const savePresetAs = (anchor: HTMLElement): void => {
  const engines = presetEngines(editor.patch);
  if (engines.length === 1) return editor.savePresetAs(engines[0].id);
  if (!engines.length) return void (status.textContent = 'Save preset: this patch has no engine with presets');
  popMenu(engines.map((a) => ({ text: `Save ${a.label} as…`, run: () => editor.savePresetAs(a.id) })), anchor);
};
/** a change to the presets that reached a linked FM-1 (a save, preset-sync.ts presetsSaved; an Update, updateOlder), its
 *  line in the status line with Undo */
async function showPresetChange(change: Promise<PresetChange>): Promise<void> {
  const r = await change;
  status.textContent = r.line;
  showUndo(r.line, () => void r.undo().then((t) => {
    status.textContent = t;
    editor.rebuild();
    renderSnapshots();
    libraryPanes.presets?.refresh();
  }));
  renderSnapshots();
  libraryPanes.presets?.refresh();
}
/** Duplicate (Shift+Alt+B): a copy of the candidate heard, under it, heard; what is done next goes to the copy */
const duplicate = (): void => {
  const from = editor.snaps.current;
  const s = editor.duplicate();
  if (s) status.textContent = `${s.letter} is a copy of ${from}: what you do now goes to ${s.letter}, and ${from} stays as it is`;
};
/** after a switch: the test phrase from the top, the tutorial, the status line, the save */
const switched = (): void => {
  audition.restart();   // (a test phrase starts again: each candidate hears the same notes from the top, #945)
  tutorial.flipped();
  const s = editor.snaps.shown;
  status.textContent = `candidate ${snapTitle(s)}, ${originText(s)}${editor.tweaked(s) ? ', tweaked' : ''}: the current patch`;
  queueSave(editor.patch);
};
const showStop = (letter: string): void => { if (editor.showSnapshot(letter)) switched(); };
/** the next candidate (`step` -1: the one before) */
const cycleSnapshots = (step: 1 | -1 = 1): void => {
  if (editor.cycleSnapshots(step)) switched();
  else status.textContent = 'this is the only candidate: Generate (Alt+N) or Duplicate (Shift+Alt+B) makes more, then Alt+J goes through them';
};
const snapshotKeyRun: Record<SnapshotKey, () => void> = { next: () => cycleSnapshots(1), previous: () => cycleSnapshots(-1), duplicate, remove: () => removeCandidate(editor.snaps.current) };
// ---- Generate (Alt+N) mutates the candidate heard, or breeds the picked ones, into new candidates; Alt+J / Alt+K go
// through them, Alt+X deletes one at once
/** the round of Generate rendering now (a category, #1033): set `stop` to end it early */
let byEar: { stop: boolean } | null = null;
const makeCandidates = (): void => {
  if (byEar) return void (byEar.stop = true);   // (Generate again while a round renders: stop it there)
  const chosen = picks.filter((l) => editor.snaps.get(l));
  const n = Math.min(candidates, editor.snaps.room());
  const from = chosen.length >= 2 ? chosen.join(' × ') : chosen[0] ?? editor.snaps.current;
  const how = chosen.length >= 2 ? `bred, then mutated by up to ±${Math.round(editor.mutateAmount * 50)} %` : `each mutated by up to ±${Math.round(editor.mutateAmount * 100)} %`;
  const tail = `${editor.mutatePitch ? '' : ', pitch held'}${n < candidates ? ` (${CANDIDATE_LIMIT} is the most for one patch)` : ''}: Alt+J listens on, Alt+K back, Alt+X deletes`;
  const category = editor.mutateCategory;
  if (category !== 'any' && n > 0) return void makeByEar(category, chosen, n, from, how, tail);
  const made = editor.makeCandidates(candidates, chosen);
  if (!made.length) return;
  picks = [];
  switched();
  status.textContent = `${made.length} candidates from ${from}, ${made[0].letter}–${made.at(-1)!.letter}, ${how}${tail}`;
};
/**
 * Generate aimed at a category (#1033, mutate-render.ts): up to four times as many are made and each is rendered with the
 * probe in this browser (one note held 1 s, never the test phrase, D-996), measured and dropped; those that fit join the
 * list as they pass, the nearest fill the round. The render keeps no sound: only a few numbers per candidate, for this
 * round. The progress line and a row being judged show it while it runs.
 */
async function makeByEar(category: Exclude<Category, 'any'>, chosen: readonly string[], n: number, from: string, how: string, tail: string): Promise<void> {
  const r0 = editor.candidateRound(chosen), probe = probePhrase(r0.parent), me = { stop: false };
  const set = editor.snaps.id;
  const made: Snapshot[] = [];
  byEar = me;
  round = { found: 0, of: n, rendered: 0, most: n * OVERSAMPLE };
  renderSnapshots();
  const by = `the probe (${NOTE_NAMES[probe.notes[0].note]} held ${PROBE_HOLD} s)`;
  status.textContent = `Generate aimed at ${category}: rendering each with ${by}…`;
  try {
    const r = await filterRound({
      n, profile: PROFILES[category], parent: r0.parent, next: r0.next, sr: WAV_RATE,
      render: (p) => audition.renderWith(p, probe, PROBE_RENDER),
      keep: (p, fit) => {
        made.push(editor.takeCandidate(p, r0.from, { kind: category, fits: fit <= PASS }));
        if (round) round.found = made.length;
      },
      progress: (k, of, passed) => {
        round = { found: passed, of: n, rendered: k, most: of };
        renderSnapshots();
        status.textContent = `Generate aimed at ${category}: ${k} of up to ${of} rendered with ${by}, ${passed} of ${n} sound like ${category === 'keys' ? 'keys' : `a ${category}`} so far (Alt+N or Stop stops)`;
      },
      // (another patch opened under the round: its candidates would not be of it)
      cancelled: () => me.stop || editor.snaps.id !== set,
    });
    round = null;
    if (editor.snaps.id !== set) return void (status.textContent = `Generate aimed at ${category}: stopped, another patch is open`);
    if (!made.length) return void (status.textContent = r.rendered ? `Generate aimed at ${category}: stopped before any candidate` : `Generate: nothing to move there (${NOTHING_TO_MOVE})`);
    editor.endCandidates(made);
    picks = [];
    switched();
    const fit = `${r.passed} of ${r.rendered} rendered sound like ${category === 'keys' ? 'keys' : `a ${category}`}${r.filled ? `, ${r.filled} kind of do (the nearest)` : ''}`;
    status.textContent = `${made.length} candidates from ${from}, ${made[0].letter}–${made.at(-1)!.letter}, ${how}, aimed at ${category} (${fit})${tail}`;
  } catch (e) {
    round = null;
    status.textContent = `Generate aimed at ${category}: a render failed (${(e as Error).message})`;
    if (made.length && editor.snaps.id === set) editor.endCandidates(made);
  } finally {
    byEar = null;
    round = null;
    renderSnapshots();
  }
}
// the candidates come back with the remembered patch (D-972): its set, by the id kept beside it. Before 1.26.4 this
// browser kept them in localStorage (LEGACY_STORE), tied to the remembered patch's text: they become its set, once
{
  const opened = editor.snaps.id;
  void candidateStore.ready.then(() => {
    let id: string | null = null, legacy: string | null = null;
    try { [id, legacy] = [localStorage.getItem(SET_STORE), localStorage.getItem(LEGACY_STORE)]; } catch { /* storage blocked */ }
    let set = id ? candidateStore.get(id) : undefined;
    if (legacy !== null) {
      const was = legacySet(legacy, savedText, (p) => validatePatch(p, DEFS));
      if (was && !set) {
        candidateStore.save(was);
        set = was;
      }
      try { localStorage.removeItem(LEGACY_STORE); } catch { /* storage blocked */ }
    }
    // (only while the page still shows the remembered patch as it opened: a link or another open came first otherwise)
    if (set && firstPatch === editor.patch && editor.snaps.id === opened) {
      editor.takeSet(set);
      keepSet(editor.exportSet(), true);
    }
  });
}
renderSnapshots();
outScope.update(true);

// ---- Commands (Ctrl/Cmd+K): modules, assemblies, patches, actions
const cmdDialog = $<HTMLDialogElement>('commands');
const cmdInput = $<HTMLInputElement>('commands-input');
const cmdList = $('commands-list');
const cmdPlaceholder = cmdInput.placeholder;
const inPatch = (run: () => void): (() => void) => () => { toPatch(); run(); };
const keepBlueprint = (): void => {
  if (!quick.hasChain) return void (status.textContent = 'Build a chain in Quick patch (Tab) first, then keep it as a blueprint');
  const name = window.prompt('Name of the blueprint', 'my-chain')?.trim();
  if (name) quick.keepAs(name);
};
/** an added effect shows on the canvas, from whichever view it was added (Library › Effects, Add effect from any view) */
const toCanvas = (): void => {
  closeSidebar();
  if (currentView !== 'patch') setView('patch');
};
/** an effect into a drawer (made first when there is none), as one undo step */
const addEffectToDrawer = (s: EffectSource, to: number | 'output', name: string, at?: number): void => {
  toCanvas();
  if (editor.transact(() => addToDrawer(editor.patch, s, to, at))) status.textContent = `${name} is in ${drawerName(editor.patch, to)}`;
};
/** what Library › Effects and the sidebar's Add effect do: the canvas first, a drawer second */
const effectActions: EffectActions = {
  patch: () => editor.patch,
  canvas(s) {
    toCanvas();
    if ('type' in s) editor.add(s.type);
    else editor.insert(s.def);
  },
  drawer: (s, to, name) => addEffectToDrawer(s, to, name),
  drag: {
    start: toCanvas,
    over: (x, y) => editor.dragEffectOver(x, y),
    end: () => editor.dragEffectOver(null),
    drop: (s, x, y) => editor.dropEffect(s, x, y),
  },
  error(msg) { status.textContent = msg; },
};
/** the instrument ⇧⏎ puts an effect into, in the + list and Add effect: the selected one, the owner of the selected drawer
 *  or effect, the focused one, an armed one, else the only one (D-1412) */
const instrumentNow = () => currentInstrument(editor.patch, { assemblies: editor.selectedAsm, focus: editor.focus?.device, armed: editor.armedSet });
const effectsDialog = buildEffectsDialog($<HTMLDialogElement>('effects-dialog'), { ...effectActions, current: instrumentNow });
/** the + list opened by a drawer's + slot: effects only, ⏎ puts one into that drawer at that place (null: the whole list) */
let cmdScope: { drawer: number; at: number } | null = null;
/** the effect rows of the + list scoped to a drawer: the Library's effects (the user's own marked Use as an effect among
 *  them), then the canvas's top-level assemblies that can be one (put in as a drag puts them, editor.ts fxOffer) */
const drawerCommands = (scope: { drawer: number; at: number }): Command[] => {
  const p = editor.patch;
  const drawer = assembliesOf(p).find((a) => a.id === scope.drawer);
  if (!drawer) return [];
  const to = ownerTarget(p, drawer), into = drawerName(p, to);
  const canvas = assembliesOf(p).flatMap((a): Command[] => {
    if (a.drawer || to === a.id || parentOf(p, a.id) || drawerOf(p, a.id)) return [];
    const modes = effectModes(p, a);
    if (typeof modes === 'string') return [];
    const how = a.fxMode ?? (modes.length === 1 ? modes[0] : null);
    return [{
      kind: 'effect', tags: ['effect', 'canvas'], label: a.label || a.name, detail: `on the canvas · ${how ? modeOf(how).tag : modes.map((m) => modeOf(m).tag).join(' or ')} · ⏎ into ${into}`,
      keywords: a.name, run: () => { toCanvas(); editor.addToDrawerFromCanvas(a.id, scope.drawer, scope.at); },
    }];
  });
  return [...effectCatalog().map((e): Command => ({
    kind: 'effect', tags: ['effect'], label: e.name, detail: `${modeOf(e.mode).tag} · ⏎ into ${into}`, keywords: e.blurb,
    run: () => addEffectToDrawer(e.source, to, e.name, scope.at),
  })), ...canvas];
};
const commands = (): Command[] => {
  if (cmdScope) return drawerCommands(cmdScope);
  // an effect goes on the canvas with ⏎ (as any card), into the current instrument's FX drawer with ⇧⏎, into the Output FX with ⌥⏎
  const current = instrumentNow();
  const output = editor.patch.modules.some((m) => m.type === 'output');
  const catalog = effectCatalog();
  const effect = (s: EffectSource, c: Command): Command => {
    const e = entryOf(s, catalog);
    if (!e) return c;
    return {
      ...c, tags: [...(c.tags ?? []), 'effect'], detail: `${modeOf(e.mode).tag} effect · ⏎ on the canvas${c.detail ? ` · ${c.detail}` : ''}`,
      also: [
        ...(current ? [{ key: 'shift' as const, label: `or into ${drawerName(editor.patch, current.id)}`, run: () => addEffectToDrawer(s, current.id, e.name) }] : []),
        ...(output ? [{ key: 'alt' as const, label: 'or into the Output FX', run: () => addEffectToDrawer(s, 'output', e.name) }] : []),
      ],
    };
  };
  const assembly = (d: AssemblyDef, shelf: string): Command => effect({ def: d }, {
    kind: 'assembly', tags: ['assembly', ...(defIsEngine(d) ? ['engine'] : []), shelf], label: d.name, detail: d.blurb ? `${d.blurb} · ${shelf}` : shelf, keywords: `insert ${d.blurb ?? ''} ${summary(d)}`,
    run: () => editor.insert(d),
  });
  // MIDI learn (#1067): the row last pressed, or the one selected while choosing or arranging a card
  const learnRow = editor.learnTarget();
  const learned = learnRow && bindingOfRow(editor.patch, learnRow);
  return [
    { kind: 'command', label: 'Save patch', keywords: 'keep store your patches preset', run: () => void saveCurrent() },
    { kind: 'command', label: 'Save patch as .json', keywords: 'export download file', run: savePatch },
    { kind: 'command', label: 'Load patch from .json', keywords: 'import open file', run: () => $('load-file').click() },
    { kind: 'command', label: 'Export presets as .json', detail: 'your presets library', keywords: 'download file backup library device', run: () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(exportPresets(), null, 1)], { type: 'application/json' }));
      a.download = 'matryoshka-presets.json';
      a.click();
      URL.revokeObjectURL(a.href);
    } },
    { kind: 'command', label: 'Import presets from .json', keywords: 'load file library device', run: () => $('load-file').click() },
    { kind: 'command', label: 'Save browser backup', detail: 'everything this browser keeps here, as .json', keywords: 'export download file backup patches bank library settings move', run: saveBrowserBackup },
    { kind: 'command', label: 'Import browser backup', detail: 'a backup .json', keywords: 'restore migrate moved glvno github pages patches bank library', run: () => $('load-file').click() },
    ...(device.connected && savedSlots().length ? [{ kind: 'command' as const, label: 'Restore FM-1 bank backup', detail: 'the slots the Flash tab backed up, into the FM-1', keywords: 'restore bank backup slots downgrade older firmware', run: async () => showToast(await restoreBankBackup(device)) }] : []),
    ...(onPagesDev() ? [{ kind: 'command' as const, label: 'Move to matryoshka.lol', detail: 'your patches, bank, library and settings', keywords: 'migrate moved address domain pages.dev bring', run: () => move.open() }] : []),
    { kind: 'command', label: 'Share patch\u2026', keywords: 'link copy url clipboard reddit post card notes', run: () => shareSheet.open() },
    { kind: 'command', label: 'Save patch card (PNG)', keywords: 'image picture share post export download', run: () => void saveCard() },
    { kind: 'command', label: 'Tutorial', keywords: 'learn help starter tour chapters course', run: () => { toPatch(); tutorial.open(); } },
    { kind: 'command', label: 'New patch', keywords: 'engine start empty', run: () => startNew() },
    { kind: 'command', label: 'Quick patch', detail: 'Tab · type modules and ports, pick from a ring', keywords: 'build chain ring type ports cables connect patch fast keyboard radial wheel traverse follow cable', run: inPatch(() => quick.show()) },
    { kind: 'command', label: 'Copy the card under the pointer', detail: 'C · and open its ring', keywords: 'duplicate pipette clone hovered quick patch', run: inPatch(() => { if (!quick.copyHovered()) status.textContent = 'C copies the card under the pointer: point at a card on the canvas'; }) },
    { kind: 'command', label: 'Keep the last chain as a blueprint\u2026', detail: 'Quick patch: bp save <name>', keywords: 'blueprint save stamp chain quick patch', run: keepBlueprint },
    ...loadBlueprints().map((b) => ({ kind: 'blueprint', label: b.name, detail: b.chain, keywords: 'stamp blueprint chain quick patch', run: inPatch(() => quick.stamp(b.name)) })),
    { kind: 'command', label: 'Undo', detail: 'Ctrl/Cmd+Z', run: inPatch(() => editor.undo()) },
    { kind: 'command', label: 'Redo', detail: 'Shift+Ctrl/Cmd+Z', run: inPatch(() => editor.redo()) },
    { kind: 'command', label: 'Make assembly from the selection', detail: 'Ctrl/Cmd+G', run: inPatch(() => editor.makeAssembly()) },
    { kind: 'command', label: 'Browse assembly library', run: () => browser.open() },
    { kind: 'command', label: 'Select all', detail: 'Ctrl/Cmd+A', keywords: 'everything modules assemblies', run: inPatch(() => editor.selectAll()) },
    { kind: 'command', label: 'Duplicate selection', detail: 'Ctrl/Cmd+D', run: inPatch(() => editor.duplicateSelected()) },
    { kind: 'command', label: 'Add comment', detail: 'right-click the canvas', keywords: 'note text label annotate max box', run: inPatch(() => editor.addComment()) },
    { kind: 'command', label: 'Copy selection', detail: 'Ctrl/Cmd+C', keywords: 'clipboard', run: inPatch(() => copySelection()) },
    { kind: 'command', label: 'Cut selection', detail: 'Ctrl/Cmd+X', keywords: 'clipboard', run: inPatch(() => copySelection() && editor.removeSelected()) },
    { kind: 'command', label: 'Paste', detail: 'Ctrl/Cmd+V', keywords: 'clipboard', run: inPatch(() => void pasteFromCommands()) },
    { kind: 'command', label: 'Delete selection', detail: 'Delete', run: inPatch(() => editor.removeSelected()) },
    { kind: 'command', label: 'Bypass selection', detail: 'B', run: inPatch(() => editor.bypassSelected()) },
    { kind: 'command', label: 'Show changes since last load / upload', keywords: 'diff', run: inPatch(showDiff) },
    { kind: 'command', label: 'Duplicate this candidate', detail: 'Shift+Alt+B · a copy of the one you hear, to go on from', keywords: 'copy take snapshot candidate compare ab a/b set version keep nominate sound design', run: inPatch(duplicate) },
    { kind: 'command', label: generateText(picks), detail: `Alt+N · ${candidates} candidates`, keywords: 'generate make candidates breed parents mutate variations snapshots audition sound design', run: inPatch(makeCandidates) },
    ...CANDIDATE_COUNTS.map((c) => ({ kind: 'command' as const, label: `Candidates per round: ${c}`, detail: c === candidates ? 'now' : undefined, keywords: 'generate rank cut make how many', run: () => setCandidates(c) })),
    { kind: 'command', label: 'Delete this candidate', detail: 'Alt+X · Undo or Recently deleted puts it back', keywords: 'remove drop cut loser snapshot', run: inPatch(() => removeCandidate(editor.snaps.current)) },
    ...(editor.tweaked(editor.snaps.shown) ? [{ kind: 'command' as const, label: 'Revert this candidate', detail: 'back to how it was made', keywords: 'original as made undo reset tweaked candidate', run: inPatch(() => revertCandidate(editor.snaps.current)) }] : []),
    ...editor.snaps.deleted.map((d, i) => ({ kind: 'command' as const, label: `Put back candidate ${snapTitle(d.s)}`, keywords: 'recently deleted restore undo candidate', run: inPatch(() => putBack(i)) })),
    { kind: 'command', label: 'Next candidate', detail: 'Alt+B · Alt+J', keywords: 'compare ab a/b switch flip cycle current patch snapshot', run: inPatch(() => cycleSnapshots(1)) },
    { kind: 'command', label: 'Previous candidate', detail: 'Alt+K', keywords: 'compare ab a/b switch flip cycle back current patch snapshot', run: inPatch(() => cycleSnapshots(-1)) },
    ...editor.snaps.list.filter((s) => s.letter !== editor.snaps.current).map((s) => ({ kind: 'command' as const, label: `Hear candidate ${snapTitle(s)}`, keywords: 'compare ab a/b switch show snapshot current patch', run: inPatch(() => showStop(s.letter)) })),
    { kind: 'command', label: snapSide.folded ? 'Open the Sound design sidebar' : 'Fold the Sound design sidebar', keywords: 'candidates rail snapshots side panel output scope', run: () => snapSide.setFolded(!snapSide.folded) },
    // Save preset (D-1232): over each edited engine's preset; Save as…, one item per engine
    ...(presetEngines(editor.patch).length ? [{ kind: 'command' as const, label: 'Save preset', detail: presetsSaved(editor.patch) ? 'Saved: nothing changed' : 'over the presets the candidate you hear was loaded from', keywords: 'preset store save engine sound candidate overwrite', run: inPatch(() => savePreset()) }] : []),
    ...presetEngines(editor.patch).map((a) => ({ kind: 'command' as const, label: `Save preset of ${a.label} as…`, detail: 'the candidate you hear', keywords: 'preset store save engine sound candidate new', run: inPatch(() => editor.savePresetAs(a.id)) })),
    // Mutate and Randomize (#944): the selected cards' parameters, one undo step
    { kind: 'command', label: 'Mutate selection', detail: `Alt+M · ±${Math.round(editor.mutateAmount * 100)} %${editor.mutateCategory === 'any' ? '' : ` · ${editor.mutateCategory}`}`, keywords: 'vary variation nudge random sound design', run: inPatch(() => void editor.mutate('mutate')) },
    { kind: 'command', label: 'Randomize selection', keywords: 'random dice new sound design', run: inPatch(() => void editor.mutate('randomize')) },
    ...MUTATE_AMOUNTS.map((a) => ({ kind: 'command' as const, label: `Mutate amount: ±${Math.round(a * 100)} %`, detail: a === editor.mutateAmount ? 'now' : undefined, keywords: 'mutate how far', run: () => setMutateAmount(a) })),
    ...CATEGORIES.map((c) => ({ kind: 'command' as const, label: `Mutate category: ${CATEGORY_TEXT[c][0]}`, detail: `${c === editor.mutateCategory ? 'now · ' : ''}${CATEGORY_TEXT[c][1]}`, keywords: 'mutate randomize generate candidates aim target sound type kind', run: () => setMutateCategory(c) })),
    { kind: 'command', label: 'Next Mutate category', detail: `Shift+Alt+M · now ${CATEGORY_TEXT[editor.mutateCategory][0]}`, keywords: 'mutate randomize candidates aim target sound type kind cycle', run: () => nextCategory() },
    { kind: 'command', label: editor.mutatePitch ? 'Mutate pitch: off' : 'Mutate pitch: on', detail: editor.mutatePitch ? 'now on: octaves, fifths, fourths' : 'now off: pitch held', keywords: 'mutate randomize candidates tune tuning transpose coarse fine ratio hold', run: () => setMutatePitch(!editor.mutatePitch) },
    { kind: 'command', label: 'Lock selection for Mutate', keywords: 'keep protect hold mutate randomize', run: inPatch(() => editor.lockCards(true)) },
    { kind: 'command', label: 'Unlock selection for Mutate', keywords: 'mutate randomize', run: inPatch(() => editor.lockCards(false)) },
    { kind: 'command', label: 'Lock envelopes', detail: 'the selected cards, or all', keywords: 'mutate randomize candidates freeze keep hold envelope attack decay sustain release adsr', run: inPatch(() => void editor.lockEnvelopes()) },
    { kind: 'command', label: audition.playing ? 'Stop the test phrase' : 'Play the test phrase', detail: 'Q', keywords: 'audition listen phrase held note chord sweep drums', run: () => audition.toggle() },
    ...PHRASES.map((p) => ({ kind: 'command', label: `Test phrase: ${p.label}`, detail: p.detail, keywords: 'audition listen play', run: () => { audition.choose({ kind: p.kind }); void audition.play(); } })),
    { kind: 'command', label: audition.choice.loop ? 'Test phrase: loop off' : 'Test phrase: loop on', keywords: 'audition repeat again once', run: () => audition.choose({ loop: !audition.choice.loop }) },
    { kind: 'command', label: 'Use my last take as the test phrase', detail: 'My take', keywords: 'audition phrase played recorded notes performance', run: () => audition.useTake() },
    { kind: 'command', label: 'Export the test phrase to WAV', detail: '44.1 kHz stereo', keywords: 'render audio file save download sound bounce', run: () => void audition.exportPhrase() },
    { kind: 'command', label: audition.recording ? 'Stop recording and save the WAV' : 'Record the Output to WAV', keywords: 'audio file save download capture performance sound', run: () => void audition.toggleRecord() },
    { kind: 'command', label: 'Start audio', keywords: 'sound browser', run: () => void startAudio() },
    { kind: 'command', label: 'Panic: stop all notes', keywords: 'silence stuck', run: panic },
    { kind: 'command', label: host.engine === 'fm1' ? 'Switch to the browser engine' : 'Switch to the FM-1 engine', detail: 'Alt+E', keywords: 'fixed point firmware webassembly wasm compare hear sound device', run: () => void switchEngine() },
    ...(editor.listenLabel ? [{ kind: 'command' as const, label: 'Stop listening: back to the Output', detail: 'Esc', keywords: `solo monitor hear signal ${editor.listenLabel}`, run: () => void editor.stopListening() }] : []),
    { kind: 'command', label: 'Listen to the selected card on its own', detail: 'Alt-click a jack or cable', keywords: 'solo monitor hear signal headphones cable output', run: inPatch(() => { if (!editor.listenSelected()) status.textContent = 'Select one card with an audio output, or Alt-click (Option-click) an audio output or a cable, to hear it on its own'; }) },
    { kind: 'command', label: 'Reset the integrated loudness', detail: 'the Output card', keywords: 'lufs level meter loudness rule target', run: () => loudness.reset() },
    { kind: 'command', label: 'Output scope', detail: outScope.open ? 'shown: fold it' : 'open it', keywords: 'oscilloscope waveform spectrum fft spectrogram gram analyser analyzer meter output hear candidate sound design', run: inPatch(() => { snapSide.setFolded(false); outScope.toggle(); }) },
    { kind: 'command', label: 'FM-1 & MIDI settings', keywords: 'connect send store sync hardware keyboard release', run: () => $<HTMLDialogElement>('device-bar').showModal() },
    { kind: 'command', label: 'MIDI learn…', detail: learnRow ? editor.rowName(learnRow) : 'click the row first', keywords: 'controller cc pitch bend note pad knob fader axis assign map bind', run: inPatch(() => {
      if (learnRow) editor.startLearn(learnRow);
      else status.textContent = 'MIDI learn: click the row it should move, then MIDI learn… again (or use the row’s ⋮ menu)';
    }) },
    ...(learned ? [{ kind: 'command' as const, label: 'Unlearn MIDI', detail: `${sourceName(learned.src)} → ${editor.rowName(learned)}`, keywords: 'midi learn forget remove controller cc pitch bend note', run: inPatch(() => editor.unlearn(learned)) }] : []),
    ...(editor.learn.waitingRow ? [{ kind: 'command' as const, label: 'Cancel MIDI learn', detail: 'Esc', keywords: 'stop', run: () => void editor.learn.cancel() }] : []),
    { kind: 'command', label: 'Install firmware', keywords: 'flash update hardware matryoshka return stock official v15', run: () => openInstall() },
    { kind: 'command', label: 'About Matryoshka', keywords: 'credits support ko-fi donate ai usage transparency', run: () => void about.open() },
    { kind: 'command', label: 'Keyboard shortcuts', keywords: 'help', detail: '?', run: () => help.showModal() },
    { kind: 'command', label: currentTheme() === 'dark' ? 'Theme: light' : 'Theme: dark', keywords: 'theme dark light mode colours colors night day appearance', run: () => toggleTheme() },
    ...(themeChoice() ? [{ kind: 'command' as const, label: 'Theme: follow the system', keywords: 'theme dark light mode auto os appearance', run: () => setTheme(null) }] : []),
    { kind: 'command', label: 'Browse community patches', keywords: 'community shared players reddit add library others', run: () => setLibrarySection('community') },
    { kind: 'command', label: 'Open the demo patch', keywords: 'demo example song listen play showcase', run: () => openDemo() },
    { kind: 'command', label: 'Collapse / expand the sidebar', keywords: 'hide show side panel rail more room', detail: 'Ctrl/Cmd+B', run: () => toggleSidebarCollapsed() },
    { kind: 'command', label: 'Expand all assemblies', keywords: 'open frames nested show inside', run: inPatch(() => editor.setAllOpen(true)) },
    { kind: 'command', label: 'Collapse all assemblies', keywords: 'close frames nested cards fold', run: inPatch(() => editor.setAllOpen(false)) },
    { kind: 'command', label: 'Tidy up the canvas', detail: 'Alt+T', keywords: 'clean up arrange align layout grid', run: inPatch(() => editor.tidyUp()) },
    { kind: 'command', label: 'Cable slack: none', keywords: 'slack sag tight straight', run: inPatch(() => setSlack(0)) },
    { kind: 'command', label: 'Cable slack: half', keywords: 'slack sag droop hang loose', run: inPatch(() => setSlack(0.5)) },
    { kind: 'command', label: 'Cable slack: full', keywords: 'slack sag droop hang heavy', run: inPatch(() => setSlack(1)) },
    ...(editor.patch.slackFrom ? [{ kind: 'command' as const, label: 'Cable slack: unplug its input', keywords: 'slack sway modulate', run: inPatch(() => editor.setSideSource('slackFrom', null)) }] : []),
    ...(editor.patch.zoomFrom ? [{ kind: 'command' as const, label: 'Zoom: unplug its input', keywords: 'zoom modulate', run: inPatch(() => editor.setSideSource('zoomFrom', null)) }] : []),
    { kind: 'command', label: 'Fit patch to screen', detail: 'Shift+1 · Alt+Z', keywords: 'zoom view', run: inPatch(() => editor.zoomToFit()) },
    { kind: 'command', label: 'Zoom to the selection', detail: 'Shift+2', keywords: 'zoom view fit selected focus', run: inPatch(() => runNav('fit-selection')) },
    { kind: 'command', label: 'Zoom in', detail: 'Ctrl/Cmd+=', keywords: 'zoom bigger magnify', run: inPatch(() => editor.zoomStep(1)) },
    { kind: 'command', label: 'Zoom out', detail: 'Ctrl/Cmd+−', keywords: 'zoom smaller', run: inPatch(() => editor.zoomStep(-1)) },
    ...WHEEL_SETTINGS.filter((m) => m !== editor.wheelMode).map((m) => ({ kind: 'command' as const, label: `Scroll wheel: ${m}`, keywords: 'mouse trackpad wheel zoom pan scroll setting', run: () => setWheelMode(m) })),
    { kind: 'command', label: 'Store to an FM-1 slot\u2026', keywords: 'bank flash save device', run: () => void storeToSlot() },
    { kind: 'command', label: 'Add to palette', detail: 'the FM-1’s palette: the first empty position', keywords: 'palette collect project black key home switch fm-1 chip', run: () => addCurrentToPalette() },
    ...paletteStore.all().map((p) => ({ kind: 'command' as const, label: `Add to palette: ${p.name}`, detail: 'a saved palette: the first empty position', keywords: 'palette collect saved library', run: () => void addHeardToSaved(p.id) })),
    { kind: 'command', label: 'Add to palette: new palette', detail: 'a new saved palette in Library › Palettes', keywords: 'palette collect saved library create', run: () => void addHeardToSaved(null) },
    ...paletteStore.all().map((p) => ({ kind: 'command' as const, label: `Send ${p.name} to the FM-1`, detail: 'replaces the FM-1’s whole palette', keywords: 'palette saved upload device', run: () => void sendSavedPalette(p) })),
    { kind: 'command', label: 'Save the FM-1’s palette as a palette', detail: 'a new saved palette in Library › Palettes', keywords: 'palette saved capture keep device', run: () => void saveFm1Palette() },
    { kind: 'command', label: 'Update the FM-1’s palette', detail: 'entries onto today’s versions; stored patches become presets where they now fit', keywords: 'palette update older version consolidate fold widen duplicate extra slot preset free tidy', run: () => void updateFm1Palette() },
    { kind: 'command', label: 'Import a palette from .json', keywords: 'palette saved load file', run: () => $('load-file').click() },
    { kind: 'command', label: 'Reset canvas scale', detail: 'Ctrl/Cmd+0', keywords: 'zoom 100%', run: inPatch(() => editor.zoomAround(1)) },
    // the patch's modules with their own names (#518): picking one selects it
    ...editor.patch.modules.filter((m) => m.name && m.type !== 'steps' && DEFS[m.type]).map((m) => ({ kind: 'module in patch', tags: ['module'], label: m.name!, detail: moduleName(m.type, DEFS[m.type].label), keywords: 'select find named', run: inPatch(() => editor.reveal(m.id)) })),
    // the same lists as + Add module, the assembly browser and the Open picker (catalog.ts)
    ...addableModules(DEFS).map((m) => effect({ type: m.type }, { kind: 'add module', tags: ['module'], label: m.name, keywords: moduleKeywords(m.type, m.def.label), run: () => editor.add(m.type) })),
    // a module type the Library offers as an effect under another name (the Waveshaper as Drive, #1513) has a row of that
    // name too, so typing "drive" finds it beside Overdrive
    ...renamedModuleEffects(catalog).map(({ entry, type, module }) => effect(entry.source, {
      kind: 'add module', tags: ['module'], label: entry.name, detail: module, keywords: `${entry.blurb} ${moduleKeywords(type, DEFS[type].label)}`, run: () => editor.add(type),
    })),
    // a splitter is a question, not a module (#1004): last in the module list, the answer shows in the list, and it opens
    // the help card at it
    { kind: 'how to', tags: ['module'], label: 'Splitter / mult: cable an output again', detail: 'an output feeds any number of inputs; in an assembly, card · N › merge… makes one jack feed several', keywords: 'split splitter mult multiple multiply fan out fanout y cable copy duplicate one to many distribute stackable buffered', run: () => { help.showModal(); $('help-mult').scrollIntoView({ block: 'center' }); } },
    ...assemblyShelves().filter((a, i, all) => all.findIndex((b) => b.def === a.def) === i).map((a) => assembly(a.def, a.shelf)), // the drum kit once
    ...openableGroups(device.bufferAllocation, device.budgetStore).flatMap((g) => g.items.map((o) => ({ kind: 'load patch', label: o.author ? `${o.name} · ${o.author}` : o.name, detail: g.label, run: () => loadNamed(o.load(), { from: o.from }) }))),
  ];
};
/**
 * Open a patch in the editor (every load of the user's goes through here). `from`: the Your patches name it came from;
 * `once`: it cannot be opened again as it is (a share link, an Undo's patch); `stay`: keep the current tab; `quiet`: no
 * Undo (the tutorial, the lesson editor, an Undo itself); `palette`: a palette switch (D-1321: no Undo either); `fresh`:
 * a set of its own, whatever patch it is (New patch, the tutorial, the lesson editor). Otherwise the candidates' open rules
 * place it (Editor.openPatch, D-972): nothing is thrown away. A load into another set over a patch with unsaved changes
 * offers Undo (#148).
 */
const loadNamed = (p: Patch, o: { from?: string; once?: boolean; stay?: boolean; quiet?: boolean; palette?: boolean; fresh?: boolean } = {}): void => {
  const prev = structuredClone(editor.patch);
  const prevFrom = openedFrom;
  const prevSet = editor.snaps.id;
  const chained = loadUndo?.open() && loadUndo.loaded === asLoaded(prev) ? loadUndo : null;
  const losing = !chained && losesWork(prev);
  if (!o.stay) toPatch();
  let how: OpenHow = 'fresh';
  if (o.fresh) editor.setPatch(p);
  else ({ how } = editor.openPatch(p, (q, except) => candidateStore.find(q, except), o.palette));
  if (o.palette) noteKeys.set(editor.patch.octave ?? 0);   // (a palette switch onto a candidate of the open set is no editor load, but the FM-1 loads it: D-1456)
  keepSet(editor.exportSet(), true);
  if (how !== 'fresh' && how !== 'switched') editor.rebuild();   // (the morph picker offers the candidates)
  setBaseline();
  nameInput.value = editor.patch.name;
  openedFrom = o.from ?? '';
  fm1Origin = null;   // (the palette's open sets it again after this)
  offerStatus(null);   // (the patch before's offer goes now; this one's is worked out a moment later)
  showCatchUp();
  lastLoad = { patch: asLoaded(editor.patch), reopen: !o.once };
  loadUndo = null;
  const n = editor.snaps.list.length;
  if (!feedsOutput(editor.patch)) status.textContent = 'Nothing makes sound yet. Add an engine, then play a key.';
  else if (how === 'switched') status.textContent = `"${editor.patch.name}" is candidate ${editor.snaps.current} of this patch: you hear it`;
  else if (how === 'added' && editor.snaps.id === prevSet) status.textContent = `"${editor.patch.name}" joins this patch's candidates as ${editor.snaps.current}`;
  else if (how !== 'fresh') status.textContent = `"${editor.patch.name}" opens with its ${n} candidates: you hear ${editor.snaps.current}`;
  if (how !== 'fresh') { audition.restart(); tutorial.flipped(); }
  // a Voicing feeding plain modules: offered, never changed on its own (D-1270); the not-saved Undo below wins the one toast
  const voices = o.quiet || o.palette ? null : editor.voicesOffer();
  if (voices && (editor.snaps.id === prevSet || !(chained || losing))) showAction(voices.text, 'Make polyphonic', voices.run, 20000);
  if (o.quiet || o.palette || editor.snaps.id === prevSet || !(chained || losing)) return;
  const back = chained ?? { prev, prevFrom };
  const name = back.prev.name.trim() || 'Untitled';
  const open = showUndo(`Opened "${editor.patch.name}". "${name}" was not saved`, () => {
    loadNamed(back.prev, { from: back.prevFrom, once: true, stay: o.stay, quiet: true });
    status.textContent = `"${name}" is back`;
  });
  loadUndo = { prev: back.prev, prevFrom: back.prevFrom, loaded: lastLoad.patch, open };
};
/** the Your patches name the open patch was opened from (or last saved as): saving over that copy offers no Undo (#148) */
let openedFrom = unsavedChanges(editor.patch, savedPatches()) ? '' : editor.patch.name.trim();
/** the last load that offered an Undo: the patch before it, and what it put in the editor. A load right after it (the
 *  PRESET knob turning on) keeps offering the patch before the first, while the toast shows and nothing was edited */
let loadUndo: { prev: Patch; prevFrom: string; loaded: string; open: () => boolean } | null = null;
/** the open patch as it was loaded, and whether it can be opened again (all but a share link and an Undo's patch): left
 *  unedited, a load over it loses nothing */
let lastLoad: { patch: string; reopen: boolean } | null = null;
const asLoaded = (p: Patch): string => JSON.stringify({ ...p, view: undefined, octave: undefined });
/** a load over `p` would lose work: it has unsaved changes, and is not an unedited patch that can be opened again */
const losesWork = (p: Patch): boolean => unsavedChanges(p, savedPatches()) && !(lastLoad?.reopen && lastLoad.patch === asLoaded(p));
let cmdSel = 0;
let cmdItems: Command[] = [];
const cmdRender = (): void => {
  const q = cmdInput.value.trim().toLowerCase();
  cmdItems = q ? searchCommands(commands(), q) : cmdScope ? commands() : commands().filter((c) => c.kind === 'command');
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-query]')) button.setAttribute('aria-pressed', String(button.dataset.query === q));
  cmdSel = Math.min(cmdSel, Math.max(0, cmdItems.length - 1));
  cmdList.replaceChildren(
    ...cmdItems.map((c, i) => {
      const li = document.createElement('li');
      li.className = i === cmdSel ? 'sel' : '';
      li.id = `command-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === cmdSel));
      const k = document.createElement('span');
      k.className = 'k';
      k.textContent = c.kind;
      if (c.kind !== 'command') li.append(k);
      li.append(c.label);
      if (c.detail) {
        const detail = document.createElement('span');
        detail.className = 'detail';
        detail.textContent = c.detail;
        li.append(detail);
      }
      li.onclick = () => cmdRun(c);
      if (i !== cmdSel || !c.also?.length) return [li];
      // the selected effect's other places, under it: ⇧⏎ the current instrument's FX drawer, ⌥⏎ the Output FX
      return [li, ...c.also.map((a) => {
        const sub = document.createElement('li');
        sub.className = 'cmd-also';
        sub.setAttribute('role', 'presentation');
        const kbd = document.createElement('kbd');
        kbd.textContent = a.key === 'shift' ? '⇧⏎' : '⌥⏎';
        sub.append(a.label, kbd);
        sub.onclick = () => cmdRun(c, a.run);
        return sub;
      })];
    }).flat(),
  );
  if (!cmdItems.length) {
    const empty = document.createElement('li');
    empty.className = 'muted';
    empty.textContent = 'No matches. Try a module name or an action like “save”.';
    cmdList.append(empty);
  }
  if (cmdItems.length) cmdInput.setAttribute('aria-activedescendant', `command-${cmdSel}`);
  else cmdInput.removeAttribute('aria-activedescendant');
  cmdList.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
};
const cmdRun = (c: Command, run = c.run): void => {
  cmdDialog.close();
  if (c.kind !== 'command') toPatch();
  run();
};
/** a prefilled query ends in a space, the caret after it, so typing straight away narrows it instead of extending its last word */
const prefill = (query: string): void => {
  cmdInput.value = query ? `${query} ` : '';
  cmdSel = 0;
  cmdRender();
  cmdInput.focus();
  cmdInput.setSelectionRange(cmdInput.value.length, cmdInput.value.length);
};
/** open the + list at `query`; `scope`: a drawer's + slot, effects only, ⏎ puts one into that drawer at that place */
const openCommands = (query = '', scope: { drawer: number; at: number } | null = null): void => {
  closeSidebar();
  const drawer = scope && assembliesOf(editor.patch).find((a) => a.id === scope.drawer);
  cmdScope = drawer ? scope : null;
  cmdInput.placeholder = drawer ? `Add an effect to ${drawerName(editor.patch, ownerTarget(editor.patch, drawer))}` : cmdPlaceholder;
  cmdDialog.querySelector<HTMLElement>('.commands-filters')!.hidden = !!drawer;   // (scoped to a drawer: effects only)
  cmdDialog.showModal();
  prefill(query);
};
cmdDialog.addEventListener('close', () => { cmdScope = null; });
cmdInput.oninput = () => {
  cmdSel = 0;
  cmdRender();
};
cmdInput.onkeydown = (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    cmdSel = (cmdSel + (e.key === 'ArrowDown' ? 1 : cmdItems.length - 1)) % Math.max(1, cmdItems.length);
    cmdRender();
    e.preventDefault();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (cmdItems[cmdSel]) cmdRun(cmdItems[cmdSel], runFor(cmdItems[cmdSel], keyOf(e)));
  }
  e.stopPropagation();
};
$('commands-btn').onclick = () => openCommands();
// New patch: outside the tutorial, "Start with an engine" first (#160; the tutorial's steps expect a bare Main + Output)
const emptyNew = (): void => { loadNamed(newPatch(DEFS), { fresh: true }); tutorial.newPatchPressed(); };
const engineStart = new EngineStart($<HTMLDialogElement>('engine-start'), {
  pick(def) { loadNamed(newPatch(DEFS), { fresh: true }); editor.insert(def); tutorial.newPatchPressed(); },
  empty: emptyNew,
  openPicker() {
    // the Open picker is in the sidebar: expand it (wide) or slide it in (phone)
    if (sidebar.parentElement!.classList.contains('side-collapsed')) setSidebarCollapsed(false);
    if (compactWorkspace.matches) setSidebarOpen(true);
    presetSel.focus();
    try { presetSel.showPicker(); } catch { /* not allowed here: focused is enough */ }
  },
});
const startNew = (): void => (tutorial.active ? emptyNew() : engineStart.open());
$('new-patch-btn').onclick = () => { closeSidebar(); startNew(); };
// the sidebar is the same in every view: + Module, + Assembly, + Effect and the Canvas panel go to the canvas first
const onCanvas = (run: () => void) => (): void => {
  if (currentView !== 'patch') setView('patch');
  run();
};
$('add-btn').onclick = onCanvas(() => openCommands('module'));
$('add-assembly-btn').onclick = onCanvas(() => openCommands('assembly'));
$('add-effect-btn').onclick = onCanvas(() => { closeSidebar(); effectsDialog.open(); });
$('tidy-btn').onclick = onCanvas(() => editor.tidyUp());
$('fit-btn').onclick = onCanvas(() => editor.zoomToFit());
$('expand-all-btn').onclick = onCanvas(() => editor.setAllOpen(true));
$('collapse-all-btn').onclick = onCanvas(() => editor.setAllOpen(false));
$('tour-btn').onclick = () => { toPatch(); tutorial.open(); };
// Get started > Install names the firmware it installs: "Install v1.2" (version.ts installLabel)
$('install-btn').textContent = installLabel();
$('install-btn').onclick = () => openInstall();
/** the demo patch, with the audio and the transport started (the click is the gesture the browser wants; its drums
 * and the drone's pump are Steps tracks, which play while the transport runs) */
const openDemo = (): void => { loadNamed(demoPatch()); closeSidebar(); void startAudio().then(() => setPlaying(true)); };
$('demo-btn').onclick = openDemo;
$('mobile-commands').onclick = () => openCommands();
$('commands-close').onclick = () => cmdDialog.close();
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-query]')) button.onclick = () => prefill(button.dataset.query!);
const help = $<HTMLDialogElement>('help');
renderFm1Help($('help-fm1'));   // (the FM-1's controls, from the controls table: controls.ts, #553)
$('help-btn').onclick = () => help.showModal();

// A pointer interaction gives focus back to the page, so Space / arrows / Delete reach the shortcuts below, not the control.
releaseFocusAfterPointer();
// ---- keyboard shortcuts (off while typing in a field; the note keyboard in input.ts gets what is left)
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && sidebar.classList.contains('open') && !document.querySelector('dialog[open]')) {
    closeSidebar(); e.preventDefault(); e.stopImmediatePropagation(); return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
    e.preventDefault(); e.stopImmediatePropagation(); openCommands(); return;
  }
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b' && !compactWorkspace.matches && !document.querySelector('dialog[open]')) {
    e.preventDefault(); e.stopImmediatePropagation(); toggleSidebarCollapsed(); return;
  }
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's' && currentTab === 'patch' && !document.querySelector('dialog[open]')) {
    e.preventDefault(); e.stopImmediatePropagation(); void saveCurrent(); return;
  }
  if (currentTab !== 'patch' || installOpen()) return;   // (not over the Install panel)
  const t = e.target as HTMLElement | null;
  const typing = isTextEntry(t) || isOpenSelect(t);
  if (document.querySelector('dialog[open], [popover]:popover-open') || typing) return;
  if (t?.closest('[role=menu]')) return; // an open menu's keys are its own (Escape closes it: menu.ts)
  // a control keeps Space and Enter; tabs, sliders, radios and a closed dropdown keep the arrows too, a button or a dock
  // picker passes them on (#154)
  const control = t?.closest('button, summary, [role=tab], [role=slider], input, select');
  if (control && [' ', 'Enter'].includes(e.key)) return;
  if (t?.closest('[role=tab], [role=slider], input[type=range], input[type=radio], select, .resize-handle') && e.key.startsWith('Arrow')) return;
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key;
  const snapKey = snapshotKey(e);
  // the open Sound design sidebar has the focus (#1048): ↑ and ↓ go to the candidate before / after, as Alt+K / Alt+J do
  // (round through A), instead of nudging cards or stepping Main's pages; no other key changes there
  const sideStep = snapSide.arrowStep(e);
  if (sideStep) {
    e.preventDefault();
    e.stopImmediatePropagation();
    return void cycleSnapshots(sideStep);
  }
  let done = editor.rollKey(e) || (!mod && !e.altKey && recordKey(k)); // the piano roll's keys (#136); a Steps card's cursor entry: rest, tie, cursor, stop (#127)
  if (done) {
    e.preventDefault();
    e.stopImmediatePropagation();
    return;
  }
  // the canvas's zoom keys (#1075), by the key's place: Ctrl/Cmd + = − 0 only while the canvas shows (elsewhere they stay
  // the browser's own zoom). Shift+1 / Shift+2 are below: they hold K1 / K2 too
  const nav = navKey(e);
  if (nav?.startsWith('zoom') && currentView === 'patch') {
    runNav(nav);
    e.preventDefault();
    e.stopImmediatePropagation();
    return;
  }
  if (k === '/' || (mod && k.toLowerCase() === 'k')) (openCommands(), (done = true));
  else if (k === '?') (help.showModal(), (done = true));
  // Quick patch (#1091): Tab while the canvas has the keys (no control focused; Shift+Tab and Tab in a control stay the
  // browser's), C copies the card under the pointer and opens its ring
  else if (k === 'Tab' && !mod && !e.altKey && !e.shiftKey && currentView === 'patch' && (!t || t === document.body || ($('canvas').contains(t) && !control))) (quick.show(), (done = true));
  else if (!mod && !e.altKey && !e.shiftKey && k.toLowerCase() === 'c' && currentView === 'patch') {
    if (!quick.copyHovered()) status.textContent = 'C copies the card under the pointer: point at a card first';
    done = true;
  }
  else if ((k === '[' || k === ']') && !mod && !e.altKey) (editor.selectPattern(editor.pattern + (k === ']' ? 1 : -1)), (done = true));   // the patch's pattern (#375)
  else if (e.shiftKey && !mod && !e.altKey && k.toLowerCase() === 'r') {   // REC on the armed track (#135)
    if (!editor.toggleRec()) status.textContent = 'Shift+R records on the armed track: ARM a Steps track first';
    done = true;
  }
  // in pick / arrange mode Esc clears the row selection first, a second Esc ends the mode (#186)
  // (then it stops listening to a signal on its own, #939)
  else if (k === 'Escape') (editor.cancelArm(), editor.learn.cancel() || editor.clearRows() || editor.endPick() || editor.stopListening(), (diffPanel.hidden = true), (done = true));
  else if (k === 'Delete' || k === 'Backspace') done = editor.deleteRows() || editor.removeSelected();
  else if (mod && k.toLowerCase() === 'a') (editor.selectAllRows() || editor.selectAll(), (done = true));
  else if ((k === ' ' || k === 'Enter') && !mod && !e.altKey && editor.applyRows()) done = true; // pick mode: show / hide the selected rows
  else if (mod && k.toLowerCase() === 'd') done = editor.duplicateSelected();
  else if (snapKey) (snapshotKeyRun[snapKey](), (done = true));   // (snapshots.ts snapshotKey: Alt+B / J / K / X / C, Shift+Alt+B)
  // Generate (#996, #1048), by the code as Option+letter types a symbol on a Mac
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyN') (makeCandidates(), (done = true));
  // the canvas's TIDY and FIT (#987), Mutate (#944); by the code, as Option+letter types a symbol on a Mac
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyT') (onCanvas(() => editor.tidyUp())(), (done = true));
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyZ') (onCanvas(() => editor.zoomToFit())(), (done = true));
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyM') (editor.mutate('mutate'), (done = true));
  else if (e.altKey && !mod && e.shiftKey && e.code === 'KeyM') (nextCategory(), (done = true));   // (#1033: Any, Lead … Drone, Any)
  else if (!mod && !e.altKey && !e.shiftKey && k.toLowerCase() === 'q') (audition.toggle(), (done = true));   // the test phrase (#945)
  else if (e.altKey && !mod && (e.code === 'KeyE' || k.toLowerCase() === 'e')) (void switchEngine(), (done = true));   // (#941; the code: Option+E is a dead key on a Mac)
  else if (!mod && k.toLowerCase() === 'b') done = editor.bypassSelected();
  else if (mod && k.toLowerCase() === 'g') (editor.makeAssembly(), (done = true)); // plain G is a note key
  else if (k === ' ') {
    togglePlaying();
    done = true;
  } else if (k.startsWith('Arrow')) {
    const d = e.shiftKey ? 100 : 10;
    done = editor.nudgeSelected(k === 'ArrowLeft' ? -d : k === 'ArrowRight' ? d : 0, k === 'ArrowUp' ? -d : k === 'ArrowDown' ? d : 0);
    // nothing selected: Left / Right pick the device on Main's knobs (the FM-1's SELECT), Up / Down its page (ALGO) (#154)
    if (!done && !mod && (k === 'ArrowLeft' || k === 'ArrowRight')) done = editor.stepDevice(k === 'ArrowRight' ? 1 : -1);
    else if (!done && !mod && (k === 'ArrowUp' || k === 'ArrowDown')) done = editor.stepPage(k === 'ArrowDown' ? 1 : -1);
  } else if (!mod && !e.altKey && knobOf(e) >= 0) {
    heldKnob = knobOf(e);
    // Shift+1 / Shift+2 fit every card / the selection when let go, unless the wheel turned the knob meanwhile
    if (!e.repeat) knobNav = nav && currentView === 'patch' ? nav : null;
    done = true;
  }
  if (done) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}, true);
// A click on the canvas takes the focus off a control outside it (the patch picker after a patch is chosen, a sidebar
// field), so the keys reach the canvas: the shortcuts, and the note keys a text field would keep (#1023)
$('canvas').addEventListener('pointerdown', (e) => {
  // (a right- or middle-drag pans: Quick patch stays open through it, so its field keeps the keys)
  if (e.button !== 0 && quick.open) return;
  const a = document.activeElement;
  if (a instanceof HTMLElement && a !== document.body && !$('canvas').contains(a)) a.blur();
}, true);
// Hold 1..4 and turn the wheel: K1..K4 of the page on Main's knobs. The wheel's delta is gathered into notches (a hundredth
// of the row's range each), so a trackpad's small steps add up the same way as a mouse wheel's clicks.
/** the knob a key 1..4 holds (by the key's place, so Shift + 1, which types !, still holds K1); -1 for other keys */
const knobOf = (e: KeyboardEvent): number => ['1', '2', '3', '4'].indexOf(e.code.replace(/^(Digit|Numpad)/, ''));
const WHEEL_NOTCH = 40;
let heldKnob = -1;
let knobWheel = 0;
/** Shift+1 or Shift+2 is held: FIT or the selection when it is let go, unless the wheel turned K1 / K2 (#1075) */
let knobNav: NavKey | null = null;
document.addEventListener('keyup', (e) => {
  if (knobOf(e) !== heldKnob) return;
  if (knobNav) runNav(knobNav);
  (heldKnob = -1), (knobWheel = 0), (knobNav = null);
}, true);
window.addEventListener('blur', () => ((heldKnob = -1), (knobNav = null)));
/** the canvas's navigation keys and commands (#1075) */
function runNav(n: NavKey): void {
  if (n === 'fit') editor.zoomToFit();
  else if (n === 'fit-selection') {
    if (!editor.zoomToSelection()) status.textContent = 'Shift+2 zooms to the selection: select cards first';
  } else if (n === 'zoom-reset') editor.zoomAround(1);
  else editor.zoomStep(n === 'zoom-in' ? 1 : -1);
}
window.addEventListener('wheel', (e) => {
  if (heldKnob < 0 || currentTab !== 'patch' || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  knobNav = null;
  const delta = e.deltaY || (e.shiftKey ? e.deltaX : 0);   // (Shift turns a mouse wheel sideways on a Mac)
  knobWheel -= e.deltaMode === WheelEvent.DOM_DELTA_LINE ? delta * WHEEL_NOTCH / 3 : delta;
  const notches = Math.trunc(knobWheel / WHEEL_NOTCH);
  if (!notches) return;
  knobWheel -= notches * WHEEL_NOTCH;
  editor.nudgeKnob(heldKnob, notches, e.shiftKey);   // Shift: a tenth of a step each (#538)
}, { capture: true, passive: false });
// Copy / cut / paste of the selection (clipboard.ts, #92): through the browser's copy / paste events, which reach the system
// clipboard without a permission prompt; a clip is JSON, so it survives switching patches or tabs. `lastClip` is the in-app
// fallback when the system clipboard is out of reach (Commands' Paste, a browser that refuses). Text fields, an open
// dialog, a text selection on the page and the other tabs keep the browser's own copy and paste.
let lastClip: Clip | null = null;
const clipboardIsOurs = (e: Event): boolean => {
  const t = e.target as HTMLElement | null;
  if (currentTab !== 'patch' || installOpen() || isTextEntry(t) || isOpenSelect(t) || document.querySelector('dialog[open], [popover]:popover-open')) return false;
  const sel = window.getSelection();
  return !sel || sel.isCollapsed;
};
/** copy the selection: false when there is nothing to copy (Main and the Output are never copied) */
function copySelection(clipboardData?: DataTransfer | null): boolean {
  const clip = editor.copySelection();
  if (!clip) {
    status.textContent = 'nothing to copy: select modules, assemblies or comments (Main and the Output are not copied)';
    return false;
  }
  lastClip = clip;
  if (clipboardData) clipboardData.setData('text/plain', clipText(clip));
  else void navigator.clipboard?.writeText(clipText(clip)).catch(() => {});
  const n = clip.def?.modules.length ?? 0, asms = clip.def?.assemblies?.length ?? 0, notes = clip.comments?.length ?? 0;
  const parts = [
    ...(n || !notes ? [`${n} module${n === 1 ? '' : 's'}${asms ? ` in ${asms} assembl${asms === 1 ? 'y' : 'ies'}` : ''}`] : []),
    ...(notes ? [`${notes} comment${notes === 1 ? '' : 's'}`] : []),
  ];
  status.textContent = `copied ${parts.join(' and ')}`;
  return true;
}
function pasteText(text: string | null): void {
  const clip = text ? parseClip(text, DEFS) : null;
  if (text && !clip) return; // something else is on the clipboard: not ours to paste
  const use = clip ?? lastClip;
  if (!use) return void (status.textContent = 'nothing to paste: copy modules or assemblies first');
  if (editor.paste(use)) status.textContent = 'pasted: the pasted items are selected';
}
document.addEventListener('copy', (e) => {
  if (clipboardIsOurs(e) && copySelection(e.clipboardData)) e.preventDefault();
});
document.addEventListener('cut', (e) => {
  if (clipboardIsOurs(e) && copySelection(e.clipboardData)) (editor.removeSelected(), e.preventDefault());
});
document.addEventListener('paste', (e) => {
  if (!clipboardIsOurs(e)) return;
  e.preventDefault();
  pasteText(e.clipboardData?.getData('text/plain') ?? null);
});
/** Commands' Paste: no paste event there, so ask the clipboard (the browser may ask the user), else the in-app copy */
async function pasteFromCommands(): Promise<void> {
  let text: string | null = null;
  try {
    text = (await navigator.clipboard?.readText()) ?? null;
  } catch {
    /* refused or not supported: the in-app copy */
  }
  pasteText(text && parseClip(text, DEFS) ? text : null);
}
// The sidebar's cable slack and zoom sliders: a card's value bar (sliderJack) each, and (the easter egg) their thumbs are
// jacks. An output dropped on one (Editor.setSideSource: Patch.slackFrom / zoomFrom) moves it: the worklet sends that
// output's mean (watch), which adds to the slider's setting in its unit (0..1). As on a card the thumb and value show the
// live position, a tick the setting, a knob's tick where that knob rests it; a drag moves the setting by the thumb's travel.
// A right-click on the bar or a click on its cable unplugs it.
interface SideSlider {
  bar: ReturnType<typeof sliderJack>;
  row: HTMLElement;
  /** the source's latest value, and whether the thumb is being dragged (it shows the pointer then, not the live value) */
  live: number;
  dragging: boolean;
  watching: string;
  /** the setting in the slider's unit, 0..1, and setting it */
  base(): number;
  setBase(u: number): void;
  /** apply the live position (setting + source) */
  apply(u: number, modulated: boolean): void;
  text(u: number): string;
  name: string;
}
const SLACK = 'matryoshka.cable-slack';
const clamp01 = (u: number): number => Math.min(1, Math.max(0, u));
// zoom in the slider's unit: octaves of its range, like the wheel and pinch
const zoomUnit = (z: number): number => Math.log(z / ZOOM_MIN) / Math.log(ZOOM_MAX / ZOOM_MIN);
const unitZoom = (u: number): number => ZOOM_MIN * Math.pow(ZOOM_MAX / ZOOM_MIN, clamp01(u));
zoomBase = editor.zoom;
function setSlack(v: number): void {
  editor.setSlack(v);
  showSide('slackFrom');
  try {
    localStorage.setItem(SLACK, String(editor.slack));
  } catch {
    /* storage blocked: the slack lasts until the page is reloaded */
  }
}
function sideSlider(key: SideKey, rowId: string, s: Omit<SideSlider, 'bar' | 'row' | 'live' | 'dragging' | 'watching'>): void {
  const row = $(rowId);
  const input = row.querySelector('input')!;
  const bar = sliderJack(input, () => {});
  row.append(bar.element);
  row.dataset.side = key;
  editor.sideThumbs.set(key, bar.jack);
  const side: SideSlider = { ...s, bar, row, live: 0, dragging: false, watching: '' };
  sides.set(key, side);
  input.addEventListener('input', () => {
    side.setBase(clamp01(Number(input.value) - (editor.patch[key] ? side.live : 0)));
    showSide(key);
  });
  // click-to-connect: with an output armed (a click on it), a press on the slider patches it instead of dragging
  row.addEventListener('pointerdown', (e) => {
    if (!editor.connectArmedToSide(key)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  row.addEventListener('pointerdown', () => (side.dragging = true), true);
  input.addEventListener('change', () => {
    side.dragging = false;
    showSide(key);
  });
  row.addEventListener('contextmenu', (e) => {
    if (!editor.patch[key]) return;
    e.preventDefault();
    editor.setSideSource(key, null);
  });
}
function showSide(key: SideKey): void {
  const side = sides.get(key);
  if (!side) return;
  const input = side.row.querySelector('input')!;
  const from = editor.patch[key];
  const m = from && editor.patch.modules.find((x) => x.id === from.module);
  const base = side.base();
  const u = clamp01(base + (m ? side.live : 0));
  if (!side.dragging) input.value = String(u);
  side.bar.update();
  side.bar.setBase(m ? base : null);
  side.bar.jack.classList.toggle('connected', !!m);
  side.row.classList.toggle('automated', !!m);
  side.row.querySelector('output')!.textContent = side.text(u);
  side.row.title = m
    ? `${side.name}: moved by ${moduleName(m.type, DEFS[m.type].label)} ${longName(m.type, from!.port)}. Right-click (or click its cable) to unplug.`
    : `${side.name}. Its thumb is a jack: drop a cable from any output on it and that signal moves it.`;
}
/** watch the patched outputs (and stop watching unplugged ones) */
function syncSides(): void {
  for (const [key, side] of sides) {
    const from = editor.patch[key];
    const want = from ? `${from.module}:${from.port}` : '';
    if (want !== side.watching) {
      side.watching = want;
      side.live = 0;
      side.apply(side.base(), false);
      host.send(from ? { t: 'watch', key, id: from.module, port: from.port } : { t: 'unwatch', key });
    }
    showSide(key);
  }
}
// the worklet reports a watched output every 256 samples; the sliders and what they move follow once per frame
let watchFrame = 0;
const watchDirty = new Set<SideKey>();
host.onWatch = (key, v) => {
  if (limiters.push(key, v)) return;
  const side = sides.get(key as SideKey);
  if (!side || !editor.patch[key as SideKey]) return;
  side.live = v;
  watchDirty.add(key as SideKey);
  watchFrame ||= requestAnimationFrame(() => {
    watchFrame = 0;
    for (const k of watchDirty) {
      const s = sides.get(k);
      if (!s || !editor.patch[k]) continue;
      s.apply(clamp01(s.base() + s.live), true);
      showSide(k);
    }
    watchDirty.clear();
  });
};
sideSlider('slackFrom', 'slack-bar', {
  name: 'Cable slack',
  base: () => editor.slack,
  setBase: (u) => setSlack(u),
  // the editor adds the source to the setting itself (Editor.sway)
  apply: (_u, modulated) => editor.modulateSlack(modulated ? sides.get('slackFrom')!.live : 0),
  text: (u) => `${Math.round(u * 100)} %`,
});
sideSlider('zoomFrom', 'zoom-bar', {
  name: 'Zoom',
  base: () => zoomUnit(zoomBase),
  setBase: (u) => {
    zoomBase = unitZoom(u);
    if (!editor.patch.zoomFrom) editor.zoomAround(zoomBase);
  },
  apply: (u, modulated) => editor.zoomAround(modulated ? unitZoom(u) : zoomBase, modulated),
  text: (u) => `${Math.round(unitZoom(u) * 100)} %`,
});
// the sidebar scrolls and the window resizes under the source cables (they are drawn over the whole window)
$('workspace-sidebar').addEventListener('scroll', () => editor.positionSideCables(), { passive: true });
addEventListener('resize', () => editor.positionSideCables());
syncSides();
try {
  const v = Number(localStorage.getItem(SLACK) ?? 0);
  if (v > 0) setSlack(v);
} catch {
  /* storage blocked: no slack */
}
// VIEW's Scroll wheel (#1075): what a plain wheel does over the canvas, kept per browser. The first time auto guesses the
// device (a mouse wheel zooms, a trackpad pans), a toast says so once and leads to the setting.
const WHEEL_MODE = 'matryoshka.wheel-mode';
const WHEEL_HINT = 'matryoshka.wheel-hint';
const wheelSel = $<HTMLSelectElement>('wheel-mode');
function setWheelMode(m: WheelSetting): void {
  editor.wheelMode = m;
  wheelSel.value = m;
  try {
    localStorage.setItem(WHEEL_MODE, m);
  } catch {
    /* storage blocked: the choice lasts until the page is reloaded */
  }
}
wheelSel.onchange = () => setWheelMode(wheelSel.value as WheelSetting);
try {
  const m = localStorage.getItem(WHEEL_MODE) as WheelSetting | null;
  if (m && WHEEL_SETTINGS.includes(m)) (editor.wheelMode = m), (wheelSel.value = m);
} catch {
  /* storage blocked: auto */
}
/** the sidebar's Canvas panel shown and its Scroll wheel focused */
const showWheelSetting = (): void => {
  if (sidebar.parentElement!.classList.contains('side-collapsed')) setSidebarCollapsed(false);
  if (compactWorkspace.matches) setSidebarOpen(true);
  wheelSel.scrollIntoView({ block: 'nearest' });
  wheelSel.focus();
};
editor.onWheelGuess = (action) => {
  try {
    if (localStorage.getItem(WHEEL_HINT)) return;
    localStorage.setItem(WHEEL_HINT, '1');
  } catch {
    return; // (storage blocked: no hint, rather than one at every gesture)
  }
  showAction(action === 'zoom' ? 'The wheel zooms. Prefer panning? Change it in View' : 'The wheel pans (pinch or Ctrl/Cmd + wheel zooms). Prefer zooming? Change it in View', 'Scroll wheel…', showWheelSetting);
};
// Mutate's amount (#944): kept per browser, like the slack
const MUTATE_AMOUNT = 'matryoshka.mutate-amount';
function setMutateAmount(v: number): void {
  editor.mutateAmount = v;
  showAmount();
  status.textContent = `Mutate moves about one row in four by up to ±${Math.round(v * 100)} % of its range, and changes a switch with a ${Math.round(v * 100)} % chance`;
  try {
    localStorage.setItem(MUTATE_AMOUNT, String(v));
  } catch {
    /* storage blocked: the amount lasts until the page is reloaded */
  }
}
try {
  const v = Number(localStorage.getItem(MUTATE_AMOUNT));
  if ((MUTATE_AMOUNTS as readonly number[]).includes(v)) editor.mutateAmount = v;
} catch {
  /* storage blocked: the default amount */
}
/** the amount chip over the candidates (#1048): the amount now; a click picks 5, 10, 25 or 50 % */
const amountChip = $<HTMLButtonElement>('amount-chip');
function showAmount(): void {
  amountChip.textContent = `±${Math.round(editor.mutateAmount * 100)} % ▾`;
}
amountChip.onclick = () => popMenu(MUTATE_AMOUNTS.map((a) => ({ text: `${a === editor.mutateAmount ? '✓ ' : ''}±${Math.round(a * 100)} %`, run: () => setMutateAmount(a) })), amountChip);
showAmount();
// "Mutate pitch" (#1006): kept per browser, like the amount
const MUTATE_PITCH = 'matryoshka.mutate-pitch';
function setMutatePitch(on: boolean): void {
  editor.mutatePitch = on;
  status.textContent = on ? 'Mutate pitch on: Mutate, Randomize and Generate move pitch by octaves, fifths and fourths, ratios to whole numbers' : 'Mutate pitch off: Mutate, Randomize and Generate leave pitch alone';
  try {
    localStorage.setItem(MUTATE_PITCH, on ? '1' : '0');
  } catch {
    /* storage blocked: the choice lasts until the page is reloaded */
  }
}
try {
  editor.mutatePitch = localStorage.getItem(MUTATE_PITCH) === '1';
} catch {
  /* storage blocked: pitch held */
}
// Mutate's category (#1033): kept per browser, like the amount
const MUTATE_CATEGORY = 'matryoshka.mutate-category';
/** each category's name in Commands and what it aims at */
const CATEGORY_TEXT: Record<Category, readonly [string, string]> = {
  any: ['Any', 'no aim: Mutate as without a category'],
  lead: ['Lead', 'quick attack, held, a little brighter'],
  stab: ['Stab', 'instant attack, short decay, little sustain'],
  pluck: ['Pluck', 'instant attack, falls away, no sustain'],
  pad: ['Pad', 'slow attack and release, held, darker'],
  bass: ['Bass', 'quick attack and release, held, a little darker'],
  keys: ['Keys', 'quick attack, long decay, some sustain'],
  drone: ['Drone', 'very slow attack and release, full sustain'],
};
/** the Aim chip over the candidates: the category's name, marked when it aims at one */
const categoryChip = $<HTMLButtonElement>('category-chip');
function showCategory(): void {
  $('category-name').textContent = CATEGORY_TEXT[editor.mutateCategory][0];
  categoryChip.toggleAttribute('data-aim', editor.mutateCategory !== 'any');
}
categoryChip.onclick = () => popMenu(CATEGORIES.map((c) => ({ text: `${c === editor.mutateCategory ? '✓ ' : ''}${CATEGORY_TEXT[c][0]}`, run: () => setMutateCategory(c) })), categoryChip);
function setMutateCategory(c: Category): void {
  editor.mutateCategory = c;
  showCategory();
  status.textContent = c === 'any'
    ? 'Mutate category Any: Mutate, Randomize and Generate aim at no kind of sound'
    : `Mutate category ${CATEGORY_TEXT[c][0]} (${CATEGORY_TEXT[c][1]}): Mutate and Randomize bring envelopes, cutoff and glide into its ranges; Generate also renders each with one note held 1 s and keeps those that sound it`;
  try {
    localStorage.setItem(MUTATE_CATEGORY, c);
  } catch {
    /* storage blocked: the category lasts until the page is reloaded */
  }
}
/** Shift+Alt+M: the next category, Any after Drone */
const nextCategory = (): void => setMutateCategory(CATEGORIES[(CATEGORIES.indexOf(editor.mutateCategory) + 1) % CATEGORIES.length]);
try {
  const c = localStorage.getItem(MUTATE_CATEGORY);
  if ((CATEGORIES as readonly (string | null)[]).includes(c)) editor.mutateCategory = c as Category;
} catch {
  /* storage blocked: Any */
}
showCategory();
function panic(): void {
  tutorial.stop();
  host.mute(true);
  sink.send({ t: 'panic' });
  audition.stop();
}
/** MIDI clock out (FM-1 & MIDI, wired below): clock at Main's tempo to the ticked outputs, Start / Stop with Play */
const clockOut = new ClockOut(() => tempoNow(tempo.setting, editor.patch));   // (the global tempo while it is on, D-907)
// PLAY in the dock's button block and Space are one switch: the transport (Main's run output and clock)
function syncPlayBtn(): void {
  arpBtn.setAttribute('aria-pressed', String(editor.playing));
}
function setPlaying(on: boolean): void {
  if (on) host.mute(false);
  editor.playing = on;
  host.transport(on);
  // (sandbox mode too: the FM-1's PLAY in step; not the FM-1's own Start / Stop back to it, #549)
  if (liveSync.transports(device.connected, liveOn) && !fromDevice) device.transport(on);
  clockOut.transport(on);
  if (!fromEmu) emu.ui?.transport(on);
  syncPlayBtn();
  showArmed(); // (REC: cursor entry stopped, live running)
}
function togglePlaying(): void {
  setPlaying(!editor.playing);
  status.textContent = editor.playing ? 'transport running' : 'transport stopped';
}
arpBtn.onclick = togglePlaying;

// ---- the FM-1 tab (#110): the real firmware UI as WebAssembly (fm1-ui.ts, fm1-view.ts) in place of the canvas. Its
// panel drives the editor as a Live FM-1 does (fm1Event), the editor's edits go to it; the browser engine plays.
/** the editor's patch into the emulator, its transport and focus as here */
function emuLoad(): void {
  const ui = emu.ui;
  if (!ui) return;
  // a patch over the budget still loads here (the emulator has the firmware's tables, not its timing): a notice says so
  // and the view stays usable; past the tables themselves the firmware refuses it and the last patch stays
  const b = deviceBudget(editor.patch, device.bufferAllocation);
  const over = b.over.map((i) => i.key === 'cpu' || i.key === 'browser' ? overText(i) : i.key === 'memory' ? linesAdvice(editor.patch, undefined, device.bufferAllocation) : `${i.used} ${i.label} (the FM-1 holds ${i.max})`).join(', ');
  let err = 0;
  try {
    // (the emulator keeps no pattern store: every pattern goes inside the binary, but a link to a legacy factory pattern,
    // which its firmware holds compiled in)
    err = ui.load(encodePatch(editor.patch, true, 0, 0, legacyFactoryStore()), editor.patch.name.toUpperCase(), { fresh: emuFresh });
  } catch {
    err = -1;
  }
  emuFresh = false;
  const more = (): void => { budgetEl.open = true; };
  if (err) {
    emu.notice({ level: 'error', title: 'The FM-1 can’t hold this patch',
      body: `${over || `The firmware refused it (error ${err})`}. ${emuLoaded ? `The view shows ${emuLoaded}, the last patch it could load,` : 'The view has no patch'} until this one fits.`,
      chip: emuLoaded ? `Showing ${emuLoaded} · this patch is too big` : 'This patch is too big for the FM-1', action: emuLoaded ? `Show ${emuLoaded}` : 'OK', more });
  } else {
    emuLoaded = editor.patch.name.toUpperCase();
    stripCtx = stripPatch(editor.patch);
    emu.notice(b.fits ? null : { level: 'warn', title: 'Over the FM-1 budget',
      body: `${over}. It plays here, but it would ${b.over.some((i) => i.key === 'cpu') ? 'drop out' : 'not load'} on the device and will not upload until it fits.`,
      chip: `Over budget · ${over} · won’t upload`, action: 'Use the FM-1 view anyway', more });
  }
  ui.transport(editor.playing);
  ui.tempo(tempo.global, tempo.bpm, tempo.meter);
  emuArm();                                  // (a load disarms the emulator's engine)
  const at = editor.focus && binaryPage(editor.patch, editor.focus.device, editor.focus.page);
  if (at) ui.focus(at[0], at[1]);
}
/** how long the FM-1's Start / Stop may take after the press the copy replayed (it goes out with the next render: a few ms) */
const REALIGN_MS = 400;
let realignTimer = 0;
/** the copy of the panel logic started or stopped its transport on a replayed press (#549): unless the FM-1's own Start /
 *  Stop confirms it meanwhile, the copy's transport goes back to the editor's */
function emuRealign(): void {
  clearTimeout(realignTimer);
  realignTimer = window.setTimeout(() => emu.ui?.transport(editor.playing), REALIGN_MS);
}
/** the emulated FM-1 arms the editor's armed track (#139), so its REC records into it */
function emuArm(): void {
  emu.ui?.armMask(armMask(editor.patch, editor.armedSet));
}
function queueEmu(): void {
  if (!emu.ui) return;
  clearTimeout(emuTimer);
  emuTimer = window.setTimeout(emuLoad, 120);
}
/** a parameter set in the editor: the emulator's engine takes it at once (as a Live FM-1 does) */
function emuParam(id: number, name: string, value: number): void {
  if (!emu.ui) return;
  const m = editor.patch.modules.find((x) => x.id === id);
  const mi = m ? deviceIndex(editor.patch, id) : -1;
  const pi = m ? DEFS[m.type].params.findIndex((q) => q.name === name) : -1;
  if (mi >= 0 && pi >= 0) emu.ui.param(mi, pi, toQ16(value));
}
/** the emulated PRESET knob: the next / previous entry of the Open list (Your patches, then the factory patches), stepping
 *  over sandbox patches as the FM-1's PRESET does: they never go into its bank */
function stepOpenList(d: number): void {
  if (!d) return;
  const list = openableGroups(device.bufferAllocation, device.budgetStore).flatMap((g) => g.items).filter((o) => o.chip().fits);
  if (!list.length) return;
  const i = list.findIndex((o) => o.name === editor.patch.name);
  const next = list[(((i < 0 ? (d > 0 ? -1 : 0) : i) + d) % list.length + list.length) % list.length];
  loadNamed(next.load(), { from: next.from, stay: true });
  status.textContent = `FM-1: ${next.name}`;
}
// the PATCH | EMU | LIBRARY switch over the main area (#218): the primary navigation; the sidebar shows the view's panels
type View = 'patch' | 'emu' | 'library';
let currentView: View = 'patch';
const viewBtns = [...document.querySelectorAll<HTMLButtonElement>('#view-switch [data-view]')];
const workspace = document.querySelector<HTMLElement>('.workspace')!;
function setView(v: View): void {
  if (installOpen()) closeInstall(); // any view navigation closes the Install panel; a running install keeps going (and its guard)
  currentView = v;
  if (v !== 'patch') quick.close();
  if (v !== 'patch') tutorial.closeWelcome?.(); // the welcome card is PATCH's: leaving PATCH closes it for this visit
  currentTab = v === 'library' ? 'library' : 'patch';
  closeSidebar();
  for (const b of viewBtns) {
    b.setAttribute('aria-selected', String(b.dataset.view === v));
    b.tabIndex = b.dataset.view === v ? 0 : -1;
  }
  $('tab-patch').hidden = v === 'library';
  $('tab-library').hidden = v !== 'library';
  $('canvas').hidden = v !== 'patch';
  $('help-btn').hidden = v !== 'patch';
  snapColumn.hidden = v !== 'patch';
  paletteLib.el.hidden = v !== 'library';
  if (v !== 'emu') { palette?.findCopies(); renderPalette(); }   // (Your patches or the bank may have changed meanwhile)
  outScope.update(v === 'patch');
  // the sidebar is the same in every view; LIBRARY's sections are tabs under the switch
  $('library-tabs').hidden = v !== 'library';
  // the FM-1 is its own instrument: its panel has the keys and knobs, so the Main dock, the wheels and the keyboard go;
  // LIBRARY plays nothing, so they go there too. Audio on / Panic and MIDI stay
  workspace.classList.toggle('fm1-mode', v === 'emu');
  workspace.classList.toggle('library-mode', v === 'library');
  host.setMaster(v === 'emu' ? emuLevel : 1);
  if (v === 'emu') void emu.show().then(renderPalette);   // (the copy, loaded now, shows the palette when HOME is held)
  else emu.hide();
  editor.positionSideCables();
  if (v === 'patch') requestAnimationFrame(() => editor.drawCables());
  if (v === 'library') showLibrarySection();
  showAddress();
}
/** the address follows the view (#218), replaced, not pushed: PATCH has no fragment, EMU #emu, LIBRARY #library (Patches),
 *  #palettes, #assemblies, #presets, #patterns or #community. A replaceState fires no hashchange, so openFromAddress does not run again. A fragment that is
 *  not a view's (a share link's #p= being opened) is left alone */
const VIEW_HASHES = ['', '#patch', '#emu', '#fm1', '#library', '#palettes', '#presets', '#patterns', '#assemblies', '#community', '#flash', '#about'];
function showAddress(): void {
  if (!VIEW_HASHES.includes(location.hash)) return;
  const want = currentView === 'emu' ? '#emu' : currentView === 'library' ? (librarySection === 'patches' ? '#library' : `#${librarySection}`) : '';
  if (location.hash !== want) history.replaceState(history.state, '', location.pathname + location.search + want);
}
for (const b of viewBtns) {
  b.onclick = () => setView(b.dataset.view as View);
  b.onkeydown = (e) => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const i = viewBtns.indexOf(b), n = viewBtns.length;
    const next = viewBtns[e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : (i + (e.key === 'ArrowRight' ? 1 : n - 1)) % n];
    next.click();
    next.focus();
  };
}
/** back to the patch from LIBRARY (an open, an insert, a canvas command); PATCH and EMU stay as they are */
function toPatch(): void {
  closeSidebar();
  if (currentView === 'library') setView('patch');
}

// LIBRARY's sections (#218): Patches, Assemblies, Presets, Effects, Patterns, Community as tabs under the switch, the last one remembered per browser; one shows
// at a time (bank.ts, assemblies.ts, library-presets.ts, library-effects.ts build them below). Entering one rereads it, and reads the FM-1
// when one is connected
type LibrarySection = 'patches' | 'palettes' | 'assemblies' | 'presets' | 'effects' | 'patterns' | 'samples' | 'community';
const LIBRARY_SECTION = 'matryoshka.library-section';
const isSection = (v: unknown): v is LibrarySection => v === 'patches' || v === 'palettes' || v === 'assemblies' || v === 'presets' || v === 'effects' || v === 'patterns' || v === 'samples' || v === 'community';
let librarySection: LibrarySection = (() => {
  try {
    const v = localStorage.getItem(LIBRARY_SECTION);
    return isSection(v) ? v : 'patches';
  } catch {
    return 'patches'; // storage blocked: Patches every time
  }
})();
const sectionBtns = [...document.querySelectorAll<HTMLButtonElement>('#library-tabs [data-section]')];
const sectionEls: Record<LibrarySection, HTMLElement> = { patches: $('lib-patches'), palettes: $('lib-palettes'), assemblies: $('lib-assemblies'), presets: $('lib-presets'), effects: $('lib-effects'), patterns: $('lib-patterns'), samples: $('lib-samples'), community: $('lib-community') };
/** the sections' panes with an FM-1 column (set when they are built, below) */
const libraryPanes: Partial<Record<LibrarySection, LibraryPane>> = {};
function showLibrarySection(): void {
  for (const b of sectionBtns) b.setAttribute('aria-current', String(b.dataset.section === librarySection));
  for (const [k, el] of Object.entries(sectionEls)) el.hidden = k !== librarySection;
  $('tab-library').scrollTop = 0;
  if (librarySection === 'assemblies') refreshAssemblies();
  if (librarySection === 'effects') refreshEffects();
  libraryPanes[librarySection]?.enter();
  renderPalette();   // (the dock square follows: a saved palette open in Library › Palettes)
}
/** an FM-1 connected or went away: the Library's FM-1 columns follow (the one on screen reads the FM-1 now); once its
 *  palette is read, a slot Update palette widened that holds its narrow patch again is offered to widen again, else the
 *  presets saved while no FM-1 was linked are offered to send (nothing syncs by itself, D-1231); then its presets made
 *  on older versions are counted for the pinned banner (Q16) */
function libraryDeviceChanged(): void {
  for (const [k, pane] of Object.entries(libraryPanes)) pane.deviceChanged(currentView === 'library' && k === librarySection);
  void palette?.connected().then(() => offerWidenAgain()).then((offered) => { if (!offered) offerUnsent(); }).then(() => offerOlderPresets());
}
/** an Update of the FM-1's older presets is writing (the banner then stays up for its result) */
let olderBusy = false;
/** an FM-1 connected holding user presets made on older versions of their instruments (owner 2026-12-02, Q16), or made
 *  on an older factory FX drawer (1.34.1: before the dc row or DUCK, which the FM-1 refuses on today's drawer): the
 *  pinned banner (D-1503) says "N presets on your FM-1 were made on older versions · Update"; Update writes each back
 *  translated for today's version, the originals onto the Replaced history (an older drawer's stays), points the palette
 *  entries that named an older drawer's at its translation, its result in the banner, with one Undo. A drawer preset
 *  whose name a current preset of other values has is replaced only when ticked (never numbered, owner 2026-12-03) */
async function offerOlderPresets(): Promise<void> {
  if (!device.connected || !device.hasPresets || olderBusy) return;
  const list = await olderOnFm1(device).catch(() => []);
  if (!list.length || !device.connected || olderBusy) return;
  olderBanner.offer(olderOnFm1Text(list.length), 'Update', () => void (async () => {
    const clash = list.filter(drawerClash);
    let replace = new Set<string>();
    if (clash.length) {
      const ticked = await askUpdatePalette(clash.map((o) => ({ line: o.update.name, notes: [`made on the ${o.tag} FX drawer; the FM-1 also has a ${o.update.name} for today's, with other values: ticked, this one translated replaces it (that one goes to Library › Presets › Replaced); unticked, both stay as they are`], opt: 'replace' as const })),
        { title: 'Replace these presets on the FM-1?', text: 'Each preset below was made on an older FX drawer, and the FM-1 has another of its name for today’s. Tick the ones whose older version should take that name; the others are left as they are. Undo puts everything back.' });
      if (!ticked) return;
      replace = new Set(ticked.map((i) => clash[i].update.name));
    }
    olderBusy = true;
    olderBanner.say(`Updating ${list.length} preset${list.length === 1 ? '' : 's'} on the FM-1…`, false);
    try {
      const r = await updateOlderOnFm1(list, device, { replace });
      const moved = await palette?.repointOlderDrawers().catch(() => null);
      const line = `${r.line}${moved?.done.length ? `; palette ${moved.done.map((p) => p + 1).join(', ')} pointed at ${moved.done.length > 1 ? 'them' : 'it'} again` : ''}`;
      olderBanner.say(line, true);
      devStatus(line);
      libraryPanes.presets?.refresh();
      renderPalette();
      if (r.updated || moved?.done.length) showUndo(line, () => void (async () => {
        await moved?.undo().catch(() => undefined);
        const t = await r.undo();
        devStatus(t);
        showToast(t);
        libraryPanes.presets?.refresh();
        renderPalette();
      })());
    } catch (e) {
      olderBanner.say(`Updating the FM-1's presets failed: ${(e as Error).message}`, true);
    } finally {
      olderBusy = false;
    }
  })());
}
/** a slot Consolidate widened in this browser (#1406) that holds its narrow patch again, as after a FACTORY RESET, while
 *  a palette entry points at it: one click widens it again (owner 2026-11-28, E3: "The editor notices on connect and
 *  offers to widen again"). Whether it offered */
async function offerWidenAgain(): Promise<boolean> {
  const offer = await palette?.widenAgain().catch(() => null);
  if (!offer || !device.connected) return false;
  devStatus(offer.text);
  showAction(offer.text, 'Widen again', () => void offer.run().then((t) => { devStatus(t); showToast(t); renderPalette(); }), 20000);
  return true;
}
/** an FM-1 connected and this browser has presets saved while none was linked (marked "not on the FM-1"): the difference
 *  said, Send writes them over the FM-1's of those names, with Undo (owner 2026-11-30, D-1231: the user chooses) */
function offerUnsent(): void {
  if (!device.connected || !device.hasPresets) return;
  const due = userPresets().filter((p) => p.unsent && fm1Takes(p, device));
  if (!due.length) return;
  const text = `${due.length} preset${due.length === 1 ? '' : 's'} saved here ${due.length === 1 ? 'is' : 'are'} not on the FM-1 (${due.slice(0, 4).map((p) => p.name).join(', ')}${due.length > 4 ? ', …' : ''})`;
  devStatus(text);
  showAction(text, 'Send', () => void sendToFm1(due, device).then((r) => {
    status.textContent = r.line;
    libraryPanes.presets?.refresh();
    showUndo(r.line, () => void r.undo().then((t) => { status.textContent = t; libraryPanes.presets?.refresh(); }));
  }), 20000);
}
function setLibrarySection(section: LibrarySection): void {
  librarySection = section;
  try {
    localStorage.setItem(LIBRARY_SECTION, section);
  } catch {
    /* storage blocked: remembered until the page is reloaded */
  }
  if (currentView === 'library') {
    if (installOpen()) closeInstall();
    showLibrarySection();
    showAddress();
  } else setView('library');
}
for (const b of sectionBtns) b.onclick = () => setLibrarySection(b.dataset.section as LibrarySection);

// the Install panel (#218): the firmware install page over the main area, not a view. Get started > Install firmware,
// Commands, #flash and Connect FM-1 (an FM-1 on other firmware) open it; Close hides it, and an install keeps running
// (the flasher's keep-this-tab-open guard stays armed until it ends)
const installPanel = $('flash-view');
function installOpen(): boolean { return !$('flash-view').hidden; }
function openInstall(): void {
  closeSidebar();
  installPanel.hidden = false;
  workspace.classList.add('flash-mode');
  $('install-close').focus();
}
function closeInstall(): void {
  installPanel.hidden = true;
  workspace.classList.remove('flash-mode');
  if (location.hash === '#flash') history.replaceState(history.state, '', location.pathname + location.search);
}
$('install-close').onclick = closeInstall;
installPanel.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.querySelector('dialog[open]')) { e.stopPropagation(); closeInstall(); }
});

// the keyboard folds away, leaving the deck's buttons; remembered per browser
const KEYS_HIDDEN = 'matryoshka.keys-hidden';
const deck = $('deck');
const keysBtn = $('keys-btn');
const showKeys = (on: boolean): void => {
  deck.classList.toggle('folded', !on);
  keysBtn.setAttribute('aria-expanded', String(on));
  try {
    if (on) localStorage.removeItem(KEYS_HIDDEN);
    else localStorage.setItem(KEYS_HIDDEN, '1');
  } catch {
    /* storage blocked: the choice lasts until the page is reloaded */
  }
};
keysBtn.onclick = () => showKeys(deck.classList.contains('folded'));
// the panels that dock above the deck (tutorial, diff) keep clear of it, the Main panel and the status line at whatever height they have
{
  const dockEl = $('dock'), statusEl = $('statusline');
  const fit = new ResizeObserver(() => document.documentElement.style.setProperty('--piano-h', `${deck.offsetHeight + dockEl.offsetHeight + statusEl.offsetHeight}px`));
  fit.observe(deck);
  fit.observe(dockEl);
}
try {
  if (localStorage.getItem(KEYS_HIDDEN)) showKeys(false);
} catch {
  /* storage blocked: the keyboard starts shown */
}

// FM-1 link: FM-1 & MIDI's Connect and the Connect FM-1 button over the canvas
async function connectFm1(ask = false): Promise<void> {
  if (device.connected) clearDevicePatternOrigins();
  installedLayout = null;
  padMap = null;   // (this FM-1's own map comes with its PADS_NOW)
  factoryGone();   // (another FM-1, or the same one again: its offer comes again below)
  try {
    const info = await device.connect({ ask });
    showBudget();
    readFm1Vel();
    const several = (device.identity?.count ?? 1) > 1 ? `; ${device.identity!.count} FM-1s answered, Choose FM-1… switches` : '';
    devStatus(`${fm1Name()} connected (protocol ${info.version}, up to ${info.maxModules} modules, flash ${info.flashOk ? 'ok' : 'not available'})${several}`);
    for (const id of ['dev-send', 'dev-store', 'dev-presets']) $<HTMLInputElement>(id).disabled = false;
    $('dev-btn').textContent = 'Reconnect';
    armsReported = false;                                   // (whether this firmware reports its armed set shows with its first ARMS_NOW)
    uploadGate.forget();                                    // (what this FM-1 holds is not known yet)
    if (!mirror.following) void followFm1('matryoshka');   // it runs Matryoshka (it answered HELLO): its panel drives the page
    // (what its pattern store holds, before the first sync: a linked pattern it holds as it is goes as a reference, #901)
    if (device.hasPatternStore) await device.listPatterns().catch(() => {});
    offerSync();
    libraryDeviceChanged();
    showPads();
    if (syncsWith(device.info)) void offerFirmwareUpdate();   // (else sayUpdate has offered the update already)
    void offerScreenFont().then((shown) => void (shown ? readFactory() : offerFactoryContent()));
  } catch (e) {
    showBudget();
    libraryDeviceChanged();
    showPads();
    devStatus((e as Error).message);
  }
  watchIgnored();   // (SysEx is allowed now, if the browser asked: the FM-1s set to ignore the editor are known from here, #1045)
}
/** the FM-1 runs an older Matryoshka than this site comes with (#216): its version from INFO, or from its identity for
 *  firmware before 1.8 (M-VAVE's identity handshake, as Connect FM-1 asks a firmware that is not Matryoshka) */
async function offerFirmwareUpdate(): Promise<void> {
  const info = device.info;
  // (of several FM-1s, only the linked one is asked, D-965)
  const linked = [device.input?.id, device.output?.id];
  const avoid = (device.identity?.count ?? 1) > 1 ? (p: MIDIPort) => !linked.includes(p.id) : undefined;
  const id = info?.firmware ? null : (await identifyFm1(undefined, avoid))?.text;
  const text = updateOffer(runningVersion(info, id), INSTALL_VERSION);
  if (!text || !device.connected) return;
  devStatus(text);
  showAction(text, 'Update', openInstall, 12000);
}
/** the FM-1's screen font (#602): missing or cut off while its firmware needs one this site has: one click installs it
 *  (font-content.ts), then the factory sounds' offer follows. True when it offered the install */
async function offerScreenFont(): Promise<boolean> {
  const font = device.info?.font;
  if (!font || (font.valid && !font.writing)) return false;
  const image = await fetchFont();
  const offer = fontOffer(font, image);
  if (!offer || !device.connected) return false;
  devStatus(offer.text);
  if (!offer.install || !image) return false;
  showAction(offer.text, 'Install', () => void installScreenFont(image), 20000);
  return true;
}
async function installScreenFont(image: Uint8Array): Promise<void> {
  try {
    await device.installFont(image, (done, total) => devStatus(`Installing the screen font: ${Math.round((100 * done) / total)} %`));
    devStatus('Screen font installed');
    void offerFactoryContent();
  } catch (e) {
    devStatus(`The screen font was not installed: ${(e as Error).message}`);
  }
}
/** the FM-1's factory sounds (#915, D-1503): FM-1 & MIDI's Factory sounds line says what the connected FM-1 holds against
 *  the newest set it can play, with its button (Update, Install, Install again) at any time. On connect, a set to install
 *  (none, damaged, for a newer firmware, a cut-off install, or older than this site's set for the firmware it runs) is
 *  offered in the banner pinned at the top: no toast or status line replaces it, and it stays until Update or Not now.
 *  A saved slot changes only when it still holds a factory patch as a release wrote it: it gets today's patch of that
 *  name (D-887) */
function showFactoryLine(): void {
  const line = !device.connected ? { text: 'Connect an FM-1 to see its factory sounds.', action: null }
    : !device.hasFactoryRegion ? { text: "This FM-1's firmware keeps no factory sounds apart from it: update the firmware (Install).", action: null }
    : factoryNow ? factoryLine(factoryNow.info, factoryNow.set) : { text: "Reading the FM-1's factory sounds…", action: null };
  $('dev-factory-text').textContent = line.text;
  const btn = $<HTMLButtonElement>('dev-factory-btn');
  btn.hidden = !line.action;
  btn.textContent = line.action ?? '';
  btn.disabled = factoryBusy;
}
/** the FM-1 went away or another connect starts: its line and offer go (an install under way keeps the banner: it ends
 *  there with its result) */
function factoryGone(): void {
  factoryNow = null;
  showFactoryLine();
  if (!factoryBusy) factoryBanner.hide();
  if (!olderBusy) olderBanner.hide();
}
async function readFactory(): Promise<void> {
  factoryNow = null;
  showFactoryLine();
  if (!device.connected || !device.hasFactoryRegion) return;
  const info = await device.factoryInfo().catch(() => null);
  factoryNow = info && device.connected ? { info, set: pickSet(await loadFactorySets().catch(() => []), info) } : null;
  showFactoryLine();
}
async function offerFactoryContent(): Promise<void> {
  await readFactory();
  const offer = factoryNow && factoryOffer(factoryNow.info, factoryNow.set);
  if (!offer || !device.connected || factoryBusy) return;
  devStatus(offer.text);
  factoryBanner.offer(offer.text, offer.action, () => void installFactoryContent(offer.set));
}
$('dev-factory-btn').onclick = () => { if (factoryNow?.set) void installFactoryContent(factoryNow.set); };
/** the install, its progress and result in the status line and the banner (closed with its Close button) */
async function installFactoryContent(set: FactorySet): Promise<void> {
  if (factoryBusy) return;
  factoryBusy = true;
  showFactoryLine();
  const say = (text: string, done = false): void => { devStatus(text); factoryBanner.say(text, done); };
  try {
    say('Installing the factory sounds…');
    const image = await fetchFactoryImage(set);
    await device.installFactory(image, (done, total) => say(`Installing the factory sounds: ${Math.round((100 * done) / total)} %`));
    say(`Factory sounds installed (version ${set.version}): the FM-1 adds the new patches to free slots`, true);
  } catch (e) {
    say(`The factory sounds were not installed: ${(e as Error).message}`, true);
  } finally {
    await readFactory();   // (the line says what the FM-1 holds now; its button stays disabled until then)
    factoryBusy = false;
    showFactoryLine();
  }
}
showFactoryLine();
$('dev-btn').onclick = async () => {
  await connectFm1();
  if (!device.connected) void offerInstall();
};
$('dev-choose').onclick = () => void connectFm1(true);

// ---- following the FM-1's panel (#120): any firmware, through plain MIDI (fm1-profiles.ts, mirror.ts). Its inputs go
// through Matryoshka's panel logic (the FM-1 tab's WebAssembly copy, which tells the editor its focus and page) and the
// editor (Main's knobs, the patch buttons), and its keys play the browser engine. Nothing goes back to the FM-1.
const mirror = new Fm1Mirror();
/** the followed FM-1's PLAY is held (PLAY held + PRESET: the tempo) */
let fm1PlayHeld = false;
const PANEL_OF_ID = new Map<number, number>(PANEL_BUTTONS.map((b, i) => [BUTTONS[b as keyof typeof BUTTONS], i]));
mirror.onInput = (i) => void mirrorInput(i);
async function mirrorInput(i: PanelInput): Promise<void> {
  if (i.t === 'button' || i.t === 'enc') await emu.ready();   // (the panel logic: loaded even while the FM-1 tab is hidden)
  fromDevice = true;
  try {
    switch (i.t) {
      case 'note': sink.send(i.on ? { t: 'on', note: i.note, vel: i.vel || 0.8 } : { t: 'off', note: i.note }); break;
      case 'mod': sink.send({ t: 'cc', n: 1, v: i.v * 127 }); break;
      case 'knob': if (!exactKnobs()) editor.turnKnob(i.k, i.u); break;   // (else PARAM_NOW names the row: device.onEvent)
      case 'master': emu.setMaster(i.v); host.setMaster(i.v); break;
      case 'transport':   // the FM-1's own Start / Stop (#549): the editor's transport and the copy's follow
        if (i.run !== editor.playing) setPlaying(i.run);
        else emu.ui?.transport(i.run);
        break;
      case 'enc':
        if (i.n === ENCODERS.preset && sandboxOn() && fm1PlayHeld) {   // PLAY held + PRESET in sandbox mode: the browser's tempo
          // (D-232), a bpm a click as the FM-1 shows it; the FM-1's PLAY release then neither starts nor stops (as on the FM-1)
          const t = sandboxTempoTurn(editor.patch, i.clicks, tempo.global ? tempo.bpm : null);
          if (t && tempo.global) tempo.set({ bpm: t.tempo });   // (Tempo: Global, D-907: the global tempo; Patch: Main's)
          else if (t) editor.setParam(t.module, 'tempo', t.tempo);
          emu.ui?.playTurned();
          break;
        }
        if (i.n === ENCODERS.preset && (live() || sandboxOn())) break;   // (with Live the FM-1 plays the editor's patch: its slots are its own)
        if (sandboxOn() && (i.n === ENCODERS.select || i.n === ENCODERS.algo)) {   // sandbox mode: the editor's own focus moves
          const f = sandboxStep(editor.devices, editor.focus, i.n === ENCODERS.select, i.clicks);
          if (f) editor.setFocus(f);
          break;
        }
        emu.drive(i);
        alignSoon();
        refocusMirror(i.n === ENCODERS.select || i.n === ENCODERS.algo);
        break;
      case 'button': {
        if (i.id === BUTTONS.play) fm1PlayHeld = i.down;
        const b = PANEL_OF_ID.get(i.id);
        followOctave(noteKeys, () => emu.octave, () => emu.drive(i));   // (OCT- / OCT+: the editor's keys follow the FM-1's)
        alignSoon();
        if (b !== undefined) editor.pressButton(b, i.down);
        refocusMirror(i.id === BUTTONS.home);
        break;
      }
    }
  } finally { fromDevice = false; }
}
/** after the FM-1 tab replayed a SELECT / ALGO turn or HOME under Live (#504): when the FM-1's FOCUS_NOW for it came first,
 *  the replay moved its copy one page further; back to the page the FM-1 reported (a FOCUS_NOW that comes after does it) */
function refocusMirror(moves: boolean): void {
  if (!moves || !focusNow || !exactKnobs() || !emu.ui || emu.ui.page !== 0) return;
  if (performance.now() - focusNow.at < 250) emu.ui.focus(focusNow.device, focusNow.page);
}
async function followFm1(fw?: Firmware): Promise<void> {
  try {
    const p = await mirror.follow(fw, fw === 'matryoshka' && device.connected ? device.input : null);   // (the link's port, whatever its name)
    emu.following(p.name, p.reports);
    $<HTMLSelectElement>('mirror-fw').value = p.firmware;
    devStatus(`following the FM-1's panel: ${p.name}${mirror.identity ? ` (${mirror.identity})` : ''}`);
    $('mirror-btn').textContent = 'Stop following';
  } catch (e) {
    emu.following(null, null);
    devStatus((e as Error).message);
  }
}
function unfollowFm1(why = 'not following the FM-1'): void {
  mirror.stop();
  emu.following(null, null);
  $('mirror-btn').textContent = 'Follow its panel';
  devStatus(why);
}
$('mirror-btn').onclick = () => {
  if (mirror.following) {
    sandboxFollows = false;   // (the user's choice: sandbox mode leaves it be)
    unfollowFm1();
    return;
  }
  const v = $<HTMLSelectElement>('mirror-fw').value;
  void followFm1((v || undefined) as Firmware | undefined);
};
$<HTMLSelectElement>('mirror-fw').onchange = () => {
  const v = $<HTMLSelectElement>('mirror-fw').value;
  if (mirror.following) void followFm1((v || undefined) as Firmware | undefined);
};
$('dev-settings').onclick = () => void openDeviceSettings($<HTMLDialogElement>('device-settings'), device);
$('dev-meq').onclick = () => void openMasterEq($<HTMLDialogElement>('master-eq'), device);
$('dev-send').onclick = () => void sendPatch();
bindPatchPresetTransfer($<HTMLButtonElement>('dev-presets'), () => editor.patch, device, devStatus, libraryDeviceChanged);
/** the open patch into slot n of the FM-1's bank, under its name (the device does not switch to it) */
async function storeToSlot(): Promise<void> {
  if (!device.connected) return devStatus('connect the FM-1 first (FM-1 & MIDI)');
  try {
    // the slots with their names or EMPTY, the first empty one offered (#635)
    devStatus('reading the FM-1\u2019s slots\u2026');
    const slots = await device.readBank();
    devStatus('');
    const pick = await chooseSlot($<HTMLDialogElement>('store-slot'), slots, editor.patch.name, deviceSlot?.slot);
    if (pick === null) return devStatus('nothing stored');
    const n = pick + 1;
    // a used slot is overwritten only when the user says so (#148, D-580): the dialog's Replace said so for what it showed;
    // a slot that changed since asks again. Cancel sends nothing
    const was = await device.readSlot(n - 1);
    const shown = slots.find((s) => s.slot === pick);
    if (was.used && !(shown?.used && shown.name === was.name) && !window.confirm(`FM-1 slot ${slotLabel(n - 1)} holds "${was.name}". Replace it with "${editor.patch.name}"?`)) return devStatus('nothing stored');
    const sent = await device.uploadSlot(n - 1, editor.patch.name.toUpperCase().slice(0, 20), editor.patch);
    fm1Origin = { slot: n - 1, name: editor.patch.name.toUpperCase().slice(0, 20), bin: sent.bin, patch: structuredClone(editor.patch) };
    devStatus(`"${editor.patch.name}" stored into FM-1 slot ${slotLabel(n - 1)}${sent.inline.length ? `. ${storeFullText(editor.patch.name, sent.inline)}` : ''}`);
  } catch (e) {
    devStatus((e as Error).message);
  }
}
$('dev-sync-btn').onclick = () => setLive(fm1State() === 'not synced');
$('dev-store').onclick = async () => {
  try {
    if (!(await sendPatch())) return;
    await device.store();
    linksStored();
    setBaseline();
    // (the slot the open patch came from now holds it as the editor sent it)
    if (fm1Origin && deviceSlot?.slot === fm1Origin.slot) fm1Origin = { ...fm1Origin, bin: device.encodeFor(editor.patch), patch: structuredClone(editor.patch) };
    devStatus(`stored into the FM-1's slot ${deviceSlot ? slotLabel(deviceSlot.slot) : ''} (the one it plays; it opens it at the next start)`);
  } catch (e) {
    devStatus((e as Error).message);
  }
};

/** copy the link without the sheet (the tutorial's host); a patch too big for a link is not copied */
const sharePatch = async (): Promise<void> => {
  try {
    const h = await handOut(await encodeShare(editor.patch));
    await navigator.clipboard.writeText(h.link);
    status.textContent = h.stored
      ? 'link copied (the patch is stored on the site)'
      : `link copied (${h.length} characters${h.layout ? '' : `; without the layout${h.fallback ? `: the site could not store the patch (${h.fallback})` : ''}`})`;
    tutorial.shared();
  } catch (e) {
    status.textContent = `share failed: ${(e as Error).message}`;
  }
};
// a link with a patch in its fragment: load it (it is not saved over the remembered patch until something is changed)
const loadFromHash = (): void => {
  if (!isShareLink(location.href)) return;
  if (!shareCodeOf(location.href)) status.textContent = 'opening the patch from the link\u2026'; // (a stored one is fetched)
  void openShareLink(location.href, DEFS)
    .then((p) => {
      if (!p) return;
      const kept = loadSaved();
      const losing = !!kept && losesWork(kept);
      suppressSave = true;
      loadNamed(p, { once: true, stay: true, quiet: true });
      suppressSave = false;
      status.textContent = `patch "${p.name}" from the link${p.notes ? `: ${p.notes}` : ''}`;
      // the remembered patch stays in storage until the first edit; with unsaved changes it is offered back at once (#148)
      if (p.notes && !(kept && losing)) showToast(`"${p.name}": ${p.notes}`);
      if (kept && losing) {
        const name = kept.name.trim() || 'Untitled';
        showUndo(`Opened "${p.name}" from the link. "${name}" was not saved`, () => {
          loadNamed(kept, { once: true, quiet: true });
          status.textContent = `"${name}" is back`;
        });
      }
      history.replaceState(null, '', location.pathname + location.search);
    })
    .catch((e: Error) => (status.textContent = `the link holds no patch: ${e.message}`));
};
loadFromHash();
window.addEventListener('hashchange', loadFromHash);

// the share sheet (#165): the PATCH panel's Share (beside New patch), the ⋯ menu's Share… and Commands
const shareSheet = new ShareSheet($<HTMLDialogElement>('share-sheet'), {
  patch: () => editor.patch,
  rename: (name) => { editor.patch.name = name; nameInput.value = name; queueSave(editor.patch); },
  changed: () => queueSave(editor.patch),
  copied: () => tutorial.shared(),
  saveFile: () => savePatch(),
});
/** the patch card (#163): a PNG of the patch for a post, downloaded as <patch name>.png */
const saveCard = async (by?: string): Promise<void> => {
  try {
    await savePatchCard(editor.patch, { by });
    status.textContent = `card saved: ${fileStem(editor.patch)}.png`;
  } catch (e) {
    status.textContent = `the card could not be saved: ${(e as Error).message}`;
  }
};
const savePatch = (): void => {
  const blob = new Blob([JSON.stringify(portablePatch(editor.patch), null, 2)], { type: 'application/json' });   // (every pattern inside, no link: a link belongs to one FM-1, #1202)
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${fileStem(editor.patch)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
};
$<HTMLInputElement>('load-file').onchange = async (e) => {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  try {
    const raw = JSON.parse(await f.text()) as unknown;
    // the old address's "Download a backup" (deploy/github-pages-forward): the browser data, not a patch
    const backup = backupKeys(raw);
    const presets = backup ? null : importPresets(raw); // a preset library (#192)
    if (backup) importBrowserData(backup, 'the backup');
    else if (isPaletteFile(raw)) importPalette(raw);   // (a saved palette's file, #1236)
    else if (presets !== null) {
      editor.rebuild();
      status.textContent = `${presets} preset${presets === 1 ? '' : 's'} imported`;
      showToast(status.textContent);
    } else loadNamed(validatePatch(raw, DEFS));
  } catch (err) {
    status.textContent = `load failed: ${(err as Error).message}`;
    showToast(status.textContent);
  }
};

/** sessionStorage: the import's toast, shown after the reload */
const IMPORTED = 'matryoshka.imported';
/**
 * Browser data from the old address (migrate.ts: its hand-off, or its backup file): stored without overwriting anything
 * silently, then the page reloads so every part (the open patch, the bank, the library, the tutorial, the theme) reads it.
 * A save still pending would put the starter patch back over an imported open patch: it is cancelled.
 */
const importBrowserData = (keys: Record<string, string>, from: string): void => {
  clearTimeout(saveTimer);
  suppressSave = true;
  let text: string;
  let wrote: boolean;
  try {
    const plan = applyImport(keys);
    text = importSummary(plan, from);
    wrote = Object.keys(plan.writes).length > 0;
  } catch (e) {
    suppressSave = false;
    showToast(`The import failed: ${(e as Error).message}`);
    return;
  }
  if (!wrote) {
    suppressSave = false;
    showToast(text, 12000);
    return;
  }
  try {
    sessionStorage.setItem(IMPORTED, text);
  } catch {
    /* no toast after the reload */
  }
  if (!location.hash && openedHash) history.replaceState(history.state, '', location.pathname + location.search + openedHash);
  location.reload();
};

// audio + input
const startAudio = async (): Promise<void> => {
  try {
    await host.start();
    status.textContent = 'audio running';
  } catch (e) {
    status.textContent = `audio failed: ${e}`;
  }
};
// one button: Audio on while the audio is off (not started or silenced by a panic), Panic while it plays
const audioBtn = $('audio-btn');
const syncAudioBtn = (): void => {
  const on = host.running && !host.muted;
  audioBtn.textContent = on ? 'Panic' : 'Audio on';
  audioBtn.title = on ? 'Stop all playing notes and silence the audio' : 'Start the audio';
  audioBtn.classList.toggle('on', on);
};
host.onState = () => { syncAudioBtn(); screens.state(); outScreens.state(); envs.state(); fxMeters.reset(); };
syncAudioBtn();
// the Listen block (#945, #946, #1048): the test phrase and WAV export, at the top of the Sound design sidebar
const audition = new Audition({
  send: (m) => host.send(m),
  start: startAudio,
  sampleRate: () => host.sampleRate,
  patch: () => editor.patch,
  stem: () => fileStem(editor.patch),
  armed: () => [...editor.armedSet],
  tempo: () => (tempo.global ? tempo.bpm : null),
  status: (text) => (status.textContent = text),
  changed: () => renderSnapshots(),   // (the rail's play button)
  download: (bytes, name) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }));
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  },
  // (loaded lazily: the page's bundle carries no engine, the worklet has its own; a turn of the event loop between slices
  // keeps the page responsive)
  render: async (patch, phrase, setup) => (await import('./phrase-render')).renderPhrase(patch, phrase, { ...setup, yieldEvery: () => new Promise((r) => setTimeout(r, 0)) }),
  resample: (left, right, from) => resample(left, right, from),
  now: () => new Date(),
  clock: () => performance.now() / 1000,
}, (() => { try { return localStorage; } catch { return null; } })());
snapColumn.querySelector('.snap-side-head')!.after(audition.el);
listenPlaying = () => audition.playing;
host.onPhraseEnd = () => audition.ended();
host.onRecording = (chunk, last) => void audition.recorded(chunk, last);
audioBtn.onclick = () => (host.running && !host.muted ? panic() : void startAudio());
// the engine heard (#941): the browser engine, or the FM-1 engine (the firmware's engine.c as WebAssembly, fm1-engine.ts).
// A visit starts on the browser engine; the switch works while playing (the deck's FM-1 engine, Alt+E, Commands)
const engineBtn = $('engine-btn');
const showEngine = (): void => {
  const fm1 = host.engine === 'fm1';
  engineBtn.setAttribute('aria-pressed', String(fm1));
  engineBtn.title = fm1
    ? 'You hear the FM-1 engine: the FM-1’s firmware engine, fixed point, running here. The Scope, the meters and the moving thumbs follow the browser engine. Click (or Alt+E) for the browser engine'
    : 'Hear the patch through the FM-1’s own engine, the firmware’s fixed-point code running here (Alt+E)';
};
let engineSwitching = false;
async function switchEngine(): Promise<void> {
  if (engineSwitching) return;
  engineSwitching = true;
  const to = host.engine === 'fm1' ? 'browser' : 'fm1';
  try {
    await host.setEngine(to);
    engineBtn.classList.remove('failed');
    status.textContent = to === 'fm1' ? 'FM-1 engine: the FM-1’s fixed-point engine plays' : 'Browser engine plays';
  } catch (e) {
    status.textContent = e instanceof Error ? e.message : String(e);
  } finally {
    engineSwitching = false;
  }
  showEngine();
}
host.onFm1 = (error) => {
  engineBtn.classList.toggle('failed', !!error);
  if (error && host.engine === 'fm1') status.textContent = `FM-1 engine is silent: ${error}`;
};
engineBtn.onclick = () => void switchEngine();
const noteKeys = attachKeyboard({ send: (m) => (audition.played(m), sink.send(m, true)) }, () => currentTab === 'patch' && !document.querySelector('dialog[open], [popover]:popover-open'), (o) => piano.setOctave(o));
noteKeys.set(editor.patch.octave ?? 0);
/** the patch's learned MIDI sources in FM-1 & MIDI (#1067): each with its row, the job it gets back once removed, and Remove */
function showLearned(): void {
  const items = editor.bindings();
  const none = document.createElement('span');
  none.className = 'muted';
  none.textContent = 'Nothing learned yet.';
  $('midi-learn-list').replaceChildren(...(items.length ? items.map((b) => {
    const line = document.createElement('div');
    line.className = 'midi-learn-item';
    const text = document.createElement('span');
    text.textContent = `${b.source} → ${b.row}${b.fm1 ? '' : ' (editor only: no FM-1 page shows this row)'}`;
    if (b.job) text.title = `While it is learned, ${b.source} no longer moves ${b.job}`;
    if (b.also) {   // (this session's learn heard fixed-job CCs from the same input: the control may send them too)
      const warn = document.createElement('small');
      warn.className = 'midi-learn-also';
      warn.textContent = b.also;
      text.append(document.createElement('br'), warn);
    }
    // (where the source's lowest and highest values land in the row's range, in %; the FM-1 plays the same ends)
    const end = (v: number, label: string, set: (x: number) => void): HTMLInputElement => {
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.max = '100';
      input.step = '1';
      input.className = 'midi-learn-end';
      input.value = String(Math.round(v * 100));
      input.title = `${label}: where ${b.source}’s ${label === 'Low' ? 'lowest' : 'highest'} value puts ${b.row}, in % of its range`;
      input.setAttribute('aria-label', `${label} end of ${b.source}`);
      input.onchange = () => set(Math.min(100, Math.max(0, Number(input.value) || 0)) / 100);
      return input;
    };
    const lo = end(b.lo, 'Low', (x) => editor.setLearnRange(b.at, x, b.hi));
    const hi = end(b.hi, 'High', (x) => editor.setLearnRange(b.at, b.lo, x));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'sm';
    remove.textContent = 'Remove';
    remove.title = `${b.source} stops moving ${b.row}${b.job ? ` and moves ${b.job} again` : ''}`;
    remove.onclick = () => editor.removeBinding(b.src);
    line.append(text, lo, hi, remove);
    return line;
  }) : [none]));
}
showLearned();
/** FM-1 & MIDI's Pads, only while the connected FM-1 keeps the global pad map (INFO feature bit 29): PAD MAP, then per drum
 *  row the FM-1's keys reach (every row of the open kit, up to 24; all 24 without a kit) its pad's note, with × to clear it */
function showPads(): void {
  const shown = device.connected && device.hasPads;
  $('pads-section').hidden = !shown;
  if (!shown) {
    padMap = null;
    return;
  }
  const map = padMap;
  const on = $<HTMLButtonElement>('pads-on');
  on.disabled = !map;
  on.setAttribute('aria-pressed', String(!!map?.on));
  on.textContent = map ? `PAD MAP: ${map.on ? 'on' : 'off'}` : 'PAD MAP: reading the FM-1…';
  const rows = keysDrumRows(editor.patch, editor.armedSet);
  const count = rows.length ? Math.min(rows.length, PAD_ROWS) : PAD_ROWS;
  $('pads-list').replaceChildren(...Array.from({ length: count }, (_, i) => {
    const note = map?.notes[i] ?? null;
    const label = rows[i] ? `${i + 1} ${rows[i].name.toUpperCase()}` : String(i + 1);
    const line = document.createElement('div');
    line.className = 'midi-learn-item';
    const name = document.createElement('span');
    name.textContent = label;
    const pad = document.createElement('span');
    pad.textContent = note === null ? '–' : `NOTE ${NOTE_NAMES[note]}`;
    pad.title = note === null ? 'No pad plays this row' : `The pad sending MIDI note ${note} plays this row`;
    if (note !== null) {
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'sm';
      clear.textContent = '×';
      clear.title = `Clear row ${label}'s pad`;
      clear.setAttribute('aria-label', `Clear row ${label}'s pad`);
      clear.onclick = () => {
        if (!padMap) return;
        padMap = { ...padMap, notes: withPad(padMap.notes, i, null) };   // (the FM-1's PADS_NOW confirms it)
        device.setPad(i, null);
        showPads();
      };
      pad.append(' ', clear);
    }
    line.append(name, pad);
    return line;
  }));
  $<HTMLButtonElement>('pads-clear').disabled = !map?.notes.some((n) => n !== null);
}
$('pads-on').onclick = () => {
  if (!padMap) return;
  padMap = { ...padMap, on: !padMap.on };
  device.padsOn(padMap.on);
  showPads();
};
$('pads-clear').onclick = () => {
  if (!padMap || !window.confirm('Clear every drum row\'s pad on the FM-1?')) return;
  padMap = { ...padMap, notes: padMap.notes.map(() => null) };
  device.clearPads();
  showPads();
};
// Web MIDI: asked for at start (below) unless the user switched it off with the MIDI button, which also switches it back on.
const midiBtn = $('midi-btn');
let midiSwitch: ((on: boolean) => void) | null = null;
let midiOn = false;
let midiInputs = 0;
/** set when the user switched MIDI off: it then stays off on the next visits until switched on again */
const MIDI_OFF = 'matryoshka.midi-off';
const showMidi = (): void => {
  midiBtn.setAttribute('aria-pressed', String(midiOn));
  midiBtn.title = midiOn
    ? `MIDI on: ${midiInputs} input${midiInputs === 1 ? '' : 's'}. Click to stop listening.`
    : 'Play from a MIDI keyboard (the browser asks for MIDI access)';
};
let midiAsking = false;
/** the FM-1s set to ignore the editor (GLO › SYSTEM › EDITOR at IGNORE, #702), linked or not: their MIDI plays nothing
 *  here (#1045, ignored-fm1s.ts). Watched once MIDI with SysEx is allowed (Connect FM-1 asks for it): at start and after a
 *  connect. The linked FM-1 is asked no HELLO of its own (the link asks it) */
let ignoring: IgnoredFm1s | null = null;
let watching = false;
const watchIgnored = (): void => {
  if (ignoring || watching) return;
  watching = true;   // (not allowed yet: null, and asked again after the next connect)
  void watchIgnoredFm1s((inp) => device.connected && inp.id === device.input?.id).then((w) => ((ignoring = w), (watching = false)));
};
const setMidi = async (on: boolean): Promise<void> => {
  if (midiSwitch) {
    midiOn = on;
    midiSwitch(on);
    return showMidi();
  }
  if (!on || midiAsking) return;
  midiAsking = true;
  watchIgnored();
  midiSwitch = await attachMidi(
    // (its notes go into the takes too, #945; a controller's CC, pitch bend or note may go to MIDI learn, #1067: never an
    // FM-1's, whose knobs and keys keep their meaning; what learn takes reaches nothing else)
    { send: learnFirst<MIDIInput>(editor.learn, (from) => isFm1In(from, device.input?.id), (m) => {
      audition.played(m);
      sink.send(m);
    }) },
    (s) => {
      if (!host.running) status.textContent = s;
    },
    (n) => {
      midiInputs = n;
      showMidi();
    },
    // (the followed FM-1's panel comes in through the mirror: not twice; another FM-1 than the linked one, #698; the
    // emulator's port unless linked and an FM-1 set to ignore the editor, #1045)
    (port) => mirror.follows(port) || playsNothing(port, device.connected ? device.input?.id : null, ignoring),
    (port) => isFm1In(port, device.input?.id),   // (an FM-1 sends its clock all the time, #473: the tempo stays the editor's)
  );
  midiAsking = false;
  midiOn = !!midiSwitch;
  showMidi();
};
midiBtn.onclick = () => {
  const on = !midiOn;
  try {
    if (on) localStorage.removeItem(MIDI_OFF);
    else localStorage.setItem(MIDI_OFF, '1');
  } catch {
    /* storage blocked: the choice lasts until the page is reloaded */
  }
  void setMidi(on);
};
// MIDI is on by default (the browser asks once), unless the user switched it off or denied the permission.
const midiOffChosen = ((): boolean => {
  try {
    return localStorage.getItem(MIDI_OFF) === '1';
  } catch {
    return false;
  }
})();
if (!midiOffChosen && 'requestMIDIAccess' in navigator) {
  void (async () => {
    try {
      const p = await navigator.permissions.query({ name: 'midi' as PermissionName });
      if (p.state === 'denied') return;
    } catch {
      /* no permission query for MIDI here: ask anyway */
    }
    await setMidi(true);
  })();
}
$('dev-release').onclick = () => {
  save(editor.patch); // the patch is remembered; reloading the page is what drops the MIDI access
  location.reload();
};

// MPE (#1404, D-1358, D-1363: experimental; mpe-input.ts): off, auto (as made: the lower zone when the controller sends
// RPN 6) or on (the whole lower zone) in the browser engines. This browser keeps the choice ('off' / 'auto' / 'on'; '1'
// from before auto is on); the FM-1's own is MENU > MIDI 2/4 > MPE EXP. The line beside it shows the zone now.
const MPE_KEY = 'matryoshka.mpe';
const mpeSel = $<HTMLSelectElement>('mpe-sel');
const mpeZone = $('mpe-zone');
const setMpe = (mode: MpeMode): void => {
  host.mpe(mode);
  mpeSel.value = mode;
  try {
    localStorage.setItem(MPE_KEY, mode);
  } catch {
    /* storage blocked: the setting lasts until the page is reloaded */
  }
};
host.onMpeZone = (n) => {
  mpeZone.textContent = n ? `on: channels 2–${1 + n}` : mpeSel.value === 'off' ? '' : 'no zone';
};
mpeSel.onchange = () => setMpe(mpeSel.value as MpeMode);
{
  const kept = localStorage.getItem(MPE_KEY);
  setMpe(kept === '1' ? 'on' : MPE_MODES.find((m) => m === kept) ?? 'auto');
}

// The global tempo (D-907, tempo.ts): FM-1 & MIDI > Tempo, Global (as made) or Patch. This browser keeps it while no FM-1
// is connected; a connected FM-1 that shares it (feature bit 16) says its own at HELLO (TEMPO_NOW) and gets every change.
// The browser engine, the FM-1 tab and MIDI clock out play it; Main's tempo row and the knobs set it (editor.ts).
const tempoBtn = $('tempo-btn');
const meterSel = $<HTMLSelectElement>('meter-sel');   // the time signature (#1011), beside the tempo
meterSel.append(...METERS.map((m, k) => new Option(m.name, String(k))));
const showTempo = (): void => {
  tempoBtn.setAttribute('aria-pressed', String(tempo.global));
  tempoBtn.textContent = tempo.global ? `Tempo: global, ${tempo.bpm} bpm` : 'Tempo: each patch its own';
  meterSel.value = String(tempo.meter);
};
tempo.listen((s, from, was) => {
  const src = fromDevice ? 'device' : fromEmu ? 'emu' : from;
  try {
    localStorage.setItem(TEMPO_KEY, JSON.stringify(s));
  } catch {
    /* storage blocked: the setting lasts until the page is reloaded */
  }
  host.tempo(s.mode === 'global' ? s.bpm : null);
  host.timeSignature(s.meter);
  if (src !== 'emu') emu.ui?.tempo(s.mode === 'global', s.bpm, s.meter);
  if (src !== 'device') {
    if (device.hasTempo) device.tempo(s.mode === 'global', s.bpm, s.meter);
    else if (s.mode === 'global' && live() && !uploading) {   // (older firmware: its patch's tempo follows, as it did)
      const main = editor.patch.modules.find((m) => m.type === 'fm1');
      if (main) device.param(editor.patch, main.id, 'tempo', s.bpm);
    }
  }
  editor.tempoChanged(s.mode !== was.mode);
  showTempo();
});
host.tempo(tempo.global ? tempo.bpm : null);
host.timeSignature(tempo.meter);
try {
  localStorage.setItem(TEMPO_KEY, JSON.stringify(tempo.setting));   // (a first visit's too: what plays is on record)
} catch {
  /* storage blocked */
}
showTempo();
tempoBtn.onclick = () => tempo.set({ mode: tempo.global ? 'patch' : 'global' });
meterSel.onchange = () => tempo.set({ meter: Number(meterSel.value) });

// The editor's velocity to level (D-1460): FM-1 & MIDI > Velocity, Off (as made) or 5..100 %. Every patch with a Voicing gets
// quieter the softer it is played, in the browser engine and the FM-1 engine here. This browser keeps it; the FM-1 has its
// own (GLO > PANEL 2/2 > VEL TO LEVEL) and no message sets one from the other. The CPU estimate counts the FM-1's, read from
// it (readFm1Vel, D-1461), not this one.
const VEL_LEVEL = 'matryoshka.vel-level';
const velSel = $<HTMLSelectElement>('vel-level-sel');
velSel.append(...Array.from({ length: 21 }, (_, k) => new Option(k ? `${k * 5} %` : 'Off', String(k * 5))));
const velLevel = ((): number => {
  try {
    const v = Number(localStorage.getItem(VEL_LEVEL) ?? 0);
    return Number.isInteger(v) && v >= 0 && v <= 100 && v % 5 === 0 ? v : 0;
  } catch {
    return 0;   // (storage blocked: off)
  }
})();
velSel.value = String(velLevel);
host.velLevel(velLevel);
velSel.onchange = () => {
  const v = Number(velSel.value);
  try {
    if (v) localStorage.setItem(VEL_LEVEL, String(v));
    else localStorage.removeItem(VEL_LEVEL);
  } catch {
    /* storage blocked: the setting lasts until the page is reloaded */
  }
  host.velLevel(v);
  readFm1Vel();   // (a moment to look at the FM-1's again)
};

// The editor's QUANTIZE for a live take (D-843): FM-1 & MIDI > Live recording, 100 % (as made), 50 % or Off. This browser
// keeps it; the FM-1 has its own (GLO > PANEL 2/2 > QUANTIZE) and no message sets one from the other.
const QUANTIZE = 'matryoshka.quantize';
const quantSel = $<HTMLSelectElement>('quantize-sel');
const quantize = ((): number => {
  try {
    const v = Number(localStorage.getItem(QUANTIZE) ?? 0);
    return v === 1 || v === 2 ? v : 0;
  } catch {
    return 0;   // (storage blocked: 100 %)
  }
})();
quantSel.value = String(quantize);
host.recQuantize(quantize);
quantSel.onchange = () => {
  const v = Number(quantSel.value);
  try {
    if (v) localStorage.setItem(QUANTIZE, String(v));
    else localStorage.removeItem(QUANTIZE);
  } catch {
    /* storage blocked: the setting lasts until the page is reloaded */
  }
  host.recQuantize(v);
};

// MIDI clock out: on, the ticked MIDI outputs get clock at Main's tempo and Start / Stop with Play, so several FM-1s play in
// time with this page and each other. An output nobody ticked or unticked is ticked when it looks like an FM-1. The switch
// and the ticks are remembered by this browser; switched on, the clock starts again with the page.
const CLOCK_OUT = 'matryoshka.clock-out';
const clockBtn = $('clock-out-btn');
const clockList = $('clock-out-ports');
let clockAccess: MIDIAccess | null = null;
let clockTimer: Worker | number | null = null;
const clockPrefs = ((): { on: boolean; picks: Record<string, boolean> } => {
  try {
    const v = JSON.parse(localStorage.getItem(CLOCK_OUT) ?? 'null');
    if (v && typeof v === 'object') return { on: v.on === true, picks: v.picks && typeof v.picks === 'object' ? v.picks : {} };
  } catch {
    /* storage blocked or unreadable: off */
  }
  return { on: false, picks: {} };
})();
const saveClockPrefs = (): void => {
  try {
    localStorage.setItem(CLOCK_OUT, JSON.stringify(clockPrefs));
  } catch {
    /* storage blocked: the choice lasts until the page is reloaded */
  }
};
const clockPicked = (p: MIDIOutput): boolean => clockPrefs.picks[p.id] ?? isFm1Out(p.name);
function showClockPorts(): void {
  const outs = clockAccess ? [...clockAccess.outputs.values()].filter((p) => p.state !== 'disconnected') : [];
  const picked = outs.filter(clockPicked);
  const labels = portLabels(outs);
  clockOut.setPorts(picked);
  clockBtn.setAttribute('aria-pressed', String(clockOut.running));
  clockBtn.textContent = clockOut.running ? `Send MIDI clock: on, to ${picked.length} output${picked.length === 1 ? '' : 's'}` : 'Send MIDI clock: off';
  clockList.replaceChildren();
  if (clockAccess && !outs.length) {
    const none = document.createElement('span');
    none.className = 'muted';
    none.textContent = 'No MIDI outputs: plug in an FM-1.';
    clockList.append(none);
  }
  for (const p of outs) {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = clockPicked(p);
    box.onchange = () => {
      clockPrefs.picks[p.id] = box.checked;
      saveClockPrefs();
      showClockPorts();
    };
    label.append(box, labels.get(p.id) ?? '');
    clockList.append(label);
  }
}
/** the clock's timer: a worker's (it keeps its pace in a background tab), else the page's */
function clockTimerOn(on: boolean): void {
  if (on && clockTimer === null) {
    try {
      const w = new Worker(new URL('./clock-tick.ts', import.meta.url), { type: 'module' });
      w.onmessage = () => clockOut.pump();
      clockTimer = w;
    } catch {
      clockTimer = window.setInterval(() => clockOut.pump(), 25);
    }
  } else if (!on && clockTimer !== null) {
    if (typeof clockTimer === 'number') clearInterval(clockTimer);
    else clockTimer.terminate();
    clockTimer = null;
  }
}
async function setClockOut(on: boolean): Promise<void> {
  if (on && !clockAccess) {
    if (!navigator.requestMIDIAccess) {
      devStatus('Web MIDI is not available in this browser (use Chrome or Edge)');
      return;
    }
    try {
      clockAccess = await navigator.requestMIDIAccess();
      clockAccess.addEventListener('statechange', showClockPorts);
    } catch (e) {
      devStatus(`MIDI access denied: ${e}`);
      return;
    }
  }
  clockPrefs.on = on;
  saveClockPrefs();
  showClockPorts(); // (the ports first: switched on, the first clocks go out at once)
  clockOut.enable(on);
  clockTimerOn(on);
  showClockPorts();
}
clockBtn.onclick = () => void setClockOut(!clockOut.running);
showClockPorts();
if (clockPrefs.on && 'requestMIDIAccess' in navigator) void setClockOut(true);

// The compact workspace drawer leaves the whole patch usable on small screens.
const sidebar = $('workspace-sidebar');
const sidebarToggle = $('sidebar-toggle');
const sidebarDismiss = document.querySelector<HTMLButtonElement>('.sidebar-dismiss')!;
const workspaceMain = document.querySelector<HTMLElement>('main')!;
const compactWorkspace = window.matchMedia('(max-width: 700px)');
const setSidebarOpen = (open: boolean): void => {
  if (!open && sidebar.contains(document.activeElement) && compactWorkspace.matches) sidebarToggle.focus();
  sidebar.classList.toggle('open', open);
  sidebarToggle.setAttribute('aria-expanded', String(open));
  sidebarDismiss.hidden = !open;
  workspaceMain.inert = open && compactWorkspace.matches;
};
const closeSidebar = (): void => setSidebarOpen(false);
sidebarToggle.onclick = () => setSidebarOpen(!sidebar.classList.contains('open'));
sidebarDismiss.onclick = closeSidebar;
compactWorkspace.addEventListener('change', closeSidebar);
// collapsing the sidebar (wide layouts): the canvas runs the full height, the sidebar keeps a strip beside the Main dock (logo, tabs, expand)
const SIDEBAR_COLLAPSED = 'matryoshka.sidebar-collapsed';
const collapseBtn = $('sidebar-collapse');
const setSidebarCollapsed = (on: boolean): void => {
  if (on && sidebar.contains(document.activeElement) && document.activeElement !== collapseBtn) (document.activeElement as HTMLElement).blur();
  sidebar.parentElement!.classList.toggle('side-collapsed', on);
  collapseBtn.textContent = on ? '»' : '«';
  collapseBtn.setAttribute('aria-expanded', String(!on));
  collapseBtn.title = `${on ? 'Expand' : 'Collapse'} the sidebar (Ctrl/Cmd+B)`;
  collapseBtn.setAttribute('aria-label', `${on ? 'Expand' : 'Collapse'} the sidebar`);
  try {
    if (on) localStorage.setItem(SIDEBAR_COLLAPSED, '1');
    else localStorage.removeItem(SIDEBAR_COLLAPSED);
  } catch {
    /* storage blocked: the choice lasts until the page is reloaded */
  }
  editor.positionSideCables();
};
// the theme toggle beside the collapse button: shows the theme a click switches to
const themeBtn = $('theme-btn');
const showTheme = (): void => {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  themeBtn.textContent = next === 'dark' ? '☾' : '☀';
  themeBtn.title = `${next === 'dark' ? 'Dark' : 'Light'} theme`;
  themeBtn.setAttribute('aria-label', `Switch to the ${next} theme`);
  envs.changed(); // canvases read the colour tokens when they draw
  screens.state();
  outScreens.state();
  editor.positionSideCables();
};
themeBtn.onclick = toggleTheme;
onThemeChange(showTheme);
showTheme();
const toggleSidebarCollapsed = (): void => setSidebarCollapsed(!sidebar.parentElement!.classList.contains('side-collapsed'));
collapseBtn.onclick = toggleSidebarCollapsed;
sidebar.querySelector<HTMLElement>('.brand')!.addEventListener('click', (e) => {
  if (sidebar.parentElement!.classList.contains('side-collapsed')) setSidebarCollapsed(false);
  if ((e.target as Element).closest('.logo, .wordmark') && currentView !== 'patch') setView('patch');   // the logo: back to the canvas
});
try {
  if (localStorage.getItem(SIDEBAR_COLLAPSED)) setSidebarCollapsed(true);
} catch {
  /* storage blocked: start expanded */
}

// LIBRARY's sections (#218): it manages what is stored and opens nothing. Community is opt-in: its patches are decoded
// when Library > Community first shows, or now when some were added to Your patches (the Open picker, Commands and
// Library > Patches list those, once decoded)
libraryPanes.patches = buildPatchesSection($('lib-patches'), device, { remove: deleteSaved, slotsMoved: (moves) => void palette?.repoint(moves), convert: (name, patch) => void convertSaved(name, patch, catchUpPorts()) });
if (addedTitles().length) void loadCommunity().then(() => { fillPicker(); libraryPanes.patches?.refresh(); });
libraryPanes.community = buildCommunitySection($('lib-community'), { status: (msg) => { status.textContent = msg; } }, () => device.bufferAllocation, () => device.budgetStore);
// (a preset restored, renamed or deleted there can make the sound heard exactly its preset again: Save preset follows)
libraryPanes.presets = buildPresetsSection($('lib-presets'), device, { changed: () => { editor.rebuild(); renderSnapshots(); } });
// Library › Palettes (#1236): the saved palettes, one open at a time to edit; the dock square shows the open one in the
// other sections, so their rows drop into it
palettesPane = libraryPanes.palettes = buildPalettesSection($('lib-palettes'), {
  store: paletteStore,
  linked: () => !!palette?.linked,
  hear: (_s, p, pos) => hearSaved(p, pos),
  send: (p) => void sendSavedPalette(p),
  saveFromFm1: () => void saveFm1Palette(),
  exportFile: exportPalette,
  importFile: () => $('load-file').click(),
  deleted(p) {
    status.textContent = `Deleted ${p.name}`;
    showUndo(status.textContent, () => {
      paletteStore.putBack(p.id);
      status.textContent = `${p.name} is back`;
    });
  },
  candidates: () => ({
    patchName: editor.patch.name,
    rows: editor.snaps.list.map((s) => {
      const v = editor.snapshotVersion(s);
      return { letter: s.letter, name: s.name, item: { name: paletteName(v.name, s, editor.snaps.list.length), patch: () => structuredClone(v) } };
    }),
  }),
  dropSound: (id, pos, item, anchor) => void dropOnSaved(id, pos, item, anchor),
  renamed(p, was, replaced) {
    status.textContent = `${p.name} replaced the palette of that name`;
    showUndo(status.textContent, () => {
      paletteStore.rename(p.id, was);
      paletteStore.putBack(replaced.id);
      status.textContent = `${was} keeps its name, and ${replaced.name} is back`;
    });
  },
  opened: () => renderPalette(),
  say: (text) => { status.textContent = text; },
  older: (p) => { const plan = savedPlan(p); return plan.changes ? updateNote(plan.older, plan.changes) : null; },
  update: (p) => updateSavedPalette(p),
});
dockState = () => {
  const id = palettesPane?.openId() ?? null;
  const inPalettes = librarySection === 'palettes';
  return { hidden: currentView !== 'library' || (inPalettes && !!id), saved: !inPalettes && id ? paletteStore.get(id) ?? null : null };
};
paletteStore.onChange = () => {
  palettesPane?.refresh();
  renderPalette();
};
void paletteStore.ready.then(renderPalette);
// Library › Effects is built when it first shows (each effect's CPU share is estimated then), Add effect when it opens
let effectsSection: { refresh(): void } | null = null;
refreshEffects = () => {
  if (effectsSection) effectsSection.refresh();
  else effectsSection = buildEffectsSection($('lib-effects'), effectActions);
};
patternsPane = libraryPanes.patterns = buildPatternsSection($('lib-patterns'), device, {
  patch: () => editor.patch,
  pattern: () => editor.pattern,
  load: (p, payload, link) => editor.loadStoredPattern(p, payload, link),
  link: (p, link) => editor.setLink(p, link),
});
// Library > Samples (D-1607, D-1615): this browser's samples to both editor engines (the worklet's and the page's)
libraryPanes.samples = buildSamplesSection($('lib-samples'), device, {
  setSample(num, pieces) {
    setStoredSample(num, pieces);
    host.setSample(num, pieces);
  },
});
refreshAssemblies = buildAssembliesSection($('lib-assemblies'), {
  status(msg) {
    status.textContent = msg;
  },
  changed() {
    tutorial.refresh();
  },
});
buildFlashTab($('flash-body'), () => device.choice);   // (the Install panel installs on the FM-1 chosen here, D-965)
const about = new AboutCard($<HTMLDialogElement>('about'));
$('about-btn').onclick = (e) => {
  e.stopPropagation();   // under the logo, which expands the collapsed sidebar
  void about.open();
};

// the address (#218): #library opens LIBRARY on Patches, #presets, #assemblies and #community on those sections, #emu (and the old #fm1)
// EMU, #flash the Install panel, #about the About card. Other sites link here (fm1-editor.com/firmware: #flash and #fm1).
// Without one a page load opens PATCH
const openFromAddress = (): void => {
  const h = location.hash.slice(1);
  if (h === 'patch') setView('patch');
  if (h === 'library' || h === 'palettes' || h === 'presets' || h === 'patterns' || h === 'samples' || h === 'assemblies' || h === 'community') setLibrarySection(h === 'library' ? 'patches' : h);
  if (h === 'emu' || h === 'fm1') setView('emu');
  if (h === 'flash') openInstall();
  if (h === 'about') void about.open();
};
openFromAddress();
window.addEventListener('hashchange', openFromAddress);


// a returning visitor on a new version sees what changed, once, instead of the tutorial's welcome
if (currentView === 'patch' && !installOpen() && !isShareLink(location.href) && !whatsNew()) tutorial.welcome();
// the old address's hand-off (?migrate=1), and the toast of an import before the reload
receiveMigration((keys, origin) => importBrowserData(keys, new URL(origin).host));
/** everything the app keeps in this browser at this address, as a backup file ("Load .json" takes it) */
function saveBrowserBackup(): void {
  const file = backupFile(collectKeys(), location.origin);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
  a.download = `matryoshka-backup-${file.saved.slice(0, 10)}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const move = moveOffer(saveBrowserBackup);
try {
  const imported = sessionStorage.getItem(IMPORTED);
  if (imported) {
    sessionStorage.removeItem(IMPORTED);
    showToast(imported, 12000);
  }
} catch {
  /* storage blocked */
}
// Audio is enabled by default. A fresh browser may require a trusted gesture to resume it.
const unlockAudio = (): void => { if (!host.running) void startAudio(); };
window.addEventListener('pointerdown', unlockAudio, { capture: true });
window.addEventListener('keydown', unlockAudio, { capture: true });
void startAudio();

// This link and the editor's server route exist only during local development.
if (import.meta.env.DEV) {
  import.meta.hot?.on('lesson-course-saved', () => location.reload());
  // the lesson editor's live link: it checks steps against this synth and loads patches into it
  tutorial.observer = synthLink(() => ({
    patch: editor.patch, selected: [...editor.selected], arpPlay: editor.playing, audio: host.running && !host.muted,
    snapshots: { A: editor.snaps.list.length >= 2, B: editor.snaps.list.length >= 3 }, zoom: editor.zoom, library: loadLibrary(),   // (a candidate made beside the opened patch, and a second, D-666)
  }), (p) => { sink.send({ t: 'panic' }); loadNamed(p, { quiet: true, fresh: true }); });
  const link = document.createElement('a');
  link.href = '/lesson-editor'; link.target = '_blank'; link.rel = 'noopener';
  link.textContent = 'Edit lessons';
  document.querySelector('.sidebar-bottom')?.append(link);
}

// the emulator scenarios (npm run emu:scenarios, docs/EMULATOR.md, #290): open a patch by name, read the editor's side of
// the link. Development server only
if (import.meta.env.DEV) {
  const inputs: unknown[] = [];   // what the followed FM-1's panel did, as the mirror read it
  const onInput = mirror.onInput;
  mirror.onInput = (i) => { inputs.push({ at: Math.round(performance.now()), ...i }); onInput(i); };
  (window as unknown as { __m1test?: unknown }).__m1test = {
    inputs: (): unknown[] => inputs.splice(0),
    open: (name: string): boolean => {
      const o = openableGroups(device.bufferAllocation).flatMap((g) => g.items).find((x) => x.name === name);
      if (o) loadNamed(o.load(), { from: o.from });
      return !!o;
    },
    /** a patch opened as `open` opens it, with every keys cable gone: its instruments no keys cable reaches (#215) */
    openUnkeyed: (name: string): boolean => {
      const o = openableGroups(device.bufferAllocation).flatMap((g) => g.items).find((x) => x.name === name);
      if (!o) return false;
      const p = o.load();
      p.cables = p.cables.filter((c) => c.from.port !== 'keys');
      loadNamed(p, { from: o.from });
      return true;
    },
    /** a patch opened as `open` opens it, with card rows set first: each [label, value] sets the first row of that label on
     *  any card (8 Lire's `mix`, its MOD DELAY's, at 0: the voices heard without their echoes) */
    openRows: (name: string, rows: [string, number][]): boolean => {
      const o = openableGroups(device.bufferAllocation).flatMap((g) => g.items).find((x) => x.name === name);
      if (!o) return false;
      const p = o.load();
      for (const [label, value] of rows) {
        const r = (p.assemblies ?? []).flatMap((a) => a.params ?? []).find((x) => x.label === label);
        const m = r && p.modules.find((x) => x.id === r.module);
        if (!r || !m) return false;
        m.params[r.param] = value;
      }
      loadNamed(p, { from: o.from });
      return true;
    },
    /** a patch opened as `open` opens it, with `n` VCAs in a chain to the Output (silent: nothing opens them) placed before
     *  its modules, so they sit past index n - 1 in the binary (#721: arming past 63) */
    openPadded: (name: string, n: number): boolean => {
      const o = openableGroups(device.bufferAllocation).flatMap((g) => g.items).find((x) => x.name === name);
      if (!o) return false;
      const p = o.load();
      const out = p.modules.find((m) => m.type === 'output');
      if (!out) return false;
      const ids = Array.from({ length: n }, (_, k) => addModule(p, DEFS.vca, -400 - 40 * (k % 8), 40 * Math.floor(k / 8)).id);
      ids.forEach((id, k) => p.cables.push({ from: { module: id, port: 'out' }, to: k + 1 < n ? { module: ids[k + 1], port: 'in' } : { module: out.id, port: 'l' } }));
      p.modules = [...p.modules.filter((m) => ids.includes(m.id)), ...p.modules.filter((m) => !ids.includes(m.id))];
      loadNamed(p, { from: o.from });
      return true;
    },
    /** a patch opened as `open` opens it, its first plain `type` module named `ranged` (its device's name) with an LFO named
     *  `wobble` into its p1 and a macro range of p1 on `param`: the row a cable sets (#1202 K1, D-944) */
    openRanged: (name: string, type: string, param: string): boolean => {
      const o = openableGroups(device.bufferAllocation).flatMap((g) => g.items).find((x) => x.name === name);
      if (!o) return false;
      const p = o.load();
      const m = p.modules.find((x) => x.type === type && x.map);
      if (!m) return false;
      const lfo = addModule(p, DEFS.lfo, m.x, m.y - 300);
      lfo.name = 'wobble';
      m.name = 'ranged';
      m.map = { p1: [...m.map!.p1.filter((x) => x !== param), param], p2: m.map!.p2.filter((x) => x !== param) };
      m.range = { ...m.range, p1: { ...m.range?.p1, [param]: [0.2, 0.8] } };
      p.cables = p.cables.filter((c) => !(c.to.module === m.id && c.to.port === 'p1'));
      p.cables.push({ from: { module: lfo.id, port: 'out' }, to: { module: m.id, port: 'p1' } });
      loadNamed(p, { from: o.from });
      return true;
    },
    /** the patch's module count as the FM-1 gets it (the device form) */
    deviceModules: (): number => deviceView(editor.patch, true).patch.modules.length,
    /** the factory set of this site whose file is `file` installed on the FM-1, as the Factory sounds button installs it
     *  (the scenario factoryOffer puts an older set on the emulated FM-1 with it); whether that set exists */
    installFactoryFile: async (file: string): Promise<boolean> => {
      const set = (await loadFactorySets()).find((s) => s.file === file);
      if (set) await installFactoryContent(set);
      return !!set;
    },
    state: () => ({
      connected: device.connected, bufferAllocation: device.bufferAllocation, live: liveOn, fits: fitsDevice, sandbox: sandboxOn(), chip: fm1State(), following: mirror.following,
      playing: editor.playing, deviceRunning: device.running, octave: noteKeys.octave(), focus: editor.focus, patch: editor.patch.name,
      focusName: editor.devices.find((d) => d.key === editor.focus?.device)?.name ?? '',
      syncAsk: syncAsk.open, status: $('dev-status').textContent, armed: [...editor.armedSet],
      loads: loadsSeen, uploadedLoad, uploads: uploadsDone, presetLives, drawerPicks, selected: [...editor.selected], slot: deviceSlot?.slot ?? -1,
      uploadPending: linkBusy(),
      // the factory sounds (D-1503, the scenario factoryOffer): the pinned banner's text (null: hidden), FM-1 & MIDI's line and its button
      factory: { banner: factoryBanner.shown ? factoryBanner.text : null, line: $('dev-factory-text').textContent, action: $('dev-factory-btn').hidden ? null : $('dev-factory-btn').textContent, busy: factoryBusy },
      // the FM-1's presets made on older versions (Q16, the scenario updatePalette): the pinned banner's text (null:
      // hidden); and the status line, where Update palette says what it did to each entry (Q15)
      olderPresets: { banner: olderBanner.shown ? olderBanner.text : null, busy: olderBusy },
      line: status.textContent,
      // the palette's chips as drawn and whether they are live (#1196, the scenario paletteEditor)
      palette: palette ? { linked: palette.linked, chips: palette.chips(), cur: palette.now?.cur ?? null, next: palette.now?.next ?? null, from: palette.from } : null,
      // the saved palettes (#1236, the scenario paletteEditor): each one's name and its sounds' names
      palettes: paletteStore.all().map((p) => ({ id: p.id, name: p.name, sounds: p.sounds.map((s) => s?.name ?? null) })),
    }),
    patchJson: (): string => JSON.stringify(editor.patch),
    /** the canvas's zoom, as the zoom slider sets it (factory-layout.ts: Tidy lays the cards out alike at any zoom) */
    zoom: (z: number): void => editor.setZoom(z),
    /** the editor's armed set, as its ARM buttons set it (device keys, editor.armedSet) (#191) */
    arm: (keys: string[]): void => editor.setArmed(keys),
    param: (id: number, name: string, value: number): void => editor.setParam(id, name, value),
    mute: muteTrack,
    /** a drum track's row mutes as the editor shows them (#1510; row-mutes.ts words), and a row muted / soloed as the
     *  roll's M / S do */
    rowMutes: (id: number): number[] => [...editor.trackRows(id)],
    rowMute: (id: number, note: number, on: boolean): void => editor.rowMute(id, note, on),
    rowSolo: (id: number, note: number): void => editor.rowSolo(id, note),
    /** an assembly's ⏻ by its label, as its card's button (#1323: the FM-1's page of it follows); false: none */
    power: (label: string): boolean => {
      const a = (editor.patch.assemblies ?? []).find((x) => x?.label === label && !x.drawer);
      if (a) editor.switchAssembly(a);
      return !!a;
    },
    /** a DX7's voice (hex) as the card edits it (#1338): out live as VOICE */
    voice: (id: number, hex: string): void => editor.setVoice(id, hex),
    /** a device's first page into focus, by name (Main's knobs; with Live on, the FM-1 follows) */
    focus: (name: string): boolean => {
      const d = editor.devices.find((x) => x.name === name);
      if (d) editor.setFocus({ device: d.key, page: 0 });
      return !!d;
    },
    // the preset demo (npm run demo, web/demo/README.md): a factory patch opened as the FM-1's PRESET opens it (the view
    // stays, no Undo toast), what the emulated FM-1 shows, and which factory preset an assembly's card values match now.
    // `json`: the patch to open in its place (a factory patch with the patterns it shipped with up to 1.24.1)
    openFactory: (name: string, json?: string): boolean => {
      const o = openableByValue(name);
      if (o) loadNamed(json ? JSON.parse(json) as Patch : o.load(), { from: o.from, stay: true, quiet: true });
      return !!o;
    },
    emu: () => ({ loaded: emuLoaded, device: emu.ui?.focusDevice ?? -1, page: emu.ui?.page ?? -1, octave: emu.ui?.octave ?? 0 }),
    // #549: the FM-1's panel state (GUIDE_NOW) and the FM-1 tab's copy's, where they differ, how often the copy was put
    // back; ignore: take no reports, as from older firmware
    panel: () => {
      const copy = emu.ui?.guide() ?? null;
      return { reported: panelReported(), fm1: fm1Panel, copy, off: copy && fm1Panel ? panelOffBy(copy, fm1Panel) : null, aligns: panelAligns, lastOff: panelLastOff };
    },
    ignorePanel: (on: boolean): void => { panelIgnored = on; },
    // the factory preset nearest the assembly's card values now: its name, the rows that differ from it (0: it is that
    // preset, within the FM-1's Q16 rounding) and the rows there are
    presetNow: (label: string): { name: string; off: number; rows: number } | null => {
      const a = (editor.patch.assemblies ?? []).find((x) => x?.label === label);
      if (!a) return null;
      const now = capturePreset(editor.patch, a, a.preset ?? 'Preset').values;
      const near = (u: number, v: number): boolean => Math.abs(u - v) <= 2e-3 * Math.max(1, Math.abs(v));
      const best = presetsOf(editor.patch, a).filter((p) => p.factory && p.values.length === now.length)
        .map((p) => ({ name: p.name, off: p.values.filter((v, i) => !near(now[i], v)).length, rows: now.length }))
        .sort((x, y) => x.off - y.off)[0];
      return best ?? null;
    },
    // #485: a factory preset of an assembly sent to the FM-1's store under another name, read back: the values it holds
    // (-1 none); with drop, deleted there instead
    presetOnFm1: async (label: string, from: string, as: string, drop = false): Promise<number> => {
      const a = (editor.patch.assemblies ?? []).find((x) => x?.label === label);
      const pr = a && presetsOf(editor.patch, a).find((p) => p.name === from);
      if (!pr) return -1;
      if (drop) return device.deletePreset(pr.structure, as).then(() => 0);
      await device.putPreset(pr.structure, as, pr.values, pr);
      const back = await device.getPreset(pr.structure, as);
      return back && back.every((v, i) => Math.abs(v - pr.values[i]) < 1e-4) ? back.length : -1;
    },
    // 1.34 (D-1683, scenario presetV2): that factory preset sent as a v2 record (PRESET_PUT2) with a SONG pointer of
    // `songLen` entries (song 8, patterns 1.., none carried: the record grows to 4 store slots), read back whole
    // (PRESET_GET2): its values held (-1: not as sent), its song's entries, its drawer's effects
    presetV2OnFm1: async (label: string, from: string, as: string, songLen: number): Promise<{ values: number; song: number; drawer: number } | null> => {
      const a = (editor.patch.assemblies ?? []).find((x) => x?.label === label);
      const pr = a && presetsOf(editor.patch, a).find((p) => p.name === from);
      if (!pr) return null;
      const song = { index: 7, entries: Array.from({ length: songLen }, (_, k) => ({ pattern: k % 64, shift: 0, id: 0 })) };
      await device.putPreset(pr.structure, as, pr.values, { ...pr, song });
      const r = await device.getPresetRecord(pr.structure, as);
      if (!r) return null;
      return { values: r.values.every((v, i) => Math.abs(v - pr.values[i]) < 1e-4) && r.values.length === pr.values.length ? r.values.length : -1, song: r.song?.entries.length ?? 0, drawer: r.drawer?.length ?? 0 };
    },
    // 1.34 (#1544 Q1/Q1b, scenario drawerRebuild): factory drawer preset `from` of card `label` ('': its first of two
    // effects or more) as a variant whose chain is its first `keep` effects, sent as `as` (PRESET_PUT2 with its DRAWER
    // section; EFFECTS PUT of the effects the FM-1 has not got) and read back (PRESET_GET2); with drop, deleted there
    // instead. With here (scenario drawerPick, D-1698), into the editor's own presets instead of the FM-1 (drop: out of
    // them, and off the FM-1 too). The preset taken, the variant's FXD1 structure and effects' structures, the values the
    // FM-1 holds (-1: not as sent; here: the values stored) and its record's DRAWER length; null: no such preset, or it
    // has no more than `keep` effects
    drawerPresetOnFm1: async (label: string, from: string, as: string, keep: number, drop = false, here = false): Promise<{ from: string; structure: string; effects: string[]; values: number; drawer: number } | null> => {
      const a = (editor.patch.assemblies ?? []).find((x) => x?.label === label);
      const scope = a && drawerScope(editor.patch, a);
      if (!a || !scope) return null;
      const pr = presetsOf(editor.patch, a).find((p) => p.factory && (from ? p.name === from : (drawerPresetInfo(p)?.count ?? 0) >= 2));
      const effects = pr && drawerPresetInfo(pr) ? resolveEffects(editor.patch, a, pr, scope) : null;
      if (!pr || !effects || typeof effects === 'string' || effects.length <= keep) return null;
      const split = splitDrawerValues(pr.values, pr.values.length - 4 - effects.reduce((n, e) => n + 1 + e.rows, 0), effects.map((e) => e.rows));
      if (!split) return null;
      const kept = effects.slice(0, keep), structure = drawerPresetStructure(scope.base, kept.map((e) => e.structure));
      const out = { from: pr.name, structure, effects: kept.map((e) => e.structure), values: -1, drawer: 0 };
      if (drop) {
        if (here && deletePreset(structure, as)) editor.rebuild();
        await device.listPresets();   // (where the FM-1 keys it: its base structure)
        await device.deletePreset(structure, as);
        return out;
      }
      const values = drawerPresetValues(scope.base, split.rows, split.effects.slice(0, keep));
      if (here) {
        if (!addUserPreset(structure, as, values)) return null;
        editor.rebuild();
        return { ...out, values: values.length, drawer: kept.length };
      }
      await device.putPreset(structure, as, values, { fx: kept.map((e) => ({ name: e.name, structure: e.structure, def: e.def })) });
      const r = await device.getPresetRecord(structure, as);
      return { ...out, values: r && r.values.length === values.length && r.values.every((v, i) => Math.abs(v - values[i]) < 1e-4) ? r.values.length : -1, drawer: r?.drawer?.length ?? 0 };
    },
    // the FXD1 structure of card `label`'s instrument with its drawer as the editor has it now, and its effects' structures
    // (null: no such card, or it has no drawer)
    drawerNow: (label: string): { structure: string; effects: string[] } | null => {
      const a = (editor.patch.assemblies ?? []).find((x) => x?.label === label);
      const scope = a && drawerScope(editor.patch, a);
      return scope ? { structure: scope.structure, effects: scope.effectStructures } : null;
    },
    // the FM-1's user preset of this structure and name, as it holds it (null: none; the scenario paletteEditor: Add to
    // palette sends the presets the FM-1 has not got)
    fm1Preset: (structure: string, name: string): Promise<number[] | null> => device.getPreset(structure, name),
    dropFm1Preset: (structure: string, name: string): Promise<void> => device.deletePreset(structure, name),
    // the release's device check as scenarios (scripts/device-check.mjs): its test patches kept in Your patches, as the
    // owner keeps them; the Open picker's chip of one (FM-1 · NN % or SANDBOX)
    save: (json: string): boolean => keepPatch(validatePatch(JSON.parse(json), DEFS)).ok,
    unsave: (name: string): boolean => !!removeSaved(name),
    chip: (name: string): string | null => openableGroups(device.bufferAllocation, device.budgetStore).flatMap((g) => g.items).find((x) => x.name === name)?.chip().text ?? null,
    // the FM-1's bank: its slots (SLOT_INFO), a slot emptied, a binary stored as it is (an older format's, as a bank an earlier
    // firmware wrote holds), a slot's binary as stored (SLOT_GET; null empty)
    slots: async (): Promise<SlotInfo[]> => device.readBank(),
    // the stored samples (docs/ledger/samples.md D-1614): whether the FM-1 keeps them, its list, a sample sent whole into
    // `slots` (packSample's pieces as byte lists), one read back (SMP_GET, as byte lists), one deleted
    hasSamples: (): boolean => device.hasSamples,
    samples: () => device.listSamples(),
    sendSample: (num: number, name: string, pieces: number[][], slots: number[]): Promise<void> =>
      device.sendSample(num, name, pieces.map((p) => Uint8Array.from(p)), slots),
    readSample: async (num: number, count: number): Promise<number[][]> => (await device.readSample(num, count)).map((p) => Array.from(p)),
    deleteSample: (num: number): Promise<void> => device.deleteSample(num),
    eraseSlot: (slot: number): Promise<void> => device.eraseSlot(slot),
    storeBin: (slot: number, name: string, bytes: number[]): Promise<void> => device.uploadSlotBin(slot, name, Uint8Array.from(bytes)),
    slotBin: async (slot: number): Promise<number[] | null> => { const b = await device.readSlotBin(slot); return b && Array.from(b); },
    // the scenario convertSlot (D-1668): a patch as this link writes it into a slot, and the FM-1's palette entries
    binFor: (json: string): number[] => Array.from(device.encodeFor(validatePatch(JSON.parse(json), DEFS))),
    paletteEntry: (pos: number): Promise<PaletteEntry | null> => device.readPaletteEntry(pos),
    putPaletteEntry: (pos: number, entry: PaletteEntry | null): Promise<void> => device.putPaletteEntry(pos, entry),
    // the scenario updatePalette (Q15, Q16): the FM-1's user presets (PRESETS), one put there (PRESET_PUT), and a palette
    // entry pointing at a slot with a patch's devices and presets
    presets: (): Promise<DevicePresetEntry[]> => device.listPresets(),
    putPreset: (structure: string, name: string, values: number[]): Promise<void> => device.putPreset(structure, name, values),
    entryFor: (slot: number, name: string, json: string): PaletteEntry => paletteEntryOf(validatePatch(JSON.parse(json), DEFS), slot, name),
    // the browser's own output (sandbox mode plays here) since the last ask, read every 20 ms from an analyser on the
    // engine's output (audio.ts meter): its loudest sample (0..1) and its energy (the sum of the squares of each read, an
    // analyser's 2048 samples: comparable between asks, not a level); null while the audio does not run
    level: (): { peak: number; energy: number } | null => {
      const a = host.meter();
      if (!a || !host.running) return null;
      const w = window as unknown as { __m1level?: { peak: number; energy: number } };
      if (!w.__m1level) {
        const st = { peak: 0, energy: 0 };
        const buf = new Float32Array(a.fftSize);
        setInterval(() => {
          a.getFloatTimeDomainData(buf);
          for (const x of buf) {
            if (Math.abs(x) > st.peak) st.peak = Math.abs(x);
            st.energy += x * x;
          }
        }, 20);
        w.__m1level = st;
      }
      const m = { ...w.__m1level };
      w.__m1level.peak = 0;
      w.__m1level.energy = 0;
      return m;
    },
  };
}

// Explicit experimental entry point; ordinary sessions do not load the inspector or its fixtures.
if (capabilityExperiment) void openCapabilityInspector();

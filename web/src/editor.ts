import type { BufferAllocation } from './signal-buffers';
import { keyRouteError } from './key-routing';
// SPDX-License-Identifier: GPL-3.0-only
import { invalidatePresetPatterns } from './preset-patterns';
// Patch editor: module cards on a canvas, SVG cables, drag-to-connect, a selection, assemblies and undo.
import { resizeHandle } from './resize-handle';
import { FINE, parseValue, stepOf, stepToward, wholeSteps } from './value-input';
import { isTextEntry } from './input';
import { lockOf } from './relevance';
import { clearAround, isPile, pushAside, tidy, tidyAssembly, type CardKey, type TidySizes } from './tidy';
import { breedPatch, cardScope, ENVELOPES, isLocked, MUTATE_DEFAULT, MUTATE_SKIP, mutatePatch, setParamLock, type Category, type MutateMode, type MutateOptions, type MutateScope } from './mutate';
import { buttonLabel, DEFS, drumRowName, FIXED_DOES, PANEL_BUTTONS, rowRange } from './modules';
import { FIXED_BUTTONS, setBy, type Range } from './patch';
import { FM1_BUTTON_ROWS, buttonKind, jackColumn, tracePath } from './dock-buttons';
import { litWhileEnabled, buttonLight, kindOf, pageList, setPages, switches, toggleEngaged, toggleTargets, type ButtonKind } from './buttons';
import { buttonEditor } from './button-editor';
import { arpChoices, arpFree, arpJackless, type ArpChoice } from './arp-button';
import { showAction, showToast, showUndo } from './toast';
import { closeFloat, closeOrphanFloat, floatOpen, openFloat, positionPopover } from './popover';
import { popMenu, type MenuItem } from './menu';
import { askName, askNameAndCheck } from './name-prompt';
import { cableLabel, cableScaleItems, cableTitle, parseScale, scaleEntryText } from './cable-scale';
import { parameterInputs, connectParameter, setInputRoute } from './parameter-routing';
import { parameterMenu } from './parameter-menu';
import { sliderJack, valueBesideThumb } from './slider-jack';
import { devicesOf, findRow, fixFocus, groupStarts, isVoiceRow, moduleRows, NAME_MAX, pageLabel, pageTitle, PAGE_ROWS, type Device, type Page, type PageRow } from './pages';
import { cableRole } from './cable-role';
import { addBreak, fm1Name, layoutOf, moveRows, moveSection, pagesOf, removeBreak, removeHeading, removeRows, renameHeading, rowKey, setLayout, type KnobOf, type Layout, type RowSpot, type Sec } from './arrange';
import type { ParameterValues } from './engine';
import { delayRoom, deviceBudget, deviceSection, DEVICE, encodedSize, LINE_TYPES, lineBudget, linesAdvice, mapRecord, mapSource } from './patchbin';
import { PATTERN_OP, type MapEntry } from './protocol';
import { cardCostText, cardCostTitle, type CardCost, type CardCosts } from './cpu';
import { choiceName, formatValue, longName, moduleName, moduleTag, moduleTitle, paramHint } from './labels';
import { midiLink } from './midi-badge';
import { outputRange } from './ranges';
import { picker } from './picker';
import { selector } from './selector';
import type { OriginUpdate } from './pattern-origin';
import { ALLOC, allocatorOf, deviceView, copiesOf, makeRoom, MAX_POLY, polyGroups, polyOfModule, setPoly, trackTargets } from './poly';
import { makeVoices, voicesOffers, type VoicesResult } from './auto-voices';
import { trackDrumRows } from './drum-rows';
import { ROWS_NONE, rowSoloed, sameRows, soloRows, withRowMute } from './row-mutes';
import { dragControl } from './deck';
import { isPin, PinsInUse, removeRoute } from './parameter-routing';
import {
  addModule,
  fromUnit,
  topOf,
  toUnit,
  connect,
  disconnect,
  removeModule,
  sameEnd,
  CABLE_SCALE_MAX,
  cableValue,
  normCableScale,
  type Cable,
  type Endpoint,
  type SideKey,
  type ModuleDef,
  type ModuleInst,
  type Patch,
  type PortDef,
  type ParamDef,
  flawOf,
  isFlawless,
  type PolyCards,
  sameStructure,
  setMorphTarget,
  clearMorph,
  hasMorph,
  ensureMain,
  EDITOR_ONLY,
  rowDef,
  PAGE_LIST_MAX,
  panelLabel,
  trackLabel,
  trackName,
  fixTrack,
  moduleText,
  TRACK_NAME_MAX,
  DRUM_ROWS,
  COMMENT_MAX,
  type CommentBox,
} from './patch';
import { addComment, COMMENT_H, COMMENT_W, moveComments, pasteComments, removeComments, setCommentText, sizeComment } from './comments';
import { alsoSentText, bindingOfRow, bindRow, fixMidiLearn, MIDI_LEARN_MAX, MidiLearn, setLearnRange, sourceJob, sourceName, sourceNote, switchRow, unbindRow, unbindSource, type LearnRow, type LearnSource, type MidiBinding } from './midi-learn';
import { patternStrip, type PatternStrip } from './pattern-strip';
import { SongView } from './song';
import type { PatternView } from './engine';
import { fixLocks, fixNotes, fixPatterns, fixSeq, overdub, PATTERNS_MAX, patternLocks as patternLocksOf, patternOf, SONGS_MAX, type Pattern, type PatternLink, type SeqState, type SongEntry, type StepLock, type StepNote } from './track';
import { liveLock, LIVE_LOCK_MS } from './live-locks';
import { lockValue } from './locks';
import { applyPayload, type LocksLoaded } from './pattern-store';
import { clearAllPatterns as clearAllPatternsIn, copyPattern as copyPatternIn, doublePattern as doublePatternIn, halvePattern as halvePatternIn, nextEmptyPattern as nextEmptyAfter, patternsEmpty, rotatePattern as rotatePatternIn, type ResizeRefusal } from './pattern-ops';
import { defIsEngine, instIsEngine, wireEngine, wiredText, type Wired } from './engines';
import { applyDrawerNow, applyPreset, capturePreset, deletePreset, drawerChangeText, factoryShadowed, forkInstrument, heldPreset, olderLoadText, PRESET_NAME_MAX, presetChoices, presetDiff, presetsOf, presetView, rememberedPreset, replaceUserPresets, restoreFactory, sameName, renamePreset, shortBy, shortPresetText, stepPreset, storePresetOf, taggedName, type EffectChange, type ListedPreset, type Preset, type PresetDiff } from './device-presets';
import { engineName } from './sound-names';
import { recordEdits } from './instrument';
import type { SavedPreset } from './preset-sync';
import { engineOf } from './library-presets';
import { drawerScope } from './fx-preset';
import { effectAmount, planTab, TAB_FOOT, TAB_HEAD, TAB_W } from './fx-tab';
import type { FxMeterSpec } from './fx-meter';
import { CHAIN_MODE_LABELS, chainCableProblem, chainJackProblem, classicMix, drawerOutput, drawers, effectKind, effectModes, effectsOf, fixPassThrough, insertEffect, moveEffect, outputDrawer, ownerOf, passThroughAction, passThroughProblem, passThroughText, removeDrawer, removeEffect, rewire, takeOut, type ChainMode } from './fx-drawer';
import { PRESET_VALUES_MAX } from './protocol';
import { armable, armDrawing, armedWith, deviceOfModule, keepArmed, keysTargets, noKeysReach, type DeviceKey } from './arm';
import { PianoRoll } from './roll';
import { stepGrid, stopEntry, type LockRow, type StepGrid } from './step-grid';
import { FlawPanel } from './flaws-panel';
import { clipText, copyItems, pasteClip, type Clip } from './clipboard';
import { GUTTER_ROOM, ribbons, type RibbonCable, type RibbonFrame } from './ribbons';
import { pinchStart, pinchStep, type Pinch } from './touch';
import { cameraOf, edgeSpeed, KEY_ZOOM, nearEdge, PanPress, scrollFor, spaceExtent, WheelGestures, wheelPx, wheelZoom, zoomCamera, type WheelSetting } from './canvas-nav';
import { anchorIn, anchorShift, LOD_BOUNDS, LOD_FULL, LOD_HYSTERESIS, LOD_NAMES, LOD_SLIDERS, lodFor, nameFits, titleScaleFor, type Anchor, type Lod } from './lod';
import { drawFar, farFit, farLayout, farMix, farRect, farScene, pickFar, type FarCard, type FarLayout, type FarPick, type FarScene, type FarTheme, type Kind, type Measure, type RawCable, type RawCard, type RawFrame } from './far-view';
import { scopeTools, type ScreenSpec } from './scope-view';
import { listenable, type ListenSource } from './listen';
import type { EnvSpec } from './env-view';
import { flipPlan } from './ab';
import { CANDIDATE_LIMIT, sameVersion, Snapshots, tweakBody, type CandidateSet, type Deleted, type Snapshot } from './snapshots';
import { isGlobalTempo, patchTempo, tempo } from './tempo';
import { rowOrder } from './structure';
import { cableSides, runsStereo, setStereo, stereoJack, stereoModule, stereoProblem } from './stereo';
import type { Card } from './quick-patch';
import { Dx7Card } from './dx7-view';
import { WtCard } from './wt-view';
import { speakBox } from './speak-view';
import { SPEAK_DEFAULT } from './speak';
import type { WaveTable } from './wt-custom';
import { EXCLUDED_TYPES,
  addChild,
  addMember,
  allModules,
  assemblyById,
  assembliesOf,
  assemblyOf,
  childrenOf,
  deleteAssembly,
  demote,
  depthOf,
  descendants,
  deviceModules,
  exposePort,
  findRef,
  fixAssemblies,
  freeSpot,
  freeSpotNear,
  hiddenAssemblies,
  hiddenModules,
  hidePort,
  insertAssembly,
  isExposed,
  isPromoted,
  makeAssembly,
  mergePorts,
  moveAssembly,
  overlapping,
  parentOf,
  pinRows,
  promote,
  reconcileAll,
  removeChild,
  removeMember,
  targetsOf,
  tileMembers,
  toDef,
  ungroup,
  unmergePort,
  type AssemblyDef,
  type AssemblyInst,
  type PortRef,
  type Rect,
  type Target, type ParamRef, GRID, bypassAssembly, paramColumns, moveRef, setColumnBreak, setHeading, setSpan, spanPlan, type SpanBlock, cardWidth,
  keepParams, pickRows, pickState, keyRange, type PickRow,
  mergeRows, rowNames, rowOf, sameRange, setRowNames, splitRow, syncTied, tiedTo, ties, type Ties, ROW_NAMES_MAX, ROW_NAME_MAX,
  copyRuns, copyStarts, setCopies, COPY_ROWS_MAX, COPIES_MAX } from './assembly';

/** why Mutate, Randomize or Generate found nothing to move */
export const NOTHING_TO_MOVE = 'locked, pitch held ("Mutate pitch" is off), or left alone: Main, the Output, voices, Steps, the Arpeggiator, Drum maps, the Harmonizer';
/** how many times Mutate or one candidate is tried before nothing moving counts as nothing to move */
const MUTATE_TRIES = 8;
/** what Generate or Duplicate says with no room left in the set */
const fullText = (verb: string): string => `${verb}: ${CANDIDATE_LIMIT} candidates is the most for one patch, delete some first`;
/** a patch's name as a set's key (candidate-store.ts find): trimmed, any case; an empty name matches none */
const sameSetName = (a: string, b: string): boolean => !!a.trim() && a.trim().toLowerCase() === b.trim().toLowerCase();
/** how Editor.openPatch placed a patch: a candidate of the open patch held it, it joined a set, a stored set came back
 *  with it, or it has a set of its own */
export type OpenHow = 'switched' | 'added' | 'reopened' | 'fresh';

const SVGNS = 'http://www.w3.org/2000/svg';
/** a tooltip with the range of the output it is about (ranges.ts) on a line of its own */
const withRange = (tip: string, m: ModuleInst, port: string): string => {
  const r = outputRange(m.type, port, m.params);
  return r ? `${tip}\nRange: ${r}` : tip;
};
/** a Page button held this long shows its list's first page while it is down (panel.c PAGE_HOLD_MS) */
const PAGE_HOLD_MS = 400;

/** a dock button's kind mark (board E): Toggle a power sign, Gate a pulse */
function kindMark(kind: ButtonKind | 'main'): SVGSVGElement {
  const svg = document.createElementNS(SVGNS, 'svg') as SVGSVGElement;
  svg.setAttribute('class', `pb-mark ${kind}`);
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('aria-hidden', 'true');
  const path = (d: string): void => { const e = document.createElementNS(SVGNS, 'path'); e.setAttribute('d', d); svg.append(e); };
  if (kind === 'main') { path('M6 1.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 1 1 0-9z'); path('M6 4.5a1.5 1.5 0 1 1 0 3a1.5 1.5 0 1 1 0-3z'); }
  else if (kind === 'bypass') { path('M6 1.5v4'); path('M3.3 3.6a4 4 0 1 0 5.4 0'); }
  else if (kind === 'page') { path('M3 1.5h6a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-6a1.5 1.5 0 0 1-1.5-1.5v-6a1.5 1.5 0 0 1 1.5-1.5z'); path('M4 4.5h4M4 7.5h4'); }
  else path('M1 9h3V3h4v6h3');
  return svg;
}
const HISTORY = 40;
/** an undo step: the patch (Editor.snap). Each candidate has its own steps (owner 2026-11-24): a switch is not a step */
type UndoStep = { s: string };
/** a logarithmic slider's value rounded to the parameter's step (a glide time to the ms, a cutoff to the Hz), not to a whole number */
function snapTo(pd: ParamDef, v: number): number {
  const step = pd.step ?? 0;
  const x = step > 0 ? Math.round(v / step) * step : v;
  return Math.min(pd.max, Math.max(pd.min, Number(x.toFixed(6))));
}

/** the frame around an expanded assembly: padding around its cards and the height of its header */
const FRAME_PAD = 12;
/** left / right: room inside the border for the inner half of the ribbons (ribbons.ts) */
const FRAME_PAD_X = 32;
const FRAME_HEAD = 30;
/** a poly assembly's frame: the settings strip under the header, and the width it needs */

/** a preset's load (#1545): the instrument's assembly and modules (the engines glide its rows and dip its sound for a
 *  stepped one), the preset's name, the preset, and the patch before it (main.ts sends a value-only load to a Live FM-1
 *  as rows, a drawer preset of another chain as the preset the FM-1 loads itself, D-1698) */
export interface PresetGlide { asm: number; members: number[]; name: string; preset: Preset; before: Patch }

export interface EditorEvents {
  /** structure changed (modules or cables): the engine needs the whole patch; `glide`: a preset's load (#1545) */
  onStructure(p: Patch, glide?: PresetGlide): void;
  /** another patch was opened (setPatch), before its onStructure */
  onLoad?(p: Patch): void;
  /** a knob moved: cheap update */
  onParam(id: number, name: string, value: number): void;
  /** an attenuverter of a parameter input moved (index 0 = p1, 1 = p2) */
  onAtt(id: number, index: number, value: number): void;
  /** a module's bypass switch (the structure is unchanged: the engine keeps its state) */
  onBypass(id: number, on: boolean): void;
  /** a Steps module's notes changed (#133, ModuleInst.notes), of pattern `pat` (0-based, #375), a Steps module muted (not saved) */
  onTrack?(id: number, notes: StepNote[] | undefined, pat: number): void;
  /** a DX7's voice changed (#1338, ModuleInst.voice as hex): the engines and a Live FM-1 take it without a reload (VOICE);
   *  without this handler the change goes out as onStructure */
  onVoice?(id: number, voice: string): void;
  /** the patch's pattern (0-based) or the song that plays (0 none) changed (#375: saved with the patch, no undo step) */
  onPattern?(pattern: number, song: number): void;
  /** song k's entries changed (0-based k) */
  onSong?(k: number, entries: SongEntry[]): void;
  onMute?(id: number, on: boolean): void;
  /** a drum track's row mutes changed (#1510, D-1551; row-mutes.ts words; runtime state: not saved, no undo step) */
  onRowMute?(id: number, rows: number[]): void;
  /** FILL held or let go (#674, a Steps card's fill button) */
  onFill?(on: boolean): void;
  /** the armed Steps track changed (#134; null: none) and what it plays (poly.ts trackTargets), or its cables changed */
  /** the armed set changed (#190): the armed devices, and what each plays by name (a Steps track: what it drives) */
  /** the armed set changed: the devices armed, what they play, and the devices armed with them (#418: the key sources in front) */
  onArm?(armed: DeviceKey[], plays: string[], through: string[]): void;
  /** REC on the armed track went on or off (#135) */
  onRec?(id: number, on: boolean): void;
  /** a note into a Steps track's instrument, to hear it (the roll's keys and notes, #136; vel 0..127, 0: let go) */
  onThru?(id: number, note: number, vel: number): void;
  /** a macro range of p1 / p2 (index 0 / 1) on a parameter changed or was removed (null) */
  onRange(id: number, index: number, name: string, range: Range | null): void;
  /** the transport (the Play switch: the Main module's run output and clock; editor state, not saved) */
  onTransport(on: boolean): void;
  /** a patch button of the Main module (PANEL_BUTTONS index) held / let go or switched */
  onButton?(i: number, on: boolean): void;
  /** the device page Main's knobs edit changed in the editor (a device key and page of devicesOf): the FM-1 can follow */
  onFocus?(device: string, page: number): void;
  /** cards were moved: positions changed, nothing the engine needs */
  onLayout(p: Patch): void;
  /** the displays drawn this time (after every rebuild): Scope screens with what is cabled into each input, envelope shapes */
  onScreens?(screens: ScreenSpec[], envs: EnvSpec[]): void;
  /** the level meters on the closed FX drawers drawn this time (after every rebuild, fx-meter.ts) */
  onFxMeters?(meters: FxMeterSpec[]): void;
  /** listening to one signal changed (#939, listen.ts): the outputs heard instead of the Output and their name; null: the Output */
  onListen?(srcs: ListenSource[] | null, label: string): void;
  /** MIDI learn (#1067): a row waits for its source (its name) or stopped waiting (null) */
  onLearn?(row: string | null): void;
  /** MIDI learn (#1067): the patch's mappings changed (learned, removed, a range, an undo): a linked FM-1 hears of it (MAP) */
  onMaps?(): void;
  /** the Output card's loudness readout (#940, loudness-view.ts), made again at every rebuild */
  outputReadout?(): HTMLElement;
  /** a Limiter card's gain reduction readout (#1019, limit-view.ts), made again at every rebuild */
  limitReadout?(id: number): HTMLElement;
  /** an FX drawer's + slot: the add list for that drawer, adding at chain position `at` (main.ts) */
  onAddEffect?(drawerId: number, at: number): void;
  /** a message for the status line */
  onError(msg: string): void;
  /** presets were saved (Save, Save as…, a card's preset menu) from `since` (Date.now() before): main.ts sends them to a
   *  linked FM-1 and offers Undo (preset-sync.ts presetsSaved) */
  onPresetsSaved?(saved: SavedPreset[], since: number): void;
  /** an older-version preset's "older version · Update" in a card's preset menu (D-1658): main.ts rewrites it for the
   *  version it was listed for and sends it on (preset-sync.ts updateOlder), with its line and Undo. The preset stored, or
   *  null on a name clash without `clash` (the menu then offers Replace "<name>" or Keep both, D-1659) */
  onUpdatePreset?(pr: ListedPreset, clash?: 'replace' | 'keep'): Preset | null;
  /** Restore factory took user preset `was` out at `since` (it is on the replaced presets' list): main.ts offers Undo */
  onFactoryRestored?(was: Preset, factory: Preset, since: number): void;
  /** Save as new instrument (owner 2026-12-02, Q21, D-1664) made instrument `name` of a card, `copied` presets copied
   *  onto it: main.ts says so and offers Undo (`undo` takes the fork's record and copies out and the card back) */
  onForked?(name: string, copied: number, undo: () => void): void;
  /** "save" on an assembly: put this definition into the library */
  onSaveAssembly(def: AssemblyDef): void;
  /** an assembly's Use as an effect… set `mode` (null: no longer an effect); the library's copy of that name follows (main.ts) */
  onEffectMode?(name: string, mode: ChainMode | null): void;
  /** undo or redo happened (the tutorial counts them) */
  onHistory?(kind: 'undo' | 'redo'): void;
  /** the candidates or the one heard changed (made, switched, renamed, deleted, put back, moved) */
  onSnapshots?(): void;
  /** the open patch's candidates are put away because another patch opens (candidate-store.ts keeps them, D-972) */
  onPutAway?(set: CandidateSet): void;
  /** a snapshot switch is about to happen (D-970): silence both engines on `p`, the patch on screen (voices let go, every
   *  tail cut), and the linked FM-1's notes; an ordinary edit never sends it */
  onSilence?(p: Patch): void;
  /** the patches the morph picker on the Main card offers as the B side (those of the same structure are listed) */
  morphCandidates?(like: Patch): { name: string; patch: Patch }[];
}

/** an SVG path through a cubic Bézier's four points */
/** how a cable leaves a jack: sideways, up (a docked jack) or down (a jack under a card's bottom edge) */
type CableEnd = 'side' | 'up' | 'down';
/** the straight run of a cable out of its jack at full slack, px */
const CABLE_STUB = 20;
/** the zoom's range (the wheel, pinch, fit and the sidebar's zoom slider): down to 2 %, where the blocks level shows any
 *  patch whole (D-1448; the names and blocks levels draw on a canvas, far-view.ts) */
export const ZOOM_MIN = 0.02;
export const ZOOM_MAX = 2;
/** a chain of cubic Béziers: a start point, then three points per segment */
const pathOf = ([a, ...rest]: { x: number; y: number }[]): string => {
  let d = `M${a.x},${a.y}`;
  for (let i = 0; i + 2 < rest.length; i += 3) d += ` C${rest[i].x},${rest[i].y} ${rest[i + 1].x},${rest[i + 1].y} ${rest[i + 2].x},${rest[i + 2].y}`;
  return d;
};

/** how far (px) beyond the jack's sides the strip a docked cable is drawn in over the panel reaches: none, so a cable
 * that bends away (to a module below the canvas's view) shows only its straight stub above the jack */
const CLIP_HALF = 0;
/** the screen px between a cable's mark by the jack (L+R, its gain and offset) and its input jack (placeMarks) */
const MARK_GAP = 12;
/** presses closer than this belong to one gesture (a double-click's two presses) */
const TYPE_GAP_MS = 400;
/** a gesture made without a pointer (arrow keys, the wheel) ends this long after its last change */
const GESTURE_IDLE_MS = 600;
/** a live P-lock recording sweep (#519 Q2, Editor.liveLock): the track, the row, the value it locks, the step it last
 * wrote, the timer that ends it (LIVE_LOCK_MS after its last change), what puts the row's control back */
type Sweep = { id: number; module: number; param: string; value: number; step: number; timer: number; done?: () => void };
type Pt = { x: number; y: number };
/** where a card's menu opens: a canvas point (a right-click's), or under the button that opened it (`from`: its next press
 *  closes it; `end`: the menu's right edge on the button's) */
type MenuAt = Pt & { from?: HTMLElement; end?: boolean };
/** the ARP menu's name for popover.ts (its button's next press closes it) */
const ARP_MENU = 'arp-menu';
/** the footprint of a new card for the free-spot search: a grid cell less its gutters */
const CARD_W = 300;
const CARD_H = 540;
/** the host's elements drawn over the canvas, which a new card is kept clear of (#175) */
const OVER_CANVAS = '.view-switch, .fm1-connect, .help-btn, #diff, .tutorial, .flaw-panel, .qp-panel';
/** how far each paste of the same clip lands from the last (down and right) */
const PASTE_STEP = 40;
/** the jacks a side edge of a card takes even with fewer rows (rows for jacks only); past its rows and these, the bottom strip */
const EDGE_JACKS = 4;
/** an input for a card's edge layout: its row element and which port it is (a parameter's dedicated input joins its row) */
type EdgePort = { el: HTMLElement; module: number; port: string };
/** a parameter for a card's edge layout: its row, its dedicated input, a column break before it, rows above it (a heading) */
/** `gap`: a new group (FM-1 page) starts at this row within its column, drawn as a divider above it */
type EdgeParam = { el: HTMLElement; input?: Target; col?: boolean; above?: HTMLElement[]; below?: HTMLElement[]; span?: number; gap?: boolean };
/** a section of the card being arranged, as drawn: its heading, its empty box (no rows), its pages' rows and their elements */
type ArrSec = { sec: Sec; col: number; index: number; head: HTMLElement | null; empty: HTMLElement | null; pages: { rows: ParamRef[]; drawn: ParamRef[]; els: HTMLElement[] }[] };
/** Arrange mode's state for one rebuild: the card's layout tree (arrange.ts), the sections as drawn, the overlay's line */
type ArrangeCtx = { a: AssemblyInst; layout: Layout; knob: KnobOf; body: HTMLElement; secs: ArrSec[]; transient: Sec | null; line: HTMLElement | null };
/** a place an arrange drag can land: a line from x1 to x2 at y (client coordinates), and what a drop there does */
type ArrSpot = { x1: number; x2: number; y: number; act: () => void };
type Box = { left: number; top: number; right: number; bottom: number };
/** the width of a page outline's handle strip, left of its rows (px) */
const ARR_HANDLE = 14;
/** a drop is judged by the card's header (where it is held), this far below its top */
const HEAD_Y = 15;
/** a touch held this long without moving is a long press */
const LONG_PRESS_MS = 500;

/** a card shown whole inside another element, never on the canvas by itself: an effect in an open FX drawer, or a child its
 *  collapsed parent shows as an embedded card (spec Model 6) */
type Embed = { drawer: AssemblyInst } | { embedIn: AssemblyInst };
/**
 * An FX drawer as drawn: closed, the plug on the card that shows the jacks its chain takes (`taps`: an instrument's
 * outputs on its right edge, the Output's l / r on its left), the FX tab with the chain on a wide canvas (fx-tab.ts), the
 * small plug with the chain on a strip under the card (`lip`) on a narrow one; open, the drawer with the effect cards.
 * `ends`: the drawer's own jacks on its far edge, the instrument's sound after its effects (or, for the Output drawer,
 * where sources come in). `layer`: the chain's dashed wires and copies of the cables over the drawer. `geom`: the last
 * layout, to skip unchanged.
 */
type DrawerView = {
  d: AssemblyInst; label: string; side: 'r' | 'l'; host: HTMLElement; taps: HTMLElement[];
  plug: HTMLElement | null; lip: HTMLElement | null; drawer: HTMLElement | null; ends: HTMLElement[]; layer: SVGSVGElement | null; geom: string;
};
/** what a drawer shows of a preset's change to it (presetDiff): while the preset is pointed at in its menu, or just after
 *  it loaded (while its note shows); each change's `effect` is the effect it is on now */
type FxMarks = { mode: 'preview' | 'loaded'; fx: EffectChange[] };
/** a drawn cable's path (or one of its inner lines, or its copy on a card), between the jacks it is drawn to; `origin`: the
 *  element its coordinates are in (the world, or the card) */
type CablePath = { path: SVGPathElement; from: HTMLElement; to: HTMLElement; origin: HTMLElement; cable?: Cable };
/** where a dragged effect would go: a drawer, at a gap of its chain, or at its end (`at` null: over the closed plug) */
type FxSpot = { id: number; at: number | null };
/** how the user's own assembly can sit in an FX drawer, as a menu's choice (fx-drawer.ts effectModes) */
const MODE_CHOICES: Record<ChainMode, { text: string; key: string }> = {
  stereo: { text: 'Stereo', key: 'its own L and R' },
  pair: { text: 'As an L/R pair', key: 'two copies, 2× CPU' },
  wet: { text: 'Wet, added to both sides', key: 'reverbs, echoes' },
};
/** FX drawer geometry, px (designs fxdrawer3 and fxdrawer4): the plug and the drawer start this far under the card's edge */
const FX_TUCK = 18;
/** the closed plug past the card's edge; an empty drawer's plug is thinner */
const FX_PLUG_W = 40;
const FX_PLUG_EMPTY_W = 30;
/** the band joining a plug's two lobes along their outer edge, round the free jack's window */
const FX_BAND = 7;
/** the open drawer starts this much below the card's top, so its outline stays under the card's corner; one that ends
 *  beside the card ends at least this much above its bottom, one that goes on below it at least FX_R below */
const FX_INSET = 10;
/** the strip beside the card where its other outputs' cables run down (without other outputs, a narrow one) */
const FX_GUTTER = 44;
const FX_GUTTER_BARE = 20;
/** the drawer's header, the space between effect cards, its corner radius */
const FX_HEAD = 30;
const FX_GAP = 30;
const FX_R = 10;
/** holding a dragged card over a closed plug this long springs the drawer open */
const FX_SPRING_MS = 450;
/** the drawer slides out from behind the card in this time */
const FX_SLIDE_MS = 200;
/** a canvas narrower than this opens drawers below their card, and shows a closed one as the small plug with its chain on
 *  a strip under the card instead of the FX tab */
const FX_NARROW = 760;
/** the note after a preset loaded into an instrument with a drawer stays this long (or until the next press) */
const FX_NOTE_MS = 5000;
/** how a closed drawer's row shows a preset's change to an effect (fxsound design C): new, changed (•), struck through */
const FX_MARK: Record<EffectChange['kind'], '' | 'new' | 'chg' | 'gone'> = { same: '', add: 'new', gone: 'gone', off: 'chg', on: 'chg', values: 'chg' };

/** a preset's change to one effect as its mark says it, before the load (`preview`) or after; '' none */
function changeText(c: EffectChange, preview: boolean): string {
  switch (c.kind) {
    case 'add': return preview ? '+ adds' : 'new';
    case 'gone': return '− removes';
    case 'off': return preview ? 'turns off' : 'switched off';
    case 'on': return preview ? 'turns on' : 'switched on';
    case 'values': return `${c.values} value${c.values === 1 ? '' : 's'}`;
    default: return '';
  }
}

/**
 * An open drawer's height beside its card (D-1342), layout px: `content`, its header, tallest effect card (or empty, its
 * drop target) and padding, at least down past the card's jack the drawer takes lowest (`lowestTap`, from the card's top;
 * the drawer starts FX_INSET below it). One that would end in the card's bottom corner goes on below the card, far enough
 * for its rounded corner to show there.
 */
export function drawerHeight(content: number, cardH: number, lowestTap: number): number {
  const h = Math.max(content, lowestTap - FX_INSET + 15);
  return h > cardH - 2 * FX_INSET ? Math.max(h, cardH - FX_INSET + FX_R) : h;
}

/** Main's jack captions on the dock that are shortened */
const DOCK_SHORT: Record<string, string> = { vel: 'vel', at: 'aft' };

/** the status line when ×2 or ÷2 changes nothing (D-838, D-841): the FM-1 bar's words (firmware/src/messages.h
 *  MSG_DOUBLE_*, MSG_HALVE_*); `full`: the patch's bytes */
export const RESIZE_REFUSED: Record<'double' | 'halve', Record<ResizeRefusal | 'full', string>> = {
  double: { steps: '64 STEPS MAX: NOT DOUBLED', notes: 'TOO MANY NOTES TO DOUBLE', locks: 'TOO MANY P-LOCKS TO DOUBLE', full: 'PATCH FULL: NOT DOUBLED' },
  halve: { steps: '1 STEP MIN: NOT HALVED', notes: 'TOO MANY NOTES TO HALVE', locks: 'TOO MANY P-LOCKS TO HALVE', full: 'PATCH FULL: NOT HALVED' },
};

export class Editor {
  /** Refreshed from the active device; offline editing uses conservative memory admission. */
  bufferAllocation: BufferAllocation = 0;
  patch: Patch;
  /** the selected modules (shift-click or a rubber band); "Make assembly" groups them, dragging one moves all */
  readonly selected = new Set<number>();
  /** the selected assemblies (collapsed cards and expanded frames): they move, duplicate and delete with the modules */
  readonly selectedAsm = new Set<number>();
  /** the selected comment boxes (#518), by comment id */
  readonly selectedComments = new Set<number>();
  /** the comment boxes drawn in this rebuild, by comment id */
  private commentEls = new Map<number, HTMLElement>();
  /** assemblies expanded in this session: the first expansion tidies the inside (#37) */
  private expandedOnce = new Set<number>();
  /** how far cables sag, 0 (taut, the default) .. 1: the sidebar's setting */
  slack = 0;
  /** the sidebar sliders whose thumbs are jacks (cable slack, zoom): Patch.slackFrom / zoomFrom; set by the host */
  readonly sideThumbs = new Map<SideKey, HTMLElement>();
  /** the cables from their sources to those thumbs: in their own layer over the whole window, so they cross the sidebar */
  private sideLayer: SVGSVGElement | null = null;
  /** the patch's slack source (Patch.slackFrom) as it plays: added to `slack` */
  private slackMod = 0;
  private slackFrame = 0;
  /** the sag the cables are drawn with: the setting plus the source's signal, 0 .. 1.5 */
  private get sway(): number {
    return Math.min(1.5, Math.max(0, this.slack + this.slackMod));
  }
  private modulesEl: HTMLElement;
  private svg: SVGSVGElement;
  /** the hovered cable's glow, over the cards (index.html #cable-glow) */
  private glowLayer: SVGSVGElement | null = null;
  private preview: SVGSVGElement;
  private world: HTMLElement;
  /** #canvas-space: the scroll space's element */
  private spaceEl: HTMLElement;
  private ports = new Map<string, HTMLElement>();
  private cards = new Map<number, HTMLElement>();
  private frames = new Map<number, HTMLElement>();
  /** the collapsed assembly cards on the canvas */
  private containers = new Map<number, HTMLElement>();
  /** the cards shown whole inside another element: effects in open FX drawers, children embedded on a parent's card */
  private embeds = new Map<number, HTMLElement>();
  /** the FX drawers drawn in this rebuild, by drawer id */
  private drawerViews = new Map<number, DrawerView>();
  /** a closed drawer's plug, standing in for its effects' jacks: the modulation cables into them end on it */
  private fxAnchors = new Map<number, HTMLElement>();
  /** an instrument's other outputs beside its open drawer: their cables run down the gutter (`k`: which lane) */
  private gutterJacks = new Map<HTMLElement, { v: DrawerView; k: number }>();
  /** drawers just opened: drawn shut, then slid out */
  private sliding = new Set<number>();
  /** a drag that can drop an effect into a drawer: the spot under the pointer, the spring-open timer, the drawer it opened */
  private fxDrag: { spot: FxSpot | null; timer: number; sprung: number | null } = { spot: null, timer: 0, sprung: null };
  /** each drawer's preview of a preset pointed at in its menu, or the marks of the one just loaded, by drawer id */
  private fxMarks = new Map<number, FxMarks>();
  /** the note after a preset loaded (with Undo): it goes after FX_NOTE_MS or at the next press */
  private fxNote: { el: HTMLElement; drop: () => void } | null = null;
  /** the canvas was narrow (FX_NARROW) at the last rebuild: drawers are drawn again when that changes */
  private fxNarrow = false;
  /** the closed drawers' level meters drawn this time (onFxMeters) */
  private fxMeters: FxMeterSpec[] = [];
  /** the pointer during a card drag (client px) */
  private dragPointer: Pt | null = null;
  private drag: { path: SVGPathElement; cancel: () => void } | null = null;
  private sliderPorts: { m: ModuleInst; pd: ParamDef; jack: HTMLElement; ticks: (t: { knob: string; unit: number }[]) => void }[] = [];
  private cablePaths: CablePath[] = [];
  private stack: string[] = [];
  private routingOpen = new Set<string>();
  /** the current candidate's undo steps (owner 2026-11-24: undo is per candidate; a switch is not a step) */
  private history: UndoStep[] = [];
  private future: UndoStep[] = [];
  /** the other candidates' undo steps, by letter (this session, the open patch's candidates only) */
  private stacks = new Map<string, { history: UndoStep[]; future: UndoStep[] }>();
  /** the rows' live displays; `update` says whether the row's `jack` (the thumb, selector or switch cables end on) moved */
  private parameterDisplays: { id: number; update: (values: Record<string, number> | null) => boolean; jack?: HTMLElement; el?: HTMLElement }[] = [];
  /** the patch's devices (pages.ts) and the page Main's knobs K1..K4 edit: the dock's DEVICE / PAGE pickers or a click on a
   * row choose it, the FM-1 too with Live on */
  devices: Device[] = [];
  focus: { device: string; page: number } | null = null;
  /** the dock's knob column (re-filled when the focus moves) and its dials, K1..K4 */
  private focusCol: HTMLElement | null = null;
  /** the knobs' binding jacks on the dock's top edge (the dotted wires to the focused rows start there) */
  private knobJacks: HTMLElement[] = [];
  /** the dock's button column, whose SVG holds the traces from the patch buttons to their jacks */
  private buttonCol: HTMLElement | null = null;
  private dials: HTMLElement[] = [];
  /** the dotted lines from the dials to the rows they turn, over everything */
  private bindLayer: SVGSVGElement | null = null;

  /** Display only: never write telemetry into the patch, undo history, or parameter callbacks. */
  showParameterValues(values: ParameterValues | null): void {
    if (values && (this.drag || this.armed)) return; // Keep drop targets still while patching.
    this.showDisplays(new Map(values?.map((m) => [m.id, m.params])));
  }

  /** the rows of module `id` (every module's when omitted) show `values` (their base values where it has none); the cables
   *  and the dials' lines at a jack that moved follow, every other cable keeps its path */
  private showDisplays(values: Map<number, Record<string, number>>, id?: number): void {
    const moved = new Set<HTMLElement>();
    for (const d of this.parameterDisplays) if ((id === undefined || d.id === id) && d.update(values.get(d.id) ?? null) && d.jack) moved.add(d.jack);
    if (moved.size) this.jacksMoved(moved);
  }

  /**
   * `dock`: where the Main module lives (the panel above the keyboard) instead of a card. Every patch has one Main there;
   * it cannot be removed. Cables from its jacks run off the bottom of the canvas to the panel.
   */
  constructor(private canvas: HTMLElement, patch: Patch, private ev: EditorEvents, private dock: HTMLElement | null = null) {
    this.patch = patch;
    if (dock) ensureMain(this.patch, DEFS);
    this.modulesEl = canvas.querySelector('#modules')!;
    this.svg = canvas.querySelector('#cables')! as unknown as SVGSVGElement;
    this.preview = canvas.querySelector('#patch-preview')! as unknown as SVGSVGElement;
    this.glowLayer = canvas.querySelector('#cable-glow') as unknown as SVGSVGElement | null;
    this.world = canvas.querySelector('#patch-world')!;
    // the cables' marks (#1141, #1475): their own layer over the cards, so a card never hides one
    this.markLayer = document.createElementNS(SVGNS, 'svg') as SVGSVGElement;
    this.markLayer.setAttribute('class', 'cables cable-marks');
    this.markLayer.setAttribute('aria-hidden', 'true');
    this.world.append(this.markLayer);
    this.spaceEl = canvas.querySelector('#canvas-space')!;
    this.report(fixAssemblies(this.patch, DEFS));
    this.snaps = Snapshots.fresh(this.patch);
    new ResizeObserver(() => {
      this.sizeCanvas();
      this.positionCables();
      if (this.drawerViews.size && this.narrowCanvas() !== this.fxNarrow) this.rebuild();   // (the tab or the plug and its strip)
    }).observe(canvas);
    if (dock) {
      // the docked jacks stay put while the canvas scrolls under them: their cables follow, once a frame (positionViewCables);
      // the scroll a zoom step makes itself finds them placed already
      canvas.addEventListener('scroll', () => { if (this.viewKey() !== this.viewPlaced) this.viewMoved(); }, { passive: true });
      dock.addEventListener('scroll', () => this.viewMoved(), { passive: true, capture: true });
      new ResizeObserver(() => this.positionCables()).observe(dock);
    }
    // the far levels' canvas follows the view (it is drawn against the window)
    canvas.addEventListener('scroll', () => this.drawFarSoon(), { passive: true });
    new ResizeObserver(() => this.drawFarSoon()).observe(canvas);
    document.fonts.addEventListener('loadingdone', () => {
      this.layoutFrames(); this.sizeCanvas(); this.positionCables(); this.placeValues();
    });
    canvas.addEventListener('pointerdown', (e) => this.rubberBand(e));
    // right-click on the empty canvas: its menu (Add comment, #518); a right-drag pans instead (mousePan, #1075)
    canvas.addEventListener('contextmenu', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('.module, .fhead, .comment-box, .ctx, button, input, select, textarea, a')) return;
      e.preventDefault();
      const w = this.world.getBoundingClientRect();
      const at = { x: (e.clientX - w.left) / this.zoom, y: (e.clientY - w.top) / this.zoom };
      this.popMenu([{ text: 'Add comment', run: () => this.addComment(at) }], at);
    });
    canvas.addEventListener('pointermove', (e) => { this.hover = e.pointerType === 'mouse' ? { x: e.clientX, y: e.clientY } : null; });
    // the mouse leaving the canvas forgets it, except for a dialog opened over it (Commands, by Ctrl/Cmd+K) or a click elsewhere
    canvas.addEventListener('pointerleave', (e) => {
      const to = e.relatedTarget instanceof Element ? e.relatedTarget : null;
      if (!(to ? to.closest('dialog[open]') : document.querySelector('dialog[open]'))) this.hover = null;
    });
    window.addEventListener('pointerdown', (e) => { if (!(e.target instanceof Node && canvas.contains(e.target))) this.hover = null; }, true);
    this.touchGestures();
    this.mousePan();
    this.wheelNav();
    const raise = (event: Event): void => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const card = target.closest<HTMLElement>('.module, .frame');
      if (card) this.raiseCard(card);
    };
    canvas.addEventListener('pointerdown', raise, true);
    window.addEventListener('pointerdown', () => { this.pointerHeld = true; }, true);
    const release = (): void => {
      this.pointerHeld = false;
      if (this.gesture !== null) window.setTimeout(() => { if (!this.pointerHeld) this.endGesture(); }); // after the control's own pointerup
    };
    for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, release, true);
    window.addEventListener('blur', release);
    canvas.addEventListener('focusin', raise);
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (!(e.metaKey || e.ctrlKey) || (k !== 'z' && !(k === 'y' && e.ctrlKey && !e.metaKey))) return;
      if (!this.canvas.checkVisibility() || document.querySelector('dialog[open], [popover]:popover-open')) return;
      const t = e.target as HTMLElement | null;
      if (t && isTextEntry(t)) return; // a text field's own undo
      e.preventDefault();
      if (e.shiftKey || k === 'y') this.redo();
      else this.undo();
    });
    this.rebuild();
    canvas.addEventListener('scroll', () => {
      // the endless canvas: a view near an edge of the scroll space gets more room (the camera stays)
      if (this.shown && nearEdge(this.space, this.viewRect())) this.sizeCanvas();
      this.queueView();
    }, { passive: true });
    this.restoreView();
  }

  /**
   * Open `p`, another patch. Its candidates are `set` (candidate-store.ts, whose current candidate `p` is), or a fresh set
   * of `p` alone as A. The candidates on screen are put away first (onPutAway), so opening never throws them away (D-972);
   * undo starts afresh.
   */
  setPatch(p: Patch, set?: CandidateSet): void {
    this.leaveLoad();
    this.ev.onPutAway?.(this.exportSet());
    this.patch = p;
    if (this.dock) ensureMain(this.patch, DEFS);
    this.report(fixAssemblies(this.patch, DEFS));
    this.history = [];
    this.future = [];
    this.stacks.clear();
    this.snaps = set ? Snapshots.of(set) : Snapshots.fresh(this.patch);
    this.snaps.shown.patch = JSON.stringify(this.patch);
    this.madeNow = null;
    this.load();
  }

  /** what the patch on screen started (cursor entry, the armed track and the roll belong to the patch they started in) ends */
  private leaveLoad(): void {
    stopEntry();
    this.armTrack(null);
    this.closeRoll();
    this.dropGesture();
  }

  /** `this.patch` loads as an opened patch does: on screen afresh, on its home device, and to the engines and the FM-1 whole
   *  (onLoad, onStructure) */
  private load(): void {
    this.ev.onSnapshots?.();
    this.stopListening();   // (another patch's module of the same id is another signal)
    this.routingOpen.clear();
    this.alsoSent.clear();   // (another patch's row of the same module id is another row)
    this.stack = [];
    this.selected.clear();
    this.selectedAsm.clear();
    this.selectedComments.clear();
    this.expandedOnce.clear();
    // a patch opens on its home device (D-217), as the FM-1 opens it: a device key is a module or assembly id, so the last
    // patch's focus could name a device of this one (Main is m1 in every patch) and sent the FM-1 there after the upload (#496)
    this.focus = null;
    this.rebuild();
    this.untangle();
    this.restoreView();
    this.ev.onLoad?.(this.patch);
    this.ev.onStructure(this.patch);
  }

  // ---- the patch remembers where it was looked at (Patch.view): the user's zoom and the canvas's scroll, in layout pixels
  /** the user's zoom: a source on the zoom slider (a live zoom) moves `zoom` but is not remembered */
  private userZoom = 1;
  private viewTimer = 0;
  /** set while a patch's view is put back: the zoom that causes is not the user's gesture (the tutorial's zoom step) */
  restoring = false;

  /** a patch opens where it was last looked at; one without a view (a factory patch, an example) opens with every card in
   *  view, as Fit shows it, and gets a view of its own on the next move */
  private restoreView(): void {
    const v = this.patch.view;
    clearTimeout(this.viewTimer);
    this.restoring = true;
    try {
      if (v) this.setZoom(v.zoom);
      else this.zoomToFit();
    } finally {
      this.restoring = false;
    }
    if (v) this.sizeCanvas({ x: v.x, y: v.y });
    else clearTimeout(this.viewTimer);
  }

  private queueView(): void {
    clearTimeout(this.viewTimer);
    this.viewTimer = window.setTimeout(() => this.stampView(), 300);
  }

  /** write the current view into the patch, saved like a layout change (no undo step, no engine reload) */
  private stampView(): void {
    const cam = this.camera;
    const v = { zoom: this.userZoom, x: Math.round(cam.x), y: Math.round(cam.y) };
    const o = this.patch.view;
    if (o && o.zoom === v.zoom && o.x === v.x && o.y === v.y) return;
    this.patch.view = v;
    this.ev.onLayout(this.patch);
  }

  private report(msgs: string[]): void {
    if (msgs.length) this.ev.onError(msgs.join('; '));
  }

  /** the mouse over the canvas (client px), for placing a new card near it; null when it is elsewhere */
  private hover: Pt | null = null;

  /** the canvas's view in patch layout pixels (what is scrolled into sight, at the zoom) */
  private viewRect(): Rect {
    const c = this.canvas, z = this.zoom, cam = this.camera;
    return { x: cam.x, y: cam.y, w: c.clientWidth / z, h: c.clientHeight / z };
  }

  /** the host's controls and panels drawn over the canvas (the view switch, ?, the diff, the tutorial card), in patch layout px */
  private overlays(): Rect[] {
    const w = this.world.getBoundingClientRect(), c = this.canvas.getBoundingClientRect();
    const out: Rect[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(OVER_CANVAS)) {
      const r = el.getBoundingClientRect();
      const x0 = Math.max(r.left, c.left), x1 = Math.min(r.right, c.right), y0 = Math.max(r.top, c.top), y1 = Math.min(r.bottom, c.bottom);
      if (x1 <= x0 || y1 <= y0) continue; // hidden, or beside the canvas
      out.push({ x: (x0 - w.left) / this.zoom, y: (y0 - w.top) / this.zoom, w: (x1 - x0) / this.zoom, h: (y1 - y0) / this.zoom });
    }
    return out;
  }

  /**
   * Where the next card goes (#175); `w` = its width. In view: the free grid cell nearest the mouse when it is over the
   * canvas, else nearest the view's centre, clear of every visible card, container, frame and the panels over the canvas
   * (freeSpotNear); with none free in view, the nearest one outside (`scrollToCard` then brings it in). A patch with only Main
   * and the Output (a new patch, the engine start screen) keeps the first free cell from the top left, beside the Output.
   */
  private slot(w = CARD_W): Pt {
    const rect = (el: HTMLElement): Rect => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
    const occupied = [...this.cards.values(), ...this.containers.values(), ...this.frames.values()].map(rect);
    // before the first layout the elements have no size: fall back to the model's positions
    if (occupied.some((r) => !r.w)) {
      const hidden = hiddenModules(this.patch);
      const hiddenAsm = hiddenAssemblies(this.patch);
      occupied.length = 0;
      for (const m of this.patch.modules) if (!hidden.has(m.id)) occupied.push({ x: m.x, y: m.y, w: CARD_W, h: CARD_H });
      for (const a of assembliesOf(this.patch)) if (!a.open && !hiddenAsm.has(a.id)) occupied.push({ x: a.x, y: a.y, w: cardWidth(a.params), h: CARD_H });
    }
    const empty = !assembliesOf(this.patch).length && this.patch.modules.every((m) => EXCLUDED_TYPES.has(m.type));
    const view = this.viewRect();
    if (empty || !view.w || !view.h) return freeSpot(occupied, w, CARD_H);
    const z = this.zoom, wr = this.world.getBoundingClientRect();
    const origin = this.hover ? { x: (this.hover.x - wr.left) / z, y: (this.hover.y - wr.top) / z } : { x: view.x + view.w / 2, y: view.y + view.h / 2 };
    return freeSpotNear([...occupied, ...this.overlays()], w, CARD_H, view, origin);
  }

  /** scroll just enough to show a new card (its element, else `fallback`), its top left first when it is larger than the view */
  private scrollToCard(el: HTMLElement | undefined, fallback: Rect): void {
    const r = el?.offsetWidth ? { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight } : fallback;
    const v = this.viewRect(), PAD = 12;
    const axis = (pos: number, len: number, at: number, size: number): number => {
      const a = pos - PAD, b = pos + len + PAD;
      if (b - a > size || a < at) return a;
      return b > at + size ? b - size : at;
    };
    const x = axis(r.x, r.w, v.x, v.w), y = axis(r.y, r.h, v.y, v.h);
    if (x !== v.x || y !== v.y) this.sizeCanvas({ x, y });
  }

  add(type: string): void {
    const at = this.slot();
    let id = -1;
    let note = '';
    if (this.change(() => {
      const m = addModule(this.patch, DEFS[type], at.x, at.y);
      id = m.id;
      note = this.lineNote(m);
    })) this.scrollToCard(this.cards.get(id), { ...at, w: CARD_W, h: CARD_H });
    if (note) showToast(note, 6000);
  }

  /** a new line-type module (patchbin.ts LINE_TYPES) and the FM-1's memory: a Delay takes the length that is left
   * when its default does not fit; what to say when the memory is full ('' while it fits) */
  private lineNote(m: ModuleInst): string {
    if (!LINE_TYPES.includes(m.type)) return '';
    if (m.type === 'delay' && !lineBudget(this.patch, this.bufferAllocation).fits) {
      const room = delayRoom(this.patch, m.id, this.bufferAllocation);
      if (room) {
        m.params.length = room;
        return `This Delay's length is ${room} ms: the rest of the FM-1's memory is taken. Its length row sets it.`;
      }
    }
    return lineBudget(this.patch, this.bufferAllocation).fits ? '' : `${linesAdvice(this.patch, m.id, this.bufferAllocation)} Until then this is a sandbox patch: it plays here, not on the FM-1.`;
  }

  /** put a saved assembly into the patch; an engine comes wired to Main's keys and, while nothing feeds it, the Output (one undo step) */
  insert(def: AssemblyDef): void {
    const w = cardWidth(def.params);
    const at = this.slot(w);
    let wired: Wired | null = null;
    let id = -1;
    if (!this.change(() => {
      const a = insertAssembly(this.patch, DEFS, def, at.x, at.y);
      id = a.id;
      if (defIsEngine(def)) wired = wireEngine(this.patch, a);
    })) return;
    this.scrollToCard(this.containers.get(id) ?? this.frames.get(id), { ...at, w, h: CARD_H });
    this.ev.onError(wired ? wiredText(def.name, wired) : `"${def.name}" inserted. Knob assignments (K1..K4) are not kept: tick them in the patch.`);
  }

  /** group the selected modules into a new assembly */
  makeAssembly(): void {
    const set = this.dragSet();
    if (!set.mods.length && !set.asms.length) return this.ev.onError('select the modules first: shift-click them, or drag a box on the canvas');
    // a patch's own modules never go into a building block: they stay outside, the rest is grouped
    const ids = set.mods.filter((m) => !EXCLUDED_TYPES.has(m.type)).map((m) => m.id);
    if (!ids.length && !set.asms.length) return this.ev.onError('the Main panel and the Output stay outside an assembly: select other modules');
    const name = window.prompt('Name of the assembly', 'assembly')?.trim();
    if (!name) return;
    const kept = ids.length < set.mods.length;
    // selected assemblies become children of the new one (it may hold assemblies only)
    if (this.change(() => makeAssembly(this.patch, ids, name, set.asms.map((a) => a.id)))) {
      this.selected.clear();
      this.selectedAsm.clear();
      if (kept) this.ev.onError('Main and Output stay outside');
    }
  }

  // ---- voices outside assemblies (auto-voices.ts, D-1270)

  /**
   * A change that makes cables (a drag or a click between jacks, Quick patch): a new cable from a Voicing that lands on a
   * top-level module makes what it plays per voice (auto-voices.ts makeVoices), in the same undo step, and a notice says
   * so with Undo.
   */
  cabling(fn: () => unknown): boolean {
    let said: VoicesResult[] = [];
    const ok = this.change(() => {
      const had = new Set(this.patch.cables);
      fn();
      const from = new Map<ModuleInst, number[]>();
      for (const c of this.patch.cables) {
        if (had.has(c) || assemblyOf(this.patch, c.to.module)) continue;
        const v = this.patch.modules.find((m) => m.id === c.from.module && m.type === ALLOC);
        if (v) from.set(v, [...(from.get(v) ?? []), c.to.module]);
      }
      said = [...from].map(([v, ids]) => makeVoices(this.patch, DEFS, v, ids)).filter((r): r is VoicesResult => !!r);
      for (const r of said) if (r.kind !== 'limit') this.keepOnCanvas(r.asm);
    });
    if (ok && said.length) this.voicesMade(said);
    return ok;
  }

  /** the offer when a patch opens with a Voicing that feeds plain modules (main.ts loadNamed): its text and what accepting
   *  does (one undo step); null: none. Nothing changes until it is accepted */
  voicesOffer(): { text: string; run: () => void } | null {
    const offers = voicesOffers(this.patch);
    const n = offers.reduce((s, o) => s + o.modules.length, 0);
    if (!n) return null;
    const ids = offers.map((o) => o.voicing.id);
    return {
      text: `Make these ${n} module${n === 1 ? '' : 's'} polyphonic? A Voicing feeds them; each voice costs CPU.`,
      run: () => {
        let said: VoicesResult[] = [];
        if (this.change(() => {
          said = ids.flatMap((id) => {
            const v = this.patch.modules.find((m) => m.id === id && m.type === ALLOC);
            const r = v && makeVoices(this.patch, DEFS, v);
            return r ? [r] : [];
          });
          for (const r of said) if (r.kind !== 'limit') this.keepOnCanvas(r.asm);
        }) && said.length) this.voicesMade(said);
      },
    };
  }

  /** after makeVoices: what each voices frame covers is pushed aside, as when a frame is expanded (#206; its members stay
   *  where they are), and one notice says what happened, with Undo when it is the last undo step (a Quick patch chain is one
   *  step when it ends) */
  private voicesMade(results: VoicesResult[]): void {
    const frames = results.flatMap((r) => (r.kind === 'limit' ? [] : [r.asm.id]));
    for (const id of frames) this.expandedOnce.add(id);
    this.settleOpened(frames, []);
    const p = this.patch;
    const names = (ids: number[]): string => ids.map((id) => {
      const m = p.modules.find((x) => x.id === id);
      return m ? moduleTitle(m, DEFS[m.type].label) : '';
    }).join(', ');
    const text = results.map((r) => {
      if (r.kind === 'limit') return `${names(r.modules)} stay one voice: the FM-1 plays at most ${MAX_POLY} poly groups, and this patch has ${MAX_POLY}.`;
      const voices = allocatorOf(p, r.asm)?.params.voices ?? 1;
      const left = r.left.map((l) => ` ${names([l.module])} stays out: ${l.why}.`).join('');
      return (r.kind === 'made'
        ? `${names(r.modules)} play ${voices} voices now: the "${r.asm.label}" frame around them is a poly assembly. Drag a card in or out to change what plays per voice; poly off goes back to one voice.`
        : `${names(r.modules)} joined "${r.asm.label}": per voice too.`) + left;
    }).join(' ');
    if (!results.some((r) => r.kind !== 'limit') || this.chain !== null) return showToast(text, 10000);
    const step = this.history[this.history.length - 1];
    showUndo(text, () => {
      if (this.history[this.history.length - 1] === step) this.undo();
      else this.ev.onError('Other changes came after the voices were made: undo them first with Undo');
    });
  }

  // ---- undo
  // Snapshots of the patch. A structural change (`change`) is one step; an edit by a control (a slider drag, a switch, a
  // card drag, a run of arrow keys) is a gesture: `touch` before its first change keeps the patch as it was, and the
  // gesture becomes one step when the pointer is let go, or GESTURE_IDLE_MS after its last change without a pointer.

  /** the patch as an undo snapshot: without the view (zoom, scroll), the keyboard's octave and the name, which undo leaves alone */
  private snap(): string {
    const { view: _view, octave: _octave, name: _name, ...rest } = this.patch;
    return JSON.stringify(rest);
  }

  /** a snapshot as the patch, keeping the current view and octave */
  private revive(s: string): Patch {
    const p = JSON.parse(s) as Patch;
    p.name = this.patch.name;
    if (this.patch.view) p.view = this.patch.view;
    if (this.patch.octave !== undefined) p.octave = this.patch.octave;
    return p;
  }

  /** one undo step from `before` (a snap) to now, if anything changed; inside an open gesture the gesture's step covers it,
   *  inside Quick patch's open chain the chain's step does (beginStep). A step that changed an instrument's structure
   *  records it as a new version of that instrument (instrument.ts recordEdits, D-1651) */
  private commit(before: string): boolean {
    if (before === this.snap()) return false;
    if (this.gesture !== null || this.chain !== null) return true;
    this.history.push({ s: before });
    if (this.history.length > HISTORY) this.history.shift();
    this.future = [];
    try {
      recordEdits(JSON.parse(before) as Patch, this.patch);
    } catch {
      // (a patch the recording cannot read: its instruments' identities are found by their structure)
    }
    return true;
  }

  /** the patch before a discrete change (a snap): a gesture of keys or the wheel still open ends first, so the two stay
   * separate steps; a pointer gesture stays open (a drag's drop into a frame is part of the drag) */
  private mark(): string {
    if (this.gesture !== null && !this.gesturePointer) this.endGesture();
    return this.snap();
  }

  /** the patch before the open gesture's first change (null: none open) */
  private gesture: string | null = null;
  /** the open gesture began with a pointer down (it ends at the release, not on a timer) */
  private gesturePointer = false;
  private gestureTimer = 0;
  /** a pointer is down somewhere: a gesture it makes ends when it is let go */
  private pointerHeld = false;

  /** a control is about to change the patch: open a gesture, or keep the open one going */
  touch(): void {
    if (this.gesture !== null && !this.gesturePointer && this.pointerHeld) this.endGesture(); // keys, then a drag: two steps
    if (this.gesture === null) {
      this.gesture = this.snap();
      this.gesturePointer = this.pointerHeld;
    }
    window.clearTimeout(this.gestureTimer);
    if (!this.pointerHeld) this.gestureTimer = window.setTimeout(() => this.endGesture(), GESTURE_IDLE_MS);
  }

  /** close the open gesture: one undo step if it changed anything */
  endGesture(): void {
    window.clearTimeout(this.gestureTimer);
    const before = this.gesture;
    this.gesture = null;
    if (before !== null) this.commit(before);
  }

  /** drop an open gesture (and an open chain) without a step (the patch was replaced) */
  private dropGesture(): void {
    window.clearTimeout(this.gestureTimer);
    this.gesture = null;
    this.chain = null;
  }

  /** Quick patch's open chain (#1091): the patch before it; its changes are one undo step when it ends */
  private chain: { s: string } | null = null;

  /** open one undo step for every change until the returned function is called (a Quick patch chain); an undo or another
   *  patch in between drops it, and the function then does nothing */
  beginStep(): () => void {
    this.endGesture();
    const step = { s: this.snap() };
    this.chain = step;
    return () => {
      if (this.chain !== step) return;
      this.endGesture();
      this.chain = null;
      this.commit(step.s);
    };
  }

  undo(): void {
    if (this.gesture !== null && this.pointerHeld) return; // not in the middle of a drag: it would go on moving a replaced patch
    this.endGesture();
    this.endPass(); // (a pass being recorded is a step of its own)
    const e = this.history.pop();
    if (e === undefined) return this.ev.onError(`nothing to undo${this.snaps.list.length > 1 ? ` on ${this.snaps.current}: each candidate has its own undo` : ''}`);
    this.future.push({ s: this.snap() });
    this.restore(e.s);
    this.ev.onHistory?.('undo');
  }

  redo(): void {
    if (this.gesture !== null && this.pointerHeld) return;
    this.endGesture();
    this.endPass(); // (a pass being recorded is a step of its own)
    const e = this.future.pop();
    if (e === undefined) return this.ev.onError(`nothing to redo${this.snaps.list.length > 1 ? ` on ${this.snaps.current}` : ''}`);
    this.history.push({ s: this.snap() });
    this.restore(e.s);
    this.ev.onHistory?.('redo');
  }

  /** a structural change from outside (the tutorial's "do it for me"): undoable like the editor's own */
  transact(fn: () => unknown): boolean {
    return this.change(fn);
  }

  /** select a module where it shows: itself, or the outermost collapsed assembly that hides it */
  reveal(id: number): void {
    let hidden: AssemblyInst | undefined;
    for (let a = assemblyOf(this.patch, id); a; a = parentOf(this.patch, a.id)) if (!a.open) hidden = a;
    if (!hidden) return this.selectOnly([id]);
    this.selected.clear();
    this.selectedAsm.clear();
    this.selectedAsm.add(hidden.id);
    this.rebuild();
  }

  /** select exactly these modules */
  selectOnly(ids: number[]): void {
    this.selected.clear();
    this.selectedAsm.clear();
    this.selectedComments.clear();
    for (const id of ids) this.selected.add(id);
    this.rebuild();
  }

  private restore(s: string): void {
    this.fxMarks.clear();
    this.dropNote();
    this.dropGesture();
    this.patch = this.revive(s);
    if (!this.patch.slackFrom) this.slackMod = 0;
    // an assembly the undo closed again tidies on its next first expansion (its tidied layout went with the step)
    for (const a of assembliesOf(this.patch)) if (!a.open) this.expandedOnce.delete(a.id);
    this.selected.clear();
    this.selectedAsm.clear();
    this.selectedComments.clear();
    this.rebuild();
    this.ev.onStructure(this.patch);
  }

  /** the modules of the instrument a preset is loading into (loadPreset), for the next change's onStructure (#1545) */
  private glideNext: Omit<PresetGlide, 'before'> | undefined;

  /**
   * A structural change: run it, keep the assemblies consistent, remember the previous state for undo, redraw and tell
   * the host. An error undoes the change and goes to the status line. Returns whether something changed.
   */
  private change(fn: () => unknown): boolean {
    const glide = this.glideNext;
    this.glideNext = undefined;
    const before = this.mark();
    const inDrawers = (): AssemblyInst[] => drawers(this.patch).flatMap((d) => effectsOf(this.patch, d));
    const had = new Set(inDrawers().map((e) => e.id));
    try {
      fn();
    } catch (e) {
      this.patch = this.revive(before);
      this.rebuild();
      this.ev.onError(String((e as Error).message ?? e));
      if (e instanceof PinsInUse) this.flash(e.cables);
      return false;
    }
    this.report(reconcileAll(this.patch, DEFS).map((l) => `assembly "${l}" is empty and was removed`));
    syncTied(this.patch, DEFS);   // (what a card row sets follows its first: a cable, a route or a range made on it, #357)
    if (!this.commit(before)) return false;
    this.rebuild();
    this.ev.onStructure(this.patch, glide && { ...glide, before: this.revive(before) });
    // an effect that came into a drawer and would go silent when switched off says so, with the fix (D-1443)
    for (const e of inDrawers()) {
      const why = had.has(e.id) ? null : passThroughProblem(this.patch, e);
      if (why) {
        showAction(passThroughText(why), passThroughAction(this.patch, e)!, () => this.fixPassThrough(e.id), 12000);
        break;
      }
    }
    return true;
  }

  /** an effect made to pass its input when switched off (fx-drawer.ts fixPassThrough: its Maths swapped for
   *  Attenuverters, or the pass-through Mixer): one undo step */
  private fixPassThrough(id: number): void {
    const a = assemblyById(this.patch, id);
    if (a) this.change(() => fixPassThrough(this.patch, a));
  }

  /** the ⋯ item that makes an effect pass its input when switched off, while it would go silent (D-1443) */
  private passFixItems(a: AssemblyInst): MenuItem[] {
    const fix = passThroughAction(this.patch, a);
    return fix ? [{ text: fix, run: () => this.fixPassThrough(a.id) }] : [];
  }

  private key(id: number, port: string, dir: 'out' | 'in'): string {
    return `${id}:${dir}:${port}`;
  }

  // ---- building the canvas

  rebuild(): void {
    this.cancelArm();
    this.chips.clear();
    if (this.listening?.srcs.some((s) => !DEFS[this.patch.modules.find((m) => m.id === s.module)?.type ?? '']?.outputs.some((q) => q.name === s.port))) this.stopListening();   // (its module went)
    if (this.armedSet.size) {
      const kept = keepArmed(this.patch, this.armedSet);
      if (kept.length !== this.armedSet.size) this.setArmed(kept); // (a device went, or lost its keys input)
      else this.ev.onArm?.([...this.armedSet], this.armPlays(), this.armedThrough());
    }
    if (this.roll) {
      if (this.patch.modules.some((m) => m.id === this.roll!.id && m.type === 'steps')) queueMicrotask(() => this.roll?.view.render());
      else this.closeRoll();
    }
    this.screens = [];
    this.envScreens = [];
    this.stepGrids.clear();
    this.strips.clear();
    this.parameterDisplays = [];
    this.sliderPorts = [];
    this.thumbAt.clear();
    this.lockers = [];
    this.cablePaths = [];
    this.drag?.cancel();
    this.svg.replaceChildren();
    this.preview.replaceChildren();
    this.modulesEl.replaceChildren();
    this.ports.clear();
    this.cards.clear();
    this.frames.clear();
    this.containers.clear();
    this.embeds.clear();
    this.drawerViews.clear();
    this.fxAnchors.clear();
    this.gutterJacks.clear();
    this.commentEls.clear();
    this.titles = null;
    const copies = copiesOf(this.patch);
    const hidden = hiddenModules(this.patch);
    const hiddenAsm = hiddenAssemblies(this.patch);
    if (this.pickAsm !== null && !assembliesOf(this.patch).some((a) => a.id === this.pickAsm && a.open && !hiddenAsm.has(a.id))) this.pickAsm = null;
    // the row selection belongs to its mode: another mode, or none, starts without one
    const rowMode = `${this.pickAsm}:${this.arrangeAsm}`;
    if (rowMode !== this.rowMode) {
      this.rowMode = rowMode;
      this.dropRows();
    }
    this.selRows = [];
    this.rowAction = null;
    // an assembly's badge: the voice count of the poly assembly it is (or is inside), else none
    const voicesOf = new Map(polyGroups(this.patch).map((g) => [g.asm.id, g.cfg.parts]));
    const perVoice = (a: AssemblyInst): number => {
      const first = deviceModules(this.patch, a)[0];
      const root = first === undefined ? undefined : polyOfModule(this.patch, first);
      return root ? voicesOf.get(root.id) ?? 0 : 0;
    };
    for (const id of this.selected) if (!this.patch.modules.some((m) => m.id === id) || hidden.has(id)) this.selected.delete(id);
    for (const id of this.selectedAsm) if (!assembliesOf(this.patch).some((a) => a.id === id) || hiddenAsm.has(id)) this.selectedAsm.delete(id);
    // frames of the outer assemblies first: a nested frame is drawn on top of its parent's
    const visible = assembliesOf(this.patch).filter((a) => !hiddenAsm.has(a.id));
    for (const a of [...visible].sort((u, v) => depthOf(this.patch, u) - depthOf(this.patch, v))) if (a.open) this.modulesEl.append(this.frame(a, perVoice(a)));
    this.devices = devicesOf(this.patch, DEFS);
    this.focus = fixFocus(this.devices, this.focus);
    const docked = this.docked();
    this.wheelHost?.replaceChildren();
    this.dock?.replaceChildren(...(docked ? [this.dockPanel(docked)] : []));
    for (const m of this.patch.modules) {
      if (hidden.has(m.id) || m === docked) continue;
      const a = assemblyOf(this.patch, m.id);
      this.modulesEl.append(this.card(m, DEFS[m.type], copies.get(m.id) ?? 0, a));
    }
    for (const a of visible) if (!a.open) this.modulesEl.append(this.container(a, perVoice(a), parentOf(this.patch, a.id)));
    // the FX drawers, on the cards that show their jacks (FxModel hides every drawer's subtree from the cards above)
    this.fxNarrow = this.narrowCanvas();
    this.fxMeters = [];
    for (const d of drawers(this.patch)) this.buildDrawer(d, perVoice(d));
    for (const id of this.selectedComments) if (!this.patch.comments?.some((c) => c.id === id)) this.selectedComments.delete(id);
    for (const c of this.patch.comments ?? []) this.modulesEl.append(this.commentBox(c));
    const drawn = new Set(this.selRows.map((r) => r.key));
    for (const k of this.rowSel) if (!drawn.has(k)) this.rowSel.delete(k);
    if (!this.rowSel.size) this.rowTouch = false;
    this.showRowSel();
    this.markFocus();
    if (this.armedSet.size) this.showArmed();   // (the rebuilt cards: armed, and armed with an armed device, #418)
    this.applyStack();
    if (this.buttonPop) this.fillButtonEditor();
    closeOrphanFloat();                     // (a menu whose card was redrawn or deleted)
    this.flawPanel?.sync();
    this.ev.onScreens?.(this.screens, this.envScreens);
    this.ev.onFxMeters?.(this.fxMeters);
    this.sizeCanvas();
    requestAnimationFrame(() => {
      this.layoutFrames();
      this.layoutDrawers();
      this.sizeCanvas();
      this.drawCables();
      this.placeValues();
      if (this.lod !== LOD_FULL) this.fitTitles();   // (the frames have their size now)
      if (this.farState) this.refreshFar();
    });
  }

  private layerKey(el: HTMLElement): string { return el.dataset.asm ? `a${el.dataset.asm}` : `m${el.dataset.id}`; }

  private applyStack(): void {
    const elements = [...this.frames.values(), ...this.cards.values(), ...this.containers.values()];
    const keys = elements.map((el) => this.layerKey(el));
    this.stack = this.stack.filter((key) => keys.includes(key));
    this.stack = [...keys.filter((key) => !this.stack.includes(key)), ...this.stack];
    for (const el of elements) el.style.zIndex = String(2 + this.stack.indexOf(this.layerKey(el)));
    // a drawer and its plug sit just under their card: its layer, before it in the document
    for (const v of this.drawerViews.values()) for (const el of [v.plug, v.lip, v.drawer]) if (el) el.style.zIndex = v.host.style.zIndex;
  }

  private raiseCard(card: HTMLElement): void {
    // a press in a drawer raises the card it belongs to, one on an embedded card the card it is on
    const box = card.closest<HTMLElement>('.fx-drawer, .fx-plug, .fx-lip');
    const el = (box && this.drawerViews.get(Number(box.dataset.drawer))?.host) || card.closest<HTMLElement>('.module:not(.embedded)') || card;
    let raised = [this.layerKey(el)];
    if (el.classList.contains('frame')) {
      const a = assembliesOf(this.patch).find((a) => a.id === Number(el.dataset.asm));
      if (a) raised = [raised[0], ...descendants(this.patch, a).map((child) => `a${child.id}`), ...allModules(this.patch, a).map((id) => `m${id}`)];
    }
    this.stack = [...this.stack.filter((key) => !raised.includes(key)), ...raised];
    this.applyStack();
  }

  private resizeAssembly(el: HTMLElement, a: AssemblyInst): void {
    let before = '';
    el.append(resizeHandle(`Resize ${a.label}`, () => this.zoom, {
      start: () => { before = this.mark(); this.raiseCard(el); },
      size: () => ({ width: el.offsetWidth, height: el.offsetHeight }),
      resize: (width, height) => {
        a.frameSize = { width: Math.min(4000, Math.max(236, width)), height: Math.min(4000, Math.max(80, height)) };
        this.layoutFrames(); this.sizeCanvas(); this.positionCables();
      },
      end: () => {
        if (this.commit(before)) this.ev.onLayout(this.patch);
      },
    }));
  }

  // ---- the endless canvas (#1075): cards sit at any layout position, negative too. The scroll space (#canvas-space) is
  // laid out round the cards and the view, a viewport further out on every side (canvas-nav.ts spaceExtent), and the world
  // (layout 0, 0) sits at `origin` in it. It grows as the view nears an edge, and the camera (the layout point at the
  // view's top left) stays put whenever it is laid out again.

  /** where layout 0, 0 is in the scroll space, in layout px */
  private origin: Pt = { x: 0, y: 0 };
  /** the scroll space in layout px */
  private space: Rect = { x: 0, y: 0, w: 0, h: 0 };
  /** the camera as last laid out: kept while the canvas is hidden (another view), where it loses its scroll position */
  private cam: Pt = { x: 0, y: 0 };
  /** the scroll position is the camera's (the canvas was laid out while shown) */
  private shown = false;

  /** the layout point at the view's top left */
  private get camera(): Pt {
    const c = this.canvas;
    if (this.shown && c.clientWidth) this.cam = cameraOf({ x: c.scrollLeft, y: c.scrollTop }, this.origin, this.zoom);
    return this.cam;
  }

  /** lay the scroll space out round the cards and the view at `cam` (by default where it is), and scroll to `cam` */
  private sizeCanvas(cam: Pt = this.camera): void {
    const elements = [...this.cards.values(), ...this.containers.values(), ...this.frames.values(), ...this.commentEls.values(), ...this.drawerBoxes()];
    const c = this.canvas, z = this.zoom;
    const MARGIN = 32;
    let content: Rect | null = null;
    const far = this.farState ? this.farExtent() : null;
    if (far) {
      // the far levels: the scene's extent (the cards themselves are hidden and measure nothing)
      content = { x: far.x - MARGIN, y: far.y - MARGIN, w: far.w + 2 * MARGIN, h: far.h + 2 * MARGIN };
    } else if (elements.length) {
      const x0 = Math.min(...elements.map((el) => el.offsetLeft)) - MARGIN, y0 = Math.min(...elements.map((el) => el.offsetTop)) - MARGIN;
      const x1 = Math.max(...elements.map((el) => el.offsetLeft + el.offsetWidth)) + MARGIN, y1 = Math.max(...elements.map((el) => el.offsetTop + el.offsetHeight)) + MARGIN;
      content = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      // (the world's own box reaches the cards' far edges: the cable layers fill it)
      this.world.style.width = `${Math.max(0, x1)}px`;
      this.world.style.height = `${Math.max(0, y1)}px`;
    }
    this.space = spaceExtent(content, { x: cam.x, y: cam.y, w: c.clientWidth / z, h: c.clientHeight / z }, z);
    this.origin = { x: -this.space.x, y: -this.space.y };
    const o = { x: Math.round(this.origin.x * z), y: Math.round(this.origin.y * z) };
    this.world.style.transform = o.x || o.y || z !== 1 ? `translate(${o.x}px, ${o.y}px) scale(${z})` : '';
    this.spaceEl.style.width = `${Math.ceil(this.space.w * z)}px`;
    this.spaceEl.style.height = `${Math.ceil(this.space.h * z)}px`;
    this.cam = cam;
    this.shown = c.clientWidth > 0;
    if (!this.shown) return;
    const s = scrollFor(cam, this.origin, z);
    if (c.scrollLeft !== s.x || c.scrollTop !== s.y) c.scrollTo(s.x, s.y);
  }

  /** ×N on a card or assembly that runs once per part of its poly assembly */
  private badge(n: number): HTMLElement {
    const badge = document.createElement('span');
    badge.className = 'voices';
    badge.textContent = `×${n}`;
    badge.title = `runs once per voice (${n} voices)`;
    return badge;
  }

  /** the cards' CPU costs (#942), from the host's estimate (showCpu); kept so a rebuilt card shows its cost at once */
  private costs: CardCosts | null = null;

  /** each card's share of the FM-1's CPU (#942): the host's estimate after every change (main.ts showBudget) */
  showCpu(costs: CardCosts): void {
    this.costs = costs;
    const fill = (card: HTMLElement, c: CardCost | undefined): void => {
      const chip = card.querySelector<HTMLElement>(':scope > .mhead .mcpu');
      if (chip) this.fillCost(chip, c);
    };
    for (const [id, el] of this.cards) fill(el, costs.modules.get(id));
    for (const [id, el] of this.containers) fill(el, costs.assemblies.get(id));
    for (const [id, el] of this.embeds) fill(el, costs.assemblies.get(id));
    for (const [id, v] of this.drawerViews) {
      const chip = (v.drawer ?? v.plug)?.querySelector<HTMLElement>(':scope > :is(.fx-dh, .fx-th) .mcpu');
      if (chip) this.fillCost(chip, costs.assemblies.get(id));
    }
  }

  /** a cost readout: hidden while there is no cost (an editor-only card, before the first estimate) */
  private fillCost(chip: HTMLElement, c: CardCost | undefined): void {
    chip.hidden = !c;
    chip.textContent = c ? cardCostText(c) : '';
    chip.title = c ? cardCostTitle(c) : '';
  }

  /** a card header's cost readout (#942), with the last estimate's figure */
  private costSlot(c: CardCost | undefined): HTMLElement {
    const chip = document.createElement('span');
    chip.className = 'mcpu';
    this.fillCost(chip, c);
    return chip;
  }

  private button(text: string, title: string, onclick: () => void, cls = 'sm'): HTMLButtonElement {
    const b = document.createElement('button');
    b.className = cls;
    b.textContent = text;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.onclick = (e) => {
      e.stopPropagation();
      e.preventDefault();
      onclick();
    };
    return b;
  }

  /** a module card; inside an expanded assembly its ports and parameters get the expose / pin toggles */
  /** the Main module shown in the dock (the first one; a second Main, from an old patch, stays a card) */
  /** the deck's bend and modulation wheels, placed in the dock under Main's jacks (set by the host, then rebuild) */
  dockWheels: { bend: HTMLElement; mod: HTMLElement } | null = null;
  /** the column beside the keyboard, as tall as the dock and the keyboard together, that holds the wheels (set by the host) */
  wheelHost: HTMLElement | null = null;
  /** the keyboard's octave buttons, shown under Main's output strip (set by the host, then rebuild) */
  dockOctave: HTMLElement | null = null;
  /** the transport's Play switch, PLAY in the dock's button block (set by the host, then rebuild) */
  dockPlay: HTMLElement | null = null;

  private docked(): ModuleInst | undefined {
    return this.dock ? this.patch.modules.find((m) => m.type === 'fm1') : undefined;
  }

  /**
   * The Main module as the panel above the keyboard: its jacks along the top edge (towards the canvas), the knobs
   * K1..K4 (bound to the focused page, their wires leaving fixed jacks on the edge), the FM-1's button block with the
   * patch buttons' jacks and traces (design board D, #113), then its settings.
   */
  private dockPanel(m: ModuleInst): HTMLElement {
    const def = DEFS[m.type];
    const el = document.createElement('div');
    el.className = 'dock-main';
    el.dataset.id = String(m.id);
    const title = document.createElement('span');
    title.className = 'dock-title';
    title.textContent = def.label;
    // a column: its jacks along the top (where the cables come down), the rest centred in the height that is left
    const col = (cls: string, top: HTMLElement | null, ...items: HTMLElement[]): HTMLElement => {
      const c = document.createElement('div');
      c.className = `dock-col ${cls}`;
      const body = document.createElement('div');
      body.className = 'dock-body';
      body.append(...items);
      c.append(...(top ? [top] : []), body);
      return c;
    };
    const jacks = (names: string[]): HTMLElement => {
      const row = document.createElement('div');
      row.className = 'dock-jacks';
      for (const p of def.outputs) if (names.includes(p.name)) {
        const port = this.port(m, p, 'out');
        // the long names in short, so the dock fits a 1280 px window (the tooltip keeps the full name)
        const short = DOCK_SHORT[p.name];
        const caption = short && port.querySelector(':scope > span:not(.dot)');
        if (caption) caption.textContent = short;
        row.append(port);
      }
      return row;
    };
    const param = (name: string): HTMLElement => this.paramRow(m, def, def.params.find((pd) => pd.name === name)!);
    // outputs with a home next to the control or setting that makes them; the rest in the strip
    const wheels = this.dockWheels;
    const WHEELS = wheels && this.wheelHost ? ['bend', 'mod'] : [], CLOCK = ['clock', 'run'];
    const homed = [...WHEELS, ...CLOCK, ...PANEL_BUTTONS];
    const strip = jacks(def.outputs.map((p) => p.name).filter((n) => !homed.includes(n)));
    this.focusCol = document.createElement('div');
    this.focusCol.className = 'dock-focus';
    this.fillFocus();
    // the FM-1's two button rows in device order; HOME SAVE SEQ REC are the device's (greyed), PLAY the transport
    const buttons = document.createElement('div');
    buttons.className = 'dock-buttons-grid';
    FM1_BUTTON_ROWS.forEach((row, r) => row.forEach((b, c) => {
      const kind = buttonKind(b);
      const btn = kind === 'patch' ? this.dockButton(m, b, PANEL_BUTTONS.indexOf(b))
        : kind === 'play' && this.dockPlay ? this.dockPlay : this.deviceButton(b);
      if (btn === this.dockPlay) btn.classList.add('panel-btn', 'play');
      btn.style.gridArea = `${r + 1} / ${c + 1}`;
      buttons.append(btn);
    }));
    // the patch buttons' jacks in a row on the dock's edge (the buttons name them), each over its button or lane; none for
    // ARP while it switches an Arpeggiator (arpJackless)
    const buttonJacks = jacks(arpJackless(this.patch) ? PANEL_BUTTONS.filter((b) => b !== 'arp') : PANEL_BUTTONS);
    buttonJacks.className = 'dock-button-jacks';
    for (const port of buttonJacks.querySelectorAll<HTMLElement>(':scope > .port')) {
      port.querySelectorAll(':scope > span:not(.dot)').forEach((s) => s.remove());
      port.style.gridColumn = String(jackColumn(port.querySelector<HTMLElement>('.dot')?.dataset.port ?? '') + 1);
    }
    const traces = document.createElementNS(SVGNS, 'svg');
    traces.setAttribute('class', 'button-traces');
    traces.setAttribute('aria-hidden', 'true');
    const morph = param('morph');
    // the morph slider's thumb is the morph input (Main has no p1 / p2): its cables are drawn to the thumb
    for (const pd of def.params) if (pd.input) {
      const jack = this.sliderPorts.find((s) => s.m === m && s.pd === pd)?.jack;
      if (jack) this.ports.set(this.key(m.id, pd.input, 'in'), jack);
    }
    // the bend and modulation wheels (the deck's, kept across redraws) each under its output's jack, in the column beside the keyboard
    if (wheels && this.wheelHost)
      this.wheelHost.replaceChildren(...(['bend', 'mod'] as const).map((n) => {
        const box = document.createElement('div');
        box.className = 'dock-wheel';
        // the wheel's own caption names it: the jack goes without a label (its tooltip still has the name)
        const row = jacks([n]);
        row.querySelectorAll('.port > span:not(.dot)').forEach((s) => s.remove());
        box.append(row, wheels[n]);
        return box;
      }));
    el.append(title,
      col('dock-outputs', strip, ...(this.dockOctave ? [this.dockOctave] : [])),
      col('dock-knobs', null, this.focusCol),
      this.buttonCol = col('dock-buttons', buttonJacks, buttons),
      // morph, its B side and the tempo share a column (so the dock fits a 1280 px window), the clock's jacks on its edge
      col('dock-morph', jacks(CLOCK), morph, this.morphRow(), param('tempo')));
    this.buttonCol.prepend(traces);
    return el;
  }

  /** one of the FM-1's own buttons (HOME, SAVE, SEQ, REC): shown in its place, greyed, not part of the patch */
  private deviceButton(b: string): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'panel-btn device';
    btn.dataset.button = b;
    btn.textContent = buttonLabel(b);
    btn.disabled = true;
    btn.title = `${buttonLabel(b)}: the FM-1's own button (not part of the patch)`;
    return btn;
  }

  /** the gold traces from the patch buttons up to their jacks: straight up from the top row, ARP's through the gap
   * between the rows and up the lane right of REC (dock-buttons.ts) */
  private positionTraces(): void {
    const c = this.buttonCol, m = this.docked();
    const svg = c?.querySelector<SVGSVGElement>(':scope > svg.button-traces');
    if (!c || !svg || !m || !c.isConnected) return;
    const o = c.getBoundingClientRect();
    const top = c.querySelector(`.panel-btn[data-button="${FM1_BUTTON_ROWS[0][0]}"]`)?.getBoundingClientRect();
    const paths: SVGPathElement[] = [];
    for (const b of PANEL_BUTTONS) {
      const btn = c.querySelector(`.panel-btn[data-button="${b}"]`)?.getBoundingClientRect();
      const jack = this.ports.get(this.key(m.id, b, 'out'))?.getBoundingClientRect();
      if (!btn || !jack || !top || !btn.width || !jack.width) continue;
      const from = { x: btn.left + btn.width / 2 - o.left, y: btn.top - o.top };
      const to = { x: jack.left + jack.width / 2 - o.left, y: jack.bottom - o.top };
      const path = document.createElementNS(SVGNS, 'path');
      path.setAttribute('d', tracePath(from, to, (top.bottom + btn.top) / 2 - o.top));
      paths.push(path);
    }
    svg.replaceChildren(...paths);
  }


  private card(m: ModuleInst, def: ModuleDef, perVoice: number, open?: AssemblyInst): HTMLElement {
    const el = document.createElement('div');
    el.className = 'module' + (this.selected.has(m.id) ? ' selected' : '') + (open ? ' member' : '') + (this.picking(open) ? ' picking' : '') + (this.armedSet.has(`m${m.id}`) ? ' armed' : '');
    el.style.left = `${m.x}px`;
    el.style.top = `${m.y}px`;
    el.dataset.id = String(m.id);
    this.cards.set(m.id, el);

    const head = document.createElement('div');
    head.className = 'mhead';
    const title = document.createElement('span');
    title.className = 'lod-title';
    title.dataset.name = m.name && def.type !== 'steps' ? m.name : moduleName(def.type, def.label);
    if (m.name && def.type !== 'steps') {
      // its own name (#518), its type small underneath
      const name = document.createElement('span');
      name.className = 'mname';
      const type = document.createElement('small');
      type.className = 'mtype';
      type.textContent = moduleName(def.type, def.label);
      name.append(m.name, type);
      title.append(this.tag(def.type), name);
      title.title = `${m.name} (${moduleName(def.type, def.label)}): double-click to rename`;
    } else {
      const name = document.createElement('span');
      name.className = 'nm';
      name.textContent = moduleName(def.type, def.label);
      title.append(this.tag(def.type), name);
      if (def.type !== 'fm1') title.title = 'double-click to rename';
    }
    if (def.type !== 'fm1') title.addEventListener('dblclick', (e) => { e.stopPropagation(); this.renameModule(m); });
    if (perVoice) title.append(this.badge(perVoice));
    const tools = document.createElement('span');
    tools.className = 'tools';
    if (open) tools.append(this.outButton(open, () => this.takeOutModule(open, m)));
    if (!open && def.type !== 'steps' && armable(this.patch, `m${m.id}`)) tools.append(this.armButton(`m${m.id}`, this.nameOf(m)));
    if (def.stereo) tools.append(this.stereoButton(m, def));
    if (def.type !== 'fm1' && def.type !== 'output' && !EDITOR_ONLY.has(def.type)) tools.append(this.bypassButton(m, def));
    const menu = (at: MenuAt): void => this.contextMenu(m, def, at);
    tools.append(this.moreButton(menu));
    tools.prepend(this.costSlot(this.costs?.modules.get(m.id)));
    head.append(title, tools);
    this.headMenu(head, menu);
    el.classList.toggle('off', this.offShown(m));
    this.moduleDrag(head, m);

    const body = document.createElement('div');
    body.className = 'mbody';
    const ins: EdgePort[] = [];
    for (const p of def.inputs) {
      if (!isPin(p.name)) ins.push({ el: this.port(m, p, 'in', { open, short: true }), module: m.id, port: p.name });
      else if (this.unrouted(m, p.name)) ins.push({ el: this.unroutedPort(m, p), module: m.id, port: p.name });
    }
    // a Drum map's rows go by their names (#137): a gate jack and a note row each, a click on the row's name renames it
    const row = (name: string): number => (def.type === 'drummap' && /^[gnv]\d$/.test(name) ? Number(name.slice(1)) - 1 : -1);
    const outs = def.outputs.map((p) => {
      const r = row(p.name);
      return this.port(m, p, 'out', { open, short: true, ...(r >= 0 && p.name[0] === 'g' ? { label: drumRowName(m.names, r) } : {}) });
    });
    // its displays first (an envelope's shape, the Scope's screen), then the parameters
    // (a Steps module's grid goes under the rows, across the card: 16 steps need the width)
    // in groups of four (one FM-1 page each)
    const steps = def.type === 'steps';
    const rows = moduleRows(def);
    const starts = groupStarts(rows.map((pd) => ({ knob: !pd.screen })));
    const params = rows.map((pd, i) => {
      const r = row(pd.name);
      const named = r >= 0 ? { label: drumRowName(m.names, r), rename: () => this.renameDrumRow(m, r) } : {};
      const pos = m.type === 'select' && pd.name === 'pos' ? { names: rowNames(this.patch, m.id, pd.name) } : {};
      return { el: this.paramRow(m, def, pd, { open, ...named, ...pos }), input: pd.input ? { module: m.id, port: pd.input } : undefined, gap: i > 0 && starts[i] };
    });
    // a second Main card (from an old patch) keeps its B side under the rows
    // the Output card: its loudness readout under the level (#940); a Limiter's: its gain reduction (#1019); a DX7's voice (#1338);
    // a Wavetable's frames, and the custom table it plays (#1473)
    const wt = def.type === 'wavetable' ? this.wt.element(m) : null;
    if (wt) this.parameterDisplays.push({ id: m.id, update: wt.update });
    const readout = def.type === 'output' ? this.ev.outputReadout?.() : def.type === 'limit' ? this.ev.limitReadout?.(m.id) : def.type === 'dx7' ? this.dx7.element(m) : wt?.el;
    if (def.type === 'dx7') this.dx7.dropOnto(el, m);   // (a .syx dropped onto the card imports it)
    const extra = def.type === 'fm1' ? [this.morphRow()] : steps || def.type === 'speak' ? def.views!.map((pd) => this.paramRow(m, def, pd, { open })) : readout ? [readout] : [];
    const badge = this.midiBadge(m, ins);
    if (badge) extra.push(badge);
    body.append(...this.edgeLayout(ins, outs, params, extra));
    el.append(head, body);
    // pick mode: one check box for all of its parameters (#186)
    if (open && this.picking(open)) {
      const rows = this.selRows.filter((r) => body.contains(r.el)).map(({ module, param }) => ({ module, param }));
      if (rows.length) title.prepend(this.pickAllBox(open, rows));
    }
    return el;
  }

  /** the DX7 cards' voice editors (dx7-view.ts): an edit is one undoable change of the module's voice */
  private dx7 = new Dx7Card({
    setVoice: (id, hex) => this.setVoice(id, hex),
    say: (msg) => this.ev.onError(msg),
    redraw: () => this.rebuild(),
  });

  /** the Wavetable cards' table views (wt-view.ts): an edit is one undoable change of the patch's wavetables */
  private wt = new WtCard({
    tables: () => this.patch.wavetables,
    setTables: (t, bank) => this.setWavetables(t, bank),
    say: (msg) => showToast(msg, 4000),
    redraw: () => this.rebuild(),
  });

  /** the patch's own wavetables become `t` (#1473), and module `bank.id`'s bank row `bank.bank` with them: one undo step,
   *  out as a structural change (the engines and a Live FM-1 take the whole patch) */
  setWavetables(t: WaveTable[] | undefined, bank?: { id: number; bank: number }): void {
    this.change(() => {
      if (t?.length) this.patch.wavetables = t;
      else delete this.patch.wavetables;
      const m = bank && this.patch.modules.find((x) => x.id === bank.id && x.type === 'wavetable');
      if (m) m.params.bank = bank.bank;
    });
  }

  /** module id's DX7 voice becomes `hex` (the card's edit, the FM-1's VOICE_NOW, #1338): one undo step, redrawn, out as
   *  onVoice (live, no reload; the host sends nothing back for the FM-1's own) */
  setVoice(id: number, hex: string): void {
    const m = this.patch.modules.find((x) => x.id === id && x.type === 'dx7');
    if (!m || m.voice === hex) return;
    const before = this.mark();
    m.voice = hex;
    if (!this.commit(before)) return;
    this.rebuild();
    if (this.ev.onVoice) this.ev.onVoice(id, hex);
    else this.ev.onStructure(this.patch);
  }

  /** module id's Speak phrases become `text` (speak.ts text form, the card's box, #1553): one undo step, redrawn, and the
   *  patch out again (the engines and a Live FM-1 load it) */
  setPhrase(id: number, text: string): void {
    const m = this.patch.modules.find((x) => x.id === id && x.type === 'speak');
    if (!m || (m.phrase ?? SPEAK_DEFAULT) === text) return;
    const before = this.mark();
    m.phrase = text;
    if (!this.commit(before)) return;
    this.rebuild();
    this.ev.onStructure(this.patch);
  }

  /** the Steps modules' grids drawn in this rebuild, by module id */
  private stepGrids = new Map<number, StepGrid>();

  /** where the Steps modules are (Engine.stepsView through the worklet): their grids' playheads and mute switches; the
   * pattern each plays and the one it waits for, the song entry (Engine.patternView, #375) */
  showSteps(view: { id: number; pos: number; mute: boolean; rows?: readonly number[] }[], pats?: PatternView): void {
    for (const v of view) this.mutesShown.set(v.id, v.mute);
    for (const v of view) this.stepGrids.get(v.id)?.show(v.pos, v.mute, view.length > 1 && !v.mute && view.every((o) => o === v || o.mute));
    let rowsMoved = false;
    for (const v of view) {
      if (!v.rows || sameRows(v.rows, this.rowsShown.get(v.id))) continue;
      this.rowsShown.set(v.id, [...v.rows]);
      if (v.id === this.roll?.id) rowsMoved = true;
    }
    const r = this.roll && view.find((v) => v.id === this.roll!.id);
    if (r) this.roll!.view.show(r.pos);
    if (rowsMoved) this.roll?.view.showRows();
    if (pats) {
      for (const t of pats.tracks) for (const s of this.strips.get(t.id) ?? []) s.show(t.pat, t.queued);
      this.songView?.showLive(pats.song, pats.tracks.map((t) => t.entry));
    }
    for (const v of view) this.stepsAt.set(v.id, { pos: v.pos, pat: pats?.tracks.find((t) => t.id === v.id)?.pat ?? this.stepsAt.get(v.id)?.pat ?? 0 });
    for (const [key, s] of this.sweeps) {   // (live P-lock recording: each step the playhead reaches while the knob moves)
      const at = this.stepsAt.get(s.id);
      if (!this.recOn || this.armedTrack !== s.id || !at || at.pos < 0) this.endSweep(key);
      else if (at.pos !== s.step) this.sweepWrite(s, at.pos, at.pat);
    }
  }

  /** each track's step playing (-1 none) and the pattern it plays, as showSteps last heard */
  private stepsAt = new Map<number, { pos: number; pat: number }>();
  /** live P-lock recording's sweeps (#519 Q2, live-locks.ts), by row (`module/param`): the track, the value it locks, the
   * step it last wrote, the timer that ends it, what puts the row's control back on its normal value */
  private sweeps = new Map<string, Sweep>();

  /** a row's control turned to `v` (`done` puts it back on the row's normal value when the sweep ends): true when live
   * P-lock recording took it, so the normal value stays. It does while REC records, the armed track plays, and the row is
   * on a device the track drives (lockRows) */
  private liveLock(module: number, param: string, v: number, done?: () => void): boolean {
    const id = this.armedTrack;
    const at = id === null ? undefined : this.stepsAt.get(id);
    if (!this.recOn || id === null || !at || at.pos < 0) return false;
    const key = `${module}/${param}`;
    let s = this.sweeps.get(key);
    if (!s || s.id !== id) {
      if (!this.lockRows(id).some((r) => r.module === module && r.param === param)) return false;
      s = { id, module, param, value: v, step: -1, timer: 0 };
      this.sweeps.set(key, s);
    }
    s.value = v;
    if (done) s.done = done;
    window.clearTimeout(s.timer);
    s.timer = window.setTimeout(() => this.endSweep(key), LIVE_LOCK_MS);
    this.sweepWrite(s, at.pos, at.pat);
    return true;
  }
  /** a sweep's value locked on step `step` of pattern `pat` (an undo step with the gesture), or refused with a note */
  private sweepWrite(s: Sweep, step: number, pat: number): void {
    s.step = step;
    const t = this.patch.modules.find((x) => x.id === s.id && x.type === 'steps');
    const target = this.patch.modules.find((x) => x.id === s.module);
    const pd = target && DEFS[target.type]?.params.find((q) => q.name === s.param);
    if (!t || !target || !pd) return;
    const r = liveLock(this.patch, t, pat, step, s.module, s.param, lockValue(pd, s.value), target.params[s.param] ?? pd.default);
    if (!r) return;
    if ('refused' in r) {
      showToast(r.refused, 3000);
      return;
    }
    this.touch();
    this.setLocks(t, r.locks, pat);
    this.ev.onStructure(this.patch);
    this.stepGrids.get(t.id)?.refresh();
  }
  private endSweep(key: string): void {
    const s = this.sweeps.get(key);
    if (!s) return;
    window.clearTimeout(s.timer);
    this.sweeps.delete(key);
    s.done?.();
  }
  /** a knob of the deck turned a row (K1..K4 and the wheel): a live P-lock while REC records (liveLock), else its value */
  private turnRow(id: number, name: string, v: number): void {
    if (!this.liveLock(id, name, v, () => this.syncDials())) this.setParam(id, name, v);
  }
  /** each Steps track's mute as the engine last reported it (showSteps), by module id */
  private mutesShown = new Map<number, boolean>();
  /** this editor's solo: the track soloed and the mutes before it (by module id); null when none is on */
  private soloWas: { id: number; muted: Map<number, boolean> } | null = null;
  /** the track's solo (D-849, the card's solo; SEQ held + its white key on the FM-1): every other track muted through the
   *  mute path, so the FM-1 follows (MUTE). Again on the track this editor soloed: the mutes from before the solo back; on
   *  a track playing alone that it did not solo (the button lit: the FM-1 soloed it, say), every track plays again */
  soloTrack(id: number): void {
    const ids = this.patch.modules.filter((m) => m.type === 'steps').map((m) => m.id);
    const muted = (x: number): boolean => this.mutesShown.get(x) ?? false;
    const alone = ids.length > 1 && !muted(id) && ids.every((x) => x === id || muted(x));
    let want: Map<number, boolean>;
    if (this.soloWas?.id === id || (alone && !this.soloWas)) {
      want = this.soloWas?.muted ?? new Map();
      this.soloWas = null;
    } else {
      this.soloWas = { id, muted: this.soloWas?.muted ?? new Map(ids.map((x) => [x, muted(x)])) };
      want = new Map(ids.map((x) => [x, x !== id]));
    }
    for (const x of ids) {
      const on = want.get(x) ?? false;
      if (on !== muted(x)) {
        this.mutesShown.set(x, on);
        this.ev.onMute?.(x, on);
      }
    }
  }
  /** a track's mute as the engine last reported it (or this editor last set it) */
  trackMuted(id: number): boolean {
    return this.mutesShown.get(id) ?? false;
  }
  /** each drum track's row mutes as the engine last reported them (showSteps) or this editor last set them, by module id
   *  (#1510, D-1551; row-mutes.ts words) */
  private rowsShown = new Map<number, number[]>();
  /** this editor's row solo: the track, the row's note soloed and the track's row mutes before it; null when none is on */
  private rowSoloWas: { id: number; note: number; rows: number[] } | null = null;
  /** a track's row mutes (row-mutes.ts words) as shown */
  trackRows(id: number): readonly number[] {
    return this.rowsShown.get(id) ?? ROWS_NONE;
  }
  /** a drum row muted or not (the roll's M; SEQ held + its black key on the FM-1): ends this editor's row solo on that
   *  track (its mutes stay) */
  rowMute(id: number, note: number, on: boolean): void {
    if (this.rowSoloWas?.id === id) this.rowSoloWas = null;
    this.setRows(id, withRowMute(this.trackRows(id), note, on));
  }
  /** a drum row's solo (the roll's S; SEQ held + its white key on the FM-1), as soloTrack for tracks: every other row of
   *  the track muted. Again on the row this editor soloed: the row mutes from before back; on a row playing alone that it
   *  did not solo (the FM-1 soloed it, say), every row plays again */
  rowSolo(id: number, note: number): void {
    const cur = this.trackRows(id);
    const notes = trackDrumRows(this.patch, id).map((r) => r.note);
    const was = this.rowSoloWas?.id === id ? this.rowSoloWas : null;
    let want: number[];
    if (was?.note === note) {
      want = was.rows;
      this.rowSoloWas = null;
    } else if (!was && rowSoloed(cur, notes, note)) {
      want = notes.reduce<number[]>((w, n) => withRowMute(w, n, false), [...cur]);
    } else {
      this.rowSoloWas = { id, note, rows: was?.rows ?? [...cur] };
      want = soloRows(notes, note);
    }
    this.setRows(id, want);
  }
  /** a track's row mutes now `rows`: shown at once (the roll), sent on (the engines, a Live FM-1) */
  private setRows(id: number, rows: number[]): void {
    if (sameRows(rows, this.trackRows(id))) return;
    this.rowsShown.set(id, rows);
    if (this.roll?.id === id) this.roll.view.showRows();
    this.ev.onRowMute?.(id, rows);
  }

  /** the pattern strips drawn (a card's, the roll's), by module id */
  private strips = new Map<number, PatternStrip[]>();
  /** a Steps module as its grid and roll see it: its notes, length and rate those of the selected pattern (track.ts
   * patternOf; one it has not got shows its pattern 1) */
  private trackView(m: ModuleInst): ModuleInst {
    const pattern = (): number => this.pattern;
    return new Proxy(m, {
      get(t, k, r) {
        if (k === 'notes') return patternOf(t, pattern()).notes;
        if (k === 'locks') return pattern() > 0 && t.patterns?.[pattern() - 1] ? t.patterns[pattern() - 1]!.locks : t.locks;   // (one it has not got plays pattern 1's)
        if (k === 'params') {
          const v = patternOf(t, pattern());
          return { ...t.params, len: v.len, rate: v.rate };
        }
        return Reflect.get(t, k, r);
      },
    });
  }
  /** a pattern strip for a Steps module (#375) */
  private stripFor(id: number): PatternStrip {
    const m = (): ModuleInst | undefined => this.patch.modules.find((x) => x.id === id && x.type === 'steps');
    const strip = patternStrip({
      pattern: () => this.pattern,
      names: () => this.mainSeq()?.names,
      select: (p) => this.selectPattern(p),
      used: () => this.usedPatterns(),
      shape: (p) => {
        const t = m();
        if (!t) return { own: true };
        const x = p > 0 ? t.patterns?.[p - 1] ?? null : null;
        return { own: p === 0 || !!x, len: x?.len, rate: x?.rate };
      },
      setShape: (p, shape) => this.setPatternShape(id, p, shape),
      clear: (p) => {
        const t = m();
        if (!t) return;
        this.touch();
        const locked = !!patternLocksOf(t, p)?.length;
        this.setNotes(t, undefined, p);
        if (locked) {   // (its P-locks go with its notes, #524)
          this.setLocks(t, undefined, p);
          this.ev.onStructure(this.patch);
        }
        this.stepGrids.get(id)?.refresh();
        this.refreshStrips();
      },
      copy: (from, to) => this.copyPattern(from, to),
      double: () => this.resizePatterns('double'),
      halve: () => this.resizePatterns('halve'),
      nextEmpty: (from) => this.nextEmptyPattern(from),
      clearAll: () => this.clearAllPatterns(),
      empty: () => patternsEmpty(this.patch),
      song: () => (this.songView ? this.closeSong() : this.openSong()),
      playing: () => this.song,
    });
    const list = this.strips.get(id) ?? [];
    list.push(strip);
    this.strips.set(id, list);
    return strip;
  }
  private refreshStrips(): void {
    for (const list of this.strips.values()) for (const s of list) s.refresh();
  }

  /** the song drawer (song.ts), over the canvas like the roll */
  openSong(): void {
    const host = this.canvas.parentElement;
    if (!host || this.songView) return;
    const view = new SongView({
      songs: () => this.songs(),
      playing: () => this.song,
      pattern: () => this.pattern,
      names: () => this.mainSeq()?.names,
      setSong: (k, entries) => this.setSong(k, entries),
      play: (n) => this.selectSong(n),
      close: () => this.closeSong(),
    });
    this.songView = view;
    host.append(view.el);
    this.refreshStrips();
  }
  closeSong(): void {
    const v = this.songView as SongView | null;
    if (!v) return;
    this.songView = null;
    v.el.remove();
    this.refreshStrips();
  }

  clearPatternOrigins(): void {
    if (!this.patch.modules.some((m) => m.type === 'steps' && m.factoryPatterns)) return;
    this.originsFromDevice({ kind: 'reset' });
  }

  originsFromDevice(update: OriginUpdate, replay = false): boolean {
    if (replay) return true;
    const view = deviceView(this.patch, true).patch;
    const records = update.kind === 'snapshot' ? update.records : update.kind === 'change' ? [update.record] : [];
    const valid = records.every((r) => view.modules[r.module]?.type === 'steps' && r.pattern >= 0 && r.pattern < 64);
    this.touch();
    if (update.kind !== 'change' || !valid) invalidatePresetPatterns(this.patch);
    if (valid) for (const r of records) {
      const m = this.patch.modules.find((x) => x.id === view.modules[r.module].id)!;
      const ids = (m.factoryPatterns ??= { version: 1, ids: [] }).ids;
      ids[r.pattern] = r.identity ? (r.identity >>> 0).toString(16).padStart(8, '0') : null;
      while (ids.length && !ids.at(-1)) ids.pop();
      if (!ids.length) delete m.factoryPatterns;
    }
    this.ev.onStructure(this.patch);
    return valid;
  }

  /** a track edited on the FM-1's SEQ page (its notes as they are now, of pattern `pat`): into the patch and the grid, an
   * undo step like an edit here (an undo sends the patch back to the FM-1, so a change made there must be in the history) */
  trackFromDevice(id: number, notes: StepNote[] | undefined, pat = 0): void {
    const m = this.patch.modules.find((x) => x.id === id && x.type === 'steps');
    if (!m) return;
    this.touch();
    this.setNotes(m, notes, pat);
    this.stepGrids.get(id)?.refresh();
  }

  /** a track's P-locks of pattern `pat` as the FM-1's SEQ page left them (#524, LOCKS_NOW): into the patch and the grid, an
   * undo step like an edit here; not sent back (the FM-1 has them) */
  locksFromDevice(id: number, locks: StepLock[], pat = 0): void {
    const m = this.patch.modules.find((x) => x.id === id && x.type === 'steps');
    if (!m) return;
    this.touch();
    this.setLocks(m, locks, pat);
    this.ev.onStructure(this.patch);
    this.stepGrids.get(id)?.refresh();
  }

  /** a Steps module's notes of pattern p (0-based; the selected one), valid, into the patch and the engines. A pattern the
   * track had not got is made (its notes are what the edit made of the pattern 1 it showed: track.ts patternOf) */
  private setNotes(m: ModuleInst, notes: StepNote[] | undefined, p = this.pattern): void {
    const n = fixNotes(notes);
    if (p <= 0) {
      if (n) m.notes = n;
      else delete m.notes;
    } else {
      const pats: (Pattern | null)[] = [...(m.patterns ?? [])];
      while (pats.length < p) pats.push(null);
      const x: Pattern = { ...(pats[p - 1] ?? {}) };
      if (n) x.notes = n;
      else delete x.notes;
      pats[p - 1] = x;
      m.patterns = fixPatterns(pats);
    }
    this.ev.onTrack?.(m.id, n, p);
    if (this.roll?.id === m.id) this.roll.view.render();
  }

  /** the rows a Steps track's steps can lock (#524, #519 Q1): the rows of the devices it plays (pages.ts Device.track), not
   * a Voice allocator's settings; each labelled with its device when the track plays more than one */
  lockRows(id: number): LockRow[] {
    const devs = devicesOf(this.patch, DEFS).filter((d) => d.track === id);
    const seen = new Set<string>();
    const out: LockRow[] = [];
    for (const d of devs)
      for (const pg of d.pages)
        for (const r of pg.rows) {
          const m = this.patch.modules.find((x) => x.id === r.module);
          const pd = m && m.type !== ALLOC ? DEFS[m.type]?.params.find((q) => q.name === r.param) : undefined;
          const key = `${r.module}/${r.param}`;
          if (!m || !pd || seen.has(key)) continue;
          seen.add(key);
          out.push({ module: r.module, param: r.param, label: devs.length > 1 ? `${d.name}: ${r.label}` : r.label, pd, value: m.params[r.param] ?? pd.default });
        }
    return out;
  }
  /** a Steps module's locks of pattern p (0-based; the selected one), valid, into the patch. A pattern the track had not
   * got is made: pattern 1's notes and locks (what it showed and played), then these locks */
  private setLocks(m: ModuleInst, locks: StepLock[] | undefined, p = this.pattern): void {
    const l = fixLocks(locks);
    if (p <= 0) {
      if (l) m.locks = l;
      else delete m.locks;
      return;
    }
    const pats: (Pattern | null)[] = [...(m.patterns ?? [])];
    while (pats.length < p) pats.push(null);
    const x: Pattern = { ...(pats[p - 1] ?? structuredClone({ ...(m.notes ? { notes: m.notes } : {}) })) };
    if (l) x.locks = l;
    else delete x.locks;
    pats[p - 1] = x;
    m.patterns = fixPatterns(pats);
  }

  /* ---- patterns and songs (#375; track.ts SeqState on Main: the selected pattern, the song playing, the songs) */
  private mainSeq(): SeqState | undefined {
    return this.patch.modules.find((m) => m.type === 'fm1')?.seq;
  }
  /** the patch's selected pattern (0-based): every track's grid and roll show and edit it */
  get pattern(): number {
    return this.mainSeq()?.pattern ?? 0;
  }
  /** the song that plays (0: none, the selected pattern plays) */
  get song(): number {
    return this.mainSeq()?.song ?? 0;
  }
  /** the patch's songs (8 at most; an empty list for one with no entries) */
  songs(): SongEntry[][] {
    return Array.from({ length: SONGS_MAX }, (_, k) => (this.mainSeq()?.songs?.[k] ?? []).map((e) => ({ ...e })));
  }
  private putSeq(f: (s: SeqState) => void): void {
    const main = this.patch.modules.find((m) => m.type === 'fm1');
    if (!main) return;
    const s: SeqState = structuredClone(main.seq ?? {});
    f(s);
    const v = fixSeq(s);
    if (v) main.seq = v;
    else delete main.seq;
  }
  /** a track's pattern p as the editor shows it (track.ts patternOf: one it has not got shows its pattern 1) */
  patternOf(id: number, p = this.pattern): ReturnType<typeof patternOf> | null {
    const m = this.patch.modules.find((x) => x.id === id && x.type === 'steps');
    return m ? patternOf(m, p) : null;
  }
  /** which tracks' patterns hold notes (or exist), by pattern number: for the strip's marks */
  usedPatterns(): Set<number> {
    const out = new Set<number>();
    for (const m of this.patch.modules) {
      if (m.type !== 'steps') continue;
      if (m.notes?.length) out.add(0);
      m.patterns?.forEach((x, i) => { if (x) out.add(i + 1); });
    }
    return out;
  }
  /** choose the patch's pattern / song: where the patch plays, saved with it but no undo step (like the transport); the
   * grids and the roll show the pattern */
  selectPattern(p: number): void {
    p = Math.max(0, Math.min(PATTERNS_MAX - 1, Math.round(p)));
    if (p === this.pattern) return;
    this.putSeq((s) => (s.pattern = p));
    this.patternShown();
  }
  selectSong(n: number): void {
    n = Math.max(0, Math.min(SONGS_MAX, Math.round(n)));
    if (n === this.song) return;
    this.putSeq((s) => (s.song = n));
    this.patternShown();
  }
  private patternShown(): void {
    this.ev.onPattern?.(this.pattern, this.song);
    for (const g of this.stepGrids.values()) g.refresh();
    this.refreshStrips();
    this.roll?.view.render();
    this.songView?.render();
  }
  /** the FM-1 chose a pattern or a song (PATTERN_NOW): followed, not sent back (main.ts marks it) */
  patternFromDevice(pattern: number, song: number): void {
    this.putSeq((s) => { s.pattern = pattern; s.song = song; });
    this.patternShown();
  }
  /** the patch's links to stored patterns (#901), by pattern index */
  get links(): Record<number, PatternLink> {
    return this.mainSeq()?.links ?? {};
  }
  /** a stored pattern's payload loaded into pattern p (pattern-store.ts applyPayload), linked to `link` or to nothing: an
   *  undo step. What became of its locks; null when nothing changed */
  loadStoredPattern(p: number, payload: ArrayLike<number>, link: PatternLink | null): LocksLoaded | null {
    let locks: LocksLoaded = 'none';
    const changed = this.change(() => {
      locks = applyPayload(this.patch, p, payload);
      this.putSeq((s) => {
        const links = { ...(s.links ?? {}) };
        if (link) links[p] = link;
        else delete links[p];
        s.links = links;
      });
    });
    return changed ? locks : null;
  }
  /** pattern p's link set or removed as the FM-1 or its store has it now (PAT_LINK_NOW, a store written): followed, no
   *  undo step (main.ts marks it when it comes from the FM-1) */
  setLink(p: number, link: PatternLink | null): void {
    const was = this.links[p];
    if (was?.id === link?.id && was?.hash === link?.hash) return;
    this.putSeq((s) => {
      const links = { ...(s.links ?? {}) };
      if (link) links[p] = link;
      else delete links[p];
      s.links = links;
    });
    this.ev.onStructure(this.patch);
  }
  /** song k's entries (an undo step) */
  setSong(k: number, entries: SongEntry[]): void {
    if (k < 0 || k >= SONGS_MAX) return;
    this.touch();
    this.putSeq((s) => {
      const songs = Array.from({ length: SONGS_MAX }, (_, j) => s.songs?.[j] ?? []);
      songs[k] = entries.map((e) => ({ ...e }));
      s.songs = songs;
    });
    this.ev.onSong?.(k, this.songs()[k]);
    this.songView?.render();
  }
  /** song k edited on the FM-1's SONG page (SONG_NOW): an undo step, as a track edited there */
  songFromDevice(k: number, entries: SongEntry[]): void {
    this.setSong(k, entries);
  }
  /** a track's pattern p's own length or rate (undefined: the track's); pattern 1 has none of its own: its track's are set */
  setPatternShape(id: number, p: number, shape: { len?: number | null; rate?: number | null }): void {
    const m = this.patch.modules.find((x) => x.id === id && x.type === 'steps');
    if (!m) return;
    if (p <= 0) {
      if (shape.len) this.setParam(id, 'len', shape.len);
      if (shape.rate !== undefined && shape.rate !== null) this.setParam(id, 'rate', shape.rate);
      return;
    }
    this.touch();
    const pats: (Pattern | null)[] = [...(m.patterns ?? [])];
    while (pats.length < p) pats.push(null);
    const x: Pattern = { ...(pats[p - 1] ?? { ...(m.notes ? { notes: m.notes.map((n) => ({ ...n })) } : {}) }) };
    for (const k of ['len', 'rate'] as const) {
      const v = shape[k];
      if (v === null) delete x[k];
      else if (v !== undefined) x[k] = v;
    }
    pats[p - 1] = x;
    m.patterns = fixPatterns(pats);
    this.ev.onStructure(this.patch);
    this.stepGrids.get(id)?.refresh();
    this.roll?.view.render();
  }
  /** copy pattern `from` of every track to pattern `to` (pattern-ops.ts copyPattern): an undo step */
  copyPattern(from: number, to: number): void {
    if (from === to || to < 0 || to >= PATTERNS_MAX) return;
    this.touch();
    copyPatternIn(this.patch, from, to);
    this.ev.onStructure(this.patch);
    for (const g of this.stepGrids.values()) g.refresh();
    this.roll?.view.render();
  }
  /** the first empty pattern after `from`, round from pattern 2 (pattern-ops.ts): where Copy copies to; -1 when all 64 are
   *  used */
  nextEmptyPattern(from = this.pattern): number {
    return nextEmptyAfter(this.patch, from);
  }
  /** every pattern of every track and every song cleared, pattern 1 selected (pattern-ops.ts clearAllPatterns): an undo
   *  step; nothing when there is nothing to clear */
  clearAllPatterns(): void {
    if (patternsEmpty(this.patch)) return;
    this.touch();
    clearAllPatternsIn(this.patch);
    this.ev.onStructure(this.patch);
    this.patternShown();
  }
  /** the shown pattern (`p`) of every Steps track doubled or halved (pattern-ops.ts doublePattern, halvePattern; D-838,
   *  D-841): an undo step, and the status line says DOUBLED: 32 STEPS or HALVED: 8 STEPS (the longest track). Refused,
   *  nothing changes and the status line says why, as the FM-1's bar does; one the FM-1 ran (`fromDevice`) is not checked
   *  against the patch bytes (it fitted there) */
  resizePatterns(how: 'double' | 'halve', p = this.pattern, fromDevice = false): void {
    const run = how === 'double' ? doublePatternIn : halvePatternIn;
    const trial = structuredClone(this.patch);
    const r = run(trial, p);
    if ('refused' in r) return this.ev.onError(RESIZE_REFUSED[how][r.refused]);
    if (!fromDevice && encodedSize(trial) > Math.max(DEVICE.bytes, encodedSize(this.patch))) return this.ev.onError(RESIZE_REFUSED[how].full);
    this.touch();
    run(this.patch, p);
    this.ev.onStructure(this.patch);
    this.rebuild();
    this.refreshStrips();
    this.ev.onError(`${how === 'double' ? 'DOUBLED' : 'HALVED'}: ${r.len} ${r.len === 1 ? 'STEP' : 'STEPS'}`);
  }
  /** pattern `p` of the Steps track `id` (or its drum row of key `note`) shifted `d` steps round its length (pattern-ops.ts
   *  rotatePattern, D-848): an undo step; refused (a copy of pattern 1 past the patch's notes or P-locks), nothing changes */
  rotatePattern(p: number, id: number, d: number, note?: number): void {
    const trial = structuredClone(this.patch);
    if ('refused' in rotatePatternIn(trial, p, id, d, note)) return;
    this.touch();
    rotatePatternIn(this.patch, p, id, d, note);
    this.ev.onStructure(this.patch);
    this.stepGrids.get(id)?.refresh();
    this.roll?.view.render();
  }
  /** the FM-1's SEQ page ran a pattern command (PATTERN_OP, #1177, #1178, D-838, D-841, D-848): the same here, an undo
   *  step, not sent back (main.ts marks it). op 1: pattern `from` copied to `to`, which is selected; op 2: everything
   *  cleared; op 4: pattern `from` of every track doubled; op 5: halved; op 6: pattern `from` of the Steps module `to`
   *  (device form) shifted by the hash's low byte (signed), only the drum row of note (byte 1) - 1 when byte 1 is set. Any
   *  other op (3, retired) does nothing */
  patternOpFromDevice(op: number, from: number, to: number, hash = 0): void {
    if (op === PATTERN_OP.copy && from >= 0 && from < PATTERNS_MAX && to > 0 && to < PATTERNS_MAX) {
      this.copyPattern(from, to);
      this.selectPattern(to);
    } else if (op === PATTERN_OP.clearAll) this.clearAllPatterns();
    else if ((op === PATTERN_OP.double || op === PATTERN_OP.halve) && from >= 0 && from < PATTERNS_MAX) this.resizePatterns(op === PATTERN_OP.double ? 'double' : 'halve', from, true);
    else if (op === PATTERN_OP.rotate && from >= 0 && from < PATTERNS_MAX) {
      const id = deviceView(this.patch, true).patch.modules[to]?.id, row = (hash >> 8) & 0xff;
      if (id !== undefined) this.rotatePattern(from, id, ((hash & 0xff) << 24) >> 24, row ? row - 1 : undefined);
    }
  }
  /** the open song drawer (song.ts), if any */
  songView: SongView | null = null;

  /** a Steps module's grid follows its length (the len slider) */
  refreshSteps(id: number): void {
    this.stepGrids.get(id)?.refresh();
  }

  /** a Steps module's grid: its edits go through the undo history and onTrack / onMute; a new name is a structure change
   * (the name is in the binary the FM-1 gets) */
  private stepsRow(m: ModuleInst): StepGrid {
    const index = this.patch.modules.filter((x) => x.type === 'steps').indexOf(m);
    const grid = stepGrid(this.trackView(m), index, {
      notes: (n) => {
        this.touch(); // a drag across the grid is one gesture: one undo step
        this.setNotes(m, n);
        this.refreshStrips();
      },
      begin: () => this.beginEdit(),
      name: (s) => {
        if ((m.name ?? '') === s) return;
        this.touch();
        if (s) m.name = s;
        else delete m.name;
        this.ev.onStructure(this.patch);
      },
      mute: (on) => {
        this.soloWas = null;   // (a mute by hand ends the solo: its mutes stay)
        this.ev.onMute?.(m.id, on);
      },
      solo: () => this.soloTrack(m.id),
      rotate: (d) => this.rotatePattern(this.pattern, m.id, d),
      fill: (on) => this.ev.onFill?.(on),
      arm: (on) => this.toggleArm(this.trackKey(m.id), on),
      armed: () => this.armedSet.has(this.trackKey(m.id)),
      rec: (on) => {
        if (on) this.armTrack(m.id);
        this.setRec(on && this.armedTrack === m.id);
      },
      recording: () => this.recOn && this.armedTrack === m.id,
      roll: () => (this.roll?.id === m.id ? this.closeRoll() : this.openRoll(m.id)),
      lockRows: () => this.lockRows(m.id),
      locks: (l) => {
        this.touch();
        this.setLocks(m, l);
        this.ev.onStructure(this.patch);
        this.stepGrids.get(m.id)?.refresh();
      },
    });
    this.stepGrids.set(m.id, grid);
    if (this.roll?.id === m.id) grid.rolled(true);
    grid.el.insertBefore(this.stripFor(m.id).el, grid.el.children[1] ?? null);   // (the pattern strip under the head, #375)
    return grid;
  }

  /** the armed devices (#190, docs/ledger/vocabulary.md "Arm"; `m<id>` / `a<id>`): Main's keys go to them, cable or not (Engine.arm).
   * Editor state: independent toggles, not saved, no undo step; another patch disarms them */
  armedSet = new Set<DeviceKey>();

  /** the Steps track REC records into (#134 / #135): the armed Steps track, while exactly one is armed */
  get armedTrack(): number | null {
    return this.trackOf(this.armedSet);
  }

  /** the one Steps track these devices arm, themselves, as the key source an armed instrument plays through (#395) or
   * inside an armed card whose keys jack it takes (the kits' DRUMS, #1202 K2) */
  private trackOf(keys: Iterable<DeviceKey>): number | null {
    const ids = new Set(armedWith(this.patch, keys).flatMap((k) => (k[0] === 'm' ? [Number(k.slice(1))] : keysTargets(this.patch, k).map((t) => t.module)))
      .filter((id) => this.patch.modules.some((m) => m.id === id && m.type === 'steps')));
    return ids.size === 1 ? [...ids][0] : null;
  }

  /** the device key that arms Steps track `id`: the card it is inside when that card's keys jack takes it (the kits'
   * DRUMS, #1202 K2: the card is the track's device, as on the FM-1), else the track itself */
  private trackKey(id: number): DeviceKey {
    const key = deviceOfModule(this.patch, id);
    return key[0] === 'a' && keysTargets(this.patch, key).some((t) => t.module === id) ? key : `m${id}`;
  }

  /** arm exactly these devices (the ones that cannot be armed are left out) */
  setArmed(keys: Iterable<DeviceKey>): void {
    const next = keepArmed(this.patch, keys);
    if (next.length === this.armedSet.size && next.every((k) => this.armedSet.has(k))) return;
    if (this.trackOf(next) !== this.armedTrack) this.setRec(false);
    this.armedSet = new Set(next);
    this.showArmed();
    this.ev.onArm?.([...this.armedSet], this.armPlays(), this.armedThrough());
    this.positionBindings();
    this.roll?.view.render();
  }

  /** the cards' armed state (#418): armed by the user, or armed with a device the user armed (the key sources in front of
   * it, `armedWith`), each with its ARM dot and its title; then the cables (`markArm`) */
  private showArmed(): void {
    const withBy = this.armedWithBy();
    const by = (k: DeviceKey): string => [...withBy.get(k) ?? []].join(', ');
    for (const [k, g] of this.stepGrids) g.armed(this.armedSet.has(this.trackKey(k)), by(this.trackKey(k)));
    for (const [k, card] of this.cards) {
      card.classList.toggle('armed', this.armedSet.has(`m${k}`));
      card.classList.toggle('armed-with', !this.armedSet.has(`m${k}`) && withBy.has(`m${k}`));
    }
    for (const [k, card] of this.containers) {
      card.classList.toggle('armed', this.armedSet.has(`a${k}`));
      card.classList.toggle('armed-with', !this.armedSet.has(`a${k}`) && withBy.has(`a${k}`));
    }
    for (const b of this.canvas.querySelectorAll<HTMLButtonElement>('button[data-arm]')) {
      const key = b.dataset.arm!;
      const on = this.armedSet.has(key);
      const via = !on && withBy.has(key);
      b.classList.toggle('on', on);
      b.classList.toggle('with', via);
      b.setAttribute('aria-pressed', via ? 'mixed' : String(on));
      b.title = via ? `Armed with ${by(key)}: Main’s keys go through ${b.dataset.name} to it. ARM arms ${b.dataset.name} on its own too` : b.dataset.hint ?? '';
    }
    this.markArm();
  }

  /** each device armed with the user's choice, and the names of the armed devices it is in front of (#418) */
  private armedWithBy(): Map<DeviceKey, Set<string>> {
    const out = new Map<DeviceKey, Set<string>>();
    for (const k of this.armedSet)
      for (const w of armedWith(this.patch, [k])) {
        if (this.armedSet.has(w)) continue;
        if (!out.has(w)) out.set(w, new Set());
        out.get(w)!.add(this.deviceName(k));
      }
    return out;
  }

  /** the names of the devices armed with the user's choice, as the status line says them: in the order the keys travel
   * (`armedWith` lists the sources from the instrument back) */
  private armedThrough(): string[] {
    return [...this.armedWithBy().keys()].reverse().map((k) => this.deviceName(k));
  }

  /** a device's name as its card shows it */
  private deviceName(k: DeviceKey): string {
    const id = Number(k.slice(1));
    if (k[0] === 'a') return assemblyById(this.patch, id)?.label ?? 'assembly';
    const m = this.patch.modules.find((x) => x.id === id);
    if (!m) return '';
    return this.nameOf(m);
  }

  /** a module as the canvas names it (#518): a Steps module by its track name, any other by its own name, else its type */
  private nameOf(m: ModuleInst): string {
    return m.type === 'steps' ? trackLabel(this.patch, m.id) : moduleTitle(m, DEFS[m.type]?.label ?? m.type);
  }

  /** give a module its own name (#518): a prompt; empty takes it back to its type's. A Steps module's is its track name */
  private renameModule(m: ModuleInst): void {
    const def = DEFS[m.type];
    if (!def || m.type === 'fm1') return;
    const v = window.prompt(m.type === 'steps' ? `Track name (at most ${TRACK_NAME_MAX} characters)` : `Name of this ${moduleName(m.type, def.label)} (empty: none)`, m.name ?? '');
    if (v === null || v === undefined) return;
    const name = m.type === 'steps' ? trackName(v) : moduleText(v);
    if (name === (m.name ?? '')) return;
    this.change(() => {
      if (name) m.name = name;
      else delete m.name;
    });
  }

  /** ARM on one device: on / off, the others as they are */
  toggleArm(key: DeviceKey, on = !this.armedSet.has(key)): void {
    const next = new Set(this.armedSet);
    if (on) next.add(key);
    else next.delete(key);
    this.setArmed(next);
  }

  /** #134's form: arm this Steps track as the one armed track (other armed devices stay), or null: disarm everything */
  armTrack(id: number | null): void {
    if (id === null) return this.setArmed([]);
    if (!this.patch.modules.some((m) => m.id === id && m.type === 'steps')) return;
    this.setArmed([...[...this.armedSet].filter((k) => this.trackOf([k]) === null), this.trackKey(id)]);
  }

  /** what the armed devices play, by the names the canvas shows: a Steps track, what it drives; anything else, itself */
  private armPlays(): string[] {
    const out: string[] = [];
    for (const k of this.armedSet) {
      const id = Number(k.slice(1));
      const names = k[0] === 'a' ? [assemblyById(this.patch, id)?.label ?? 'assembly']
        : this.patch.modules.find((m) => m.id === id)?.type === 'steps' ? this.trackPlays(id)
        : [this.deviceName(k)];
      for (const n of names) if (!out.includes(n)) out.push(n);
    }
    return out;
  }

  /** the cables as the arm routes them (#190, #418): Main's keys cables it overrides drawn muted, the cables Main's keys
   * travel (into the armed devices and on through their key sources) drawn live, in the arm colour. A cable's inner
   * lines and copies carry no `cable`: they follow the path with the same ends */
  private markArm(): void {
    const { live, muted } = armDrawing(this.patch, this.armedSet);
    const liveSet = new Set(live), mutedSet = new Set(muted);
    const state = new Map<HTMLElement, Map<HTMLElement, string>>();
    for (const { from, to, cable } of this.cablePaths) {
      if (!cable) continue;
      if (!state.has(from)) state.set(from, new Map());
      state.get(from)!.set(to, liveSet.has(cable) ? 'live' : mutedSet.has(cable) ? 'muted' : '');
    }
    for (const { path, from, to } of this.cablePaths) {
      const cls = state.get(from)?.get(to) ?? '';
      path.classList.toggle('live', cls === 'live');
      path.classList.toggle('muted', cls === 'muted');
    }
  }

  /** REC on the armed track (#135; editor state like the arming): stopped, cursor entry on its card; running, the engine
   * records what is played (recorded) */
  recOn = false;

  setRec(on: boolean): void {
    if (this.armedTrack === null) on = false;
    if (on === this.recOn) return;
    this.recOn = on;
    if (!on) {
      this.endPass();
      for (const key of [...this.sweeps.keys()]) this.endSweep(key);   // (live P-lock recording ends with REC)
    }
    const id = this.armedTrack;
    if (id === null) return;
    this.stepGrids.get(id)?.rec(on);
    this.ev.onRec?.(id, on);
    this.roll?.view.render();
  }

  /** Shift+R: REC on the armed track on / off; false when no track is armed */
  toggleRec(): boolean {
    if (this.armedTrack === null) return false;
    this.setRec(!this.recOn);
    return true;
  }

  /** the pass being recorded live: its track, the time round the pattern, the patch before it (one undo step per pass) */
  private pass: { id: number; loop: number; before: string } | null = null;

  private endPass(): void {
    const p = this.pass;
    this.pass = null;
    if (p) this.commit(p.before);
  }

  /** notes a track recorded live (Engine.takeRecorded): laid over its notes (overdub; timed: with the micro timing
   * QUANTIZE kept, D-843); each time round the pattern is one undo step */
  recorded(took: { id: number; loop: number; note: StepNote; timed?: boolean }[]): void {
    for (const { id, loop, note, timed } of took) {
      const m = this.patch.modules.find((x) => x.id === id && x.type === 'steps');
      if (!m) continue;
      if (this.pass && (this.pass.id !== id || this.pass.loop !== loop)) this.endPass();
      if (!this.pass) {
        this.endGesture();
        this.pass = { id, loop, before: this.snap() };
      }
      this.setNotes(m, overdub(patternOf(m, this.pattern).notes, [note], timed));
      this.stepGrids.get(id)?.refresh();
    }
  }

  /** the open piano roll (#136): one track's, over the canvas above the dock */
  private roll: { id: number; view: PianoRoll } | null = null;

  openRoll(id: number): void {
    const m = this.patch.modules.find((x) => x.id === id && x.type === 'steps');
    const host = this.canvas.parentElement;
    if (!m || !host) return;
    this.closeRoll();
    const found = (): ModuleInst | null => this.patch.modules.find((x) => x.id === id && x.type === 'steps') ?? null;
    const track = (): ModuleInst | null => { const t = found(); return t && this.trackView(t); };
    const view = new PianoRoll({
      track,
      strip: () => this.stripFor(id).el,
      label: () => trackLabel(this.patch, id),
      plays: () => this.trackPlays(id),
      drums: () => {                // (every Drum map's rows, as the FM-1's SEQ page lists them in its banks: D-520, D-634)
        const rows = trackDrumRows(this.patch, id);
        return rows.length ? rows.map(({ name, note }) => ({ name, note })) : null;
      },
      rows: () => this.trackRows(id),
      rowMute: (note, on) => this.rowMute(id, note, on),
      rowSolo: (note) => this.rowSolo(id, note),
      notes: (n) => {
        const t = found();
        if (!t) return;
        this.setNotes(t, n);
        this.stepGrids.get(id)?.refresh();
        this.refreshStrips();
      },
      begin: () => this.beginEdit(),
      len: (n) => (this.pattern > 0 ? this.setPatternShape(id, this.pattern, { len: n }) : this.setParam(id, 'len', n)),
      rotate: (d) => this.rotatePattern(this.pattern, id, d),
      play: (note, vel) => this.ev.onThru?.(id, note, vel),
      arm: (on) => this.toggleArm(this.trackKey(id), on),
      armed: () => this.armedSet.has(this.trackKey(id)),
      rec: (on) => {
        if (on) this.armTrack(id);
        this.setRec(on && this.armedTrack === id);
      },
      recording: () => this.recOn && this.armedTrack === id,
      close: () => this.closeRoll(),
    });
    this.roll = { id, view };
    host.append(view.el);
    host.classList.add('roll-open');
    // the canvas shrinks to the space above the roll, so every card can still be scrolled to (the #136 follow-up)
    const fit = (): void => {
      host.style.setProperty('--roll-h', `${view.el.offsetHeight}px`);
      this.positionBindings();
    };
    this.rollFit = new ResizeObserver(fit);
    this.rollFit.observe(view.el);
    fit();
    // the roll keeps its keys (Delete, the arrows ...) while the last press was in it, wherever the focus went
    this.rollActive = true;
    this.rollPress = (e: PointerEvent): void => { this.rollActive = view.el.contains(e.target as Node); };
    window.addEventListener('pointerdown', this.rollPress, true);
    view.render();
    view.el.focus({ preventScroll: true });
    this.positionBindings();
    for (const [k, g] of this.stepGrids) g.rolled(k === id);
  }

  closeRoll(): void {
    const r = this.roll;
    if (!r) return;
    this.roll = null;
    r.view.el.remove();
    this.rollFit?.disconnect();
    this.rollFit = null;
    if (this.rollPress) window.removeEventListener('pointerdown', this.rollPress, true);
    this.rollPress = null;
    this.rollActive = false;
    this.canvas.parentElement?.classList.remove('roll-open');
    this.canvas.parentElement?.style.removeProperty('--roll-h');
    for (const g of this.stepGrids.values()) g.rolled(false);
    this.positionBindings();
  }

  private rollFit: ResizeObserver | null = null;
  private rollPress: ((e: PointerEvent) => void) | null = null;
  private rollActive = false;

  /** a key while the focus is in the roll, or the last press was: true when the roll took it */
  rollKey(e: KeyboardEvent): boolean {
    return !!this.roll && (this.rollActive || this.roll.view.el.contains(e.target as Node)) && this.roll.view.key(e.key, e.shiftKey, e.metaKey || e.ctrlKey, e.altKey);
  }

  /** a key Main plays went down / up (the keyboard, the on-screen keys, MIDI): the open roll lights it */
  rollHeld(note: number, on: boolean): void {
    this.roll?.view.heldKey(note, on);
  }

  /** what a track plays, by the names the canvas shows */
  private trackPlays(id: number): string[] {
    return trackTargets(this.patch, id, (m) => this.nameOf(m));
  }

  /** the Scope screens and envelope shapes drawn in this rebuild (onScreens) */
  private screens: ScreenSpec[] = [];
  private envScreens: EnvSpec[] = [];

  /** an undo step around a change made outside the editor's own controls (a drag on an envelope's shape): call the result when done */
  beginEdit(): () => void {
    this.touch();
    return () => this.endGesture();
  }

  /** a Scope's screen: it goes on an assembly card like a parameter (pick mode, Cmd / Ctrl-click) */
  private screenRow(m: ModuleInst, pd: ParamDef, o: { open?: AssemblyInst; label?: string; rename?: () => void }): HTMLElement {
    const open = o.open;
    const row = document.createElement('div');
    row.className = 'param screen';
    if (m.type === 'steps' || m.type === 'speak') {   // a Steps module's grid (step-grid.ts), a Speak's words (speak-view.ts)
      row.className = `param screen ${m.type}`;
      row.append(m.type === 'steps' ? this.stepsRow(m).el : speakBox(m, (text) => this.setPhrase(m.id, text)));
      if (open) {
        const on = isPromoted(open, m.id, pd.name);
        row.classList.toggle('shown', on);
        this.promoteClick(row, open, () => (on ? demote(open, m.id, pd.name) : promote(open, m.id, pd.name, this.patch)), { module: m.id, param: pd.name });
        if (this.picking(open)) row.append(this.pickBox(on));
      }
      return row;
    }
    const isScope = m.type === 'scope'; // else an envelope's shape
    const screen = document.createElement('div');
    screen.className = isScope ? 'scope-screen' : 'scope-screen env-screen';
    row.append(screen);
    // its name in the corner: an assembly card's label for it (renamable there), else nothing
    if (o.label) {
      const name = document.createElement('span');
      name.className = 'screen-name' + (isScope ? '' : ' right');
      name.textContent = o.label;
      if (o.rename) {
        name.classList.add('rename');
        name.title = 'click to rename';
        name.onclick = (e) => { e.preventDefault(); o.rename!(); };
      }
      row.append(name);
    }
    if (open) {
      const on = isPromoted(open, m.id, pd.name);
      row.classList.toggle('shown', on);
      this.promoteClick(row, open, () => (on ? demote(open, m.id, pd.name) : promote(open, m.id, pd.name, this.patch)), { module: m.id, param: pd.name });
      if (this.picking(open)) row.append(this.pickBox(on));
    }
    if (!isScope) {
      this.envScreens.push({ m, el: screen });
      return row;
    }
    const chans = ['a', 'b'].map((port) => this.patch.cables
      .filter((c) => c.to.module === m.id && c.to.port === port)
      .flatMap((c) => {
        const from = this.patch.modules.find((x) => x.id === c.from.module);
        const kind = from && DEFS[from.type].outputs.find((q) => q.name === c.from.port)?.kind;
        // its name and its output's range for the readout under the screen (#518; the range follows the parameters)
        return kind ? [{ id: c.from.module, port: c.from.port, kind, label: `${this.nameOf(from)} ${longName(from.type, c.from.port)}`, range: () => outputRange(from.type, c.from.port, from.params) }] : [];
      }));
    this.screens.push({ m, el: screen, chans });
    // per voice (#54): the Voices button only where something cabled in runs once per voice; a stereo module's two copies
    // (#1141) are its L and R: the button shows them when every such source is stereo
    const copies = copiesOf(this.patch);
    const srcs = this.patch.cables.filter((c) => c.to.module === m.id).map((c) => c.from.module);
    const stereo = srcs.filter((id) => stereoModule(this.patch, id));
    const poly = srcs.filter((id) => (copies.get(id) ?? 1) > 1 && !stereo.includes(id));
    row.append(scopeTools(m, (name, v) => this.setParam(m.id, name, v), poly.length ? true : stereo.length ? 'sides' : false));
    return row;
  }

  /** the tag before a card's title (VCO, VCF, ENV ...), coloured by the module's family; an assembly's: ENG when it is an
   * engine (it takes keys into a Voicing or Drum map and makes sound, ADR 0001), else ASM */
  private tag(type: string | null, a?: AssemblyInst): HTMLElement {
    const t = document.createElement('span');
    const engine = !type && !!a && instIsEngine(this.patch, a);
    const { tag, family } = type ? moduleTag(type) : { tag: engine ? 'ENG' : 'ASM', family: 'asm' };
    t.className = `mtag ${family}`;
    t.textContent = tag;
    if (!type) t.title = engine ? 'Engine: an assembly that takes keys and makes sound' : 'Assembly';
    return t;
  }

  /** an effect card's tag in an FX drawer: FX, purple like the drawer */
  private fxTag(): HTMLElement {
    const t = document.createElement('span');
    t.className = 'mtag fx fx-own';
    t.textContent = 'FX';
    t.title = 'An effect in this FX drawer: drag it to move it in the chain, or out onto the canvas';
    return t;
  }

  /** the matching MIDI badge of a sidechain across FM-1s (D-1502, midi-badge.ts) for a Note Out or a Compressor, kept in
   *  step with its rows: a Compressor at SIDE = MIDI's hangs on its side jack when the card shows it, which greys out (a
   *  cable in it stays, unread). Returns the badge when it has no jack to hang on (the card puts it under its rows) */
  private midiBadge(m: ModuleInst, ins: EdgePort[]): HTMLElement | null {
    if (m.type !== 'nout' && m.type !== 'dyn') return null;
    const badge = document.createElement('span');
    badge.className = 'midi-badge';
    const side = m.type === 'dyn' ? ins.find((x) => x.module === m.id && x.port === 'side')?.el : undefined;
    if (side) side.append(badge);
    let shown = '';
    const sync = (): boolean => {
      const link = midiLink(m);
      const text = link?.text ?? '';
      if (text === shown) return false;
      shown = text;
      badge.textContent = text;
      badge.title = link?.title ?? '';
      badge.hidden = !link;
      side?.classList.toggle('midi-side', !!link);
      return false;
    };
    sync();
    this.parameterDisplays.push({ id: m.id, update: sync });
    return side ? null : badge;
  }

  /**
   * A card's body: rows of [input jack | parameter | output jack], every jack on an edge of the card (D-556). A parameter's
   * dedicated input (ParamDef.input) sits on its row. Every other input goes on the left edge, in the free rows, with rows
   * for jacks only added under the rows until all of them are there (the card grows taller). The outputs go on the right
   * edge from the top, one per row of the card (at least EDGE_JACKS), and the rest on the bottom edge in one row, each under
   * its label (the card grows wider to fit them). `extra` goes under the rows, across the card.
   * An assembly card can have columns (`col` starts one) and rows above a parameter (`above`: its heading): then the
   * inputs hang on the first column's left edge, the outputs on the last one's right edge, a dedicated input of a later
   * column joins the free inputs, and the right edge takes as many outputs as the tallest column has rows.
   */
  private edgeLayout(ins: EdgePort[], outs: HTMLElement[], params: EdgeParam[], extra: HTMLElement[] = []): HTMLElement[] {
    // a row of the card: a parameter (with its headings above it) or a row only for a jack; `l` / `r` are its jacks
    type Item = { el: HTMLElement | null; above: HTMLElement[]; below?: HTMLElement[]; param?: EdgeParam; l?: HTMLElement; r?: HTMLElement };
    const cols: Item[][] = [[]];
    for (const p of params) {
      if (p.col && cols[cols.length - 1].length) cols.push([]);
      cols[cols.length - 1].push({ el: p.el, above: p.above ?? [], below: p.below, param: p });
    }
    const n = cols.length;
    const height = (c: Item[]): number => c.reduce((h, it) => h + 1 + it.above.length + (it.below?.length ?? 0), 0);
    // the k-th place for a jack on a side edge: the column's k-th row, then rows for jacks only under it
    const slot = (ci: number, k: number): Item => {
      const c = cols[ci];
      while (c.length <= k) c.push({ el: null, above: [] });
      return c[k];
    };
    const free = [...ins];
    for (const it of cols[0]) {
      const input = it.param?.input;
      const k = input ? free.findIndex((x) => x.module === input.module && x.port === input.port) : -1;
      if (k >= 0) it.l = free.splice(k, 1)[0].el;
    }
    let k = 0;
    for (const x of free) {
      while (slot(0, k).l) k++;
      slot(0, k++).l = x.el;
    }
    const cap = Math.max(EDGE_JACKS, ...(n > 1 ? cols.map(height) : [cols[0].length]));
    const sideOuts = outs.slice(0, cap);
    sideOuts.forEach((el, i) => (slot(n - 1, i).r = el));
    const cell = (cls: string, child: HTMLElement | null): HTMLElement => {
      const c = document.createElement('div');
      c.className = cls;
      if (child) c.append(child);
      return c;
    };
    // a row element: the input track's cell when it reaches the card's left edge, the outputs' when it reaches the right
    const rowEl = (m: HTMLElement | null, first: boolean, last: boolean, l?: HTMLElement, r?: HTMLElement, across = 1): HTMLElement => {
      const el = document.createElement('div');
      el.className = 'erow';
      if (first) el.append(cell('el', l ?? null));
      const em = cell('em', m);
      if (across > 1) em.style.gridColumn = `span ${across}`;
      el.append(em);
      if (last) el.append(cell('er', r ?? null));
      return el;
    };
    const rowsOf = (it: Item, first: boolean, last: boolean, across = 1): HTMLElement[] => {
      const els = [...it.above.map((h) => rowEl(h, first, last, undefined, undefined, across)), rowEl(it.el, first, last, it.l, it.r, across),
        ...(it.below ?? []).map((h) => rowEl(h, first, last, undefined, undefined, across))];
      if (it.param?.gap) els[0].classList.add('gstart');
      return els;
    };
    const grid = document.createElement('div');
    grid.className = 'erows' + (n > 1 ? ' multi' : '');
    if (n === 1) for (const it of cols[0]) grid.append(...rowsOf(it, true, true));
    else {
      // each column stacks its own rows; the first one holds the input jacks' track, the last one the outputs'. A display
      // that spans (`spanPlan`) cuts the columns it covers into stacks above it and below it. Grid lines are the whole
      // card's (1 = the input track, column c starts at c + 2, n + 3 = after the output track); each block is a subgrid
      grid.style.gridTemplateColumns = `auto repeat(${n}, minmax(0, 1fr)) auto`;
      const lineA = (c: number): number => (c === 0 ? 1 : c + 2);
      const lineB = (c: number): number => (c === n ? n + 3 : c + 2);
      const place = (el: HTMLElement, from: number, to: number, base: number): void => {
        el.style.gridColumn = `${lineA(from) - base + 1} / ${lineB(to) - base + 1}`;
      };
      const blocks = (list: SpanBlock<Item>[], base: number): HTMLElement[] => list.map((b) => {
        const el = document.createElement('div');
        if ('col' in b) {
          el.className = 'ecol';
          place(el, b.col, b.col + 1, base);
          for (const it of b.items) el.append(...rowsOf(it, b.col === 0, b.col === n - 1));
          return el;
        }
        el.className = 'egrp';
        place(el, b.from, b.to, base);
        const inner = lineA(b.from);
        const seg = (sub: SpanBlock<Item>[]): void => {
          if (!sub.length) return;
          const s = document.createElement('div');
          s.className = 'eseg';
          s.append(...blocks(sub, inner));
          el.append(s);
        };
        seg(b.above);
        el.append(...rowsOf(b.band, b.from === 0, b.to === n, b.to - b.from));
        seg(b.below);
        return el;
      });
      grid.append(...blocks(spanPlan(cols, (it) => it.param?.span), 1));
    }
    const out: HTMLElement[] = cols.some((c) => c.length) ? [grid] : [];
    out.push(...extra);
    const bottom = outs.slice(cap);
    if (bottom.length) {
      const foot = document.createElement('div');
      foot.className = 'mfoot';
      for (const el of bottom) {
        el.classList.add('bottom');
        const dot = el.querySelector<HTMLElement>('.dot');
        if (dot) dot.dataset.edge = 'bottom'; // its cables leave downwards
      }
      foot.append(...bottom);
      out.push(foot);
    }
    return out;
  }

  /** the power button of a card: bypass on / off (the through input, or silence, replaces the module's outputs) */
  private bypassButton(m: ModuleInst, def: ModuleDef): HTMLButtonElement {
    const b = this.button('⏻', `${def.label} on / off (bypass)`, () => {
      this.touch();
      const on = !m.bypass;
      this.setBypass([m.id], on);
      this.ev.onBypass(m.id, on);
    }, 'pw');
    const off = this.offShown(m);
    b.classList.toggle('on', !off);
    b.setAttribute('aria-pressed', String(!off));
    return b;
  }

  /** a card's ST switch (#1141, C3): stereo mode on / off, a structural edit (one undo step; the patch is sent again, as a
   *  Delay's length). Inside a poly assembly it is greyed and a press says why (C5) */
  private stereoButton(m: ModuleInst, def: ModuleDef): HTMLButtonElement {
    const why = stereoProblem(this.patch, m);
    const on = runsStereo(this.patch, m);
    const b = this.button('ST', why ?? `${def.label} in stereo: two copies, left and right, with one set of knobs (twice the CPU)`,
      () => this.change(() => setStereo(this.patch, m, !on)), 'st');
    b.setAttribute('aria-pressed', String(on));
    if (why) {
      b.classList.add('refused');
      b.setAttribute('aria-disabled', 'true');
    }
    return b;
  }

  /** one parameter slider (or check box); `label` overrides the name (a promoted parameter on an assembly card) */
  /** redraws the value of a parameter row (the synced delay shows its time as a note length) */
  private refreshers = new WeakMap<HTMLElement, () => void>();
  /** each slider row's thumb, as a fraction of its travel (placeValues) */
  private thumbAt = new Map<HTMLElement, number>();

  /** a slider row's value stands just left of its thumb once the thumb's right edge reaches the value's left edge, as
   *  measured (valueBesideThumb); `rows`: those to place, else every row on the canvas. Measures them all, then marks them */
  private placeValues(rows: Iterable<HTMLElement> = this.thumbAt.keys()): void {
    const placed: { row: HTMLElement; at: number; top: boolean }[] = [];
    for (const row of rows) {
      const at = this.thumbAt.get(row);
      const val = row.querySelector<HTMLElement>(':scope > output');
      if (at === undefined || !val || !row.isConnected || !row.clientWidth) continue;
      const text = val.offsetWidth - (parseFloat(getComputedStyle(val).paddingRight) || 0);
      placed.push({ row, at, top: valueBesideThumb(at, row.clientWidth, text) });
    }
    for (const { row, at, top } of placed) {
      row.classList.toggle('top', top);
      row.style.setProperty('--at-top', String(at));
    }
  }

  private paramRow(m: ModuleInst, def: ModuleDef, pd: ParamDef, o: { open?: AssemblyInst; label?: string; rename?: () => void; names?: string[]; ties?: number; globalTempo?: boolean } = {}): HTMLElement {
    if (pd.screen) return this.screenRow(m, pd, o);
    if (!o.globalTempo && isGlobalTempo(m.type, pd.name)) return this.globalTempoRow(m, def, pd, o);
    const row = document.createElement('div');
    row.className = 'param bar';
    // a row the knobs can turn: a press on it puts its device page on Main's knobs (markFocus colours the bound ones)
    row.dataset.mod = String(m.id);
    row.dataset.param = pd.name;
    row.addEventListener('pointerdown', (e) => {
      if (e.altKey && this.addRowToList(m.id, pd.name)) { e.stopPropagation(); e.preventDefault(); return; }
      this.focusRow(m.id, pd.name);
      this.lastRow = { module: m.id, param: pd.name };   // (Commands' MIDI learn… acts on it, #1067)
    }, true);
    const name = document.createElement('span');
    name.textContent = o.label ?? longName(def.type, pd.name);
    // a card row that sets several parameters (#357): ×N on the collapsed card and on its first's member card, → the row's
    // name on the others
    const tie = o.open ? rowOf(o.open, m.id, pd.name) : undefined;
    const tieText = o.ties && o.ties > 1 ? `×${o.ties}` : tie?.also?.length ? (tie.module === m.id && tie.param === pd.name ? `×${tie.also.length + 1}` : `→ ${tie.label}`) : '';
    if (tieText) {
      const badge = document.createElement('span');
      badge.className = 'merged row-tie';
      badge.textContent = ` ${tieText}`;
      name.title = tieText.startsWith('×') ? `one row for ${tieText.slice(1)} parameters: turning it moves them all` : `set by the "${tie!.label}" row of the card`;
      name.append(badge);
    }
    if (!name.title) {
      const hint = paramHint(def.type, pd.name);
      if (hint) name.title = hint;
    }
    // locked for Mutate and Randomize (#944): on its own, by its card or by an assembly around it
    const mutable = !MUTATE_SKIP[m.type] && !pd.fixed;
    if (mutable && isLocked(this.patch, m, pd.name)) {
      row.classList.add('mutate-locked');
      const lock = document.createElement('span');
      lock.className = 'mutate-lock';
      lock.title = 'Locked: Mutate and Randomize leave it alone';
      lock.setAttribute('aria-label', lock.title);
      name.append(lock);
    }
    // learned by a MIDI source (#1067): a small socket after its name, the source in its tooltip; pulsing while it waits
    const learnable = DEFS[m.type].params.some((q) => q.name === pd.name);
    const learned = learnable ? bindingOfRow(this.patch, { module: m.id, param: pd.name }) : undefined;
    if (learned) {
      const job = sourceJob(learned.src);
      const mark = document.createElement('span');
      mark.className = 'midi-learned';
      mark.title = `MIDI learn: ${sourceName(learned.src)} moves this row${job ? `, and no longer ${job}` : ''}. Unlearn it from the ⋮ menu`;
      mark.setAttribute('aria-label', mark.title);
      name.append(mark);
    }
    // set by a cable's macro range (#1202 K1): the range replaces the row's value, so its slider is marked and names the
    // source (the FM-1 says SET BY when the row is turned)
    const by = setBy(this.patch, m, pd.name);
    const byTip = by ? `Set by ${this.nameOf(by)}: its macro range sets this row, so moving the slider changes nothing while that cable is in` : '';
    row.classList.toggle('set-by', !!by);
    const waiting = this.learn.waitingRow;
    if (waiting?.module === m.id && waiting.param === pd.name) row.classList.add('learning');
    // a Selector's position: over the positions in use (1..count, #358), by the names its card row gives them
    const range = (): ParamDef => rowRange(m.type, m.params, pd);
    const posNames = o.names && m.type === 'select' && pd.name === 'pos' ? o.names : undefined;
    const namesNow = (): string[] => Array.from({ length: range().max - pd.min + 1 }, (_, i) => posNames?.[i] || String(i + pd.min));
    /** a selector's index for a value: the choice, or a named position counted from the first */
    const off = posNames ? pd.min : 0;
    // an enum parameter is a selector (a detent rail, or a drum when the names do not fit) whose jack stands on the live choice
    const choice = (!!pd.choices && !pd.toggle) || !!posNames;
    // a switch has no thumb either: its jack stands the same way, above the check box
    const jacked = choice || !!pd.toggle;
    if (jacked) row.classList.add('choice');
    if (choice) row.classList.add('sel');
    if (pd.toggle) row.classList.add('toggle');
    let pickBox: HTMLElement | null = null; // pick mode's check box, last in the row (the name stays its first child)
    let rowTools: HTMLElement[] = []; // pick mode's tools for a row that sets several parameters or names positions
    if (o.open) {
      const a = o.open;
      const on = isPromoted(a, m.id, pd.name);
      row.classList.toggle('shown', on);
      this.promoteClick(row, a, () => (on ? demote(a, m.id, pd.name) : promote(a, m.id, pd.name, this.patch)), { module: m.id, param: pd.name });
      if (this.picking(a)) {
        pickBox = this.pickBox(on);
        rowTools = this.rowTools(a, m, pd);
      }
    }
    const val = document.createElement('output');
    // the number and its unit apart: the unit is drawn smaller (labels.ts formatValue)
    const parts = (v: number, params = m.params, digits = 3): { num: string; unit: string } =>
      pd.altText && params[pd.altText.when] >= 0.5 ? { num: pd.altText.text(v, params), unit: '' }
        : pd.choices ? { num: choiceName(def.type, pd.name, pd.choices[Math.round(v)] ?? ''), unit: '' }
        : posNames ? { num: namesNow()[Math.round(v) - off] ?? String(Math.round(v)), unit: '' }
        : formatValue(v, pd.unit, pd.min < 0, digits);
    /** the bar's text, three significant figures; `digits`: more (the typing field opens with the full value, #538) */
    const fmt = (v: number, params = m.params, digits = 3): string => { const p = parts(v, params, digits); return p.unit ? `${p.num} ${p.unit}` : p.num; };
    let shown = '';
    const show = (v: number, params = m.params): void => {
      // where the thumb is: once its right edge reaches the value's left edge, the value stands just left of the thumb
      // (placeValues measures both)
      if (!jacked) {
        const at = pd.log ? toUnit(pd, v) : (v - pd.min) / (topOf(range()) - pd.min);
        this.thumbAt.set(row, Math.min(1, Math.max(0, at)));
      }
      const text = fmt(v, params);
      if (text !== shown) {
        shown = text;
        const p = parts(v, params);
        if (!p.unit) val.textContent = p.num;
        else {
          const unit = document.createElement('span');
          unit.className = 'unit';
          unit.textContent = p.unit;
          val.replaceChildren(p.num, unit);
        }
      }
      if (!jacked && row.isConnected) this.placeValues([row]);
    };
    show(m.params[pd.name]);
    this.refreshers.set(row, () => show(m.params[pd.name]));
    const input = document.createElement('input');
    input.type = 'range';
    // a row that keeps any value (#538) has no grid on its slider: the browser would snap a value typed off it (1/8 on a
    // row of 0.01 steps); its controls move it by steps from where it is (stepToward). A row of whole steps keeps its grid
    const exact = !wholeSteps(pd);
    if (pd.log) {
      // a logarithmic parameter: the slider position is the fraction of the octaves
      input.min = '0';
      input.max = '1000';
      input.step = 'any';
      input.value = String(toUnit(pd, m.params[pd.name]) * 1000);
    } else {
      input.min = String(pd.min);
      input.max = String(topOf(range())); // (a stretch too; a Delay's time up to its length; a Selector's positions in use)
      input.step = exact ? 'any' : String(pd.step ?? (pd.max - pd.min) / 200);
      input.value = String(m.params[pd.name]);
    }
    input.setAttribute('aria-label', `${def.label} ${o.label ?? pd.name}`);
    // The thumb shows the live (modulated) value; a tick on the track marks the base. A drag moves the base by the
    // thumb's travel, so the live value stays under the pointer: `offset` = thumb - base at the start of the edit, in
    // slider units. Pointer capture also releases the edit lock when a drag ends outside the card.
    let editing = false;
    let offset = 0;
    const posOf = (v: number): number => (pd.log ? toUnit(pd, v) * 1000 : v);
    /** a value's place on the slider, 0..1 (its track spans the browser-only stretch too) */
    const trackOf = (v: number): number => (pd.log ? toUnit(pd, v) : (v - pd.min) / (topOf(range()) - pd.min));
    const begin = (): void => {
      if (!editing) offset = Number(input.value) - posOf(m.params[pd.name]);
      editing = true;
    };
    input.onpointerdown = (e) => {
      if (e.altKey && (pd.input || def.paramInputs) && !pd.toggle) return;
      begin();
      input.setPointerCapture(e.pointerId);
    };
    input.onpointerup = input.onpointercancel = input.onlostpointercapture = () => { editing = false; };
    input.onkeydown = (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', ' '].includes(e.key)) return;
      begin();
      if (!exact || e.key === ' ' || input.disabled) return;
      // a row without a grid: a key moves the value by a step from where it is, a tenth of one with Shift (#538); Page
      // keys a tenth of the range
      e.preventDefault();
      const rd = range(), from = m.params[pd.name], hi = pd.log ? pd.max : topOf(rd);
      const dir = ['ArrowRight', 'ArrowUp', 'PageUp'].includes(e.key) ? 1 : -1;
      const page = e.key.startsWith('Page'), fine = e.shiftKey && !page;
      const to = e.key === 'Home' ? rd.min : e.key === 'End' ? hi
        : fine ? from + dir * stepOf(pd) * FINE
        : pd.log ? fromUnit(pd, toUnit(pd, from) + dir * (page ? 0.1 : 0.001))
        : from + dir * (page ? (hi - rd.min) / 10 : stepOf(pd));
      const v = stepToward(rd, from, to, { fine, atLeastOne: true, hi });
      if (v === from) return;
      // through the input event, as the native keys did (the thumb, the cables): the thumb at the new value, which oninput
      // takes as it is
      input.value = String(posOf(v) + offset);
      if (fine) input.dataset.fine = '1';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      delete input.dataset.fine;
    };
    input.onkeyup = input.onblur = () => { editing = false; };
    // the value before the latest gesture began: a double-click's first press moves the thumb, typing puts it back
    let gestureFrom = m.params[pd.name];
    let lastInput = -Infinity;   // (no input yet: performance.now() starts at 0 when the page opens, #577)
    input.oninput = () => {
      // a pinch took over from the finger on the slider (touchGestures put the value back): the thumb stays
      if (this.pinching) {
        input.value = String(posOf(m.params[pd.name]) + offset);
        return;
      }
      const now = performance.now();
      if (now - lastInput > TYPE_GAP_MS) gestureFrom = m.params[pd.name];
      lastInput = now;
      const pos = Math.min(Number(input.max), Math.max(Number(input.min), Number(input.value) - offset));
      // a row without a grid moves by steps from its value (a tenth of one on a Shift-drag: slider-jack.ts marks it), so a
      // value typed off the grid stays off it (#538)
      const to = pd.log ? fromUnit(pd, pos / 1000) : pos;
      const v = exact ? stepToward(range(), m.params[pd.name], to, { fine: input.dataset.fine === '1', hi: pd.log ? pd.max : topOf(range()) })
        : Number(pos.toFixed(6));
      apply(v, Number(input.value));
    };
    /** set the base value `v` from the bar (the thumb at `at`, in slider units) */
    const apply = (v: number, at: number): void => {
      const capped = this.lengthCap(m, pd.name, v);   // (a Delay's length: up to what the FM-1's memory has left)
      if (capped !== v) {
        v = capped;
        at = posOf(v) + offset;
        input.value = String(at);
        if (v === m.params[pd.name]) return;
      }
      // REC records and the armed track drives this row (#519 Q2): a P-lock on the step playing, the base kept; the thumb
      // goes back to the base when the sweep ends
      if (this.liveLock(m.id, pd.name, v, () => { input.value = String(posOf(m.params[pd.name]) + offset); show(m.params[pd.name]); })) {
        show(v);
        return;
      }
      if (m.params[pd.name] !== v) this.touch();
      m.params[pd.name] = v;
      // the text follows the thumb: the base itself, or with modulation the live value the drag holds under the pointer
      // (the engine's reports run a poll behind, so they are not shown until the edit ends)
      show(!offset ? v : pd.log ? snapTo(pd, fromUnit(pd, at / 1000)) : Number(at.toFixed(6)));
      thumb?.setBase(offset ? trackOf(v) : null);
      showMade();
      if (def.params.some((q) => q.altText?.when === pd.name)) for (const el of row.parentElement?.children ?? []) this.refreshers.get(el as HTMLElement)?.(); // (the LFO's range: how its rate shows)
      this.ev.onParam(m.id, pd.name, v);
      this.mirror(m.id, pd.name, v);
      this.chipsSoon();
      this.syncDials();
      this.relock(m.id);
    };
    if (m.type === ALLOC && pd.name === 'voices') input.addEventListener('change', () => this.rebuild()); // the ×N badges follow
    if (m.type === 'delay' && ['length', 'pingpong', 'sync'].includes(pd.name)) input.addEventListener('change', () => this.rebuild()); // the time row's range follows (rowRange)
    if (pd.toggle) {
      input.type = 'checkbox';
      input.checked = m.params[pd.name] >= 0.5;
      input.oninput = () => {
        const v = input.checked ? 1 : 0;
        if (this.liveLock(m.id, pd.name, v, () => { input.checked = m.params[pd.name] >= 0.5; show(m.params[pd.name]); })) {   // (#519 Q2)
          show(v);
          return;
        }
        this.touch();
        m.params[pd.name] = v;
        show(v);
        for (const el of row.parentElement?.children ?? []) this.refreshers.get(el as HTMLElement)?.(); // a toggle can change how its siblings show (altText)
        this.ev.onParam(m.id, pd.name, v);
        this.mirror(m.id, pd.name, v);
        this.chipsSoon();
        this.syncDials();
        this.relock(m.id);
      };
    }
    // a thumb or a picker is a jack only where a cable dropped on it has somewhere to go: the module's parameter inputs,
    // the parameter's dedicated input, or a side input already routed to it
    const canPatch = !pd.fixed && (!!def.paramInputs || !!pd.input || parameterInputs(m, pd).length > 0);   // (not a row set when the patch loads)
    const thumb = canPatch && !pd.toggle && !choice ? sliderJack(input, (e, jack) => this.beginDrag(e, jack)) : null;
    // a slider with nothing to patch keeps the bar and a plain thumb (not a jack: no cable lands on it)
    const plain = !thumb && !pd.toggle && !choice ? sliderJack(input, () => {}) : null;
    plain?.jack.classList.replace('slider-port', 'slider-thumb');
    // the grey tick where the value was when the candidate heard was made, while it is elsewhere (D-1425)
    const made = this.madeValue(m.id, m.type, pd.name);
    const showMade = (): void => (thumb ?? plain)?.setMade(made !== undefined && Math.abs(made - m.params[pd.name]) > 1e-9 ? trackOf(made) : null);
    showMade();
    // the selector: its jack is the live choice's marker (routes and cables end on it, as on a slider's thumb)
    const sel = choice ? selector({
      label: longName(def.type, pd.name),
      names: posNames ? namesNow() : pd.choices!.map((c) => choiceName(def.type, pd.name, c)),
      get: () => Math.round(m.params[pd.name]) - off,
      set: (i) => {
        if (row.classList.contains('locked')) return;
        input.value = String(i + off);
        input.dispatchEvent(new Event('input'));
      },
      onPatch: canPatch ? (e, jack) => this.beginDrag(e, jack) : undefined,
    }) : null;
    if (sel && canPatch) {
      sel.jack.dataset.mod = String(m.id);
      sel.jack.dataset.param = pd.name;
      sel.jack.dataset.dir = 'in';
      sel.jack.title = `${def.label} ${longName(def.type, pd.name)}: drop a cable here to modulate it (depth in the ⋮ menu).`;
      this.sliderPorts.push({ m, pd, jack: sel.jack, ticks: sel.setKnobTicks });
    }
    // a switch's thumb is its jack: the same role as a slider's thumb (routes and cables end on it); it slides with the
    // switch's live state. A press switches; Alt, or a cable being patched, patches
    const pickJack = canPatch && pd.toggle ? document.createElement('span') : null;
    if (pickJack) {
      pickJack.className = 'dot control slider-port tog-jack';
      pickJack.dataset.mod = String(m.id);
      pickJack.dataset.param = pd.name;
      pickJack.dataset.dir = 'in';
      pickJack.title = `${def.label} ${longName(def.type, pd.name)}: drop a cable here to modulate it (depth in the ⋮ menu).`;
      pickJack.addEventListener('pointerdown', (e) => {
        if (e.altKey || pickJack.closest('.patching')) this.beginDrag(e, pickJack);
      });
      this.sliderPorts.push({ m, pd, jack: pickJack, ticks: () => {} });
    }
    const gesture = thumb ? 'Drag to adjust (Shift: a tenth of a step); Alt-drag to patch. Drop a cable on the thumb to connect.' : '';
    input.title = gesture;
    if (thumb) {
      thumb.jack.dataset.mod = String(m.id);
      thumb.jack.dataset.param = pd.name;
      thumb.jack.dataset.dir = 'in';
      thumb.jack.title = `${def.label} ${longName(def.type, pd.name)}: ${gesture}`;
      this.sliderPorts.push({ m, pd, jack: thumb.jack, ticks: thumb.setKnobTicks });
      input.addEventListener('input', () => this.positionCables());
    }
    // where the row's jack stands (a slider's thumb, a selector's choice, a switch's state): a live value that moves it
    // reports so, and only the cables at it follow (showDisplays)
    const jackAt = (v: number): string => (pd.toggle ? String(input.checked) : choice ? String(Math.round(v) - off) : input.value);
    let jackWas = jackAt(m.params[pd.name]);
    this.parameterDisplays.push({ id: m.id, jack: thumb?.jack ?? sel?.jack ?? pickJack ?? undefined, update: (values) => {
      const base = m.params[pd.name];
      const v = values?.[pd.name] ?? base;
      if (!Number.isFinite(v)) return false;
      const automated = Math.abs(v - base) > 1e-6;
      const text = fmt(v, values ?? m.params);
      if (!editing) {
        const position = String(posOf(v));
        if (pd.toggle) input.checked = v >= 0.5;
        else if (input.value !== position) input.value = position;
        thumb?.update();
        thumb?.setBase(automated ? trackOf(base) : null);
        sel?.update(Math.round(v) - off, Math.round(base) - off);
        input.title = automated ? `Live: ${text}. Base: ${fmt(base)}. ${gesture || 'Drag to edit the base value.'}` : gesture;
      }
      if (editing) return false; // the edit shows its own value (oninput); a report taken before the last move would set it back
      show(v, values ?? m.params);
      input.setAttribute('aria-valuetext', text);
      row.classList.toggle('automated', automated);
      const at = jackAt(v);
      if (at === jackWas) return false;
      jackWas = at;
      return true;
    } });
    row.append(name, choice ? sel!.element : pd.toggle ? document.createElement('span') : val);
    // the ⋮ menu: modulation (a parameter that takes it), Mutate's lock, MIDI learn (#1067) and Rename… for a card row
    // (#1025: the name itself is part of the slider, so a press on it sets the value like the rest of the bar)
    if (canPatch || o.rename || learnable) {
      const key = `${m.id}:${pd.name}`;
      const lock = mutable ? { own: !!m.mutateLock?.includes(pd.name), card: isLocked(this.patch, { ...m, mutateLock: undefined }, pd.name), set: (on: boolean) => this.lockParam(m, pd.name, on) } : undefined;
      const at = { module: m.id, param: pd.name };
      const learn = learnable ? {
        row: o.label ?? longName(def.type, pd.name),
        src: learned ? sourceName(learned.src) : null,
        job: learned ? sourceJob(learned.src) : null,
        waiting: () => this.learn.waitingRow?.module === m.id && this.learn.waitingRow.param === pd.name,
        start: () => this.startLearn(at),
        cancel: () => void this.learn.cancel(),
        unlearn: () => this.unlearn(at),
      } : undefined;
      row.append(parameterMenu(m, def, pd, { ...this.ev, patch: () => this.patch, change: (fn) => this.change(fn), touch: () => this.touch(), lock, learn, rename: o.rename, routing: canPatch }, this.routingOpen.has(key), (on) => {
        if (on) {
          this.routingOpen.clear();
          this.routingOpen.add(key);
          for (const other of this.modulesEl.querySelectorAll<HTMLDetailsElement>('.parameter-routing[open]'))
            if (other.parentElement !== row) other.open = false;
        } else this.routingOpen.delete(key);
        this.drawCables();
      }));
    }
    // a selector moves the base value through the hidden range input, so editing, undo and Live work as for a slider
    if (pd.toggle) {
      const line = document.createElement('label');
      line.className = 'toggle-line';
      const sw = document.createElement('span');
      sw.className = pickJack ? 'tog-switch jacked' : 'tog-switch';
      sw.append(input, ...(pickJack ? [pickJack] : []));
      line.append(sw, val);
      row.append(line);
    } else if (!choice) row.append(thumb?.element ?? plain?.element ?? input);
    if (thumb || plain) row.classList.add('slider');
    if (plain) this.parameterDisplays.push({ id: m.id, update: () => { if (!editing) plain.update(); return false; } });
    if (pickBox) row.append(pickBox, ...rowTools);
    // a parameter with no effect in the module's current setting is dimmed and takes no direct edits (relevance.ts);
    // cables still reach its jack
    const relock = (): void => {
      if (range() !== pd && !pd.log) {   // a Selector's position: its count moved, so do the range and the names
        input.max = String(range().max);
        sel?.setNames(namesNow());
      }
      const why = lockOf(this.patch, m, def.params, pd.name);
      row.classList.toggle('locked', !!why);
      input.disabled = !!why;
      if (why || byTip) row.title = why || byTip;
      else row.removeAttribute('title');
    };
    relock();
    this.lockers.push({ id: m.id, run: relock });
    if (!pd.toggle) {
      const names = pd.choices?.map((c) => choiceName(def.type, pd.name, c));
      const type = (): void => {
        if (row.classList.contains('locked') || row.querySelector('.val-edit')) return;
        if (performance.now() - lastInput < TYPE_GAP_MS * 2 && m.params[pd.name] !== gestureFrom) this.setParam(m.id, pd.name, gestureFrom);
        this.endGesture(); // the double-click's own presses (moved and put back) leave no step
        this.typeValue(row, fmt(m.params[pd.name], m.params, 10), (text) => {
          if (posNames) {   // a named position: by its name, or its number
            const i = parseValue(text, { ...pd, choices: namesNow() }, namesNow());
            if (i === null) return false;
            this.setParam(m.id, pd.name, i + off);
            this.endGesture();
            return true;
          }
          const v = parseValue(text, range(), names);   // kept as typed (#538): no snap to the row's step
          if (v === null) return false;
          this.setParam(m.id, pd.name, v);
          this.endGesture();
          return true;
        });
      };
      this.typers.set(row, type);
      row.addEventListener('dblclick', (e) => {
        if ((e.target as Element).closest('.parameter-routing, .pickbox, .rename')) return;
        e.preventDefault();
        type();
      });
    }
    return row;
  }

  /** the rows' lock checks (relevance.ts), run again when a parameter of their module changes */
  private lockers: { id: number; run: () => void }[] = [];
  private relock(id: number): void {
    for (const l of this.lockers) if (l.id === id) l.run();
  }

  /** the bars that take a typed value, by row (Tab moves on to the next one in the card) */
  private typers = new WeakMap<HTMLElement, () => void>();

  /**
   * A text field over a parameter's bar: Enter sets what `commit` reads (false: it could not, the field stays with a red
   * edge), Esc or leaving it cancels, Tab / Shift+Tab set and move to the next / previous bar of the card.
   */
  private typeValue(row: HTMLElement, text: string, commit: (text: string) => boolean): void {
    const field = document.createElement('input');
    field.type = 'text';
    field.className = 'val-edit';
    field.value = text;
    field.spellcheck = false;
    field.setAttribute('aria-label', `Type a value for ${row.querySelector('span')?.textContent ?? 'the parameter'}`);
    field.title = 'Enter sets it, Esc cancels. Units work: 2k, 440 Hz, 120 ms, 50 %, fractions (1/8, -1/3), a choice by name. Kept as typed.';
    let closed = false;
    const close = (): void => {
      if (closed) return;
      closed = true;
      field.remove();
    };
    field.addEventListener('keydown', (e) => {
      e.stopPropagation(); // not a note key or a shortcut
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key !== 'Enter' && e.key !== 'Tab') return;
      e.preventDefault();
      // the full value left as it opened: nothing to set (a value typed as 1/3 keeps all its digits)
      if (field.value !== text && !commit(field.value)) { field.classList.add('bad'); return; }
      close();
      if (e.key !== 'Tab') return;
      const rows = [...(row.closest('.module, .dock-main') ?? this.modulesEl).querySelectorAll<HTMLElement>('.param.bar')].filter((r) => this.typers.has(r) && !r.classList.contains('locked'));
      const next = rows[rows.indexOf(row) + (e.shiftKey ? -1 : 1)];
      if (next) this.typers.get(next)!();
    });
    field.addEventListener('input', () => field.classList.remove('bad'));
    field.addEventListener('blur', close);
    for (const ev of ['pointerdown', 'dblclick'] as const) field.addEventListener(ev, (e) => e.stopPropagation());
    row.append(field);
    field.focus();
    field.select();
  }

  /** the open flaws card (flaws-panel.ts), if any */
  private flawPanel: FlawPanel | null = null;

  /** open the flaws card of poly assembly `a` under `anchor`: slider moves play at once, a release is one undo step */
  private openFlaws(a: AssemblyInst, anchor: HTMLElement): void {
    const was = this.flawPanel;
    was?.close();
    const id = a.id;
    let before: string | null = null;
    let frame = 0;
    const cfg = (): { cards: PolyCards; parts: number; fed: boolean } | null => {
      const x = assembliesOf(this.patch).find((y) => y.id === id);
      return x?.poly ? { cards: x.poly, parts: this.voicesOfAsm(x), fed: polyGroups(this.patch).some((g) => g.asm.id === id) } : null;
    };
    this.flawPanel = new FlawPanel(
      {
        title: a.label,
        cfg,
        edit: (fn) => {
          const c = cfg();
          if (!c) return;
          this.touch();
          before ??= this.snap();
          fn(c.cards, c.parts);
          if (!frame) frame = requestAnimationFrame(() => {
            frame = 0;
            this.ev.onStructure(this.patch);
          });
        },
        commit: () => {
          if (before === null) return;
          this.endGesture();
          before = null;
          this.rebuild();
          this.ev.onStructure(this.patch);
        },
        closed: () => {
          if (this.flawPanel?.el.isConnected === false) this.flawPanel = null;
        },
      },
      anchor.getBoundingClientRect(),
    );
  }

  /** how many voices run a poly assembly's cards: its allocator's (1 when no allocator feeds it) */
  private voicesOfAsm(a: AssemblyInst): number {
    return polyGroups(this.patch).find((g) => g.asm.id === a.id)?.cfg.parts ?? 1;
  }

  /**
   * A poly assembly's voice control: a drop-down in its header that opens the voice cards' flaws (flaws-panel.ts), with how
   * many voices run the cards (the Voice allocator's) at its top. Marked when no allocator feeds the cards (they run once).
   */
  private voiceControlButton(a: AssemblyInst): HTMLButtonElement {
    const g = polyGroups(this.patch).find((x) => x.asm.id === a.id);
    const parts = g?.cfg.parts ?? 1;
    const n = Array.from({ length: parts }, (_, i) => flawOf(a.poly!, i)).filter((f) => !isFlawless(f)).length;
    const b = this.button('voices ▾', g
      ? `Voice control: each voice card's own detune, drift, brightness, envelope time and level (${n ? `${n} of ${parts} set` : 'all alike'})`
      : `No ${DEFS[ALLOC].label} feeds these cards, so they run once. Patch an allocator's outputs (pitch, gate, …) into them, and Main's keys into the allocator.`,
    () => {
      if (this.flawPanel?.el.isConnected) return this.flawPanel.close();
      this.openFlaws(a, b);
    }, 'sm vc-btn');
    b.classList.toggle('over', !g);
    b.classList.toggle('set', n > 0);
    b.setAttribute('aria-haspopup', 'dialog');
    b.dataset.asm = String(a.id);
    b.dataset.setting = 'flaws';
    return b;
  }

  /** the morph picker: the B side of the patch (another patch of the same structure); the `morph` slider above fades every parameter A -> B */
  private morphRow(): HTMLElement {
    const row = document.createElement('div');
    row.className = 'param bar morph-row';
    const name = document.createElement('span');
    name.textContent = 'B side';
    const cands = (this.ev.morphCandidates?.(this.patch) ?? []).filter((c) => sameStructure(this.patch, c.patch));
    // index 0 = none, then the candidates; the current B side is matched by name (it is a copy of a candidate's values)
    const current = (): number => (hasMorph(this.patch) ? cands.findIndex((c) => c.name === this.patch.morphName) + 1 : 0);
    const names = ['none', ...cands.map((c) => c.name)];
    // a B side that is no longer among the candidates (renamed, deleted) still shows its name
    if (hasMorph(this.patch) && current() === 0) names[0] = this.patch.morphName ?? 'set';
    row.classList.add('choice', 'sel');
    const sel = selector({
      label: 'B side', names, get: current,
      set: (i) => this.change(() => {
        if (i === 0) clearMorph(this.patch);
        else setMorphTarget(this.patch, cands[i - 1].patch, DEFS);
      }),
    });
    const show = (): void => {
      const has = hasMorph(this.patch);
      sel.update(current(), current());
      row.title = has
        ? `The morph slider fades every parameter from this patch (A) to "${this.patch.morphName ?? 'B'}" (B): in octaves for a logarithmic one, a choice or switch flips at 0.5. The Main module's morph input adds to the slider (an LFO morphs the patch). Choose "none" to drop the B side.`
        : cands.length
          ? 'Pick a patch with the same modules and cables as the B side; the morph slider then fades every parameter from this patch to it.'
          : 'No stored patch has the same modules and cables as this one. Save this patch under another name, change its sounds, and pick that copy here.';
    };
    show();
    row.append(name, sel.element);
    return row;
  }

  /** the transport runs (editor state: the Play switch, Space) */
  playing = false;

  // ---- zoom and touch: the cards and cables are scaled by `zoom`; offsets stay in layout pixels, pointer deltas are divided by it

  zoom = 1;
  /** the level of detail drawn at this zoom (lod.ts, D-1448): a class on the canvas, so a level change moves nothing */
  lod: Lod = LOD_FULL;
  /** `live`: the zoom slider's source moved it, not the user */
  onZoom: (z: number, live: boolean) => void = () => {};

  /** the zoom `z`; `cam`: the camera at the zoom it comes to (by default the view keeps its top left), so a zoom step lays
   *  the canvas out once */
  setZoom(z: number, live = false, cam?: (z: number) => Pt): void {
    // the user's zoom is in whole percent; a source's (live) is not rounded, so a small wobble stays smooth
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, live ? z : Math.round(z * 100) / 100));
    if (live && next === this.zoom) {
      if (cam) this.sizeCanvas(cam(next));
      return;
    }
    this.zoom = next;
    if (!live) {
      this.userZoom = next;
      this.queueView();
    }
    this.sizeCanvas(cam ? cam(next) : this.camera);
    // the cables are drawn in world coordinates and scale with the world: only those drawn against the window follow,
    // unless a drawer under its card (as wide as the view) changed with the zoom
    if (this.layoutDrawers()) this.positionCables();
    else this.positionViewCables();
    this.applyLod();
    this.placeMarks();   // (MARK_GAP is screen px)
    this.onZoom(this.zoom, live);
  }

  /** the level for the zoom (snapped, ±8 %); at the sliders level, titles stay 12 px on screen (the tag when the name does not
   *  fit) and unwired jacks are hidden (style.css), so the cards reflow once at the switch: the frames round them and the
   *  cables follow (D-1448); from the names level on, one canvas draws the patch in place of the cards (far-view.ts) */
  private applyLod(): void {
    const next = lodFor(this.zoom, this.lod);
    const reflow = (next >= LOD_SLIDERS) !== (this.lod >= LOD_SLIDERS);
    if (next !== this.lod) {
      this.lod = next;
      this.canvas.classList.toggle('lod-sliders', next >= LOD_SLIDERS);
    }
    if (reflow) this.layoutFrames();
    const wasFar = !!this.farState;
    this.setFar(this.lod >= LOD_NAMES);
    if (this.farState) return this.drawFarSoon();
    // (leaving the far levels places the cables already)
    if (reflow && !wasFar) {
      this.sizeCanvas();
      this.positionCables();
    }
    if (reflow || wasFar) this.placeValues();   // (the bars have new widths)
    if (this.lod === LOD_FULL) return;
    // the cables' widths at this level are screen px divided by the zoom (style.css), set on their layer only
    this.svg.style.setProperty('--lod-z', String(this.zoom));
    this.fitTitles();
  }

  // ---- the far levels (far-view.ts, D-1448): below 16 % the cards are hidden and one canvas draws the names, then the blocks

  private farState: { scene: FarScene; el: HTMLCanvasElement; ctx: CanvasRenderingContext2D; layout: FarLayout | null; theme: FarTheme; hover: FarCard | null; band: Rect | null; frame: number } | null = null;
  private farCanvas: HTMLCanvasElement | null = null;
  /** a text's width in the card title's type at `px` on screen (nameWidth measures at 15 px) */
  private farMeasure: Measure = (text, px) => (this.nameWidth(text) * px) / 15;

  /** run `fn` with the cards laid out (the far levels hide them: they come back, unpainted, for the measuring) */
  private domShown<T>(fn: () => T): T {
    if (!this.farState || this.farShown) return fn();
    this.farShown = true;
    this.canvas.classList.remove('lod-far');
    try { return fn(); } finally { this.canvas.classList.add('lod-far'); this.farShown = false; }
  }
  private farShown = false;

  /** run `fn` with the cards drawn as at full detail, whatever the zoom: the sliders level scales the titles (wider than the
   *  card) and the far levels hide the cards, so Tidy measuring them otherwise lays out the same patch differently at each
   *  zoom (D-1446) */
  private fullDetail<T>(fn: () => T): T {
    const sliders = this.canvas.classList.contains('lod-sliders');
    if (sliders) this.canvas.classList.remove('lod-sliders');
    try { return this.domShown(fn); } finally { if (sliders) this.canvas.classList.add('lod-sliders'); }
  }

  /** what the far levels draw, read off the cards: their places, names, tags, colours and jacks, the frames, the cables */
  private farSnapshot(): FarScene {
    return this.domShown(() => {
      const kindOf = (el: Element): Kind => (['audio', 'gate', 'keys', 'control'] as const).find((k) => el.classList.contains(k)) ?? 'control';
      const keyOf = (el: Element): string | null => {
        const card = el.closest<HTMLElement>('#modules > .module');
        return card ? (card.dataset.id ? `m${card.dataset.id}` : `a${card.dataset.asm}`) : null;
      };
      const box = (el: HTMLElement): Rect => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
      const cards: RawCard[] = [...this.cards.values(), ...this.containers.values()].map((el) => {
        const r = box(el);
        const title = el.querySelector<HTMLElement>(':scope > .mhead > .lod-title');
        const tag = title?.querySelector<HTMLElement>(':scope > .mtag');
        const ports = [...el.querySelectorAll<HTMLElement>('.dot[data-port]')].map((d) => {
          const p = this.center(d);
          return { fx: (p.x - r.x) / (r.w || 1), fy: (p.y - r.y) / (r.h || 1), kind: kindOf(d), on: d.classList.contains('connected') };
        });
        return { key: keyOf(el) ?? '', ...r, name: title?.dataset.name ?? '', tag: tag?.textContent ?? '', color: tag ? getComputedStyle(tag).color : '', off: el.classList.contains('off'), ports };
      });
      const frames: RawFrame[] = [...this.frames].map(([id, el]) => {
        const a = assemblyById(this.patch, id);
        // (far-view counts depth from 0 at the outermost assembly; depthOf from 1)
        return { key: `f${id}`, ...box(el), name: a?.label ?? '', depth: a ? depthOf(this.patch, a) - 1 : 0 };
      });
      const cables: RawCable[] = this.cablePaths
        .filter((p) => p.origin === this.world && !p.path.classList.contains('alias') && this.world.contains(p.from) && this.world.contains(p.to))
        .map((p) => ({
          kind: kindOf(p.path), mod: p.path.classList.contains('role-mod'),
          a: { key: keyOf(p.from), ...this.center(p.from) }, b: { key: keyOf(p.to), ...this.center(p.to) },
        }));
      return farScene({ cards, frames, cables });
    });
  }

  /** the far levels' colours, from the page's tokens */
  private farTheme(): FarTheme {
    const cs = getComputedStyle(document.documentElement), v = (k: string): string => cs.getPropertyValue(k).trim();
    const bg = v('--bg'), secondary = v('--secondary');
    return { bg, panel: v('--panel'), ink: v('--ink'), muted: v('--muted'), line: v('--line'), secondary, accent: v('--accent'),
      audio: v('--audio'), control: v('--control'), gate: v('--gate'), keys: v('--ink'), block: farMix(bg, secondary, 0.12), block2: farMix(bg, secondary, 0.22) };
  }

  /** the far levels on or off: on, the cards are hidden (no layout, no paint) and the canvas over the view draws them */
  private setFar(on: boolean): void {
    if (on === !!this.farState) return;
    if (!on) {
      if (this.farState?.frame) cancelAnimationFrame(this.farState.frame);
      this.farState = null;
      this.canvas.classList.remove('lod-far');
      this.dockCables?.style.removeProperty('visibility');
      this.sizeCanvas();
      this.positionCables();
      return;
    }
    // (a test's DOM has no canvas to draw on: the cards stay)
    if (/jsdom/.test(navigator.userAgent)) return;
    let el = this.farCanvas;
    if (!el) {
      el = document.createElement('canvas');
      el.className = 'far-view';
      this.canvas.prepend(el);
      this.farCanvas = el;
      this.farEvents(el);
    }
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const scene = this.farSnapshot();
    this.farState = { scene, el, ctx, layout: null, theme: this.farTheme(), hover: null, band: null, frame: 0 };
    this.canvas.classList.add('lod-far');
    // (the cables from the docked Main end on cards that are not drawn)
    this.dockCables?.style.setProperty('visibility', 'hidden');
    this.sizeCanvas();
    this.drawFarSoon();
  }

  /** the cards changed while far (a rebuild): read them again */
  private refreshFar(): void {
    const f = this.farState;
    if (!f) return;
    f.scene = this.farSnapshot();
    f.layout = null;
    f.hover = null;
    this.sizeCanvas();
    // (a card just dropped goes back under the pointer, wherever the new spread puts it)
    const hold = this.farHold;
    this.farHold = null;
    if (hold) this.holdUnder(hold);
    this.drawFarSoon();
  }

  /** a card dropped at the names level, to be put back under the pointer once the patch is drawn again */
  private farHold: { key: string; at: Anchor; client: Pt } | null = null;

  /** move the view so that point of the element is under that client point (D-1448 amended: the dropped card stays under
   *  the pointer and the view moves) */
  private holdUnder(h: { key: string; at: Anchor; client: Pt }): void {
    const box = this.keyRect(h.key);
    if (!box) return;
    const { dx, dy } = anchorShift(h.at, box, h.client);
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    const cam = this.camera;
    this.sizeCanvas({ x: cam.x + dx / this.zoom, y: cam.y + dy / this.zoom });
    this.drawFarSoon();
  }

  /** the names level's layout at this zoom (the columns spread apart), made once per zoom */
  private farLayoutNow(): FarLayout | null {
    const f = this.farState;
    if (!f || this.lod !== LOD_NAMES) return null;
    if (f.layout?.z !== this.zoom) f.layout = farLayout(f.scene, this.zoom, this.farMeasure);
    return f.layout;
  }

  /** what the far level draws: the spread layout's extent at the names level, the patch's at the blocks level */
  private farExtent(): Rect | null {
    const f = this.farState;
    return f ? (this.farLayoutNow()?.extent ?? f.scene.bounds) : null;
  }

  private drawFarSoon(): void {
    const f = this.farState;
    if (!f || f.frame) return;
    f.frame = requestAnimationFrame(() => { f.frame = 0; this.drawFarNow(); });
  }

  private drawFarNow(): void {
    const f = this.farState;
    if (!f) return;
    const c = this.canvas, W = c.clientWidth, H = c.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (f.el.width !== Math.round(W * dpr) || f.el.height !== Math.round(H * dpr)) {
      f.el.width = Math.round(W * dpr); f.el.height = Math.round(H * dpr);
      f.el.style.width = `${W}px`; f.el.style.height = `${H}px`;
    }
    // (it sits in the scrolled space: moved with the scroll so it stays over the view)
    f.el.style.transform = `translate(${c.scrollLeft}px, ${c.scrollTop}px)`;
    const selected = new Set([...[...this.selected].map((id) => `m${id}`), ...[...this.selectedAsm].map((id) => `a${id}`)]);
    drawFar(f.ctx, f.scene, this.lod, this.farLayoutNow(), { z: this.zoom, cam: this.camera, W, H, dpr }, f.theme, this.farMeasure, { card: f.hover ?? undefined, selected, band: f.band ?? undefined });
  }

  /** a client point on the far canvas, in world coordinates */
  private farWorld(e: { clientX: number; clientY: number }): Pt {
    const r = this.canvas.getBoundingClientRect(), cam = this.camera;
    return { x: cam.x + (e.clientX - r.left - this.canvas.clientLeft) / this.zoom, y: cam.y + (e.clientY - r.top - this.canvas.clientTop) / this.zoom };
  }

  /** what is under a world point at the far level */
  private farPick(p: Pt): FarPick {
    return this.farState ? pickFar(this.farState.scene, this.lod, this.farLayoutNow(), p, this.zoom, this.farMeasure) : null;
  }

  /**
   * The far canvas's pointer (D-1448): a press on a card flies to it, a drag moves it (down to the names level); a press on
   * a patched jack zooms in to it; a press on a block (blocks level) fits it; a drag on empty canvas selects the cards it
   * crosses. A touch is left to the canvas's own pan and pinch, but a tap still flies to the card. The right and middle
   * buttons pan, as on the cards.
   */
  private farEvents(el: HTMLCanvasElement): void {
    let down: { x: number; y: number; at: Pt; pick: FarPick; moved: boolean; touch: boolean } | null = null;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.farState) return;
      const touch = e.pointerType === 'touch';
      if (!touch) { e.stopPropagation(); el.setPointerCapture?.(e.pointerId); }
      const at = this.farWorld(e);
      down = { x: e.clientX, y: e.clientY, at, pick: this.farPick(at), moved: false, touch };
    });
    el.addEventListener('pointermove', (e) => {
      const f = this.farState;
      if (!f) return;
      const p = this.farWorld(e);
      if (down && !down.touch) {
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) down.moved = true;
        if (!down.moved) return;
        const card = down.pick && 'card' in down.pick ? down.pick.card : null;
        const layout = this.farLayoutNow();
        if (card && layout) {
          // the card follows the hand; where it lands is worked out on release
          const r = layout.cards.get(card)!;
          r.x += p.x - down.at.x; r.y += p.y - down.at.y;
          down.at = p;
        } else if (!card) f.band = { x: Math.min(down.at.x, p.x), y: Math.min(down.at.y, p.y), w: Math.abs(p.x - down.at.x), h: Math.abs(p.y - down.at.y) };
        this.drawFarSoon();
        return;
      }
      const h = this.farPick(p);
      const card = h && 'card' in h ? h.card : null;
      el.style.cursor = h && 'jack' in h ? 'zoom-in' : card ? 'pointer' : '';
      if (card !== f.hover) { f.hover = card; this.drawFarSoon(); }
    });
    el.addEventListener('pointerleave', () => { if (this.farState?.hover) { this.farState.hover = null; this.drawFarSoon(); } });
    el.addEventListener('pointerup', (e) => {
      const d = down;
      down = null;
      const f = this.farState;
      if (!d || !f) return;
      if (d.moved && d.touch) return;
      if (!d.moved) return this.farClick(d.pick);
      const card = d.pick && 'card' in d.pick ? d.pick.card : null;
      if (card) return this.farDrop(card, { x: e.clientX, y: e.clientY });
      const band = f.band;
      f.band = null;
      const layout = this.farLayoutNow();
      if (!band || !layout) return this.drawFarSoon();
      const crossed = f.scene.cards.filter((c) => { const r = layout.cards.get(c)!; return r.x < band.x + band.w && r.x + r.w > band.x && r.y < band.y + band.h && r.y + r.h > band.y; });
      this.select(crossed.filter((c) => c.key[0] === 'm').map((c) => Number(c.key.slice(1))), crossed.filter((c) => c.key[0] === 'a').map((c) => Number(c.key.slice(1))));
      this.drawFarSoon();
    });
  }

  /** a press without a drag on the far canvas */
  private farClick(p: FarPick): void {
    const c = this.canvas;
    if (!p) return;
    if ('jack' in p) return this.flyTo(0.5, p.jack.x, p.jack.y);
    if ('card' in p) {
      const k = p.card;
      return this.flyTo(Math.min(1, Math.max(0.5, Math.min(c.clientWidth / (k.w * 2.6), c.clientHeight / (k.h * 1.6)))), k.x + k.w / 2, k.y + k.h / 2);
    }
    const f = p.frame;
    this.flyTo(Math.min(c.clientWidth / (f.w * 1.15), c.clientHeight / (f.h * 1.15)), f.x + f.w / 2, f.y + f.h / 2);
  }

  /**
   * A card dropped at the names level at client point `client`: its new place keeps where it landed against the nearest
   * card there (the spread layout is not the patch's own), then the view moves so the card is back under the pointer
   * after the columns spread again (D-1448 amended); one undo step
   */
  private farDrop(card: FarCard, client: Pt): void {
    const layout = this.farLayoutNow();
    const f = this.farState;
    if (!layout || !f) return;
    // (where the pointer is on the card as dragged)
    const box = this.keyRect(card.key);
    const hold = box ? { key: card.key, at: anchorIn(box, client), client } : null;
    const r = layout.cards.get(card)!, cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    let near: FarCard | null = null, best = Infinity;
    for (const o of f.scene.cards) {
      if (o === card) continue;
      const q = layout.cards.get(o)!, d = Math.hypot(q.x + q.w / 2 - cx, q.y + q.h / 2 - cy);
      if (d < best) { best = d; near = o; }
    }
    const q = near ? layout.cards.get(near)! : null;
    const x = near && q ? near.x + near.w / 2 + (cx - (q.x + q.w / 2)) - card.w / 2 : card.x;
    const y = near && q ? near.y + near.h / 2 + (cy - (q.y + q.h / 2)) - card.h / 2 : card.y;
    const dx = Math.round(x - card.x), dy = Math.round(y - card.y);
    f.layout = null;
    const stay = (): void => { if (hold) this.holdUnder(hold); this.drawFarSoon(); };
    if (!dx && !dy) return stay();
    const before = this.mark();
    const id = Number(card.key.slice(1));
    if (card.key[0] === 'm') { const m = this.patch.modules.find((x) => x.id === id); if (m) { m.x += dx; m.y += dy; } }
    else { const a = assemblyById(this.patch, id); if (a) moveAssembly(this.patch, a, dx, dy); }
    if (!this.commit(before)) return stay();
    this.farHold = hold;
    this.rebuild();
    this.ev.onLayout(this.patch);
  }

  /** fly to zoom `target` centred on world point (x, y), in 420 ms (at once with reduced motion) */
  private flyTo(target: number, x: number, y: number): void {
    // (the user's zoom is in whole percent)
    const z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(target * 100) / 100));
    const c = this.canvas, z0 = this.zoom, cam0 = this.camera;
    const c0 = { x: cam0.x + c.clientWidth / 2 / z0, y: cam0.y + c.clientHeight / 2 / z0 };
    const t0 = performance.now(), MS = 420, reduce = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const step = (now: number): void => {
      const t = reduce ? 1 : Math.min(1, (now - t0) / MS), e = 1 - (1 - t) ** 3;
      this.setZoom(z0 * Math.pow(z / z0, e), t < 1, (zn) => ({ x: c0.x + (x - c0.x) * e - c.clientWidth / 2 / zn, y: c0.y + (y - c0.y) * e - c.clientHeight / 2 / zn }));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /** a name's width at the card title's size and face (style.css .mhead > span), cached; layout px at the zoom of 1 */
  private nameWidths = new Map<string, number>();
  private nameCtx: CanvasRenderingContext2D | null | undefined;
  private nameWidth(name: string): number {
    let w = this.nameWidths.get(name);
    if (w !== undefined) return w;
    if (this.nameCtx === undefined) {
      // (no canvas in a test's DOM: estimated from the letters)
      this.nameCtx = typeof navigator !== 'undefined' && /jsdom/.test(navigator.userAgent) ? null : document.createElement('canvas').getContext('2d');
      if (this.nameCtx) { this.nameCtx.font = "600 15px 'Barlow Condensed', 'Barlow Semi Condensed', system-ui, sans-serif"; this.nameCtx.letterSpacing = '1.05px'; }
    }
    w = this.nameCtx ? this.nameCtx.measureText(name.toUpperCase()).width : name.length * 8.5;
    this.nameWidths.set(name, w);
    return w;
  }

  /** the canvas's titles with their names' and tags' widths, found once per rebuild (rebuild clears it) */
  private titles: { el: HTMLElement; t: HTMLElement; name: number; tag: number }[] | null = null;

  /** each card's and frame's title at the sliders level: its name, or its tag when the name no longer fits on one line, 12 px
   *  on screen or smaller when even that is wider than the card (its own --lod-k, so a zoom step restyles only the titles) */
  private fitTitles(): void {
    const z = this.zoom;
    this.titles ??= [...this.cards.values(), ...this.containers.values(), ...this.frames.values()].flatMap((el) => {
      const t = el.querySelector<HTMLElement>(':scope > :is(.mhead, .fhead) > .lod-title');
      return t ? [{ el, t, name: this.nameWidth(t.dataset.name ?? ''), tag: this.nameWidth(t.querySelector(':scope > .mtag')?.textContent ?? '') }] : [];
    });
    // (every width read before anything is written)
    const widths = this.titles.map((h) => h.el.offsetWidth);
    this.titles.forEach((h, i) => {
      const fits = nameFits(h.name, widths[i], z);
      h.t.style.setProperty('--lod-k', titleScaleFor(fits ? h.name : h.tag, widths[i], z).toFixed(4));
      h.el.classList.toggle('lod-tag', !fits);
    });
  }

  /** the layout tidyUp made last: left alone (Tidy again says so) until something moves or resizes */
  private tidied = '';
  /** the cards' places and sizes, the frames' and which assemblies are open */
  private layoutKey(): string {
    const sz = this.tidySizes();
    return this.fullDetail(() => JSON.stringify([
      this.patch.modules.map((m) => [m.id, m.x, m.y, sz.module(m.id)]),
      assembliesOf(this.patch).map((a) => [a.id, a.x, a.y, a.open, a.frameSize, sz.container(a.id)]),
    ]));
  }

  /** a patch that opens as a pile (a share link without its layout): tidied with the cards as drawn, part of the load */
  private untangle(): void {
    const docked = this.docked();
    const skip = new Set(docked ? [docked.id] : []);
    if (!this.fullDetail(() => isPile(this.patch, this.tidySizes(), skip))) return;
    this.fullDetail(() => tidy(this.patch, this.tidySizes(), skip));
    this.rebuild();
    this.tidied = this.layoutKey();
  }

  /** Tidy up: lay the canvas out along its signal flow, left to right (tidy.ts); one undo step */
  tidyUp(): void {
    if (this.layoutKey() === this.tidied) return this.ev.onError('already tidy');
    const before = this.mark();
    const docked = this.docked();
    this.fullDetail(() => tidy(this.patch, this.tidySizes(), new Set(docked ? [docked.id] : [])));
    const changed = this.commit(before);
    this.tidied = this.layoutKey();
    if (!changed) return this.ev.onError('already tidy');
    this.rebuild();
    this.sizeCanvas({ x: 0, y: 0 });
    this.ev.onLayout(this.patch);
  }

  /** how far the cables sag (0..1): redraws them */
  setSlack(v: number): void {
    this.slack = Math.min(1, Math.max(0, v));
    this.positionCables();
  }

  /** the slack source's latest value (the host's watch of Patch.slackFrom): redraws the cables once per frame */
  modulateSlack(v: number): void {
    this.slackMod = this.patch.slackFrom ? v : 0;
    if (this.slackFrame) return;
    this.slackFrame = requestAnimationFrame(() => {
      this.slackFrame = 0;
      this.positionCables();
    });
  }

  /** patch an output into a sidebar slider (null: unplug it); an undo step, no engine reload */
  setSideSource(key: SideKey, from: Endpoint | null): void {
    const before = this.mark();
    if (from) this.patch[key] = { ...from };
    else delete this.patch[key];
    if (!this.commit(before)) return;
    if (key === 'slackFrom' && !from) this.slackMod = 0;
    this.rebuild();
    this.ev.onLayout(this.patch);
  }

  /** the zoom, holding a point in place: `at` (client px: the pointer, for the wheel and pinch) or else the canvas's centre (the
   *  zoom slider and its source); `live`: a modulation, not the user's. When the level of detail changes, or the names level
   *  lays the columns out again, the card or frame under that point stays under it, at the same place inside it (D-1449) */
  zoomAround(z: number, live = false, at?: Pt): void {
    const c = this.canvas;
    const r = c.getBoundingClientRect();
    const p = at ? { x: at.x - r.left - c.clientLeft, y: at.y - r.top - c.clientTop } : { x: c.clientWidth / 2, y: c.clientHeight / 2 };
    const client = { x: r.left + c.clientLeft + p.x, y: r.top + c.clientTop + p.y };
    const cam = this.camera, was = this.zoom;
    const next = lodFor(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)), this.lod);
    const anchor = next !== this.lod || next === LOD_NAMES ? this.anchorAt(client) : null;
    // the space is laid out round the new view, so the point holds even at the cards' top left (no scroll 0 to stop at)
    this.setZoom(z, live, (zn) => zoomCamera(cam, p, was, zn));
    if (this.zoom === was) return;
    const box = anchor && this.keyRect(anchor.key);
    if (!anchor || !box) return;
    const { dx, dy } = anchorShift(anchor.at, box, client);
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    const now = this.camera;
    this.sizeCanvas({ x: now.x + dx / this.zoom, y: now.y + dy / this.zoom });
    this.drawFarSoon();
  }

  /** where the card (`m<id>`), collapsed assembly (`a<id>`) or frame (`f<id>`) of a key is drawn now, client px; null when
   *  this level draws nothing for it (at the blocks level a card inside an assembly is stood for by its block) */
  private keyRect(key: string): { left: number; top: number; width: number; height: number } | null {
    const f = this.farState;
    if (f) {
      const r = farRect(f.scene, this.lod, this.farLayoutNow(), key, this.zoom, this.farMeasure);
      if (!r) return null;
      const c = this.canvas.getBoundingClientRect(), cam = this.camera, z = this.zoom;
      return { left: c.left + this.canvas.clientLeft + (r.x - cam.x) * z, top: c.top + this.canvas.clientTop + (r.y - cam.y) * z, width: r.w * z, height: r.h * z };
    }
    const id = Number(key.slice(1));
    const el = key[0] === 'm' ? this.cards.get(id) : key[0] === 'a' ? this.containers.get(id) : this.frames.get(id);
    return el?.isConnected ? el.getBoundingClientRect() : null;
  }

  /**
   * The element under a client point and where the point is inside it (D-1449): a card, collapsed assembly or frame; over
   * empty canvas inside an assembly, that assembly; elsewhere the nearest card within a screen, the point kept as fractions
   * of it that may lie outside it; null with none that near (the zoom then holds the point)
   */
  private anchorAt(pt: Pt): { key: string; at: Anchor } | null {
    const keyed = (key: string | null): { key: string; at: Anchor } | null => {
      const r = key ? this.keyRect(key) : null;
      return key && r ? { key, at: anchorIn(r, pt) } : null;
    };
    if (this.farState) {
      const h = this.farPick(this.farWorld({ clientX: pt.x, clientY: pt.y }));
      const hit = keyed(h && 'card' in h ? h.card.key : h && 'frame' in h ? h.frame.key : null);
      if (hit) return hit;
    } else {
      const el = document.elementFromPoint?.(pt.x, pt.y);
      const card = el instanceof HTMLElement && this.world.contains(el) ? el.closest<HTMLElement>('#modules > .module, #modules > .frame') : null;
      const frame = card ? null : [...this.frames].filter(([, f]) => { const r = f.getBoundingClientRect(); return pt.x >= r.left && pt.x <= r.right && pt.y >= r.top && pt.y <= r.bottom; })
        .map(([id]) => assemblyById(this.patch, id)).filter((a): a is AssemblyInst => !!a).sort((a, b) => depthOf(this.patch, b) - depthOf(this.patch, a))[0];
      const key = card ? (card.classList.contains('frame') ? `f${card.dataset.asm}` : card.dataset.id ? `m${card.dataset.id}` : `a${card.dataset.asm}`) : frame ? `f${frame.id}` : null;
      const hit = keyed(key);
      if (hit) return hit;
    }
    let best: { key: string; at: Anchor } | null = null, near = Math.max(this.canvas.clientWidth, this.canvas.clientHeight);
    for (const key of [...[...this.cards.keys()].map((id) => `m${id}`), ...[...this.containers.keys()].map((id) => `a${id}`)]) {
      const r = this.keyRect(key);
      if (!r || !r.width || !r.height) continue;
      const d = Math.hypot(Math.max(r.left - pt.x, 0, pt.x - r.left - r.width), Math.max(r.top - pt.y, 0, pt.y - r.top - r.height));
      if (d < near) { near = d; best = { key, at: { fx: (pt.x - r.left) / r.width, fy: (pt.y - r.top) / r.height } }; }
    }
    return best;
  }

  /** every card in view: the zoom that fits the cards' extent into the canvas, centred; below 16 % the largest names-level
   *  zoom at which the spread columns fit, else the top of the blocks level (D-1448) */
  zoomToFit(): void {
    const els = [...this.cards.values(), ...this.containers.values(), ...this.frames.values()];
    const c = this.canvas, W = c.clientWidth, H = c.clientHeight;
    if (!els.length || !W || !H) return;
    const box = this.domShown(() => this.fitBox(els));
    if (Math.min(1.5, W / box.w, H / box.h) >= LOD_BOUNDS[1] || /jsdom/.test(navigator.userAgent)) return this.fitTo(box);
    const scene = this.farState?.scene ?? this.farSnapshot();
    const fit = farFit(scene, W, H, LOD_BOUNDS[1], ZOOM_MIN, LOD_BOUNDS[2] / LOD_HYSTERESIS - 0.001, this.farMeasure);
    this.setZoom(Math.floor(fit.z * 100) / 100);
    const e = this.farExtent() ?? scene.bounds, z = this.zoom;
    this.sizeCanvas({ x: e.x + e.w / 2 - W / z / 2, y: e.y + e.h / 2 - H / z / 2 });
    this.drawFarSoon();
  }

  /** Shift+2 (#1075): the zoom that fits the selected cards, assemblies and comments, centred; false with nothing selected */
  zoomToSelection(): boolean {
    const els = [
      ...[...this.selected].map((id) => this.cards.get(id)),
      ...[...this.selectedAsm].map((id) => this.frames.get(id) ?? this.containers.get(id)),
      ...[...this.selectedComments].map((id) => this.commentEls.get(id)),
    ].filter((el): el is HTMLElement => !!el);
    if (!els.length) return false;
    this.fitElements(els);
    return true;
  }

  /** the box round `elements` with room for an open frame's gutter, world px (the cards must be laid out) */
  private fitBox(elements: HTMLElement[]): Rect {
    const PAD = 24;
    // an open frame's cables run in a gutter round it (ribbons.ts): fit that too
    const out = (el: HTMLElement): number => (el.classList.contains('frame') ? GUTTER_ROOM : 0);
    const x0 = Math.min(...elements.map((el) => el.offsetLeft - out(el))) - PAD;
    const y0 = Math.min(...elements.map((el) => el.offsetTop - out(el))) - PAD;
    return { x: x0, y: y0, w: Math.max(...elements.map((el) => el.offsetLeft + el.offsetWidth + out(el))) + PAD - x0, h: Math.max(...elements.map((el) => el.offsetTop + el.offsetHeight + out(el))) + PAD - y0 };
  }

  /** the zoom that fits `elements` (at most 150 %), with them centred */
  private fitElements(elements: HTMLElement[]): void {
    // (a canvas not laid out, hidden or in a test, has no size to fit to)
    if (!elements.length || !this.canvas.clientWidth || !this.canvas.clientHeight) return;
    this.fitTo(this.domShown(() => this.fitBox(elements)));
  }

  private fitTo(b: Rect): void {
    const c = this.canvas;
    // (the user's zoom is in whole percent: rounded down, so a wide patch still fits)
    this.setZoom(Math.floor(Math.min(1.5, c.clientWidth / b.w, c.clientHeight / b.h) * 100) / 100, false,
      (z) => ({ x: b.x + b.w / 2 - c.clientWidth / z / 2, y: b.y + b.h / 2 - c.clientHeight / z / 2 }));
    this.drawFarSoon();
  }

  /** Ctrl / Cmd + = and − (#1075): one step in or out, around the canvas's centre */
  zoomStep(dir: 1 | -1): void {
    this.zoomAround(this.zoom * KEY_ZOOM ** dir);
  }

  // ---- Quick patch (#1091, quick-patch-view.ts): where its cards are and go, the view that follows the chain

  /** a card's element: a module's card (Main's panel in the dock), or a collapsed assembly's */
  private cardEl(c: Card): HTMLElement | undefined {
    if (c.kind === 'assembly') return this.containers.get(c.id) ?? this.embeds.get(c.id);
    return this.cards.get(c.id) ?? (this.docked()?.id === c.id ? this.dock?.querySelector<HTMLElement>('.dock-main') ?? undefined : undefined);
  }

  /** where a card is on screen (client px); null when it is not drawn */
  cardScreenRect(c: Card): DOMRect | null {
    const el = this.cardEl(c);
    return el?.isConnected ? el.getBoundingClientRect() : null;
  }

  /** a card's element when it is drawn (Quick patch marks it: the card its ring shows, the card its list names) */
  cardElement(c: Card): HTMLElement | null {
    const el = this.cardEl(c);
    return el?.isConnected ? el : null;
  }

  /** a port's jack when it is drawn, a row's thumb for a parameter (Quick patch marks it: the held cable's jack, the jack
   *  its list names) */
  jackElement(end: Endpoint, dir: 'in' | 'out', param?: string): HTMLElement | null {
    const el = param ? this.sliderPorts.find((s) => s.m.id === end.module && s.pd.name === param)?.jack : this.ports.get(this.key(end.module, end.port, dir));
    return el?.isConnected ? el : null;
  }

  /** a card's place on the canvas (layout px); null for Main in the dock or a card not drawn; an effect in an open drawer
   *  where it shows */
  cardRect(c: Card): Rect | null {
    const inside = c.kind === 'assembly' ? this.embeds.get(c.id) : undefined;
    if (inside?.isConnected) return this.worldRect(inside);
    const el = c.kind === 'module' ? this.cards.get(c.id) : this.containers.get(c.id);
    return el?.offsetWidth ? { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight } : null;
  }

  /** the places taken on the canvas (layout px): cards, assembly cards and frames, comments, FX plugs and open drawers (the
   *  panels over the canvas move with the view, so a card beside another is not kept clear of them) */
  takenRects(): Rect[] {
    const rect = (el: HTMLElement): Rect => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
    return [...this.cards.values(), ...this.containers.values(), ...this.frames.values(), ...this.commentEls.values(), ...this.drawerBoxes()].map(rect);
  }

  /** where + Module would put a card `w` wide: near the pointer over the canvas, else the view's centre, in a free cell */
  freeSpot(w: number): Pt {
    return this.slot(w);
  }

  /** the pointer over the canvas (client px), null when it is elsewhere */
  get pointer(): Pt | null {
    return this.hover;
  }

  /** the card under the pointer: a module's or a collapsed assembly's, on the canvas */
  cardUnderPointer(): Card | null {
    if (!this.hover) return null;
    const el = document.elementFromPoint(this.hover.x, this.hover.y)?.closest<HTMLElement>('.module');
    if (!el || !this.canvas.contains(el)) return null;
    if (el.dataset.asm) return { kind: 'assembly', id: Number(el.dataset.asm) };
    return el.dataset.id ? { kind: 'module', id: Number(el.dataset.id) } : null;
  }

  /** a new module or assembly at a place, as one change (part of an open chain's step); null when it failed */
  placeCard(what: { type: string } | { def: AssemblyDef }, at: Pt): Card | null {
    let card: Card | null = null;
    let note = '';
    const done = this.change(() => {
      if ('type' in what) {
        const m = addModule(this.patch, DEFS[what.type], Math.round(at.x), Math.round(at.y));
        card = { kind: 'module', id: m.id };
        note = this.lineNote(m);
      } else card = { kind: 'assembly', id: insertAssembly(this.patch, DEFS, what.def, Math.round(at.x), Math.round(at.y)).id };
    });
    if (note) showToast(note, 6000);
    return done ? card : null;
  }

  /** a copy of a card (a module with its settings, an assembly through its definition, collapsed) at a place */
  copyCard(c: Card, at: Pt): Card | null {
    let card: Card | null = null;
    const done = this.change(() => {
      if (c.kind === 'module') {
        const m = this.patch.modules.find((x) => x.id === c.id);
        if (!m || m.type === 'fm1' || m.type === 'output') throw new Error('Main and the Output are never copied');
        card = { kind: 'module', id: this.cloneModule(m, Math.round(at.x), Math.round(at.y)).id };
      } else {
        const a = assemblyById(this.patch, c.id);
        if (!a) throw new Error('This assembly is no longer in the patch.');
        card = { kind: 'assembly', id: insertAssembly(this.patch, DEFS, toDef(this.patch, a), Math.round(at.x), Math.round(at.y)).id };
      }
    });
    return done ? card : null;
  }

  /** a parameter input's depth (attenuverter), as the Depth slider of the parameter's ⋮ menu sets it */
  setDepth(id: number, index: 0 | 1, att: number): void {
    const m = this.patch.modules.find((x) => x.id === id);
    if (!m?.att || m.att[index] === att) return;
    this.touch();
    m.att[index] = att;
    this.ev.onAtt(id, index, att);
  }

  private easing = 0;

  /**
   * Ease the view to show the cards at `rects` (layout px, the newest last): nothing moves while they are in view; else
   * they are centred, zoomed out (never in) as far as `minZoom` to fit, dropping the oldest while they do not fit then. At
   * once with reduced motion. The camera that follows a Quick patch chain.
   */
  showRects(rects: Rect[], minZoom = 0.5): void {
    const c = this.canvas;
    if (!c.clientWidth || !rects.length) return;
    const PAD = 32;
    const union = (rs: Rect[]): Rect => {
      const x = Math.min(...rs.map((q) => q.x)), y = Math.min(...rs.map((q) => q.y));
      return { x, y, w: Math.max(...rs.map((q) => q.x + q.w)) - x, h: Math.max(...rs.map((q) => q.y + q.h)) - y };
    };
    const fitOf = (q: Rect): number => Math.min(c.clientWidth / (q.w + 2 * PAD), c.clientHeight / (q.h + 2 * PAD));
    let shown = rects;
    while (shown.length > 1 && fitOf(union(shown)) < minZoom) shown = shown.slice(1);
    // (the view switch sits over the canvas's top edge: keep the cards below it)
    const top = union(shown);
    const r = { ...top, y: top.y - 24, h: top.h + 24 };
    const v = this.viewRect();
    if (r.x - PAD >= v.x && r.y - PAD >= v.y && r.x + r.w + PAD <= v.x + v.w && r.y + r.h + PAD <= v.y + v.h) return;
    const fit = fitOf(r);
    const z0 = this.zoom;
    const z1 = Math.round(Math.min(z0, Math.max(Math.min(minZoom, z0), fit)) * 100) / 100;
    const cam0 = this.camera;
    // the view's centre moves in a straight line while the zoom moves in equal ratios
    const from = { x: cam0.x + c.clientWidth / z0 / 2, y: cam0.y + c.clientHeight / z0 / 2 };
    const to = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    const at = (k: number): { z: number; cam: Pt } => {
      const z = z0 * (z1 / z0) ** k;
      return { z, cam: { x: from.x + (to.x - from.x) * k - c.clientWidth / z / 2, y: from.y + (to.y - from.y) * k - c.clientHeight / z / 2 } };
    };
    cancelAnimationFrame(this.easing);
    const end = (): void => {
      const { cam } = at(1);
      if (z1 !== this.zoom) this.setZoom(z1, false, () => cam);
      else this.sizeCanvas(cam);
      this.queueView();
    };
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return end();
    const t0 = performance.now(), MS = 260;
    const frame = (now: number): void => {
      const t = Math.min(1, (now - t0) / MS);
      if (t >= 1) return end();
      const { z, cam } = at(1 - (1 - t) ** 3);
      this.setZoom(z, true, () => cam);
      this.easing = requestAnimationFrame(frame);
    };
    this.easing = requestAnimationFrame(frame);
  }

  /** the plain wheel's setting (VIEW's Scroll wheel, kept per browser by the host): auto tells a mouse from a trackpad */
  wheelMode: WheelSetting = 'auto';
  /** auto mode decided a wheel gesture by guessing the device (the host's one-time hint) */
  onWheelGuess: (action: 'zoom' | 'pan') => void = () => {};

  /**
   * The wheel over the canvas (#1075), classified per gesture in canvas-nav.ts: a mouse wheel zooms at the cursor, a
   * trackpad's two-finger scroll is left to the browser (it pans), a pinch (Ctrl + wheel) and Ctrl / Cmd + wheel zoom,
   * Shift + wheel pans sideways. Holding 1..4 turns a knob instead: the host's window listener takes the event first.
   * The zoom of one gesture is gathered unrounded, so a slow pinch adds up past the whole-percent steps. Only the view.
   */
  private wheelNav(): void {
    const gestures = new WheelGestures();
    let target = this.zoom;
    this.canvas.addEventListener('wheel', (e) => {
      if (e.defaultPrevented || isTextEntry(e.target)) return;
      const deltaMode = e.deltaMode; // (read first: Firefox reports lines only to a listener that asks for the mode first)
      const legacy = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
      const s = { deltaX: e.deltaX, deltaY: e.deltaY, deltaMode, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, timeStamp: e.timeStamp, wheelDeltaY: legacy, scale: devicePixelRatio };
      const { action, fresh, guess } = gestures.classify(s, this.wheelMode);
      if (action === 'pan-x') {
        // (a Mac turns Shift + wheel sideways itself: deltaX; elsewhere the vertical delta is turned here)
        if (e.deltaX || !e.deltaY) return;
        e.preventDefault();
        this.canvas.scrollBy(wheelPx(e.deltaY, deltaMode, this.canvas.clientWidth), 0);
        return;
      }
      if (guess) this.onWheelGuess(action);
      if (action === 'pan') return;
      e.preventDefault();
      if (fresh || Math.abs(target - this.zoom) > 0.011) target = this.zoom;
      target = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, target * wheelZoom(s)));
      this.zoomAround(target, false, { x: e.clientX, y: e.clientY });
    }, { passive: false });
  }

  /**
   * Right- or middle-drag pans the canvas grab-style, anywhere on it, over cards and cables too (#1075). The listeners are
   * in the capture phase, so a card's handle, a jack or a slider never sees the press. Moved no further than `PAN_SLOP`,
   * a right press is a right-click: the menu the target would have opened opens at the release (the browser's
   * contextmenu event, which a Mac sends at the press, is held until then), and after a pan none opens. Text fields keep
   * their own right-click, and a press while the left button holds a control is left alone. A touch pans as before.
   */
  private mousePan(): void {
    let press: { id: number; button: number; pan: PanPress; target: Element; at: Pt } | null = null;
    /** the part of a pan step the scroll could not take (it moves in whole pixels): added to the next, at most a pixel */
    let carry = { x: 0, y: 0 };
    /** the browser's contextmenu that arrived during the press (a Mac's, at the press): re-sent at a click's release */
    let held: MouseEvent | null = null;
    /** a pan just ended: the contextmenu Windows sends after the release is dropped */
    let swallow = 0;
    const root = document.documentElement;
    const skip = (e: PointerEvent): boolean => e.pointerType === 'touch' || (e.button !== 1 && e.button !== 2) || (e.buttons & 1) !== 0
      || isTextEntry(e.target) || (e.target instanceof Element && !!e.target.closest('select'));
    this.canvas.addEventListener('pointerdown', (e) => {
      if (press || skip(e)) return;
      e.stopPropagation(); // (no card drag, cable, slider or rubber band)
      press = { id: e.pointerId, button: e.button, pan: new PanPress({ x: e.clientX, y: e.clientY }), target: e.target as Element, at: { x: e.clientX, y: e.clientY } };
      held = null;
      carry = { x: 0, y: 0 };
      window.addEventListener('pointermove', move, true);
      window.addEventListener('pointerup', up, true);
      window.addEventListener('pointercancel', cancel, true);
    }, true);
    // the middle button's autoscroll and the right one's text selection start at mousedown
    this.canvas.addEventListener('mousedown', (e) => {
      if (press && e.button === press.button) e.preventDefault();
    }, true);
    const move = (e: PointerEvent): void => {
      if (!press || e.pointerId !== press.id) return;
      const scroll = press.pan.move({ x: e.clientX, y: e.clientY });
      if (!scroll) return;
      root.classList.add('panning');
      e.preventDefault();
      const c = this.canvas, x = c.scrollLeft, y = c.scrollTop;
      const want = { x: scroll.x + carry.x, y: scroll.y + carry.y };
      c.scrollBy(want.x, want.y);
      const clamp = (v: number): number => Math.max(-1, Math.min(1, v));
      carry = { x: clamp(want.x - (c.scrollLeft - x)), y: clamp(want.y - (c.scrollTop - y)) };
    };
    const finish = (): void => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      root.classList.remove('panning');
      press = null;
      held = null;
    };
    const cancel = (e: PointerEvent): void => {
      if (press && e.pointerId === press.id) finish();
    };
    const up = (e: PointerEvent): void => {
      if (!press || e.pointerId !== press.id || e.button !== press.button) return;
      const p = press, menu = held;
      finish();
      if (p.pan.panning) {
        swallow = e.timeStamp;
        return;
      }
      if (!menu) return; // (Windows sends it after the release: it goes through)
      const target = p.target.isConnected ? p.target : document.elementFromPoint(p.at.x, p.at.y);
      target?.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, composed: true, view: window, button: 2, clientX: menu.clientX, clientY: menu.clientY,
        screenX: menu.screenX, screenY: menu.screenY, ctrlKey: menu.ctrlKey, shiftKey: menu.shiftKey, altKey: menu.altKey, metaKey: menu.metaKey,
      }));
    };
    window.addEventListener('contextmenu', (e) => {
      if (!e.isTrusted) return; // (the one re-sent above)
      if (press?.button === 2) held = e;
      else if (!(swallow && e.timeStamp - swallow < 500)) return;
      swallow = 0;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
  }

  /**
   * Auto-pan (#1075): while a drag (a card, a cable end, a rubber band) holds the pointer in the band along the canvas's
   * edges, the canvas scrolls every frame, faster the deeper (canvas-nav.ts edgeSpeed). `step` gets what it scrolled
   * (client px) so the drag can follow. Touch drags never auto-pan.
   */
  private edgePan(step: (dx: number, dy: number) => void = () => {}): { move: (e: PointerEvent) => void; stop: () => void } {
    let at: Pt | null = null;
    let frame = 0;
    const tick = (): void => {
      frame = 0;
      if (!at) return;
      const v = edgeSpeed(at, this.canvas.getBoundingClientRect());
      if (!v.x && !v.y) return;
      const c = this.canvas, x = c.scrollLeft, y = c.scrollTop;
      c.scrollBy(v.x, v.y);
      const dx = c.scrollLeft - x, dy = c.scrollTop - y;
      if (dx || dy) step(dx, dy);
      frame = requestAnimationFrame(tick);
    };
    return {
      move: (e) => {
        at = e.pointerType === 'touch' ? null : { x: e.clientX, y: e.clientY };
        if (!frame) tick();
      },
      stop: () => {
        at = null;
        cancelAnimationFrame(frame);
        frame = 0;
      },
    };
  }

  /** two fingers are (or were, until every finger is up) on the canvas: the view's, no control's */
  private pinching = false;
  /** stops what one finger on the canvas is doing (a card drag, a pan) without finishing it: a second finger takes over */
  private oneFinger: (() => void) | null = null;

  /**
   * Touch (#153): a two-finger pinch zooms around the fingers' midpoint and a two-finger drag pans, wherever the fingers
   * start (.canvas has touch-action: none, so the browser leaves the gesture to us). The listeners are in the capture
   * phase, so fingers on controls that stop propagation count too. When the second finger lands, what the first one did is
   * put back: a card drag or a slider's change (the open gesture's snapshot), a cable being drawn. A pinch is only the
   * view, never an undo step. (A trackpad's pinch is Ctrl + wheel: wheelNav.)
   */
  private touchGestures(): void {
    const pts = new Map<number, Pt>();
    let pinch: Pinch | null = null;
    let prev: [Pt, Pt] | null = null;
    const two = (): [Pt, Pt] => [...pts.values()].slice(0, 2) as [Pt, Pt];
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size < 2) return;
      // the second finger (or a third) starts nothing of its own
      e.stopImmediatePropagation();
      e.preventDefault();
      if (!this.pinching) {
        this.pinching = true;
        this.undoFirstFinger();
      }
      prev = two();
      pinch = pinchStart(prev[0], prev[1], this.zoom);
    }, true);
    const end = (e: PointerEvent): void => {
      if (!pts.delete(e.pointerId)) return;
      if (pts.size < 2) pinch = prev = null;
      else {
        prev = two();
        pinch = pinchStart(prev[0], prev[1], this.zoom);
      }
      if (!pts.size) this.pinching = false;
    };
    // (on the window: a finger lifted off the canvas, or one whose card the undo rebuilt, still ends)
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'touch' || !pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!pinch || !prev) return;
      e.preventDefault();
      const now = two();
      const s = pinchStep(pinch, prev, now, ZOOM_MIN, ZOOM_MAX);
      prev = now;
      this.canvas.scrollBy(s.pan.x, s.pan.y);
      this.zoomAround(s.zoom, false, s.at);
    }, true);
  }

  /** a second finger landed: put back what the first one did on the canvas */
  private undoFirstFinger(): void {
    this.oneFinger?.();
    this.oneFinger = null;
    this.cancelArm(); // a cable being drawn
    const before = this.gesture;
    if (before === null || !this.gesturePointer) return;
    if (before === this.snap()) this.dropGesture();
    else this.restore(before); // a card dragged, a slider moved
  }

  /** a long press on a card header (touch): the context actions */
  private contextMenu(m: ModuleInst, def: ModuleDef, at: MenuAt): void {
    const items: MenuItem[] = [];
    if (def.type !== 'fm1' && def.type !== 'output') items.push({ text: m.bypass ? 'Turn on' : 'Bypass', key: 'B', run: () => {
      this.selected.clear();
      this.selected.add(m.id);
      this.bypassSelected();
    } });
    if (def.type !== 'fm1') items.push({ text: 'Rename…', key: 'dbl-click', run: () => this.renameModule(m) });
    // listen to an audio output on its own (#939); the one listened to: back to the Output
    for (const p of def.outputs.filter((q) => listenable(q.kind))) {
      const on = !!this.listening?.srcs.some((s) => sameEnd(s, { module: m.id, port: p.name }));
      items.push({ text: on ? 'Stop listening' : `Listen to ${longName(def.type, p.name)}`, key: '⌥-click', run: () => (on ? this.stopListening() : this.toggleListen({ module: m.id, port: p.name })) });
    }
    items.push({ text: 'Duplicate', key: '⌘D', run: () => {
      this.selected.clear();
      this.selected.add(m.id);
      this.duplicateSelected();
    } });
    items.push({ text: 'Select', run: () => {
      this.selected.add(m.id);
      this.showSelection();
    } });
    if (!MUTATE_SKIP[def.type]) items.push(...this.mutateItems({ modules: [m.id], assemblies: [] }, m));
    items.push({ text: 'Delete', key: 'Del', danger: true, rule: true, run: () => this.change(() => removeModule(this.patch, m.id)) });
    this.popMenu(items, at);
  }

  /** an assembly's menu (its header's ⋯, a right-click on its header) */
  private assemblyMenu(a: AssemblyInst, at: MenuAt): void {
    this.popMenu([
      { text: a.open ? 'Collapse' : 'Expand', key: a.open ? '▾' : '▸', run: () => this.toggleOpen(a) },
      { text: 'Choose what the card shows', run: () => {
        if (!a.open) this.toggleOpen(a);
        this.pickAsm = a.id;
        this.rebuild();
      } },
      { text: this.arrangeAsm === a.id ? 'Done arranging' : 'Arrange the card', run: () => {
        if (this.arrangeAsm === a.id) return void this.endPick();
        this.pickAsm = null;
        this.arrangeAsm = a.id;
        if (a.open) this.toggleOpen(a);
        else this.rebuild();
      } },
      { text: 'Rename', key: 'dbl-click', run: () => this.rename(a) },
      ...this.mutateItems({ modules: [], assemblies: [a.id] }, a),
      { text: 'Save to library', rule: true, run: () => this.saveAssembly(a) },
      ...(parentOf(this.patch, a.id) || a.chain || effectKind(a.name) || childrenOf(this.patch, a).some((c) => c.drawer) ? []
        : [{ text: a.fxMode ? `Use as an effect: ${CHAIN_MODE_LABELS[a.fxMode]}…` : 'Use as an effect…', run: () => this.effectModeMenu(a, at) }]),
      ...(!parentOf(this.patch, a.id) && !childrenOf(this.patch, a).some((c) => c.drawer) && typeof effectModes(this.patch, a) !== 'string' ? this.passFixItems(a) : []),
      ...(parentOf(this.patch, a.id) ? [] : this.presetItems(a)),
      ...(parentOf(this.patch, a.id) || a.drawer || a.chain ? [] : [{ text: 'Save as new instrument…', run: () => void this.forkAs(a.id, at) }]),
      { text: 'Ungroup', run: () => this.change(() => ungroup(this.patch, a.id)) },
      { text: 'Delete with its modules', danger: true, rule: true, run: () => this.change(() => deleteAssembly(this.patch, a.id)) },
    ], at);
  }

  /** an assembly's Use as an effect…: the ways its jacks let it sit in an FX drawer, chosen once and saved with it (its
   *  status line says why when it cannot be one) */
  private effectModeMenu(a: AssemblyInst, at: MenuAt): void {
    const modes = effectModes(this.patch, a);
    if (typeof modes === 'string') return this.ev.onError(modes);
    const set = (mode: ChainMode | null): void => {
      const now = assemblyById(this.patch, a.id);
      if (!now || !this.change(() => (mode ? (now.fxMode = mode) : delete now.fxMode))) return;
      this.ev.onEffectMode?.(now.name, mode);
    };
    this.popMenu([
      ...modes.map((m) => ({ ...MODE_CHOICES[m], text: `${a.fxMode === m ? '✓ ' : ''}${MODE_CHOICES[m].text}`, run: () => set(m) })),
      ...(a.fxMode ? [{ text: 'Not an effect', rule: true, run: () => set(null) }] : []),
    ], at);
  }

  /** what Tidy up works with: the cards as drawn (a grid cell when one is not drawn; a card whose header overflows it takes
   *  the room it shows in), where each cable's jacks are on them, the FX drawers hanging off them and the frames' gutters */
  private tidySizes(): TidySizes {
    const size = (el: HTMLElement | undefined): { w: number; h: number } => ({ w: Math.max(el?.offsetWidth || CARD_W, el?.scrollWidth ?? 0), h: el?.offsetHeight || CARD_H });
    const z = this.zoom;
    /** the card on the canvas a jack is on (an embedded child's card is inside its parent's) */
    const canvasCard = (el: Element | undefined): HTMLElement | null => {
      let card = el?.closest<HTMLElement>('.module') ?? null;
      while (card && card.parentElement !== this.modulesEl) card = card.parentElement?.closest<HTMLElement>('.module') ?? null;
      return card;
    };
    return {
      module: (id) => size(this.cards.get(id)),
      container: (id) => size(this.containers.get(id)),
      frame: () => ({ pad: FRAME_PAD, padX: FRAME_PAD_X, head: FRAME_HEAD, minW: 0 }),
      gutter: GUTTER_ROOM,
      jack: (c, end) => {
        const dot = end === 'from' ? this.outputJack(c.from, c.to) : this.inputJack(c.to);
        const card = canvasCard(dot);
        const key: CardKey | null = card?.dataset.asm ? `a${Number(card.dataset.asm)}` : card?.dataset.id ? `m${Number(card.dataset.id)}` : null;
        if (!dot || !card || !key) return null;
        // in layout px along the offsets, so a Tidy at any zoom reads the same places; the rectangles when the jack's offsets
        // do not lead to its card
        let x = dot.offsetWidth / 2, y = dot.offsetHeight / 2, e: HTMLElement | null = dot;
        for (; e && e !== card; e = e.offsetParent instanceof HTMLElement ? e.offsetParent : null) {
          x += e.offsetLeft;
          y += e.offsetTop;
        }
        if (e === card) return { card: key, x, y };
        const r = dot.getBoundingClientRect(), cr = card.getBoundingClientRect();
        return { card: key, x: Math.round((r.left + r.width / 2 - cr.left) / z), y: Math.round((r.top + r.height / 2 - cr.top) / z) };
      },
      overhang: (k) => {
        const el = k[0] === 'm' ? this.cards.get(Number(k.slice(1))) : this.containers.get(Number(k.slice(1)));
        const hung = [...this.drawerViews.values()].filter((v) => el && v.host === el && v.geom).flatMap((v) => [v.plug, v.lip, v.drawer]).filter((x): x is HTMLElement => !!x);
        if (!el || !hung.length) return null;
        const x = el.offsetLeft, y = el.offsetTop;
        return {
          l: Math.max(0, x - Math.min(...hung.map((b) => b.offsetLeft))),
          t: Math.max(0, y - Math.min(...hung.map((b) => b.offsetTop))),
          r: Math.max(0, Math.max(...hung.map((b) => b.offsetLeft + b.offsetWidth)) - x - el.offsetWidth),
          b: Math.max(0, Math.max(...hung.map((b) => b.offsetTop + b.offsetHeight)) - y - el.offsetHeight),
        };
      },
    };
  }

  /** what opening `a` does to the layout: spread stacked members, make room for the copies, keep the frame on the canvas */
  private openLayout(a: AssemblyInst): void {
    if (overlapping(this.patch, a)) tileMembers(this.patch, a); // stacked cards (an old file, members added at one spot) spread out
    if (a.poly) makeRoom(this.patch, a);
    this.keepOnCanvas(a);
  }

  /**
   * Keep the frames around `a` on the canvas: every expanded level adds a header and padding above the members and padding
   * left of them, so the outermost assembly moves down and right until all of them fit (a frame clipped at the canvas edge
   * is drawn lower than it is and covers what lies under it, #206), with room for the cables running round it (ribbons.ts)
   */
  private keepOnCanvas(a: AssemblyInst): void {
    let top = a;
    for (let x = parentOf(this.patch, a.id); x; x = parentOf(this.patch, x.id)) top = x;
    const levels = (b: AssemblyInst): number => (b.open ? 1 + Math.max(0, ...childrenOf(this.patch, b).map(levels)) : 0);
    const n = levels(top);
    if (!n) return;
    const ms = deviceModules(this.patch, top).map((id) => this.patch.modules.find((m) => m.id === id)).filter((m): m is ModuleInst => !!m);
    if (!ms.length) return;
    const room = n * (FRAME_PAD + FRAME_HEAD) + 8;
    const ys = Math.min(...ms.map((m) => m.y));
    if (ys < room) moveAssembly(this.patch, top, 0, room - ys);
    const roomX = n * FRAME_PAD_X + GUTTER_ROOM;
    const xs = Math.min(...ms.map((m) => m.x));
    if (xs < roomX) moveAssembly(this.patch, top, roomX - xs, 0);
  }

  /** once the cards of the assemblies just expanded have a size (after rebuild's own frame: part of the expansion's undo
   * step, not one of its own): tidy the insides of those opened for the first time this session (`first`), innermost first,
   * then push aside what each frame now covers (#206) */
  private settleOpened(ids: number[], first: number[]): void {
    if (!ids.length) return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const before = JSON.stringify(this.patch);
      const open = (list: number[]): AssemblyInst[] => list.map((id) => assembliesOf(this.patch).find((x) => x.id === id)).filter((x): x is AssemblyInst => !!x?.open)
        .sort((u, v) => depthOf(this.patch, v) - depthOf(this.patch, u));
      const docked = this.docked();
      this.fullDetail(() => {
        for (const a of open(first)) tidyAssembly(this.patch, a, this.tidySizes());
        clearAround(this.patch, open(ids).map((a) => a.id), this.tidySizes(), new Set(docked ? [docked.id] : []));
      });
      if (JSON.stringify(this.patch) === before) return;
      this.rebuild();
      this.ev.onLayout(this.patch);
    }));
  }

  /** expand or collapse an assembly; once the cards have a size, its first expansion in a session tidies the inside and every
   *  expansion pushes aside what the frame covers */
  private toggleOpen(a: AssemblyInst): void {
    const first = !a.open && !this.expandedOnce.has(a.id);
    const opened = this.change(() => {
      a.open = !a.open;
      if (a.open) this.openLayout(a);
    });
    if (!opened || !a.open) return;
    for (const x of [a, ...descendants(this.patch, a)]) this.expandedOnce.add(x.id);
    this.settleOpened([a.id], first ? [a.id] : []);
  }

  /** expand or collapse every assembly, nested ones too, as one undo step (the sidebar's EXPAND / COLLAPSE) */
  setAllOpen(open: boolean): void {
    const list = [...assembliesOf(this.patch)].sort((u, v) => depthOf(this.patch, u) - depthOf(this.patch, v)); // outermost first
    const first = open ? list.filter((a) => !a.open && !this.expandedOnce.has(a.id)).map((a) => a.id) : [];
    const opened = open ? list.filter((a) => !a.open).map((a) => a.id) : [];
    const changed = this.change(() => {
      for (const a of list) a.open = open;
      for (const id of opened) this.openLayout(assembliesOf(this.patch).find((x) => x.id === id)!);   // (with every level open)
    });
    if (!changed || !open) return;
    for (const a of list) this.expandedOnce.add(a.id);
    this.settleOpened(opened, first);
  }


  /** a header's ⋯: opens the card's menu under it (again: closes it) */
  private moreButton(open: (at: MenuAt) => void): HTMLButtonElement {
    const b = this.button('⋯', 'Menu (also right-click the header)', () => open({ x: 0, y: 0, from: b, end: true }), 'more');
    return b;
  }

  /** right-click on a header opens its menu at the pointer */
  private headMenu(head: HTMLElement, open: (at: MenuAt) => void): void {
    head.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const w = this.world.getBoundingClientRect();
      open({ x: (e.clientX - w.left) / this.zoom, y: (e.clientY - w.top) / this.zoom });
    });
  }

  /** a card's menu (menu.ts, the rule of every menu: popover.ts): under the button that opened it, else at a canvas point */
  private popMenu(items: MenuItem[], at: MenuAt): void {
    if (at.from) {
      const r = at.from.getBoundingClientRect();
      return popMenu(items, at.from, at.end ? { x: r.right, y: r.bottom + 4, end: true } : undefined);
    }
    const w = this.world.getBoundingClientRect();
    popMenu(items, null, { x: w.left + at.x * this.zoom, y: w.top + at.y * this.zoom });
  }

  // ---- keyboard actions (main.ts shortcuts): the selection

  /** remove the selected modules (and their cables) */
  removeSelected(): boolean {
    const { mods, asms } = this.dragSet();
    const notes = this.selectedNotes();
    if (!mods.length && !asms.length && !notes.length) return false;
    return this.change(() => {
      for (const a of asms) deleteAssembly(this.patch, a.id);
      for (const m of mods) if (this.patch.modules.includes(m)) removeModule(this.patch, m.id);
      removeComments(this.patch, notes.map((c) => c.id));
    });
  }

  /** flip the bypass of the selected modules (all on if any was off) */
  bypassSelected(): boolean {
    const { mods, asms } = this.dragSet();
    const inside = new Set(asms.flatMap((a) => allModules(this.patch, a)));
    const ms = this.patch.modules.filter((m) => (mods.includes(m) || inside.has(m.id)) && m.type !== 'fm1' && m.type !== 'output');
    if (!ms.length) return false;
    const on = ms.some((m) => !m.bypass);
    this.touch();
    this.setBypass(ms.map((m) => m.id), on);
    for (const m of ms) this.ev.onBypass(m.id, on);
    this.ev.onLayout(this.patch);
    return true;
  }

  /** move the selected cards by (dx, dy) pixels */
  nudgeSelected(dx: number, dy: number): boolean {
    const set = this.dragSet();
    const notes = this.selectedNotes();
    if (!set.mods.length && !set.asms.length && !notes.length) return false;
    this.touch();
    moveComments(notes, dx, dy);
    for (const m of set.mods) {
      m.x += dx;
      m.y += dy;
    }
    for (const a of set.asms) moveAssembly(this.patch, a, dx, dy);
    this.rebuild();
    this.ev.onLayout(this.patch);
    return true;
  }

  /** copies of the selected modules with their parameters, matrix and the cables among them, placed below the originals and selected */
  duplicateSelected(): boolean {
    const set = this.dragSet();
    const ids = set.mods.filter((m) => m.type !== 'fm1').map((m) => m.id);
    const notes = this.selectedNotes();
    if (!ids.length && !set.asms.length && !notes.length) return false;
    return this.change(() => {
      const noteCopies = pasteComments(this.patch, notes, 0, CARD_H / 2);
      this.selectedComments.clear();
      for (const id of noteCopies) this.selectedComments.add(id);
      // a selected assembly is copied through its definition, collapsed, below where it is
      const asmCopies = set.asms.map((a) => {
        const box = a.open ? this.frameRect(a) : { x: a.x, y: a.y, h: this.containers.get(a.id)?.offsetHeight ?? CARD_H / 2 };
        return insertAssembly(this.patch, DEFS, toDef(this.patch, a), box?.x ?? a.x, (box?.y ?? a.y) + Math.min(CARD_H / 2, (box?.h ?? 0) + 24)).id;
      });
      const map = new Map<number, number>();
      for (const id of ids) {
        const m = this.patch.modules.find((x) => x.id === id)!;
        map.set(id, this.cloneModule(m, m.x, m.y + CARD_H / 2).id);
      }
      for (const c of [...this.patch.cables]) if (map.has(c.from.module) && map.has(c.to.module)) connect(this.patch, DEFS, { module: map.get(c.from.module)!, port: c.from.port }, { module: map.get(c.to.module)!, port: c.to.port });
      this.selected.clear();
      for (const id of map.values()) this.selected.add(id);
      this.selectedAsm.clear();
      for (const id of asmCopies) this.selectedAsm.add(id);
    });
  }

  /** a copy of a module at (x, y): its parameters, matrix, depths, ranges, routes and bypass, no cables */
  private cloneModule(m: ModuleInst, x: number, y: number): ModuleInst {
    const copy = addModule(this.patch, DEFS[m.type], x, y);
    copy.params = { ...m.params };
    if (m.att) copy.att = [m.att[0], m.att[1]];
    if (m.map) copy.map = JSON.parse(JSON.stringify(m.map));
    if (m.range) copy.range = JSON.parse(JSON.stringify(m.range));
    if (m.bypass) copy.bypass = true;
    if (m.inputMap) copy.inputMap = structuredClone(m.inputMap);
    return copy;
  }

  // ---- copy / paste (clipboard.ts): the system clipboard is main.ts's; the editor turns a selection into a clip and back

  /** the clip last copied or pasted, and how many times it was pasted: each paste of it lands one PASTE_STEP further */
  private clipKey = '';
  private clipPastes = 0;

  /** the selection as a clip (Main and the Output are left out); null with nothing to copy */
  copySelection(): Clip | null {
    const set = this.dragSet();
    const clip = copyItems(this.patch, set.mods.map((m) => m.id), set.asms.map((a) => a.id), [...this.selectedComments]);
    if (clip) {
      this.clipKey = clipText(clip);
      this.clipPastes = 0;
    }
    return clip;
  }

  /** put a clip into the patch, offset from where it was copied, as one undo step; the pasted items become the selection */
  paste(clip: Clip): boolean {
    const key = clipText(clip);
    this.clipPastes = key === this.clipKey ? this.clipPastes + 1 : 1;
    this.clipKey = key;
    const off = PASTE_STEP * this.clipPastes;
    return this.change(() => {
      const got = pasteClip(this.patch, DEFS, clip, clip.x + off, clip.y + off);
      this.selected.clear();
      for (const id of got.modules) this.selected.add(id);
      this.selectedAsm.clear();
      for (const id of got.assemblies) this.selectedAsm.add(id);
      this.selectedComments.clear();
      for (const id of got.comments) this.selectedComments.add(id);
    });
  }

  // ---- comment boxes (#518, comments.ts): free text on the canvas, moved, selected, copied and undone like the cards

  /** the selected comments, as the patch has them */
  private selectedNotes(): CommentBox[] {
    return (this.patch.comments ?? []).filter((c) => this.selectedComments.has(c.id));
  }

  /** put a comment box's element where its comment is */
  private placeComment(c: CommentBox): void {
    const el = this.commentEls.get(c.id);
    if (el) Object.assign(el.style, { left: `${c.x}px`, top: `${c.y}px` });
  }

  /** add a comment (at a canvas point, else where the next card would go) and open it for typing: one undo step with
   *  its text; left empty it goes again without a step */
  addComment(at?: Pt): boolean {
    const p = at ?? this.slot(COMMENT_W);
    let id = -1;
    if (!this.change(() => { id = addComment(this.patch, p.x, p.y).id; })) return false;
    this.select([], [], [id]);
    const el = this.commentEls.get(id);
    if (!at) this.scrollToCard(el, { x: p.x, y: p.y, w: COMMENT_W, h: COMMENT_H });
    this.editComment(id, this.history.length);
    return true;
  }

  /** a comment box: its text (as text, never markup), a resize handle; a drag on it moves the selection, a double-click
   *  edits the text, a right-click opens its menu */
  private commentBox(c: CommentBox): HTMLElement {
    const el = document.createElement('div');
    el.className = 'comment-box' + (this.selectedComments.has(c.id) ? ' selected' : '');
    el.dataset.comment = String(c.id);
    Object.assign(el.style, { left: `${c.x}px`, top: `${c.y}px`, width: `${c.w}px`, height: `${c.h}px` });
    const text = document.createElement('div');
    text.className = 'comment-text';
    text.textContent = c.text;
    el.append(text);
    el.title = 'Comment: double-click to edit, drag to move, right-click for its menu';
    this.commentEls.set(c.id, el);
    el.addEventListener('dblclick', (e) => {
      if ((e.target as HTMLElement).closest('textarea, .resize-handle')) return;
      e.stopPropagation();
      this.editComment(c.id);
    });
    el.addEventListener('contextmenu', (e) => {
      if ((e.target as HTMLElement).closest('textarea')) return;
      e.preventDefault();
      e.stopPropagation();
      const w = this.world.getBoundingClientRect();
      this.commentMenu(c, { x: (e.clientX - w.left) / this.zoom, y: (e.clientY - w.top) / this.zoom });
    });
    let notes: CommentBox[] = [];
    let set: { mods: ModuleInst[]; asms: AssemblyInst[] } = { mods: [], asms: [] };
    this.dragOn(
      el,
      (e) => {
        if ((e.target as HTMLElement).closest('textarea, .resize-handle') || e.button !== 0) return false;
        if (e.shiftKey) {
          if (this.selectedComments.has(c.id)) this.selectedComments.delete(c.id);
          else this.selectedComments.add(c.id);
          this.showSelection();
          return false;
        }
        if (!this.selectedComments.has(c.id)) this.select([], [], [c.id]);
        set = this.dragSet();
        notes = this.selectedNotes();
        this.touch();
        return true;
      },
      (dx, dy) => {
        for (const m of set.mods) this.place(m, dx, dy);
        for (const a of set.asms) this.moveTree(a, dx, dy, false);
        moveComments(notes, dx, dy);
        for (const n of notes) this.placeComment(n);
        if (set.mods.length || set.asms.length) {
          this.layoutFrames();
          this.drawCables();
        }
      },
      () => {
        this.sizeCanvas();
        this.ev.onLayout(this.patch);
        if (set.mods.length || set.asms.length) this.dropped(set, true);
      },
    );
    let before = '';
    el.append(resizeHandle('Resize the comment', () => this.zoom, {
      start: () => { before = this.mark(); },
      size: () => ({ width: el.offsetWidth, height: el.offsetHeight }),
      resize: (width, height) => {
        sizeComment(c, width, height);
        Object.assign(el.style, { width: `${c.w}px`, height: `${c.h}px` });
        this.sizeCanvas();
      },
      end: () => {
        if (this.commit(before)) this.ev.onLayout(this.patch);
      },
    }));
    return el;
  }

  /** a comment's menu (right-click on it) */
  private commentMenu(c: CommentBox, at: MenuAt): void {
    this.popMenu([
      { text: 'Edit text', run: () => this.editComment(c.id) },
      { text: 'Duplicate', key: '⌘D', run: () => {
        this.select([], [], [c.id]);
        this.duplicateSelected();
      } },
      { text: 'Delete', key: 'Del', danger: true, rule: true, run: () => this.change(() => removeComments(this.patch, [c.id])) },
    ], at);
  }

  /**
   * Type a comment's text in place: Enter makes a new line, Cmd / Ctrl+Enter or a click elsewhere keeps it (one undo
   * step), Esc puts the text back. `fresh`: the comment was just added (the history's length then): left empty it goes
   * again and takes its step with it.
   */
  editComment(id: number, fresh?: number): void {
    const c = this.patch.comments?.find((x) => x.id === id);
    const el = this.commentEls.get(id);
    if (!c || !el || el.querySelector('textarea')) return;
    const text = el.querySelector<HTMLElement>('.comment-text');
    const area = document.createElement('textarea');
    area.className = 'comment-edit';
    area.value = c.text;
    area.maxLength = COMMENT_MAX;
    area.setAttribute('aria-label', 'Comment text');
    text?.replaceWith(area);
    el.classList.add('editing');
    let done = false;
    // a press anywhere else keeps the text (the canvas's own presses take no focus, so the text field would not blur)
    const away = (e: Event): void => { if (!el.contains(e.target as Node)) finish(true); };
    const finish = (keep: boolean): void => {
      if (done) return;
      done = true;
      window.removeEventListener('pointerdown', away, true);
      const value = keep ? area.value : c.text;
      if (!value.trim()) {
        const steps = this.history.length;
        this.change(() => removeComments(this.patch, [id]));
        // a comment added and left empty leaves no step behind (its add, then its removal)
        if (fresh !== undefined && steps === fresh && this.history.length === fresh + 1) this.history.splice(fresh - 1, 2);
        return;
      }
      if (!this.change(() => setCommentText(this.patch, id, value))) this.rebuild();
    };
    area.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); finish(true); }
    });
    area.addEventListener('blur', () => finish(true));
    window.addEventListener('pointerdown', away, true);
    area.addEventListener('pointerdown', (e) => e.stopPropagation());
    area.focus();
    area.select();
  }

  // ---- click-to-connect: a click on a jack arms it, a click on a jack of the other direction connects; Esc cancels

  private armed: HTMLElement | null = null;
  /** the ghost cable from the armed jack to the pointer (stops following when the arm ends) */
  private armGhost: (() => void) | null = null;

  cancelArm(): void {
    this.armed?.classList.remove('armed');
    this.armed = null;
    this.armGhost?.();
    this.armGhost = null;
    this.setPatching(false);
    this.drag?.cancel();
  }

  // ---- listening to one signal (#939, listen.ts): browser only, nothing goes to the FM-1

  /** the outputs heard instead of the Output (one, or a merged jack's, summed) and their name; null: the Output */
  private listening: { srcs: Endpoint[]; label: string } | null = null;

  /** what is listened to, by name; null: the Output */
  get listenLabel(): string | null {
    return this.listening?.label ?? null;
  }

  /**
   * Listen to an output on its own (a merged jack: `also` its other outputs); the same again goes back to the Output.
   * Only audio is heard on its own: for a control, gate or pitch output the status line says so. Whether it listens now.
   */
  toggleListen(from: Endpoint, also: Endpoint[] = []): boolean {
    const srcs = [from, ...also];
    const now = this.listening?.srcs;
    if (now && now.length === srcs.length && now.every((s, i) => sameEnd(s, srcs[i]))) return (this.stopListening(), false);
    const m = this.patch.modules.find((x) => x.id === from.module);
    const kind = m && DEFS[m.type].outputs.find((q) => q.name === from.port)?.kind;
    if (!m || !listenable(kind)) {
      this.ev.onError(`${this.endName(from)} is a ${kind ?? 'control'} signal: only audio can be heard on its own. Cable it into a Scope to see it.`);
      return false;
    }
    // inside a collapsed assembly: named after the card it shows on too ("Monolith D › Selector out")
    let card: AssemblyInst | undefined;
    for (let a = assemblyOf(this.patch, m.id); a; a = parentOf(this.patch, a.id)) if (!a.open) card = a;
    const label = `${card ? `${card.label ?? 'assembly'} › ` : ''}${this.nameOf(m)} ${longName(m.type, from.port)}${also.length ? ` + ${also.length}` : ''}`;
    this.listening = { srcs, label };
    this.ev.onListen?.(srcs.map((s) => ({ id: s.module, port: s.port })), label);
    this.markListen();
    return true;
  }

  /** listen to the one selected card's first audio output (Commands); whether it listens now */
  listenSelected(): boolean {
    const m = this.selected.size === 1 ? this.patch.modules.find((x) => this.selected.has(x.id)) : undefined;
    const p = m && DEFS[m.type].outputs.find((q) => listenable(q.kind));
    return !!m && !!p && this.toggleListen({ module: m.id, port: p.name });
  }

  /** back to the Output; whether it was listening to something */
  stopListening(): boolean {
    if (!this.listening) return false;
    this.listening = null;
    this.ev.onListen?.(null, '');
    this.markListen();
    return true;
  }

  /** the jacks and cables listened to: ringed */
  private markListen(): void {
    const on = (e: Endpoint): boolean => !!this.listening?.srcs.some((s) => sameEnd(s, e));
    for (const dot of this.ports.values()) dot.classList.toggle('listening', dot.dataset.dir === 'out' && on({ module: Number(dot.dataset.mod), port: dot.dataset.port! }));
    for (const { path, cable } of this.cablePaths) if (cable) path.classList.toggle('listening', on(cable.from));
  }

  /** the canvas is patching (a cable being dragged or a jack armed); the page knows too, so the sidebar's jack thumbs show it */
  private setPatching(on: boolean): void {
    this.canvas.classList.toggle('patching', on);
    document.documentElement.classList.toggle('patching-any', on);
  }

  /** click-to-connect onto a sidebar slider's thumb: with an output armed, patch it there. Whether it did */
  connectArmedToSide(key: SideKey): boolean {
    const armed = this.armed;
    if (!armed || armed.dataset.dir !== 'out' || !armed.dataset.mod) return false;
    this.cancelArm();
    this.setSideSource(key, { module: Number(armed.dataset.mod), port: armed.dataset.port! });
    return true;
  }

  // ---- candidates (#943, #1048, owner 2026-11-24; snapshots in the code): versions of the open patch, all alike. The one
  // heard is the current patch and takes every edit at once. A switch changes values in place when only values differ
  // (ab.ts flipPlan) and is not an undo step: each candidate has its own steps, which come back with it

  snaps = new Snapshots();
  /** the current candidate's original, parsed for the sliders' as-made ticks (null: not parsed yet) */
  private madeNow: Patch | null = null;
  /** body() of stored patch texts (snapshots.ts), so the rows' "tweaked" costs a lookup */
  private bodies = new Map<string, string>();

  private bodyOf(text: string): string {
    let b = this.bodies.get(text);
    if (b === undefined) {
      if (this.bodies.size > 4 * CANDIDATE_LIMIT) this.bodies.clear();
      this.bodies.set(text, (b = tweakBody(JSON.parse(text) as Patch)));
    }
    return b;
  }

  /** the version candidate `s` stands for: for the current one, the patch heard */
  snapshotVersion(s: Snapshot): Patch {
    return s.letter === this.snaps.current ? this.patch : JSON.parse(s.patch) as Patch;
  }

  /** candidate `s` sounds or is wired differently from how it was made (the layout and the name are not tweaks) */
  tweaked(s: Snapshot): boolean {
    return (s.letter === this.snaps.current ? tweakBody(this.patch) : this.bodyOf(s.patch)) !== this.bodyOf(s.original);
  }

  /** the current candidate's stored patch brought up to the patch heard */
  private syncShown(): void {
    this.snaps.shown.patch = JSON.stringify(this.patch);
  }

  /** the open patch's candidates as candidate-store.ts keeps them, the current one as heard */
  exportSet(): CandidateSet {
    this.syncShown();
    return this.snaps.toSet();
  }

  /** the candidates came back after a reload (candidate-store.ts): `set`, whose current candidate is the patch on screen
   *  (the remembered patch, newer than the set's copy, stays). Undo stays as it is */
  takeSet(set: CandidateSet): void {
    this.snaps = Snapshots.of(set);
    this.syncShown();
    this.madeNow = null;
    this.rebuild();   // (the sliders' as-made ticks)
    this.ev.onSnapshots?.();
  }

  /** the value parameter `name` of module `id` (of type `type`) had when the current candidate was made: the slider's grey
   *  tick (D-1425); undefined when the module was not there then */
  private madeValue(id: number, type: string, name: string): number | undefined {
    this.madeNow ??= JSON.parse(this.snaps.shown.original) as Patch;
    const m = this.madeNow.modules.find((x) => x.id === id);
    const v = m?.type === type ? m.params[name] : undefined;
    return typeof v === 'number' ? v : undefined;
  }

  /** this candidate's undo steps aside, `letter`'s back (none for one never edited this session) */
  private swapStacks(letter: string): void {
    this.stacks.set(this.snaps.current, { history: this.history, future: this.future });
    const back = this.stacks.get(letter);
    this.stacks.delete(letter);
    this.history = back?.history ?? [];
    this.future = back?.future ?? [];
  }

  /**
   * Make candidate `letter` the current patch (D-970): what is on screen, what is saved and what Live sends. The one left
   * keeps every edit made to it; nothing is made, and no undo step is taken. False when there is nothing to do.
   */
  showSnapshot(letter: string): boolean {
    const to = this.snaps.get(letter);
    if (!to || letter === this.snaps.current) return false;
    // an open gesture or a REC pass is a step of the candidate left
    this.endGesture();
    this.endPass();
    this.syncShown();
    this.swapStacks(letter);
    this.snaps.current = letter;
    this.madeNow = null;
    this.swapTo(JSON.parse(to.patch) as Patch, true);
    this.ev.onSnapshots?.();
    return true;
  }

  /** the switch: the next candidate in the list's order, round again (`step` -1: the one before). False with only one */
  cycleSnapshots(step: 1 | -1 = 1): boolean {
    const to = this.snaps.next(step);
    return to !== undefined && this.showSnapshot(to);
  }

  /** Duplicate (Shift+Alt+B): a copy of the current candidate right under it, made now, becomes the current one. The same
   *  sound, so nothing is silenced or sent. Null at the limit (CANDIDATE_LIMIT) */
  duplicate(): Snapshot | null {
    if (!this.snaps.room()) return this.ev.onError(fullText('Duplicate')), null;
    this.endGesture();
    this.endPass();
    this.syncShown();
    const s = this.snaps.take(this.patch, `copy:${this.snaps.current}`, this.snaps.list.indexOf(this.snaps.shown) + 1);
    if (this.snaps.shown.grown) s.grown = this.snaps.shown.grown;
    this.swapStacks(s.letter);
    this.snaps.current = s.letter;
    this.madeNow = null;
    this.rebuild();   // (no slider has moved since it was made)
    this.ev.onSnapshots?.();
    return s;
  }

  /** delete candidate `letter` into Recently deleted. Deleting the current one switches to the next (the one before when
   *  it was last). Null for the last one (one is always the current patch) or none of that letter */
  deleteSnapshot(letter: string): Deleted | null {
    const s = this.snaps.get(letter);
    if (!s || this.snaps.list.length < 2) return null;
    if (letter === this.snaps.current) {
      const i = this.snaps.list.indexOf(s);
      this.showSnapshot((this.snaps.list[i + 1] ?? this.snaps.list[i - 1]).letter);
    }
    this.stacks.delete(letter);
    const d = this.snaps.remove(letter)!;
    this.ev.onSnapshots?.();
    return d;
  }

  /** put Recently deleted's `i`th (0: the newest) back at its place, not heard; null when there is none or no room */
  putBack(i = 0): Snapshot | null {
    const s = this.snaps.putBack(i) ?? null;
    if (s) this.ev.onSnapshots?.();
    return s;
  }

  renameSnapshot(letter: string, name: string): void {
    const s = this.snaps.get(letter);
    if (!s) return;
    if (name) s.name = name;
    else delete s.name;
    this.ev.onSnapshots?.();
  }

  /** drag a candidate to place `to` of the list (#1040): the switch follows the list's order, letters stay. False when
   *  nothing moves */
  moveSnapshot(letter: string, to: number): boolean {
    const list = this.snaps.list;
    const s = this.snaps.get(letter);
    const from = s ? list.indexOf(s) : -1;
    to = Math.max(0, Math.min(list.length - 1, to));
    if (!s || from === to) return false;
    this.snaps.move(letter, to);
    this.ev.onSnapshots?.();
    return true;
  }

  /** revert (owner 2026-11-24, Q1): the current candidate back to how it was made, its hidden original, with the layout
   *  and the name kept; one undo step of it. False when it is as made */
  revert(): boolean {
    const s = this.snaps.shown;
    if (!this.tweaked(s)) return false;
    const was = JSON.parse(s.original) as Patch;
    was.name = this.patch.name;
    this.applyLive(was);
    return true;
  }

  /** Save preset (owner 2026-11-30, D-1232) on engines `ids` of the patch heard: each one edited (it holds no preset's
   *  values, heldPreset) is saved over the preset it remembers (a factory one: a user preset of its name takes its place,
   *  D-1229), one step; an edited one that remembers none opens Save as… instead. A Mutate, Generate or Randomize result
   *  (Snapshot.grown) always asks for each edited engine's name instead, the preset's name filled in (owner 2026-12-02,
   *  N5), so saving several never overwrites one with another. False when none was edited ("Saved") */
  savePresets(ids: readonly number[]): boolean {
    const edited = ids.map((id) => assemblyById(this.patch, id)).filter((a): a is AssemblyInst => !!a && !heldPreset(this.patch, a));
    if (!edited.length) return false;
    if (this.snaps.shown.grown) {
      const ask = (i: number): void => { if (edited[i]) this.storePresetDialog(edited[i], { grown: true, then: () => ask(i + 1) }); };
      ask(0);
      return true;
    }
    const over = edited.filter((a) => a.preset);
    if (over.length) this.storePresets(over.map((a) => ({ a, name: rememberedPreset(this.patch, a)?.name ?? a.preset! })));
    const unnamed = edited.find((a) => !a.preset);
    if (unnamed) this.storePresetDialog(unnamed);
    return true;
  }

  /** Save as… on engine `asmId` of the patch heard: the Save dialog (a new name, or one in use to replace that preset) */
  savePresetAs(asmId: number): void {
    const a = assemblyById(this.patch, asmId);
    if (a) this.storePresetDialog(a, { grown: !!this.snaps.shown.grown });
  }

  /** Add to palette's edited sound (D-1233): each of engines `ids` edited since its preset is saved as preset `name`,
   *  one step, over a preset of that name. What it saved and from when, for main.ts to send on (no onPresetsSaved); null
   *  when none was edited or the store failed */
  savePresetsNamed(ids: readonly number[], name: string): { saved: SavedPreset[]; since: number } | null {
    const edited = ids.map((id) => assemblyById(this.patch, id)).filter((a): a is AssemblyInst => !!a && !heldPreset(this.patch, a));
    return edited.length ? this.storePresets(edited.map((a) => ({ a, name })), false) : null;
  }

  /** the sidebar's Save (owner 2026-12-02, Q10, D-1660): engines `list` (ids) saved as one step, each over the preset it
   *  had loaded (`name`; a factory one: a user preset of its name takes its place, D-1229), or as a new preset of the name
   *  the user gave. What it saved and from when, for main.ts to send on and to undo; null when the store failed */
  savePresetsOver(list: readonly { id: number; name: string }[]): { saved: SavedPreset[]; since: number } | null {
    const found = list.flatMap(({ id, name }) => { const a = assemblyById(this.patch, id); return a ? [{ a, name }] : []; });
    return found.length ? this.storePresets(found, false) : null;
  }

  /** Save as new instrument on card `asmId` (owner 2026-12-02, Q21, D-1664): its name asked, with "Copy presets too?"
   *  ticked, then forkInstrument */
  private async forkAs(asmId: number, at: MenuAt): Promise<void> {
    const a = assemblyById(this.patch, asmId);
    if (!a) return;
    const r = await askNameAndCheck({ title: 'Save as new instrument', initial: a.label || a.name, anchor: at.from ?? null, at, ok: 'Save', check: { label: 'Copy presets too?', checked: true } });
    if (r) this.fork(asmId, r.name, r.checked);
  }

  /** card `asmId` becomes new instrument `name` (forkInstrument: a new identity, version 1, its presets copied onto it
   *  when `copy`), one undo step, its card labelled `name`; main.ts says so and offers Undo (onForked). False when the
   *  card is gone */
  fork(asmId: number, name: string, copy: boolean): boolean {
    const a = assemblyById(this.patch, asmId);
    if (!a) return false;
    const was = { instrument: a.instrument, label: a.label };
    const made: { copied: readonly Preset[]; undo(): void }[] = [];
    this.change(() => {
      made.push(forkInstrument(this.patch, a, name, { copyPresets: copy }));
      a.label = name;
    });
    const fork = made.at(0);
    if (!fork) return false;
    this.chipsSoon();
    this.ev.onForked?.(name, fork.copied.length, () => {
      fork.undo();
      const now = assemblyById(this.patch, asmId);
      if (!now) return;
      this.change(() => {
        if (was.instrument) now.instrument = was.instrument;
        else delete now.instrument;
        now.label = was.label;
      });
    });
    return true;
  }

  /** store each assembly's values as its preset `name`, one undo step (a store that fails takes back the presets this one
   *  wrote), then (`tell`) tell main.ts (onPresetsSaved: the FM-1, the status line and its Undo). What it saved, or null */
  private storePresets(list: readonly { a: AssemblyInst; name: string }[], tell = true): { saved: SavedPreset[]; since: number } | null {
    const since = Date.now();
    const saved: SavedPreset[] = [];
    let threw = false;
    this.change(() => {
      try {
        for (const { a, name } of list) {
          const loaded = rememberedPreset(this.patch, a)?.name ?? a.preset;
          saved.push({ ...storePresetOf(this.patch, a, name), ...(loaded ? { loaded } : {}) });
        }
      } catch (e) {
        threw = true;
        for (const s of [...saved].reverse()) replaceUserPresets([s.put, ...s.replaced], s.replaced);
        throw e;
      }
    });
    if (threw || !saved.length) return null;
    // (named now: the candidate is the user's sound, no longer a result to tell apart, N5)
    delete this.snaps.shown.grown;
    this.chipsSoon();
    if (tell) this.ev.onPresetsSaved?.(saved, since);
    return { saved, since };
  }

  /**
   * Open `p` as the candidates' rules say (owner 2026-11-24, D-972, D-1321). A candidate of the open patch that holds it
   * becomes current. Else a stored set that holds it comes back with that candidate current (`find`: candidate-store.ts,
   * the sets other than the open one). Else `p` joins the open patch's candidates when it has their name, or else a
   * stored set of its name, as a new candidate heard; else a fresh set of `p` alone. Nothing is thrown away: another set
   * puts the open one away (setPatch). An open that stays in the open set still loads as every open does (on its home
   * device, to the FM-1 whole: D-217, #496), the candidate already heard too; `follow` (a palette switch, D-1321: the FM-1
   * already plays it) switches as the candidates' switch does instead. How it went, and the letter heard.
   */
  openPatch(p: Patch, find: (p: Patch, except: string) => { set: CandidateSet; letter: string | null } | null, follow = false): { how: OpenHow; letter: string } {
    this.endGesture();
    this.endPass();
    this.syncShown();
    const own = this.snaps.list.find((s) => sameVersion(this.snapshotVersion(s), p));
    if (own) return this.openOwn(own.letter, follow), { how: 'switched', letter: own.letter };
    const hit = find(p, this.snaps.id);
    if (hit?.letter) {
      this.setPatch(JSON.parse(hit.set.list.find((s) => s.letter === hit.letter)!.patch) as Patch, { ...hit.set, current: hit.letter });
      return { how: 'reopened', letter: hit.letter };
    }
    if (sameSetName(this.snaps.name, p.name)) {
      const s = this.snaps.take(p, 'opened');
      this.openOwn(s.letter, follow);
      return { how: 'added', letter: s.letter };
    }
    if (hit) {
      const set = Snapshots.of(hit.set);
      const s = set.take(p, 'opened');
      set.current = s.letter;
      this.setPatch(p, set.toSet());
      return { how: 'added', letter: s.letter };
    }
    this.setPatch(p);
    return { how: 'fresh', letter: this.snaps.current };
  }

  /** candidate `letter` of the open set heard, as an open: `follow` a switch (showSnapshot); else it loads as an opened
   *  patch does (load), the set and each candidate's undo steps kept */
  private openOwn(letter: string, follow: boolean): void {
    if (follow) {
      this.showSnapshot(letter);
      return;
    }
    this.leaveLoad();
    if (letter !== this.snaps.current) {
      this.swapStacks(letter);
      this.snaps.current = letter;
      this.madeNow = null;
      this.patch = JSON.parse(this.snaps.shown.patch) as Patch;
      if (this.dock) ensureMain(this.patch, DEFS);
      this.report(fixAssemblies(this.patch, DEFS));
    }
    this.load();
  }

  /**
   * Make `n` candidates (as many as there is room for) at the amount chosen for Mutate, on the selected cards or, with
   * none selected, on the cards the canvas shows (cardScope); locks hold (D-976). From `picks` (letters in pick order):
   * two or more are bred (breedPatch), one is varied; none: the current candidate is varied (D-987). They go to the end
   * and the first is heard. Empty when nothing can move or there is no room.
   */
  makeCandidates(n: number, picks: readonly string[] = []): Snapshot[] {
    n = Math.min(n, this.snaps.room());
    if (n <= 0) return this.ev.onError(fullText('Generate')), [];
    const round = this.candidateRound(picks);
    const made: Snapshot[] = [];
    // (a Mutate moves few rows, and a row chosen at the end of its range may stay: one that moved nothing is made again)
    for (let tries = 0; made.length < n && tries < n * MUTATE_TRIES; tries++) {
      const patch = round.next();
      if (patch) made.push(Object.assign(this.snaps.take(patch, round.from), { grown: 'mutate' as const }));
    }
    if (!made.length) return this.ev.onError(`Generate: nothing to move there (${NOTHING_TO_MOVE})`), [];
    this.endCandidates(made);
    return made;
  }

  /** a round of Generate, as makeCandidates makes them: `next` makes one more (null: it moved nothing), `from` names its
   *  parents, at the category chosen for Mutate with the (first) parent as the anchor */
  candidateRound(picks: readonly string[] = []): { from: string; parent: Patch; next: () => Patch | null } {
    this.endGesture();
    this.endPass();
    const chosen = picks.flatMap((l) => this.snaps.get(l) ?? []);
    const parents = chosen.map((s) => structuredClone(this.snapshotVersion(s)));
    const parent = parents[0] ?? structuredClone(this.patch);
    const scope: MutateScope = this.selected.size || this.selectedAsm.size ? { modules: [...this.selected], assemblies: [...this.selectedAsm] } : cardScope(parent);
    const breed = parents.length >= 2;
    const opts: MutateOptions = { ...this.mutateOptions(parent), anchor: parent };
    return {
      from: chosen.length ? chosen.map((s) => s.letter).join('+') : this.snaps.current,
      parent,
      next: () => {
        const { patch, moved } = breed ? breedPatch(parent, parents, scope, this.mutateAmount, DEFS, Math.random, opts) : mutatePatch(parent, scope, 'mutate', this.mutateAmount, DEFS, Math.random, opts);
        return moved ? patch : null;
      },
    };
  }

  /** a candidate of a round into the list (endCandidates ends the round); `aim`: its category and whether it passed */
  takeCandidate(patch: Patch, from: string, aim?: Snapshot['aim']): Snapshot {
    const s = this.snaps.take(patch, from);
    s.grown = 'mutate';
    if (aim) s.aim = aim;
    this.ev.onSnapshots?.();
    return s;
  }

  /** end a round: its first candidate still in the list is heard */
  endCandidates(made: readonly Snapshot[]): void {
    const first = made.find((s) => this.snaps.list.includes(s));
    if (first) this.showSnapshot(first.letter);
  }

  /**
   * Put `target` on screen as an edit of the current candidate, keeping the canvas layout (ab.ts flipPlan, #103): when
   * only values differ they go out as onParam / onAtt / onBypass / onRange / onTrack (no reload: the voices keep
   * sounding), else a full load through onStructure. One undo step.
   */
  private applyLive(target: Patch): void {
    this.endGesture();
    this.endPass();
    const before = this.mark();
    this.swapTo(target);
    this.commit(before);
  }

  /** put `target` on screen with the canvas layout kept (ab.ts flipPlan): live messages when only values differ, else a
   *  full load; `silence` (a switch, D-970): both engines silenced first (onSilence); no undo step */
  private swapTo(target: Patch, silence = false): void {
    if (silence) this.ev.onSilence?.(this.patch);
    const plan = flipPlan(this.patch, target);
    this.patch = plan.patch;
    if (plan.reload) {
      this.selected.clear();
      this.selectedAsm.clear();
      this.rebuild();
      this.ev.onStructure(this.patch);
      return;
    }
    for (const m of plan.live) {
      if (m.t === 'param') this.ev.onParam(m.id, m.name, m.value);
      else if (m.t === 'att') this.ev.onAtt(m.id, m.index, m.value);
      else if (m.t === 'bypass') this.ev.onBypass(m.id, m.on);
      else if (m.t === 'range') this.ev.onRange(m.id, m.index, m.name, m.range);
      else this.ev.onTrack?.(m.id, m.notes, 0);
    }
    this.rebuild();
    this.ev.onLayout(this.patch);
  }

  // ---- Mutate and Randomize (#944, mutate.ts): new values for the chosen cards' parameters, one undo step, sent live

  /** Mutate's largest move, a share of each parameter's range (the host keeps it per browser) */
  mutateAmount = MUTATE_DEFAULT;

  /** "Mutate pitch": pitch rows move too, by musical steps only (the host keeps it per browser, D-975) */
  mutatePitch = false;

  /** the sound category Mutate, Randomize and Generate aim at (#1033; the host keeps it per browser); 'any': none */
  mutateCategory: Category = 'any';

  /** the options Mutate, Randomize and Generate use on `p`: "Mutate pitch", the category, and the values each
   *  assembly card's factory presets give its rows (a moving row may take one instead of noise) */
  private mutateOptions(p: Patch): MutateOptions {
    const pools = new Map<string, number[]>();
    for (const a of assembliesOf(p)) {
      const presets = presetsOf(p, a).filter((x) => x.factory);
      if (!presets.length) continue;
      rowOrder(p, a).forEach((r, i) => {
        const values = presets.map((x) => x.values[i]).filter((v) => v !== undefined && Number.isFinite(v));
        if (values.length) pools.set(`${r.module}:${r.param}`, values);
      });
    }
    return { pitch: this.mutatePitch, pools, category: this.mutateCategory };
  }

  /** the candidate and the patch (Editor.snap) right after the last Mutate or Randomize: while they still match, the next
   *  one belongs to the same run (its category's anchor stays) */
  private mutateRun: string | null = null;
  /** the patch before the run of Mutates on screen: a category's cutoff range is measured from it (MutateOptions.anchor) */
  private mutateAnchor: Patch | null = null;

  /** mutate or randomize `scope` (default: the selected cards) as one undo step of the candidate heard, sent live (the
   *  structure stays, so the voices keep sounding and the selection stays, to go again); the number of parameters moved.
   *  It edits the candidate in place: undo and revert bring it back (owner 2026-11-24, D4) */
  mutate(mode: MutateMode, scope: MutateScope = { modules: [...this.selected], assemblies: [...this.selectedAsm] }): number {
    const verb = mode === 'mutate' ? 'Mutate' : 'Randomize';
    if (!scope.modules.length && !scope.assemblies.length) return this.ev.onError(`${verb}: select the cards first`), 0;
    const run = (): string => `${this.snaps.current}|${this.snap()}`;
    const sameRun = this.mutateRun === run();
    if (!sameRun || !this.mutateAnchor) this.mutateAnchor = structuredClone(this.patch);
    const opts: MutateOptions = { ...this.mutateOptions(this.patch), anchor: this.mutateAnchor };
    let { patch, moved, roles } = mutatePatch(this.patch, scope, mode, this.mutateAmount, DEFS, Math.random, opts);
    for (let tries = 1; !moved && tries < MUTATE_TRIES; tries++) ({ patch, moved, roles } = mutatePatch(this.patch, scope, mode, this.mutateAmount, DEFS, Math.random, opts));
    if (!moved) return this.ev.onError(`${verb}: nothing to move there (${NOTHING_TO_MOVE})`), 0;
    this.applyLive(patch);
    this.snaps.shown.grown = mode;
    this.mutateRun = run();
    const amount = mode === 'mutate' ? ` by up to ±${Math.round(this.mutateAmount * 100)} %` : '';
    const aim = this.mutateCategory === 'any' ? '' : `, aimed at ${this.mutateCategory}: ${roles ? `${roles} envelope, cutoff or glide row${roles === 1 ? '' : 's'} in its ranges` : 'no envelope, cutoff or glide row on these cards'}`;
    this.ev.onError(`${mode === 'mutate' ? 'Mutated' : 'Randomized'} ${moved} parameter${moved === 1 ? '' : 's'}${amount}${aim}. Ctrl/Cmd+Z puts them back`);
    return moved;
  }

  /** lock every envelope row for Mutate and Randomize (#1033): every parameter of each envelope module on the selected
   *  cards (a module card, or the rows of an assembly card that set one), or of every envelope in the patch with none
   *  selected; one undo step, no engine reload. How many rows it locked. */
  lockEnvelopes(): number {
    const some = this.selected.size > 0 || this.selectedAsm.size > 0;
    const byId = new Map(this.patch.modules.map((m) => [m.id, m]));
    const targets: { m: ModuleInst; param: string }[] = [];
    for (const m of this.patch.modules) if (ENVELOPES[m.type] && (!some || this.selected.has(m.id))) for (const pd of DEFS[m.type].params) targets.push({ m, param: pd.name });
    for (const a of assembliesOf(this.patch)) {
      if (!this.selectedAsm.has(a.id)) continue;
      for (const r of a.params) for (const t of [r, ...(r.also ?? [])]) {
        const m = byId.get(t.module);
        if (m && ENVELOPES[m.type]) targets.push({ m, param: t.param });
      }
    }
    if (!targets.length) return this.ev.onError(some ? 'Lock envelopes: no envelope on the selected cards' : 'Lock envelopes: the patch has no envelope'), 0;
    const before = this.mark();
    let n = 0;
    for (const t of targets) if (setParamLock(t.m, t.param, true)) n++;
    if (this.commit(before)) (this.rebuild(), this.ev.onLayout(this.patch));
    const envs = new Set(targets.map((t) => t.m.id)).size;
    this.ev.onError(n ? `Locked ${n} row${n === 1 ? '' : 's'} of ${envs} envelope${envs === 1 ? '' : 's'}${some ? ' on the selected cards' : ''}: Mutate, Randomize and Generate leave them alone. Ctrl/Cmd+Z unlocks` : `Lock envelopes: every row of ${envs === 1 ? 'that envelope' : `those ${envs} envelopes`} is locked already`);
    return n;
  }

  /** lock or unlock whole cards (modules and assemblies; default: the selected ones) for Mutate and Randomize: one undo
   *  step, no engine reload */
  lockCards(on: boolean, cards: (ModuleInst | AssemblyInst)[] = [...this.patch.modules.filter((m) => this.selected.has(m.id)), ...assembliesOf(this.patch).filter((a) => this.selectedAsm.has(a.id))]): void {
    if (!cards.length) return this.ev.onError(`select the cards to ${on ? 'lock' : 'unlock'} first`);
    const before = this.mark();
    for (const card of cards) {
      if (on) card.mutateLockAll = true;
      else delete card.mutateLockAll;
    }
    if (this.commit(before)) (this.rebuild(), this.ev.onLayout(this.patch));
  }

  /** lock or unlock one parameter (its ⋮ menu): an undo step, no engine reload */
  lockParam(m: ModuleInst, param: string, on: boolean): void {
    const before = this.mark();
    setParamLock(m, param, on);
    if (this.commit(before)) (this.rebuild(), this.ev.onLayout(this.patch));
  }

  /** the card menu's Mutate, Randomize and Lock items */
  private mutateItems(scope: MutateScope, card: ModuleInst | AssemblyInst): MenuItem[] {
    return [
      { text: `Mutate ±${Math.round(this.mutateAmount * 100)} %`, key: '⌥M', rule: true, run: () => void this.mutate('mutate', scope) },
      { text: 'Randomize', run: () => void this.mutate('randomize', scope) },
      { text: card.mutateLockAll ? 'Unlock card for Mutate' : 'Lock card for Mutate', run: () => this.lockCards(!card.mutateLockAll, [card]) },
    ];
  }

  /**
   * A port row. On a member card of an expanded assembly it gets the expose toggle; on an assembly card (`label`) the dot
   * still belongs to the inner module, so cables and drags work the same, and the label renames on click.
   */
  private port(m: ModuleInst, p: PortDef, dir: 'out' | 'in', o: { open?: AssemblyInst; label?: string; rename?: () => void; also?: Target[]; short?: boolean } = {}): HTMLElement {
    const row = document.createElement('div');
    row.className = `port ${dir}`;
    const dot = this.jack(m, p, dir);
    const long = longName(m.type, p.name);
    const tip = o.label ? `${o.label}: ${DEFS[m.type].label} ${long} (${p.kind})` : `${long} (${p.kind})`;
    dot.title = tip;
    // an output says its signal's range (ranges.ts), worked out when the pointer comes: it follows the parameters
    if (dir === 'out') dot.addEventListener('pointerenter', () => { dot.title = withRange(tip, m, p.name); });
    const label = document.createElement('span');
    // a card's edge has little room: a long name gives way to the short one, and a name that still does not fit ends in "…"
    // (style.css); the label's tooltip has the whole name (D-556)
    label.textContent = o.label ?? (o.short && long.length > 6 ? p.name : long);
    label.title = o.label ?? long;
    if (o.rename) {
      label.classList.add('rename');
      label.title += ': click to rename';
      label.onclick = o.rename;
    }
    const parts: HTMLElement[] = dir === 'in' ? [dot, label] : [label, dot];
    if (o.open) {
      const a = o.open;
      const on = isExposed(a, dir, m.id, p.name);
      const ref = findRef(a, dir, m.id, p.name);
      row.classList.toggle('shown', on);
      this.promoteClick(row, a, () => (on ? hidePort(this.patch, a, dir, m.id, p.name) : exposePort(a, dir, m.id, p.name, o.also, this.patch)));
      // pick mode: the check box between the label and the jack
      if (this.picking(a)) parts.splice(1, 0, this.pickBox(on));
      if (dir === 'in') parts.push(...this.mergeTools(a, m, p, ref, this.picking(a)));
    }
    if (o.also?.length) dot.dataset.also = JSON.stringify(o.also);
    if (o.also?.length && !o.open) {
      const n = document.createElement('span');
      n.className = 'merged';
      n.textContent = `×${o.also.length + 1}`;
      n.title = `one jack for ${o.also.length + 1} ${dir === 'in' ? 'inputs' : 'summed outputs'}: ${[{ module: m.id, port: p.name }, ...o.also].map((t) => `${DEFS[this.patch.modules.find((x) => x.id === t.module)!.type].label} ${t.port}`).join(', ')}`;
      parts.splice(dir === 'in' ? 2 : 1, 0, n);
    }
    row.append(...parts);
    return row;
  }

  /** briefly highlight the drawn cables of these model cables (the two sources holding a module's pins) */
  private flash(cables: Cable[]): void {
    const hit = (c?: Cable): boolean => !!c && cables.some((x) => sameEnd(x.from, c.from) && sameEnd(x.to, c.to));
    // after the redraw that follows the failed change
    setTimeout(() => {
      const paths = this.cablePaths.filter((e) => hit(e.cable)).map((e) => e.path);
      for (const path of paths) path.classList.add('flash');
      setTimeout(() => paths.forEach((path) => path.classList.remove('flash')), 1600);
    }, 60);
  }

  /** a pin with a cable that routes to no parameter (from an old patch): it gets a jack so the cable can be seen and removed */
  private unrouted(m: ModuleInst, pin: string): boolean {
    return isPin(pin) && !!m.map && !m.map[pin].length && this.patch.cables.some((c) => c.to.module === m.id && c.to.port === pin);
  }

  private unroutedPort(m: ModuleInst, p: PortDef): HTMLElement {
    const row = this.port(m, p, 'in', { label: 'unrouted' });
    row.classList.add('unrouted');
    row.title = 'This cable reaches no parameter (an old patch routed it nowhere). Click the cable to remove it, or patch to a thumb instead.';
    return row;
  }

  /** a port's jack: cables are drawn to it and dragged from it */
  private jack(m: ModuleInst, p: PortDef, dir: 'out' | 'in'): HTMLElement {
    const dot = document.createElement('span');
    dot.className = `dot ${p.kind}`;
    dot.dataset.mod = String(m.id);
    dot.dataset.port = p.name;
    dot.dataset.dir = dir;
    // a stereo module's jacks carry both sides (#1141), as a Stereo utility's `in` and `out` do (#1324): double rings
    if (runsStereo(this.patch, m) || stereoJack(m.type, p.name)) dot.classList.add('stereo');
    dot.title = `${longName(m.type, p.name)} (${p.kind})`;
    dot.addEventListener('pointerdown', (e) => this.beginDrag(e, dot));
    this.ports.set(this.key(m.id, p.name, dir), dot);
    return dot;
  }

  /** a patch button of the FM-1 in the dock (board E): its label and kind mark, the FM-1 name under them, a light (dark
   * unassigned, dim assigned or cabled, lit engaged); held while pressed or switched; right-click or ⋯: the button editor */
  private dockButton(m: ModuleInst, b: string, i: number): HTMLElement {
    if (b === 'arp' && arpFree(this.patch)) return this.freeArpButton();
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'panel-btn';
    btn.dataset.button = b;
    const panel = m.panel;
    const glo = b === 'glo';
    const fixed = FIXED_BUTTONS.has(b);
    const kind = fixed ? 'gate' : kindOf(panel, b);
    const name = buttonLabel(b);
    const top = document.createElement('span');
    top.className = 'pb-face';
    if (fixed) top.append(kindMark('main'));
    else if (kind !== 'nothing') top.append(kindMark(kind));
    const label = document.createElement('span');
    label.className = 'pb-label';
    label.textContent = glo ? 'MENU' : fixed ? name : kind === 'nothing' ? name : panel?.labels?.[b] || name;
    top.append(label);
    const under = document.createElement('span');
    under.className = 'pb-hw';
    under.textContent = kind === 'nothing' ? 'unassigned' : name;
    const led = document.createElement('span');
    led.className = 'pb-led';
    led.setAttribute('aria-hidden', 'true');
    btn.append(top, under, led);
    btn.classList.toggle('unassigned', kind === 'nothing');
    btn.classList.toggle('assigned', buttonLight(this.patch, b, false) === 'dim');
    const pressed = kind === 'bypass' ? this.toggleLit(b) : glo ? this.gloOn : kind === 'page' ? this.pageOn?.b === b : switches(panel, b) && !!panel?.on?.includes(b);
    btn.setAttribute('aria-pressed', String(pressed));
    const does = fixed ? FIXED_DOES[b] : kind === 'nothing' ? 'does nothing (its jack is high while held)' : kind === 'gate' ? 'a gate' : kind === 'page' ? 'a list of device pages (press: the next, hold: the first)' : 'bypasses its target';
    btn.title = fixed ? `${name}: ${does}` : `${name}: ${does}${kind === 'page' ? '' : switches(panel, b) ? ', switches on / off' : ', while held'} (right-click: edit the button)`;
    // touch (#153): the dock scrolls sideways from a button (touch-action: pan-x), so a switch flips when the finger is
    // let go, unless the browser took the touch for a scroll (pointercancel); a held button lets go on the cancel too
    let tap = false;
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      tap = e.pointerType === 'touch' && (glo || switches(m.panel, b));
      if (!tap) this.pressButton(i, true);
    });
    btn.addEventListener('pointerup', () => {
      if (tap) this.pressButton(i, true);
      tap = false;
    });
    btn.addEventListener('pointercancel', () => { tap = false; });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel'] as const) btn.addEventListener(ev, () => { if (!switches(m.panel, b) && btn.dataset.down === 'true') this.pressButton(i, false); });
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (!glo) this.openButtonEditor(b);
    });
    if (glo) return btn;                    // GLO is fixed (#118): no editor
    const more = document.createElement('span');
    more.className = 'pb-more';
    more.textContent = '⋯';
    more.title = `Edit the ${name} button`;
    more.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); this.openButtonEditor(b); });
    btn.append(more);
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { e.preventDefault(); this.openButtonEditor(b); }
    });
    return btn;
  }

  /** ARP with nothing on it (arp-button.ts): "+ ARP". A click puts an arpeggiator on it, at once when there is one way to,
   * else from a menu above the button; right-click or ⋯ still edits the button */
  private freeArpButton(): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'panel-btn arp-free';
    btn.dataset.button = 'arp';
    const face = document.createElement('span');
    face.className = 'pb-face';
    const label = document.createElement('span');
    label.className = 'pb-label';
    label.textContent = '+ ARP';
    face.append(label);
    const under = document.createElement('span');
    under.className = 'pb-hw';
    under.textContent = 'add one';
    const choices = arpChoices(this.patch);
    const open = choices.filter((c) => !c.disabled);
    btn.title = open.length === 1 ? `ARP: nothing on it. Click: ${open[0].label} (${open[0].sub})`
      : `ARP: nothing on it. Click to add an arpeggiator: ${open.length} ways, a menu asks which`;
    btn.addEventListener('click', () => open.length === 1 ? this.takeArp(open[0]) : floatOpen(ARP_MENU) ? closeFloat() : this.openArpMenu(btn, choices));
    btn.addEventListener('contextmenu', (e) => { e.preventDefault(); this.openButtonEditor('arp'); });
    const more = document.createElement('span');
    more.className = 'pb-more';
    more.textContent = '⋯';
    more.title = 'Edit the ARP button';
    more.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); this.openButtonEditor('arp'); });
    more.addEventListener('click', (e) => e.stopPropagation());
    btn.append(face, under, more);
    return btn;
  }

  /** the ARP menu: one row per choice; hovering a row glows the keys cables it takes over */
  private openArpMenu(btn: HTMLElement, choices: ArpChoice[]): void {
    const menu = document.createElement('div');
    menu.className = 'arp-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Put an arpeggiator on ARP');
    const head = document.createElement('div');
    head.className = 'arp-menu-head';
    head.textContent = 'ARP';
    menu.append(head);
    for (const c of choices) {
      const row = document.createElement('button');
      row.type = 'button';
      row.setAttribute('role', 'menuitem');
      row.disabled = !!c.disabled;
      const l = document.createElement('span');
      l.textContent = c.label;
      const sub = document.createElement('small');
      sub.textContent = c.sub;
      row.append(l, sub);
      row.addEventListener('pointerenter', () => this.glowCables(c.cables));
      row.addEventListener('focus', () => this.glowCables(c.cables));
      row.addEventListener('pointerleave', () => this.glowCables([]));
      row.addEventListener('click', () => { closeFloat(); this.takeArp(c); });
      menu.append(row);
    }
    openFloat(menu, { owner: ARP_MENU, anchor: () => this.dock?.querySelector('.panel-btn.arp-free'), back: btn, onClose: () => this.glowCables([]) });
    const r = btn.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, r.left + r.width / 2 - menu.offsetWidth / 2))}px`;
    menu.style.top = `${Math.max(8, r.top - menu.offsetHeight - 8)}px`;
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }

  /** do one of the ARP choices: undoable, the arpeggiator selected, a toast with Undo */
  private takeArp(c: ArpChoice): void {
    let arp = null as ModuleInst | null;
    if (!this.change(() => { arp = c.apply(this.patch); })) return;
    if (arp) this.reveal(arp.id);
    showUndo(c.done, () => this.undo());
  }

  /** the button editor open (button-editor.ts): kept across redraws, anchored on its dock button */
  private buttonPop: { el: HTMLElement; b: string } | null = null;

  /** open the editor of patch button b (whatever else was open closes); open on b already: close it */
  openButtonEditor(b: string): void {
    if (this.buttonPop?.b === b) return closeFloat(true);
    const el = document.createElement('div');
    el.className = 'routing-controls button-editor';
    el.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); });
    const pop = { el, b };
    openFloat(el, {
      owner: pop,
      anchor: () => this.dock?.querySelector(`.panel-btn[data-button="${b}"]`),
      onClose: () => { if (this.buttonPop === pop) this.buttonPop = null; },
      keepOn: (e) => e.altKey,             // (Alt-click a card row: its page joins a Page button's list)
    });
    this.buttonPop = pop;
    this.fillButtonEditor();
  }

  /** refill the open button editor (after a change, a redraw, undo) and keep it on its button */
  private fillButtonEditor(): void {
    const pop = this.buttonPop;
    const m = this.docked() ?? this.patch.modules.find((x) => x.type === 'fm1');
    if (!pop) return;
    const anchor = this.dock?.querySelector<HTMLElement>(`.panel-btn[data-button="${pop.b}"]`);
    if (!m || !anchor) return closeFloat(false, pop);
    pop.el.replaceChildren(...buttonEditor(pop.b, {
      patch: () => this.patch,
      change: (fn) => { this.change(fn); },
      label: (text) => this.setPanelLabel(m, pop.b, text),
      devices: () => this.devices,
    }, FIXED_BUTTONS.has(pop.b)));
    positionPopover(pop.el, anchor);
  }

  /**
   * Patch button i (PANEL_BUTTONS) pressed or let go, on the dock or elsewhere (CC 80..86 from the FM-1, which sends the
   * presses raw, #115): a switching one flips on the press and is saved with the patch, the others are on while held.
   * A Toggle (#116) bypasses its target while on: a switching one in the patch (an undo step, like the card's ⏻), one
   * that acts while held in the engine only. The engine applies the bypass itself (Engine.setButton), as the FM-1 does.
   */
  pressButton(i: number, down: boolean): void {
    const b = PANEL_BUTTONS[i];
    const m = this.patch.modules.find((x) => x.type === 'fm1');
    if (!m || b === undefined) return;
    const btn = this.dock?.querySelector<HTMLElement>(`.panel-btn[data-button="${b}"]`);
    const kind = kindOf(m.panel, b);
    if (b !== 'glo' && FIXED_BUTTONS.has(b)) {   // SEL, ENV (#197): the FM-1's own; here only their jacks (high while held)
      this.ev.onButton?.(i, down);
      btn?.setAttribute('aria-pressed', String(down));
      return;
    }
    if (b === 'glo') {                      // GLO (#199): the FM-1's own page (no rows here); again: back
      if (down) this.setGlo(!this.gloOn);
      this.ev.onButton?.(i, down);          // (its jack: high while held)
      btn?.setAttribute('aria-pressed', String(this.gloOn));
      return;
    }
    if (kind === 'page') return this.pagePress(i, b, down, btn);
    const t = kind === 'bypass' ? m.panel?.targets?.[b] : undefined;
    const a = t && 'asm' in t ? assembliesOf(this.patch).find((x) => x.id === t.asm) : undefined;
    if (!switches(m.panel, b)) {
      if (btn) btn.dataset.down = String(down);
      if (kind === 'bypass') {                // (the engine bypasses its targets while it is down: Engine.setButton)
        if (down) this.heldToggles.set(b, { ids: toggleTargets(this.patch, b), asm: a?.id });
        else this.heldToggles.delete(b);
        this.showBypass();
      } else btn?.setAttribute('aria-pressed', String(down));
      this.ev.onButton?.(i, down);
      return;
    }
    if (!down) return;
    this.touch();
    let on: boolean;
    if (kind === 'bypass') {
      on = !toggleEngaged(this.patch, b);
      this.setBypass(toggleTargets(this.patch, b), on, a);   // (its light too)
    } else {
      const panel = (m.panel ??= {});
      on = !panel.on?.includes(b);
      panel.on = on ? [...(panel.on ?? []), b] : (panel.on ?? []).filter((x) => x !== b);
      if (!panel.on.length) delete panel.on;
      btn?.setAttribute('aria-pressed', String(on));
    }
    this.ev.onButton?.(i, on);
    this.ev.onLayout(this.patch);           // saved with the patch (the device keeps switched buttons too)
  }

  // ---- Page buttons (#117): the same rules as on the FM-1, on the dock knobs. A press puts the next page of the list in
  // focus (the first press: the list's first page), a hold shows its first page while it is down; the list is left when
  // the focus moves any other way. Engaged (lit, its jack high) while the list is on.
  private pageOn: { b: string; step: number } | null = null;
  private pageHold: { b: string; timer: number; peeked: { on: { b: string; step: number } | null; focus: { device: string; page: number } | null } | null } | null = null;
  private listMoving = false;

  private pagePress(i: number, b: string, down: boolean, btn: HTMLElement | null | undefined): void {
    const list = pageList(this.patch, b, this.devices);
    if (down) {
      if (this.pageHold) clearTimeout(this.pageHold.timer);
      const hold = { b, timer: 0, peeked: null as { on: { b: string; step: number } | null; focus: { device: string; page: number } | null } | null };
      hold.timer = window.setTimeout(() => {
        if (this.pageHold !== hold || !list.length) return;
        hold.peeked = { on: this.pageOn, focus: this.focus ? { ...this.focus } : null };
        this.pageOn = { b, step: 0 };
        this.listFocus(list[0]);
      }, PAGE_HOLD_MS);
      this.pageHold = hold;
      this.ev.onButton?.(i, true);
      this.syncPageButtons();
      return;
    }
    const hold = this.pageHold;
    if (!hold || hold.b !== b) return;
    clearTimeout(hold.timer);
    this.pageHold = null;
    if (hold.peeked) {                       // the hold ends: back to what showed before it
      this.pageOn = hold.peeked.on;
      if (hold.peeked.focus) this.listFocus(hold.peeked.focus);
    } else if (list.length) {
      const step = this.pageOn?.b === b ? (this.pageOn.step + 1) % list.length : 0;
      this.pageOn = { b, step };
      this.listFocus(list[step]);
    }
    this.ev.onButton?.(i, this.pageOn?.b === b);
    this.syncPageButtons();
    void btn;
  }

  /** a page of a list into focus (setFocus leaves the list otherwise) */
  private listFocus(f: { device: string; page: number }): void {
    this.listMoving = true;
    try { this.setFocus(f); } finally { this.listMoving = false; }
    this.syncPageButtons();
  }

  /** the dock's Page buttons: lit while held or while their list is on */
  private syncPageButtons(): void {
    const m = this.patch.modules.find((x) => x.type === 'fm1');
    for (const b of PANEL_BUTTONS) {
      if (kindOf(m?.panel, b) !== 'page') continue;
      const on = this.pageOn?.b === b || this.pageHold?.b === b;
      this.dock?.querySelector<HTMLElement>(`.panel-btn[data-button="${b}"]`)?.setAttribute('aria-pressed', String(on));
    }
  }

  /** Alt-click on a card row while a Page button's editor is open: its page joins the list */
  private addRowToList(module: number, param: string): boolean {
    const b = this.buttonPop?.b;
    const m = this.patch.modules.find((x) => x.type === 'fm1');
    if (!b || kindOf(m?.panel, b) !== 'page') return false;
    const at = findRow(this.devices, module, param);
    if (!at) return false;
    const entry = { device: this.devices[at.device].key, page: at.page };
    const list = pageList(this.patch, b, this.devices);
    if (list.length >= PAGE_LIST_MAX) return true;
    this.change(() => setPages(this.patch, b, [...list, entry]));
    return true;
  }

  /** the Toggles held down that switch nothing: the modules (and the assembly) each bypasses in the engine while it is
   *  down, which the patch does not keep; their cards show it meanwhile */
  private heldToggles = new Map<string, { ids: number[]; asm?: number }>();

  /** a module's card shows it bypassed: its switch in the patch, or a Toggle held down on it */
  private offShown(m: ModuleInst): boolean {
    return !!m.bypass || [...this.heldToggles.values()].some((h) => h.ids.includes(m.id));
  }

  /** an assembly's card, frame and switches show it off: its own switch, or a Toggle held down on it */
  private asmOffShown(a: AssemblyInst): boolean {
    return !!a.bypass || [...this.heldToggles.values()].some((h) => h.asm === a.id);
  }

  /** a Toggle's light on the dock: engaged while its targets are bypassed (a switching one) or while it is held; ARP on
   *  Arpeggiators and LFO on Harmonies light while their targets play (litWhileEnabled) */
  private toggleLit(b: string): boolean {
    const engaged = switches(this.patch.modules.find((x) => x.type === 'fm1')?.panel, b) ? toggleEngaged(this.patch, b) : this.heldToggles.has(b);
    return litWhileEnabled(this.patch, b) ? !engaged : engaged;
  }

  /**
   * Bypass switches set in the patch (#1054): the modules `ids` bypassed (`on`) or back on, or with `a` that assembly's
   * own switch (assembly.ts bypassAssembly: an effect's ⏻, an FX drawer's ⏻ keeping each effect's own state). Every bypass
   * the editor makes comes through here: a card's ⏻, an assembly's, Bypass selection, a Toggle pressed on the dock, on the
   * FM-1 or as MIDI CC 80..86, the FM-1's effect switch, the tutorial. The patch and every view of it change together; the
   * caller sends the engines what they need. Returns the modules whose switch moved.
   */
  setBypass(ids: readonly number[], on: boolean, a?: AssemblyInst): number[] {
    const moved: number[] = [];
    if (a) moved.push(...bypassAssembly(this.patch, a, on));
    else for (const id of ids) {
      const m = this.patch.modules.find((x) => x.id === id);
      if (!m || !!m.bypass === on) continue;
      if (on) m.bypass = true;
      else delete m.bypass;
      moved.push(id);
    }
    this.showBypass();
    return moved;
  }

  /**
   * Every view of the bypass switches drawn again from the patch, in place (no redraw: a dock button may be held, a card
   * dragged): each card's stripes and ⏻, each assembly's card, frame and ⏻, the effect cards in open FX drawers and each
   * drawer's own ⏻, and the dock's Toggle lights.
   */
  private showBypass(): void {
    const power = (b: Element | null | undefined, on: boolean): void => {
      b?.classList.toggle('on', on);
      b?.setAttribute('aria-pressed', String(on));
    };
    for (const m of this.patch.modules) {
      const card = this.cards.get(m.id);
      if (!card) continue;
      const off = this.offShown(m);
      card.classList.toggle('off', off);
      power(card.querySelector(':scope > .mhead button.pw'), !off);
    }
    const asmOff = new Map(assembliesOf(this.patch).map((a) => [a.id, this.asmOffShown(a)]));
    for (const [id, off] of asmOff) for (const el of [this.containers.get(id), this.frames.get(id), this.embeds.get(id)]) {
      el?.classList.toggle('off', off);
      power(el?.querySelector(':scope > .mhead button.pw, :scope > .fhead button.pw'), !off);
    }
    for (const [id, v] of this.drawerViews) {
      const off = !!asmOff.get(id);
      for (const el of [v.plug, v.lip, v.drawer]) el?.classList.toggle('off', off);
      if (!v.drawer) this.refreshDrawer(v);   // (the tab's ⏻ and rows, the strip's names)
      power(v.drawer?.querySelector(':scope > .fx-dh button.pw'), !off);
    }
    const panel = this.patch.modules.find((x) => x.type === 'fm1')?.panel;
    for (const b of PANEL_BUTTONS) {
      if (FIXED_BUTTONS.has(b) || kindOf(panel, b) !== 'bypass') continue;
      this.dock?.querySelector(`.panel-btn[data-button="${b}"]:not(.arp-free)`)?.setAttribute('aria-pressed', String(this.toggleLit(b)));
    }
  }

  /** a button's label on the FM-1's screen (patch.ts panelLabel: capitals, 10 characters; '' = none) */
  private setPanelLabel(m: ModuleInst, key: string, typed: string): void {
    const label = panelLabel(typed);
    this.change(() => {
      const panel = (m.panel ??= {});
      const labels = { ...(panel.labels ?? {}) };
      if (label) labels[key] = label;
      else delete labels[key];
      if (Object.keys(labels).length) panel.labels = labels;
      else delete panel.labels;
      if (!Object.keys(panel).length) delete m.panel;
    });
  }

  /**
   * On an exposed input inside an expanded assembly: a "merge into…" list of the other exposed inputs a cable could
   * share (keys only with keys), a badge with the count on a merged jack and a button to split it again.
   */
  private mergeTools(a: AssemblyInst, m: ModuleInst, p: PortDef, ref: PortRef | undefined, tools: boolean): HTMLElement[] {
    if (!ref) return [];
    const out: HTMLElement[] = [];
    const me: Target = { module: m.id, port: p.name };
    const primary = ref.module === m.id && ref.port === p.name;
    if (ref.also?.length) {
      const n = document.createElement('span');
      n.className = 'merged';
      n.textContent = primary ? `×${ref.also.length + 1}` : `→ ${ref.label}`;
      n.title = primary ? `"${ref.label}" is one jack for ${ref.also.length + 1} inputs` : `fed by the "${ref.label}" jack`;
      out.push(n);
      if (primary && tools) out.push(this.button('split', `Split "${ref.label}": one jack per input again`, () => this.change(() => unmergePort(a, m.id, p.name))));
    }
    const kindOf = (t: Target): string => DEFS[this.patch.modules.find((x) => x.id === t.module)!.type].inputs.find((q) => q.name === t.port)!.kind;
    const others = a.inputs.filter((r) => r !== ref && (kindOf(r) === 'keys') === (p.kind === 'keys'));
    if (!others.length || !tools) return out; // merging is part of choosing the card: pick mode only
    const sel = document.createElement('select');
    sel.className = 'merge';
    sel.title = `Merge "${ref.label}" into another jack of the "${a.label}" card: one jack feeds both, as a mult splits a signal`;
    sel.setAttribute('aria-label', `merge ${ref.label} into`);
    sel.append(new Option('merge…', ''));
    for (const r of others) sel.append(new Option(r.label, `${r.module}:${r.port}`));
    sel.onchange = () => {
      const [mod, port] = sel.value.split(':');
      if (!mod) return;
      this.change(() => mergePorts(this.patch, a, DEFS, { module: Number(mod), port }, me));
    };
    sel.onpointerdown = (e) => e.stopPropagation();
    out.push(sel);
    return out;
  }

  // ---- assemblies on the canvas

  /** the expanded assembly whose collapsed card is being chosen (its frame's card button), else null */
  private pickAsm: number | null = null;

  /** leave pick mode (Esc); false when it was not on */
  endPick(): boolean {
    if (this.pickAsm === null && this.arrangeAsm === null) return false;
    this.pickAsm = null;
    this.arrangeAsm = null;
    this.newHeading = null;
    this.rebuild();
    return true;
  }

  private picking(a: AssemblyInst | undefined): boolean {
    return !!a && this.pickAsm === a.id;
  }

  /**
   * A row of a member card that can go on the assembly's collapsed card: a click adds it or takes it off in pick mode,
   * a Cmd / Ctrl-click any time. In pick mode a jack still patches (a plain press on it).
   */
  private promoteClick(el: HTMLElement, a: AssemblyInst, toggle: () => void, row?: PickRow): void {
    const mod = (e: MouseEvent): boolean => e.metaKey || e.ctrlKey;
    // a parameter row in pick mode can be selected (#186); a jack stays one click each
    const key = row && this.picking(a) ? this.selectable(el, row) : null;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !(this.picking(a) || mod(e))) return;
      const t = e.target as HTMLElement;
      if (t.closest('select, button.sm')) return;
      if (!mod(e) && t.closest('.dot:not(.slider-port)')) return;
      e.preventDefault();
      e.stopPropagation();
      if (key) {
        // inside the mode Shift-click and Cmd / Ctrl-click only select; a finger selects with a long press
        if (e.shiftKey || mod(e)) return this.rowClick(key, e.shiftKey);
        if (e.pointerType === 'touch') return this.rowPress(e, key, () => this.change(toggle));
      }
      this.change(toggle);
    }, true);
    // macOS: Ctrl-click is also a right click; it toggled already, so no context menu
    el.addEventListener('contextmenu', (e) => { if (e.ctrlKey) { e.preventDefault(); e.stopPropagation(); } });
    el.title = key ? `Click: show on the "${a.label}" card or take it off; Shift / Cmd / Ctrl-click: select rows (Space shows or hides them)`
      : this.picking(a) ? `Click: show on the "${a.label}" card or take it off` : `Cmd / Ctrl-click: show on the "${a.label}" card or take it off`;
  }

  // ---- several rows at once in pick and arrange mode (#186)

  /** the rows selected in pick or arrange mode (`module:param`), the Shift range's anchor, and whether a finger started it */
  private rowSel = new Set<string>();
  private rowAnchor: string | null = null;
  private rowTouch = false;
  /** the mode the selection belongs to (`pickAsm:arrangeAsm`) */
  private rowMode = 'null:null';
  /** the rows that can be selected in this rebuild, in the order they were drawn */
  private selRows: (PickRow & { key: string; el: HTMLElement })[] = [];
  /** the mode bar's button for the selection (show / hide N in pick mode, take off N in arrange mode): a finger has no keys */
  private rowAction: HTMLButtonElement | null = null;

  /** a row that can be selected in the mode that is on; its key */
  private selectable(el: HTMLElement, r: PickRow): string {
    const key = `${r.module}:${r.param}`;
    el.dataset.rowKey = key;
    this.selRows.push({ module: r.module, param: r.param, key, el });
    return key;
  }

  private dropRows(): void {
    this.rowSel.clear();
    this.rowAnchor = null;
    this.rowTouch = false;
  }

  /** the selected rows in the order they were drawn */
  private selectedRows(): PickRow[] {
    return this.selRows.filter((r) => this.rowSel.has(r.key)).map(({ module, param }) => ({ module, param }));
  }

  private showRowSel(): void {
    for (const r of this.selRows) r.el.classList.toggle('row-sel', this.rowSel.has(r.key));
    const b = this.rowAction;
    if (!b) return;
    const n = this.rowSel.size;
    b.hidden = !n;
    const a = this.pickAsm !== null ? assemblyById(this.patch, this.pickAsm) : undefined;
    b.textContent = !a ? `take off ${n}` : pickState(a, this.selectedRows()) === 'all' ? `hide ${n}` : `show ${n}`;
  }

  /** Shift-click: add the rows from the last one clicked to this one; Cmd / Ctrl-click (or a tap while a finger selects):
   * add or remove this one */
  private rowClick(key: string, range: boolean): void {
    if (range) for (const k of keyRange(this.selRows.map((r) => r.key), this.rowAnchor, key)) this.rowSel.add(k);
    else if (this.rowSel.has(key)) this.rowSel.delete(key);
    else this.rowSel.add(key);
    if (!range || this.rowAnchor === null) this.rowAnchor = key;
    if (!this.rowSel.size) this.rowTouch = false;
    this.showRowSel();
  }

  /** a finger's long press on a row starts a selection with it (or adds it) */
  private rowHeld(key: string): void {
    if (!this.rowTouch) this.rowSel.clear();
    this.rowSel.add(key);
    this.rowAnchor = key;
    this.rowTouch = true;
    this.showRowSel();
  }

  /** a finger on a pick-mode row: a long press selects it, a tap adds or removes it while a finger selects, else `tap` */
  private rowPress(e: PointerEvent, key: string, tap: () => void): void {
    const x0 = e.clientX, y0 = e.clientY;
    let held = false;
    const hold = window.setTimeout(() => ((held = true), this.rowHeld(key)), LONG_PRESS_MS);
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId === e.pointerId && Math.hypot(ev.clientX - x0, ev.clientY - y0) > 8) end();
    };
    const end = (): void => {
      window.clearTimeout(hold);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', end);
    };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      end();
      if (held) return;
      if (this.rowTouch) this.rowClick(key, false);
      else tap();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', end);
  }

  /** whether pick or arrange mode is on */
  private inRowMode(): boolean {
    return this.pickAsm !== null || this.arrangeAsm !== null;
  }

  /** Esc in pick or arrange mode clears the row selection first: false when there was none */
  clearRows(): boolean {
    if (!this.rowSel.size) return false;
    this.dropRows();
    this.showRowSel();
    return true;
  }

  /** Ctrl / Cmd+A in pick or arrange mode: every row is selected, nothing changes; false outside the modes */
  selectAllRows(): boolean {
    if (!this.inRowMode()) return false;
    for (const r of this.selRows) this.rowSel.add(r.key);
    this.showRowSel();
    return true;
  }

  /** Space / Enter in pick mode: the selected rows all go on the card if any is off it, else all come off (one undo step);
   * false outside pick mode or with nothing selected */
  applyRows(): boolean {
    const a = this.pickAsm !== null ? assemblyById(this.patch, this.pickAsm) : undefined;
    const rows = this.selectedRows();
    if (!a || !rows.length) return false;
    this.change(() => pickRows(a, rows, this.patch));
    return true;
  }

  /** Delete in arrange mode: the selected rows come off the card (one undo step); false outside arrange mode or with
   * nothing selected */
  deleteRows(): boolean {
    const a = this.arrangeAsm !== null ? assemblyById(this.patch, this.arrangeAsm) : undefined;
    if (!a || !this.rowSel.size) return false;
    const gone = new Set(this.rowSel);
    this.dropRows();
    this.change(() => {
      // through the layout tree: a heading whose rows all go stays, empty
      const layout = layoutOf(a.params, a.heads);
      removeRows(layout, [...gone], this.knobOf());
      setLayout(a, layout);
    });
    return true;
  }

  /** the rows of pick mode's assembly that Select all / Select none act on: parameters only (#186 rule 1) */
  private pickBar(a: AssemblyInst): HTMLElement[] {
    const all = this.button('select all', `Select all: every parameter of the members goes on the "${a.label}" card (jacks stay one click each)`, () => {
      const off = this.selRows.filter((r) => !isPromoted(a, r.module, r.param));
      if (off.length) this.change(() => off.forEach((r) => promote(a, r.module, r.param, this.patch)));
    }, 'sm pick-all');
    const none = this.button('select none', `Select none: no parameter on the "${a.label}" card (jacks stay one click each)`, () => {
      if (a.params.length) this.change(() => (a.params = []));
    }, 'sm pick-none');
    const act = this.button('', 'The selected rows: on the card if any is off it, else off it (Space / Enter)', () => this.applyRows(), 'sm row-act');
    act.hidden = true;
    this.rowAction = act;
    return [all, none, act];
  }

  /** pick mode's check box on a member card's header: all its parameters on the card, none, or some (–); a click acts on
   * them all as Space does on a selection */
  private pickAllBox(a: AssemblyInst, rows: PickRow[]): HTMLElement {
    const state = pickState(a, rows);
    const box = document.createElement('button');
    box.type = 'button';
    box.className = 'pickbox pickall' + (state === 'all' ? ' on' : state === 'some' ? ' some' : '');
    box.textContent = state === 'all' ? '✓' : state === 'some' ? '–' : '';
    box.setAttribute('role', 'checkbox');
    box.setAttribute('aria-checked', state === 'all' ? 'true' : state === 'some' ? 'mixed' : 'false');
    const title = state === 'all' ? `Take its parameters off the "${a.label}" card` : `Show all its parameters on the "${a.label}" card`;
    box.title = title;
    box.setAttribute('aria-label', title);
    box.addEventListener('pointerdown', (e) => e.stopPropagation());
    box.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.change(() => pickRows(a, rows, this.patch));
    };
    return box;
  }

  /** pick mode's check box: on = shown on the assembly card */
  private pickBox(on: boolean): HTMLElement {
    const box = document.createElement('span');
    box.className = 'pickbox' + (on ? ' on' : '');
    box.textContent = on ? '✓' : '';
    box.setAttribute('aria-hidden', 'true');
    return box;
  }

  /** the frame's card button: pick mode on / off, with how many jacks and parameters the collapsed card has */
  private pickButton(a: AssemblyInst): HTMLButtonElement {
    const on = this.picking(a);
    const n = a.inputs.length + a.outputs.length + a.params.length;
    const b = this.button(on ? 'done' : `card · ${n}`, on
      ? 'Done choosing (Esc)'
      : `Choose what the collapsed "${a.label}" card shows: click jacks and parameters to add or remove them; Shift / Cmd / Ctrl-click or a band selects rows, Space shows or hides them (outside, Cmd / Ctrl-click does it any time)`,
    () => { this.pickAsm = on ? null : a.id; this.rebuild(); }, 'sm pick-btn');
    b.setAttribute('aria-pressed', String(on));
    b.dataset.asm = String(a.id);
    return b;
  }

  private rename(a: AssemblyInst): void {
    const v = window.prompt('Label of this assembly', a.label)?.trim();
    if (v && v !== a.label) this.change(() => (a.label = v));
  }

  private saveAssembly(a: AssemblyInst): void {
    const name = window.prompt('Save the assembly to the library as', a.name)?.trim();
    if (!name) return;
    if (name !== a.name) this.change(() => (a.name = name));
    this.ev.onSaveAssembly(toDef(this.patch, a));
  }

  /** an assembly's on / off switch (its card's ⏻): every module inside bypassed or back, one undo step, each change sent
   *  live (main.ts's __m1test.power too) */
  switchAssembly(a: AssemblyInst): void {
    this.touch();
    for (const id of this.setBypass([], !a.bypass, a)) this.ev.onBypass(id, !!this.patch.modules.find((m) => m.id === id)?.bypass);
    this.ev.onLayout(this.patch);
  }

  private assemblyButtons(a: AssemblyInst): HTMLElement[] {
    const pw = this.button('⏻', `${a.label} on / off (bypass every module inside)`, () => this.switchAssembly(a), 'pw');
    pw.classList.toggle('on', !this.asmOffShown(a));
    pw.setAttribute('aria-pressed', String(!this.asmOffShown(a)));
    const arm = parentOf(this.patch, a.id) ? [] : armable(this.patch, `a${a.id}`) ? [this.armButton(`a${a.id}`, a.label)] : noKeysReach(this.patch, `a${a.id}`) ? [this.noKeysButton(a.label)] : [];
    return [...arm, this.polyButton(a), pw, this.moreButton((at) => this.assemblyMenu(a, at))];
  }

  /** the preset chip on an assembly device that has presets (#192), and on every effect (its own presets, so its first one
   * can be stored from it): ‹ name › steps through them (each load one undo step), the name opens the list; a star after
   * it once a value differs from the preset */
  private presetChip(a: AssemblyInst): HTMLElement | null {
    const list = presetsOf(this.patch, a);
    if (!list.length && !a.chain) return null;
    const chip = document.createElement('span');
    chip.className = 'preset-chip';
    const step = (dir: 1 | -1): void => {
      const pr = stepPreset(this.patch, a, dir);
      if (pr) this.loadPreset(a, pr);
    };
    // (an instrument with a drawer: the list ends under the chip, over the card, so the tab beside it shows the preview)
    const name = this.button('', '', () => this.popMenu(this.presetItems(a), { x: 0, y: 0, from: name, end: !!drawerScope(this.patch, a) }), 'sm preset-name');
    const show = (): void => {
      // (the live asterisk, N2/N3/N7: sound-names.ts engineName, the preset's own spelling, as the FM-1 names it in capitals;
      // with none loaded, a preset whose values it holds exactly, N4)
      const n = engineName(this.patch, a);
      // (the star outside the cut text: a long name ends in "…" and keeps its star)
      const text = document.createElement('span');
      text.textContent = n?.name || `${list.length} preset${list.length === 1 ? '' : 's'}`;
      name.replaceChildren(text, ...(n?.star ? ['*'] : []));
      name.title = n ? `Preset ${n.name}${n.star ? ' (edited since)' : a.preset ? '' : ' (its values)'}: click for the list` : 'Presets of this assembly: click for the list';
    };
    show();
    this.chips.set(a.id, show);
    chip.append(this.button('‹', 'Previous preset', () => step(-1), 'sm preset-step'), name, this.button('›', 'Next preset', () => step(1), 'sm preset-step'));
    return chip;
  }

  /** the preset chips drawn, by assembly: redraw their names (the star once a value differs) */
  private chips = new Map<number, () => void>();
  private chipsQueued = false;
  private chipsSoon(): void {
    if (this.chipsQueued || (!this.chips.size && !this.drawerViews.size)) return;
    this.chipsQueued = true;
    requestAnimationFrame(() => {
      this.chipsQueued = false;
      for (const show of this.chips.values()) show();
      // the tabs' mini bars follow their effects' values
      for (const v of this.drawerViews.values()) v.plug?.querySelectorAll<HTMLElement>(':scope > .fx-tr[data-asm]').forEach((row) => {
        const e = assemblyById(this.patch, Number(row.dataset.asm));
        if (e) row.style.setProperty('--p', String(effectAmount(this.patch, e) ?? 0));
      });
    });
  }

  /** load the selected preset into an assembly: one undo step (an FX drawer preset rebuilds the drawer to match first).
   *  An instrument with a drawer then shows a note of what changed, with Undo, and marks the changes on its drawer
   *  (fxsound design D, owner 2026-11-24) */
  private loadPreset(a: AssemblyInst, pr: ListedPreset): void {
    const missing = shortBy(this.patch, a, pr);
    const scope = drawerScope(this.patch, a);
    const diff = scope && presetDiff(this.patch, a, pr, scope);
    this.dropNote();
    this.glideNext = { asm: a.id, members: deviceModules(this.patch, a), name: pr.name, preset: pr };   // (the engines hide the seam, #1545)
    if (!this.change(() => applyPreset(this.patch, a, pr, true))) return;
    const step = this.history[this.history.length - 1];
    if (missing) this.ev.onError(shortPresetText(engineOf(pr.structure) || a.label, missing, pr.values.length + missing));
    // (one made on another version: which of its rows the translation dropped or defaulted, Q5)
    const made = pr.older ? `; ${olderLoadText(pr.older)}` : '';
    if (!scope || !diff) {
      if (!missing) this.ev.onError(`${a.label}: preset "${pr.name}"${made}`);
      return;
    }
    if (made) this.ev.onError(`${a.label}: preset "${pr.name}"${made}`);
    // the changes on the effects as they are after the load (the chain in the preset's order)
    const chain = effectsOf(this.patch, scope.drawer);
    let k = 0;
    const fx = diff.fx.map((c) => (c.kind === 'gone' ? c : { ...c, effect: chain[k++] ?? null }));
    if (!diff.noFx) {
      this.fxMarks.set(scope.drawer.id, { mode: 'loaded', fx });
      this.showFxMarks(scope.drawer.id);
    }
    this.presetNote(a, pr, diff, scope.drawer.id, step);
  }

  /** a preset pointed at in an instrument's menu (null: none any more): its drawer previews the change, the open drawer
   *  with ghosts of the effects it adds and removes and marks on those it switches or changes, the closed one on its tab's
   *  list (or its strip) */
  private previewPreset(a: AssemblyInst, pr: Preset | null): void {
    const scope = drawerScope(this.patch, a);
    if (!scope) return;
    const id = scope.drawer.id;
    const diff = pr && presetDiff(this.patch, a, pr, scope);
    if (diff && !diff.noFx) this.fxMarks.set(id, { mode: 'preview', fx: diff.fx });
    else if (this.fxMarks.get(id)?.mode === 'preview') this.fxMarks.delete(id);
    else return;
    this.showFxMarks(id);
  }

  /** a drawer's marks (fxMarks) shown again at once, without a rebuild (a menu stays open over it) */
  private showFxMarks(id: number): void {
    const v = this.drawerViews.get(id);
    if (!v) return;
    this.refreshDrawer(v);
    this.drawCables();
  }

  /**
   * The note after a preset loaded into an instrument with a drawer, under the card (or the drawer below it): what the
   * load changed, the instrument's values and each effect, and Undo, one step back to before the load. It goes after
   * FX_NOTE_MS (not while pointed at) or at the next press elsewhere; the drawer's marks go with it.
   */
  private presetNote(a: AssemblyInst, pr: Preset, diff: PresetDiff, drawerId: number, step: UndoStep | undefined): void {
    const el = document.createElement('div');
    el.className = 'fx-note';
    el.setAttribute('role', 'status');
    const undo = document.createElement('button');
    undo.type = 'button';
    undo.className = 'fx-note-undo';
    undo.textContent = 'Undo';
    undo.title = `Back to before "${pr.name}" was loaded`;
    undo.onclick = (e) => {
      e.stopPropagation();
      const last = this.history[this.history.length - 1] === step;
      this.dropNote();
      if (last) this.undo();
      else this.ev.onError(`Other changes came after "${pr.name}" was loaded: undo them first with Undo`);
    };
    const name = document.createElement('b');
    name.textContent = pr.name;
    const values = diff.rows ? `${diff.rows} value${diff.rows === 1 ? '' : 's'}` : 'same values';
    el.append(undo, 'Loaded ', name, `: ${a.label}, ${values} · its FX: `);
    const changed = diff.fx.filter((c) => c.kind !== 'same');
    if (diff.noFx) el.append('stay as they were (an instrument-only preset)');
    else if (!changed.length) el.append('unchanged');
    const words: string[] = [];
    for (const c of changed) {
      if (c.kind === 'add' || c.kind === 'gone') {
        const chip = document.createElement('span');
        chip.className = `fx-mini ${c.kind}`;
        chip.textContent = `${c.kind === 'add' ? '+' : '−'} ${c.name}`;
        el.append(chip);
      } else words.push(c.kind === 'values' ? `${c.name}: ${c.values} value${c.values === 1 ? '' : 's'}` : `${c.name} ${c.kind}`);
    }
    if (words.length) el.append(words.join(' · '));
    this.world.append(el);
    let timer = 0;
    const later = (): void => { timer = window.setTimeout(() => this.dropNote(), FX_NOTE_MS); };
    const press = (e: PointerEvent): void => { if (!el.contains(e.target as Node)) this.dropNote(); };
    el.addEventListener('pointerenter', () => clearTimeout(timer));
    el.addEventListener('pointerleave', later);
    document.addEventListener('pointerdown', press, true);
    later();
    this.fxNote = { el, drop: () => {
      clearTimeout(timer);
      document.removeEventListener('pointerdown', press, true);
      el.remove();
    } };
    // under the card, or under what hangs below it (the strip, the drawer opened below it), once laid out
    requestAnimationFrame(() => {
      const v = this.drawerViews.get(drawerId);
      if (!v?.host.isConnected || !el.isConnected) return;
      const box = (b: HTMLElement | null): number => (b?.isConnected ? b.offsetTop + b.offsetHeight : 0);
      const below = Math.max(box(v.host), box(v.lip), v.drawer?.classList.contains('under') ? box(v.drawer) : 0);
      el.style.left = `${v.host.offsetLeft}px`;
      el.style.top = `${below + 12}px`;
      el.style.width = `${this.fxNarrow ? v.host.offsetWidth : 400}px`;
    });
  }

  /** the note after a load gone, and the marks of the load with it */
  private dropNote(): void {
    if (!this.fxNote) return;
    this.fxNote.drop();
    this.fxNote = null;
    for (const [id, m] of this.fxMarks) if (m.mode === 'loaded') {
      this.fxMarks.delete(id);
      this.showFxMarks(id);
    }
  }

  /** "older version · Update" on preset `pr` in `a`'s menu (D-1658): main.ts updates it (onUpdatePreset); the card keeps
   *  naming it when the update renamed it. On a name clash, the choice that takes the badge's row (D-1659) */
  private updateOlder(a: AssemblyInst, pr: ListedPreset, clash?: 'replace' | 'keep'): MenuItem[] | void {
    const put = this.ev.onUpdatePreset?.(pr, clash);
    if (put === null) {
      const name = pr.older?.original.name ?? pr.name;
      return [
        { text: `Replace "${name}"`, run: () => this.updateOlder(a, pr, 'replace') },
        { text: 'Keep both', run: () => this.updateOlder(a, pr, 'keep') },
      ];
    }
    if (put && a.preset && sameName(a.preset, pr.name) && !sameName(put.name, a.preset)) this.change(() => (a.preset = put.name));
    this.chipsSoon();
  }

  /** the presets menu of an assembly device: load one, Save over the one it remembers, Save as…, rename, delete (or
   *  Restore factory for a user preset in a factory one's place, D-1229). An instrument with an FX drawer lists its
   *  presets with the chain each holds and what loading it adds to or removes from the drawer; instrument-only ones are
   *  tagged "no FX"; one whose effects cannot be found says why and is not loaded. One made on an older version of the
   *  instrument carries its tag and "older version · Update" (D-1658). */
  private presetItems(a: AssemblyInst): MenuItem[] {
    const { list, unloadable } = presetChoices(this.patch, a);
    const cur = rememberedPreset(this.patch, a, list);
    const scope = drawerScope(this.patch, a);
    const items: MenuItem[] = list.map(pr => {
      const view = presetView(this.patch, a, pr, scope);
      const change = view && !view.noFx ? drawerChangeText(view.adds, view.removes) : '';
      const lit = view ? view.chain.filter((_, i) => view.on[i]) : [];
      const tail = !view ? '' : view.noFx ? ' · no FX · instrument only, your drawer stays'
        : ` · ${!view.chain.length ? 'empty drawer' : lit.length ? lit.join(', ') : 'all effects off'}${change ? ` · ${change}` : ''}`;
      // ("(factory)" only for a current factory set's: an archived Community instrument's are an earlier engine's, owner
      // 2026-12-02; one made on another version of the instrument loads translated, D-1650, and its marker is the button
      // that updates it, Q8, D-1658)
      const older = pr.older;
      return { text: `${pr === cur ? '● ' : ''}${pr.name}${pr.factory && !pr.community ? ' (factory)' : ''}${tail}`, run: () => this.loadPreset(a, pr),
        ...(scope ? { hover: (on: boolean) => this.previewPreset(a, on ? pr : null) } : {}),
        ...(older ? { badge: { tag: older.tag, text: 'older version · Update', run: () => this.updateOlder(a, pr),
          title: `Made on ${a.label} ${older.tag}: it loads translated and may sound different. Update rewrites it for this version at once (you can undo it)` } } : {}) };
    });
    for (const u of unloadable) items.push({ text: `${u.preset.name} · cannot be loaded`, run: () => this.ev.onError(`${a.label}: preset "${u.preset.name}" cannot be loaded. ${u.reason}.`) });
    const edited = !heldPreset(this.patch, a);
    if (cur && edited) items.push({ text: `Save over "${cur.name}"`, rule: list.length + unloadable.length > 0, run: () => this.storePresets([{ a, name: cur.name }]) });
    items.push({ text: 'Save as…', rule: !(cur && edited) && list.length + unloadable.length > 0, run: () => this.storePresetDialog(a) });
    // (one made on another version: renamed or deleted as it is stored)
    const stored = cur?.older?.original ?? cur;
    if (cur && stored && !cur.factory) {
      items.push({ text: 'Rename preset…', run: () => {
        const n = window.prompt('Rename the preset', stored.name)?.trim();
        if (n && n !== stored.name && renamePreset(stored.structure, stored.name, n, stored.instrument)) this.change(() => (a.preset = n));
      } });
      const factory = factoryShadowed(stored);
      if (factory) items.push({ text: `Restore factory "${factory.name}"`, run: () => {
        const since = Date.now();
        if (!restoreFactory(stored)) return;
        this.glideNext = { asm: a.id, members: deviceModules(this.patch, a), name: factory.name, preset: factory };   // (#1545)
        this.change(() => applyPreset(this.patch, a, factory, true));
        this.ev.onFactoryRestored?.(stored, factory, since);
      } });
      else items.push({ text: `Delete preset "${cur.name}"`, danger: true, run: () => {
        if (deletePreset(stored.structure, stored.name, stored.instrument)) this.change(() => delete a.preset);
      } });
    }
    return items;
  }

  /** The Save dialog (Save as…): the preset's name, the one the assembly remembers to start with (owner 2026-11-30: a
   *  name in use replaces that preset, with Undo; a factory one's takes its place, D-1229), and what it holds. An
   *  instrument with an FX drawer: the instrument and its chain as one sound, with the count of values against the 176 a
   *  preset holds; the Output drawer belongs to the patch and is not stored. An effect: its own controls, loadable onto
   *  any copy of it. `grown`: the prompt for a Mutate, Generate or Randomize result (owner 2026-12-02, N5, N6): a name in
   *  use says "Replaces <name>" and its button reads Replace. `then`: after it saved (the next engine's prompt) */
  storePresetDialog(a: AssemblyInst, o: { grown?: boolean; then?: () => void } = {}): void {
    this.presetNameDialog(a, o, (name) => { if (name && this.storePresets([{ a, name }])) o.then?.(); });
  }

  /** the Save dialog's question alone: the name given for engine `a`'s preset, the preset it remembers filled in, or null
   *  when cancelled. The sidebar's Save asks it for each device of a Mutate, Generate or Randomize result (`grown`, N5),
   *  and stores them as one step itself */
  askPresetName(a: AssemblyInst, o: { grown?: boolean } = {}): Promise<string | null> {
    return new Promise((resolve) => this.presetNameDialog(a, o, resolve));
  }

  /** the Save dialog (storePresetDialog, askPresetName): `done` gets the name given as it closes, or null */
  private presetNameDialog(a: AssemblyInst, o: { grown?: boolean }, done: (name: string | null) => void): void {
    const p = this.patch;
    const scope = drawerScope(p, a);
    const values = capturePreset(p, a, a.label).values.length;
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] => {
      const e = document.createElement(tag);
      e.textContent = text;
      if (cls) e.className = cls;
      return e;
    };
    const dlg = el('dialog', '', 'help sync-ask preset-store');
    dlg.setAttribute('aria-label', `Save preset · ${a.label}`);
    const form = el('form', '', 'sync-ask-body');
    form.method = 'dialog';
    const input = el('input');
    const { list, unloadable } = presetChoices(p, a);
    input.value = rememberedPreset(p, a, list)?.name ?? a.preset ?? heldPreset(p, a)?.name ?? a.label;
    input.maxLength = PRESET_NAME_MAX;
    input.setAttribute('aria-label', a.chain ? 'Effect preset name' : 'Preset name');
    const field = el('label', 'Name ');
    field.append(input);
    const what: HTMLElement[] = [];
    const tooMany = values > PRESET_VALUES_MAX;
    const named = (e: AssemblyInst): string => e.label || e.name;
    if (a.chain) {
      what.push(el('p', `This ${named(a)}’s controls only.`), el('p', `Loads onto any ${a.name || named(a)}, in any FX drawer or on the canvas. Leaves the instrument and the rest of the chain alone.`, 'muted'));
    } else if (scope) {
      const out = outputDrawer(p);
      const shared = out ? effectsOf(p, out).map(named) : [];
      what.push(el('p', `${a.label} with its FX drawer, as one sound.`),
        el('p', scope.effects.length ? `The drawer: ${scope.effects.map(named).join(', ')}.` : 'The drawer is empty, and loading this preset empties it again.'),
        el('p', `${out ? `Not stored: the Output drawer${shared.length ? ` (${shared.join(', ')})` : ''}, which belongs to the patch. ` : ''}${values} of ${PRESET_VALUES_MAX} values.${tooMany ? ' That is too many to store: take an effect out of the drawer first.' : ''}`, 'muted'));
    } else {
      what.push(el('p', `${a.label}’s controls.`));
    }
    const store = el('button', 'Save', 'primary');
    store.value = 'store';
    store.disabled = tooMany;
    const note = el('p', '', 'muted preset-store-note');
    /** the button and the note follow the name: a new preset, or the one of that name it replaces (one made on an older
     *  version of the instrument with its version, "Velour Bass (v1.13)", D-1654) */
    const follow = (): void => {
      const n = input.value.trim();
      const all: ListedPreset[] = [...list, ...unloadable.map((u) => u.preset)];
      const found = all.find((x) => !x.factory && sameName(x.name, n));
      const mine = found && { name: found.older ? taggedName(found.older.original.name, found.older.tag) : found.name };
      const factory = list.find((x) => x.factory && sameName(x.name, n));
      if (o.grown) {
        const over = mine ?? factory;
        store.textContent = over ? 'Replace' : 'Save';
        note.textContent = !over ? '' : mine ? `Replaces ${mine.name}. Undo is offered, and Library › Presets keeps the one replaced.`
          : `Replaces ${over.name} in the lists: its menu then has Restore factory.`;
        return;
      }
      store.textContent = mine ? `Replace "${mine.name}"` : 'Save';
      note.textContent = mine ? `Saves over your preset "${mine.name}": Undo is offered, and Library › Presets keeps the one replaced.`
        : factory ? `Takes the factory "${factory.name}"’s place in the lists: its menu then has Restore factory.` : '';
    };
    input.oninput = follow;
    follow();
    const cancel = el('button', 'Cancel');
    cancel.value = '';
    const actions = el('div', '', 'sync-ask-actions');
    actions.append(store, cancel);
    form.append(el('h2', `Save preset · ${a.label}`), field, note, ...what, actions);
    dlg.append(form);
    document.body.append(dlg);
    dlg.addEventListener('close', () => {
      const name = input.value.trim();
      dlg.remove();
      done(dlg.returnValue === 'store' && name ? name : null);
    }, { once: true });
    dlg.showModal();
    input.select();
  }

  /** ARM on a device with a keys input (#190): an independent toggle; armed, Main's keys play it (and every other armed
   * device), cable or not */
  private armButton(key: DeviceKey, name: string): HTMLButtonElement {
    const b = this.button('', `ARM: Main’s keys play ${name} (with any other armed device), cable or not; again to disarm`, () => this.toggleArm(key), 'sm arm-btn arm-dot');
    b.setAttribute('aria-label', `Arm ${name}`);
    b.dataset.arm = key;
    b.dataset.name = name;
    b.dataset.hint = b.title;
    const on = this.armedSet.has(key);
    const by = [...this.armedWithBy().get(key) ?? []];   // (armed with a device the user armed, #418)
    b.classList.toggle('on', on);
    b.classList.toggle('with', !on && by.length > 0);
    b.setAttribute('aria-pressed', !on && by.length ? 'mixed' : String(on));
    if (!on && by.length) b.title = `Armed with ${by.join(', ')}: Main’s keys go through ${name} to it. ARM arms ${name} on its own too`;
    return b;
  }

  /** ARM on an engine no keys cable reaches (D-905, D-818): it arms nothing and says why, as SEL on the FM-1 does */
  private noKeysButton(name: string): HTMLButtonElement {
    const why = `No keys reach this device: cable keys into ${name}’s keys input to arm it`;
    const b = this.button('', why, () => showToast('No keys reach this device'), 'sm arm-btn arm-dot no-keys');
    b.setAttribute('aria-label', `Arm ${name}: no keys reach this device`);
    b.setAttribute('aria-disabled', 'true');
    b.dataset.hint = why;
    return b;
  }

  /** ▸ / ▾ before an assembly's title: expand or collapse */
  private chevron(a: AssemblyInst): HTMLButtonElement {
    const b = this.button('', a.open ? 'Collapse to one card' : 'Expand: show and edit the modules inside', () => this.toggleOpen(a), 'chev');
    // a drawn triangle (▸, turned down when open): the text glyph is tiny in the card fonts
    b.innerHTML = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.5 1.5 L10 6 L3.5 10.5 Z"/></svg>';
    b.setAttribute('aria-expanded', String(!!a.open));
    b.dataset.asm = String(a.id);
    return b;
  }

  /** the Poly switch: the modules inside run once per part, with their own allocator (poly.ts setPoly) */
  private polyButton(a: AssemblyInst): HTMLButtonElement {
    const b = this.button('poly', a.poly
      ? 'Poly is on: these are voice cards, one copy per voice of the Voicing that feeds them. Click to turn it off (one copy, played by Main).'
      : 'Make it a rack of voice cards: a Voicing module is put beside it (Main\'s keys in, its pitch / gate / velocity into the cards), and the modules inside run once per voice.',
    () => this.change(() => setPoly(this.patch, DEFS, a, !a.poly)), 'sm poly-btn');
    b.setAttribute('aria-pressed', String(!!a.poly));
    b.dataset.asm = String(a.id);
    return b;
  }

  /** an assembly's title segment: the name, its ×N badge and, on a poly assembly, the voice control drop-down */
  private titleOf(a: AssemblyInst, perVoice: number): HTMLElement {
    const title = document.createElement('span');
    title.className = 'rename asm-title lod-title';
    title.dataset.name = a.label;
    title.title = `${a.name}: double-click to rename`;
    const name = document.createElement('span');
    name.className = 'asm-name';
    name.textContent = a.label;
    title.append(name);
    title.ondblclick = (e) => {
      if (!(e.target as HTMLElement).closest('button')) this.rename(a);
    };
    if (perVoice) title.append(this.badge(perVoice));
    if (a.poly) title.append(this.voiceControlButton(a));
    return title;
  }

  /**
   * The collapsed assembly: one card with the exposed ports and the promoted parameters. Inside an expanded parent (`open`)
   * its rows get the parent's expose / pin toggles, like a member card's. `embed`: the card shown whole inside another
   * element, never on the canvas by itself: an effect in an open FX drawer, or a child its collapsed parent shows as an
   * embedded card (spec Model 6). Neither can be expanded there.
   */
  private container(a: AssemblyInst, perVoice: number, parent?: AssemblyInst, embed?: Embed): HTMLElement {
    const arranging = !embed && this.arrangeAsm === a.id;
    // while its own card is arranged, the parent's pick toggles stay off it
    const open = arranging ? undefined : parent;
    const inDrawer = embed && 'drawer' in embed ? embed.drawer : undefined;
    const embedIn = embed && 'embedIn' in embed ? embed.embedIn : undefined;
    const ncols = paramColumns(a.params).length;
    const el = document.createElement('div');
    el.className = 'module assembly' + (this.armedSet.has(`a${a.id}`) ? ' armed' : '') + (a.poly ? ' poly' : '') + (parent ? ' member' : '') + (this.asmOffShown(a) ? ' off' : '') + (this.picking(open) ? ' picking' : '') + (this.selectedAsm.has(a.id) ? ' selected' : '') + (arranging ? ' arranging' : '') + (ncols > 1 ? ' cols' : '') + (embed ? ' embedded' : '') + (inDrawer ? ' fx-card' : '');
    if (ncols > 1) el.style.setProperty('--cols', String(ncols));
    if (!embed) {
      el.style.left = `${a.x}px`;
      el.style.top = `${a.y}px`;
    }
    el.dataset.asm = String(a.id);
    (embed ? this.embeds : this.containers).set(a.id, el);
    const head = document.createElement('div');
    head.className = 'mhead';
    const tools = document.createElement('span');
    tools.className = 'tools';
    if (arranging) {
      const act = this.button('', 'Take the selected rows off the card (Delete)', () => this.deleteRows(), 'sm row-act');
      act.hidden = true;
      this.rowAction = act;
      const done = this.button('done', 'Done arranging (Esc)', () => this.endPick(), 'sm pick-btn');
      done.setAttribute('aria-pressed', 'true');
      tools.append(act, done);
    }
    if (parent) tools.append(this.outButton(parent, () => this.takeOutAssembly(parent, a)));
    const title = this.titleOf(a, perVoice);
    const chip = parent ? null : this.presetChip(a);
    tools.prepend(this.costSlot(this.costs?.assemblies.get(a.id)));
    if (embed) {
      const menu = (at: MenuAt): void => (inDrawer ? this.effectMenu(inDrawer, a, at) : this.embedMenu(embedIn!, a, at));
      const pw = this.button('⏻', `${a.label} on / off (bypass)`, () => this.switchAssembly(a), 'pw');
      pw.classList.toggle('on', !this.asmOffShown(a));
      pw.setAttribute('aria-pressed', String(!this.asmOffShown(a)));
      tools.append(pw, this.moreButton(menu));
      title.prepend(inDrawer ? this.fxTag() : this.tag(null, a));
      // a 1.26 drawer Reverb keeps its own law (C7b): said on its card, beside a new one that crossfades
      if (inDrawer && classicMix(this.patch, a)) {
        const tag = document.createElement('span');
        tag.className = 'fx-classic';
        tag.textContent = 'classic mix';
        tag.title = 'A drawer Reverb from before 1.27: the dry stays at full level and Mix adds the wet. A new drawer Reverb crossfades dry and wet, as on the canvas.';
        title.append(tag);
      }
      // one that would go silent when switched off (D-1443): said on its card, a click adds the fix
      const nothru = inDrawer && passThroughProblem(this.patch, a);
      if (nothru) {
        const tag = this.button('silent when off', `${passThroughText(nothru)}. Click: ${passThroughAction(this.patch, a)} (it sounds the same on, and passes the dry when off).`, () => this.fixPassThrough(a.id), 'fx-classic fx-nothru');
        title.append(tag);
      }
      const lead: HTMLElement[] = [];
      if (inDrawer) {
        const grip = document.createElement('span');
        grip.className = 'grip';
        grip.textContent = '⠿';
        grip.title = 'Drag to move it in the chain, or out onto the canvas';
        lead.push(grip);
      }
      head.append(...lead, title, ...(chip ? [chip] : []), tools);
      this.headMenu(head, menu);
      if (inDrawer) this.effectDrag(head, el, inDrawer, a);
    } else {
      tools.append(...this.assemblyButtons(a));
      title.prepend(this.tag(null, a));
      head.append(this.chevron(a), title, ...(chip ? [chip] : []), tools);
      this.headMenu(head, (at) => this.assemblyMenu(a, at));
      this.assemblyDrag(el, head, a);
    }

    const body = document.createElement('div');
    body.className = 'mbody';
    const mod = (id: number): ModuleInst => this.patch.modules.find((m) => m.id === id)!;
    const ins: EdgePort[] = [];
    a.inputs.forEach((r, i) => {
      const m = mod(r.module);
      const pd = DEFS[m.type].inputs.find((q) => q.name === r.port)!;
      // routed pins are shown as promoted parameters; one routed only through macro ranges is a jack (pinRows)
      if (isPin(pd.name) && !this.unrouted(m, pd.name) && pinRows(m, pd.name, a.params).length) return;
      const port = this.port(m, pd, 'in', { label: r.label, rename: () => this.renameRef(r, 'input'), also: r.also, open });
      if (arranging) this.arrangeItem(port, a, 'in', i);
      ins.push({ el: port, module: m.id, port: pd.name });
    });
    const outs = a.outputs.map((r, i) => {
      const m = mod(r.module);
      const pd = DEFS[m.type].outputs.find((q) => q.name === r.port)!;
      const port = this.port(m, pd, 'out', { label: r.label, rename: () => this.renameRef(r, 'output'), also: r.also, open });
      if (arranging) this.arrangeItem(port, a, 'out', i);
      return port;
    });
    // how many columns a display on each row could reach across: its own and those to its right
    const spanRoom: number[] = [];
    paramColumns(a.params).forEach((c, ci) => c.forEach((i) => (spanRoom[i] = ncols - ci)));
    // where its groups (FM-1 pages) start: a divider above a group that has no heading or column of its own
    const shown = a.params.map((r) => rowDef(DEFS[mod(r.module).type], r.param)!);
    const kept = a.params.map((_, i) => i).filter((i) => !shown[i].onScreen);
    const copy = copyStarts(a.params);
    const starts = new Map(groupStarts(kept.map((i) => ({ ...a.params[i], copy: copy[i], knob: !shown[i].screen }))).map((st, k) => [kept[k], st && k > 0]));
    const tie = this.patch.assemblies?.some((x) => x.params.some((r) => r.also || r.names)) ? ties(this.patch) : null;
    // copies shown one at a time (the CZ's envelope steps): only the picked one, under a row that picks it
    const runs = copyRuns(a.params);
    const runOf = (i: number) => runs.find((x) => i >= x.at && i < x.at + x.rows * x.count);
    const params = arranging ? this.arrangeRows(a, body, spanRoom) : a.params.flatMap((r, i): EdgeParam[] => {
      const m = mod(r.module);
      const def = DEFS[m.type];
      const pd = shown[i];
      if (pd.onScreen) return [];
      const run = runOf(i);
      const picked = run ? this.copyPicked(a, run) : 0;
      if (run && Math.floor((i - run.at) / run.rows) !== picked) return [];
      const row = this.paramRow(m, def, pd, { label: r.label, rename: () => this.renameRef(r, 'parameter'), open, ...this.rowShow(r, tie) });
      const first = run && i === run.at + picked * run.rows;
      const lead = first ? a.params[run.at] : r;   // (the run's heading and column break stay above whichever copy shows)
      const above = [...(lead.head ? [this.heading(a, first ? run.at : i)] : []), ...(first ? [this.copyPicker(a, run)] : [])];
      return [{ el: row, input: pd.input ? { module: m.id, port: pd.input } : undefined, col: !!lead.col, above, span: pd.screen ? r.span : undefined, gap: !!starts.get(first ? run.at : i) && !lead.col && !lead.head && !run }];
    });
    // a member Note Out's or Compressor's MIDI badge (D-1502): an effect card in an FX drawer shows its Compressor's too
    const badges = arranging ? [] : allModules(this.patch, a).map((id) => mod(id)).flatMap((m) => this.midiBadge(m, ins) ?? []);
    body.append(...this.edgeLayout(ins, outs, params, badges));
    // an effect's chain jacks in a drawer: the drawer wires them (dashed purple), a cable onto one is refused
    if (inDrawer && a.chain) {
      const mark = (refs: PortRef[], idx: readonly number[], dir: 'in' | 'out'): void => {
        for (const i of idx) if (refs[i]) body.querySelector(`.dot[data-mod="${refs[i].module}"][data-port="${refs[i].port}"][data-dir="${dir}"]`)?.classList.add('chain');
      };
      mark(a.inputs, a.chain.ins, 'in');
      mark(a.outputs, a.chain.outs, 'out');
    }
    // the children shown whole on this card (spec Model 6): live cards inside its body, their cables free
    const shownCards = embed ? [] : (a.cards ?? []).map((id) => childrenOf(this.patch, a).find((c) => c.id === id && !c.drawer)).filter((c): c is AssemblyInst => !!c);
    if (shownCards.length && !arranging) {
      const box = document.createElement('div');
      box.className = 'embed-cards';
      box.append(...shownCards.map((c) => this.container(c, perVoice, undefined, { embedIn: a })));
      body.append(box);
      el.dataset.embedHost = '';
    }
    if (arranging) {
      const kids = childrenOf(this.patch, a).filter((c) => !c.drawer);
      if (kids.length) body.append(this.embedPicker(a, kids));
    }
    if (!a.inputs.length && !a.outputs.length && !a.params.length && !shownCards.length) {
      const hint = document.createElement('p');
      hint.className = 'muted empty';
      hint.textContent = 'nothing exposed: open it and mark ports and parameters';
      body.append(hint);
    }
    el.append(head, body);
    return el;
  }

  /** Arrange mode's list of the children that can be shown whole on the card (spec Model 6): one switch each */
  private embedPicker(a: AssemblyInst, kids: AssemblyInst[]): HTMLElement {
    const box = document.createElement('div');
    box.className = 'embed-pick';
    const label = document.createElement('span');
    label.textContent = 'Show whole on the card:';
    box.append(label);
    for (const c of kids) {
      const on = !!a.cards?.includes(c.id);
      const b = this.button(c.label, on ? `${c.label} shows whole on this card. Click to show it as rows again` : `Show ${c.label} whole on this card, as a live card with its own jacks`, () => this.setEmbedded(a, c, !on), 'sm embed-toggle');
      b.setAttribute('aria-pressed', String(on));
      box.append(b);
    }
    return box;
  }

  /** a child shown whole on its parent's card, or not (a layout change: undoable, saved, no engine reload) */
  private setEmbedded(a: AssemblyInst, child: AssemblyInst, on: boolean): void {
    this.layoutChange(() => {
      const list = (a.cards ?? []).filter((id) => id !== child.id);
      if (on) list.push(child.id);
      if (list.length) a.cards = list;
      else delete a.cards;
    });
  }

  /** the ⋯ of a child shown whole on its parent's card */
  private embedMenu(parent: AssemblyInst, a: AssemblyInst, at: MenuAt): void {
    this.popMenu([
      { text: a.bypass ? 'Turn on' : 'Bypass', run: () => this.switchAssembly(a) },
      { text: 'Rename', run: () => this.rename(a) },
      { text: 'Show as rows again', run: () => this.setEmbedded(parent, a, false) },
    ], at);
  }

  // ---- FX drawers (spec "The drawer (editor)"): the plug on the card, the drawer sliding out from behind it, the effect
  // cards inside, effects dropped in and dragged out. Every change to a drawer goes through fx-drawer.ts in one change(),
  // which rewires the chain, so it never goes silent (#1214).

  /** the jack on the canvas that shows this end: its own, or a merged jack that includes it */
  private jackAt(t: Endpoint, dir: 'in' | 'out'): HTMLElement | undefined {
    return this.ports.get(this.key(t.module, t.port, dir)) ?? [...this.ports.values()].find((dot) =>
      dot.dataset.dir === dir && dot.dataset.also && (JSON.parse(dot.dataset.also) as Target[]).some((x) => sameEnd(x, t)));
  }

  /** a drawer on the card that shows its jacks: the tab (or the plug and its strip), or the open drawer with its effects;
   *  placed by layoutDrawer */
  private buildDrawer(d: AssemblyInst, perVoice: number): void {
    const own = ownerOf(this.patch, d);
    const output = this.patch.modules.find((m) => m.type === 'output');
    const owner = own === 'output' ? null : own;
    const ends: Endpoint[] = owner ? [...(d.drawer?.taps ?? [])] : output ? [{ module: output.id, port: 'l' }, { module: output.id, port: 'r' }] : [];
    const taps = [...new Set(ends.map((t) => this.jackAt(t, owner ? 'out' : 'in')).filter((j): j is HTMLElement => !!j))];
    const host = taps[0]?.closest<HTMLElement>('.module');
    if (!host || host.parentElement !== this.modulesEl) return;   // (its card is not on the canvas: inside a collapsed assembly)
    const effects = effectsOf(this.patch, d);
    const v: DrawerView = { d, label: owner ? owner.label : 'Output', side: owner ? 'r' : 'l', host, taps, plug: null, lip: null, drawer: null, ends: [], layer: null, geom: '' };
    this.drawerViews.set(d.id, v);
    // (its port's label too, in the drawer's colour)
    for (const t of taps) {
      t.classList.add('plugged');
      if (t.parentElement?.classList.contains('port')) t.parentElement.classList.add('plugged');
    }
    if (d.open) this.drawerEl(v, effects, perVoice);
    else {
      this.plugEl(v, effects.length);
      // the effects' jacks are hidden: their modulation cables end on the plug
      for (const id of allModules(this.patch, d)) this.fxAnchors.set(id, v.plug!);
      const meter = (v.lip ?? v.plug)!.querySelector<HTMLElement>('.fx-meter');
      if (meter) this.fxMeters.push({ key: `fxmeter:${d.id}`, el: meter, chans: this.meterChans(effects, owner, output) });
    }
    if (v.plug || v.lip) this.fillClosed(v);
    if (v.drawer) this.markDrawer(v);
    this.drawerEnds(v, effects, output, owner);
    for (const el of [v.lip, v.plug, v.drawer]) if (el) host.before(el);
  }

  /** what a closed drawer's meter measures, per side: the sound after its effects (an instrument's drawer outputs; for the
   *  Output drawer its last effect's, else what feeds the Output) */
  private meterChans(effects: AssemblyInst[], owner: AssemblyInst | null, output: ModuleInst | undefined): { id: number; port: string }[][] {
    return ([0, 1] as const).map((ch) => {
      const last = effects[effects.length - 1];
      const ref = last?.chain && last.outputs[last.chain.outs[ch]];
      const list: Endpoint[] = owner ? drawerOutput(this.patch, owner.id, ch) : ref ? targetsOf(ref)
        : this.patch.cables.filter((c) => c.to.module === output?.id && c.to.port === (ch ? 'r' : 'l')).map((c) => c.from);
      return list.map((t) => ({ id: t.module, port: t.port }));
    });
  }

  /**
   * The drawer's own jacks on its far edge (on the plug while closed). An instrument's: its sound after the effects
   * (fx-drawer.ts drawerOutput), cabled like its own output. The Output drawer's: the Output's l / r, where cables come in;
   * with effects, the cables into the first effect are drawn to them.
   */
  private drawerEnds(v: DrawerView, effects: AssemblyInst[], output: ModuleInst | undefined, owner: AssemblyInst | null): void {
    const box = v.drawer ?? v.plug!;
    const make = (end: Endpoint, also: Endpoint[], dir: 'in' | 'out', title: string): HTMLElement | null => {
      const m = this.patch.modules.find((x) => x.id === end.module);
      const pd = m && (dir === 'out' ? DEFS[m.type].outputs : DEFS[m.type].inputs).find((q) => q.name === end.port);
      if (!m || !pd) return null;
      const dot = this.jack(m, pd, dir);
      dot.classList.add('fx-end');
      dot.title = title;
      if (also.length) dot.dataset.also = JSON.stringify(also);
      const wrap = document.createElement('span');
      wrap.className = 'fx-jack';
      wrap.append(dot);
      box.append(wrap);
      v.ends.push(dot);
      return dot;
    };
    if (owner) {
      const seen = new Set<string>();
      for (const ch of [0, 1] as const) {
        const list = ([] as Endpoint[]).concat(drawerOutput(this.patch, owner.id, ch) ?? []);
        const sig = JSON.stringify(list);
        if (!list.length || seen.has(sig)) continue;
        seen.add(sig);
        make(list[0], list.slice(1), 'out', `${v.label} ${ch ? 'out R' : 'out L'}, after its effects: cable it as the instrument's own output`);
      }
      return;
    }
    if (!output) return;
    const first = effects[0];
    (['l', 'r'] as const).forEach((port, ch) => {
      const own = this.ports.get(this.key(output.id, port, 'in'));
      const dot = make({ module: output.id, port }, [], 'in', `Into the Output's FX drawer, ${port === 'l' ? 'left' : 'right'}`);
      if (!dot || !first?.chain) return;
      // (the Output's own jack keeps the chain's last wire; the cables into the first effect are drawn here)
      if (own) this.ports.set(this.key(output.id, port, 'in'), own);
      const ref = first.inputs[first.chain.ins[ch]];
      if (ref) for (const t of targetsOf(ref)) this.ports.set(this.key(t.module, t.port, 'in'), dot);
    });
  }

  /** the canvas is narrow (FX_NARROW): drawers open below their card, a closed one is the plug with its strip */
  private narrowCanvas(): boolean {
    return this.canvas.clientWidth > 0 && this.canvas.clientWidth < FX_NARROW;
  }

  /**
   * The closed drawer (D-1341): on the card's edge over the jacks the chain takes, the FX tab with the chain (fxsound
   * design C, filled by fillClosed); on a narrow canvas the small FX plug, with the chain on a strip under the card
   * (`lip`). A click on either opens the drawer; an effect dropped on either goes in at the end, held there it springs the
   * drawer open.
   */
  private plugEl(v: DrawerView, n: number): void {
    const tab = !this.fxNarrow;
    const p = document.createElement('div');
    p.className = `fx-plug side-${v.side}` + (tab ? ' fx-tab' : '') + (n ? '' : ' empty') + (this.asmOffShown(v.d) ? ' off' : '');
    const what = n ? `${n} effect${n === 1 ? '' : 's'}` : 'no effects yet';
    const open = (): void => {
      this.setDrawerOpen(v.d.id, true);
      this.ev.onLayout(this.patch);
      this.clearForDrawer(v.d.id);
    };
    const meter = (): HTMLElement => {
      const m = document.createElement('span');
      m.className = 'fx-meter';
      m.title = `The level of ${v.label} after its effects`;
      m.append(document.createElement('i'));
      return m;
    };
    for (const el of [p, ...(tab ? [] : [document.createElement('div')])]) {
      el.dataset.drawer = String(v.d.id);
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      el.title = `FX drawer of ${v.label}: ${what}. Click to open it. Drop an effect here to add it at the end, or hold it here to pick its place`;
      el.setAttribute('aria-label', `Open the FX drawer of ${v.label} (${what})`);
      el.addEventListener('pointerdown', (e) => e.stopPropagation());   // (no rubber band from it)
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!(e.target as HTMLElement).closest('.dot, button')) open();
      });
      el.addEventListener('keydown', (e) => {
        if (e.target !== el || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        open();
      });
      this.drawerMenuOn(el, v);
      if (el !== p) {
        el.className = 'fx-lip' + (this.asmOffShown(v.d) ? ' off' : '');
        const row = document.createElement('div');
        row.className = 'fx-lrow';
        el.append(row, meter());
        v.lip = el;
      }
    }
    p.innerHTML = '<svg class="fx-plug-shape" aria-hidden="true"><path/></svg>';
    if (tab) p.append(meter());
    else for (let i = 0; i < 2; i++) {
      const l = document.createElement('span');
      l.className = 'fx-pl';
      l.textContent = n ? 'FX' : 'FX +';
      if (n && !i) {
        const c = document.createElement('small');
        c.textContent = String(n);
        l.append(c);
      }
      p.append(l);
    }
    const badge = document.createElement('span');
    badge.className = 'fx-badge';
    badge.textContent = '+ at the end · hold to open';
    p.append(badge);
    v.plug = p;
  }

  /**
   * A closed drawer's chain, from the patch or from its marks (fxMarks: a preset pointed at in the menu, or just loaded).
   * The tab: its header (FX and the count, the CPU share, the drawer's ⏻) and a row per effect in signal order (its ⏻,
   * its name, its mix as a mini bar); layoutDrawer places the rows. The strip under a narrow card: FX, the count, the names.
   */
  private fillClosed(v: DrawerView): void {
    const marks = this.fxMarks.get(v.d.id);
    const preview = marks?.mode === 'preview';
    const items = marks
      ? marks.fx.map((c) => {
        const effect = c.effect && assemblyById(this.patch, c.effect.id) ? c.effect : null;
        return { name: c.name, effect, on: effect && !preview ? !this.asmOffShown(effect) : c.on, mark: FX_MARK[c.kind], says: changeText(c, preview) };
      })
      : effectsOf(this.patch, v.d).map((e) => ({ name: e.label || e.name, effect: e as AssemblyInst | null, on: !this.asmOffShown(e), mark: '', says: '' }));
    const count = items.filter((it) => it.mark !== 'gone').length;
    for (const el of [v.plug, v.lip]) el?.classList.toggle('previewing', preview);
    if (v.lip) {
      const row = v.lip.querySelector<HTMLElement>(':scope > .fx-lrow')!;
      const head = document.createElement('b');
      head.textContent = `FX ${count || '+'}`;
      row.replaceChildren(head);
      if (!items.length) row.append(Object.assign(document.createElement('span'), { className: 'none', textContent: 'no effects' }));
      items.forEach((it, i) => {
        if (i) row.append(' · ');
        row.append(Object.assign(document.createElement('span'), { className: (it.on ? '' : 'off ') + it.mark, textContent: it.name, title: it.says }));
      });
    }
    const p = v.plug;
    if (!p?.classList.contains('fx-tab')) return;
    p.querySelectorAll(':scope > :is(.fx-th, .fx-tr)').forEach((el) => el.remove());
    const meter = p.querySelector(':scope > .fx-meter');
    const head = document.createElement('div');
    head.className = 'fx-th';
    const title = document.createElement('span');
    title.className = 'grow';
    title.textContent = `FX ${count || '+'}`;
    const off = this.asmOffShown(v.d);
    const pw = this.button('⏻', 'The whole drawer on / off (each effect keeps its own switch)', () => this.switchAssembly(v.d), 'pw');
    pw.classList.toggle('on', !off);
    pw.setAttribute('aria-pressed', String(!off));
    head.append(title, this.costSlot(this.costs?.assemblies.get(v.d.id)), pw);
    p.insertBefore(head, meter);
    for (const it of items) {
      const row = document.createElement('div');
      row.className = 'fx-tr' + (it.on ? '' : ' off') + (it.mark ? ` ${it.mark}` : '');
      const amount = it.effect && it.mark !== 'gone' ? effectAmount(this.patch, it.effect) : null;
      if (it.effect && it.mark !== 'gone') row.dataset.asm = String(it.effect.id);
      row.style.setProperty('--p', String(amount ?? 0));
      const nothru = !marks && it.effect ? passThroughProblem(this.patch, it.effect) : null;
      if (it.says) row.title = `${it.name}: ${it.says}`;
      else if (nothru) {
        row.title = `${it.name}: ${passThroughText(nothru)}. Its card's ⋯ menu: ${passThroughAction(this.patch, it.effect!)}`;
        row.classList.add('nothru');
      }
      const sw = it.effect && !preview && it.mark !== 'gone'
        ? this.button('⏻', `${it.name} on / off (bypass)`, () => this.switchAssembly(it.effect!), 'pw')
        : document.createElement('span');
      sw.classList.add('pw');
      sw.classList.toggle('on', it.on);
      if (sw instanceof HTMLButtonElement) sw.setAttribute('aria-pressed', String(it.on));
      else sw.textContent = '⏻';
      const name = document.createElement('span');
      name.className = 'n';
      name.textContent = it.name;
      const bar = document.createElement('span');
      bar.className = 'mb';
      bar.hidden = amount === null;
      bar.append(document.createElement('i'));
      row.append(sw, name, bar);
      p.insertBefore(row, meter);
    }
    const last = document.createElement('div');
    last.className = items.length ? 'fx-tr more' : 'fx-tr none';
    last.textContent = items.length ? '' : 'drop effects here';
    p.insertBefore(last, meter);
  }

  /** an open drawer's marks (fxMarks): on each effect card what the preset does to it, and while previewing a ghost card
   *  where it adds an effect; none without marks */
  private markDrawer(v: DrawerView): void {
    const el = v.drawer!, row = el.querySelector<HTMLElement>(':scope > .fx-row')!;
    row.querySelectorAll(':scope > .fx-ghost').forEach((g) => g.remove());
    row.querySelectorAll(':scope > .fx-card > .fx-mkb').forEach((b) => b.remove());
    row.querySelectorAll(':scope > .fx-card').forEach((c) => c.classList.remove('fx-gone', 'fx-new', 'fx-chg'));
    const marks = this.fxMarks.get(v.d.id);
    const preview = marks?.mode === 'preview';
    el.classList.toggle('previewing', preview);
    if (!marks) return;
    const badge = (c: EffectChange): HTMLElement => {
      const b = document.createElement('span');
      b.className = 'fx-mkb' + (c.kind === 'gone' ? ' red' : '');
      b.textContent = changeText(c, preview);
      return b;
    };
    // from the end: each ghost goes before the card (or ghost) of the change after it
    let next: Element = row.querySelector(':scope > .fx-slot')!;
    for (const c of [...marks.fx].reverse()) {
      const card = c.effect && row.querySelector(`:scope > .fx-card[data-asm="${c.effect.id}"]`);
      if (card) {
        if (c.kind !== 'same') {
          card.classList.add(c.kind === 'gone' ? 'fx-gone' : c.kind === 'add' ? 'fx-new' : 'fx-chg');
          card.append(badge(c));
        }
        next = card;
      } else if (c.kind === 'add' && preview) {
        const ghost = document.createElement('div');
        ghost.className = 'fx-ghost';
        ghost.title = `Loading the preset adds ${c.name} here`;
        const tag = document.createElement('span');
        tag.className = 'mtag fx fx-own';
        tag.textContent = 'FX';
        const name = document.createElement('span');
        name.textContent = c.name;
        const head = document.createElement('div');
        head.className = 'gh';
        head.append(tag, name);
        ghost.append(head, badge(c));
        row.insertBefore(ghost, next);
        next = ghost;
      }
    }
  }

  /** a drawer's chain or marks drawn again in place (a switch, a preset pointed at or loaded) and placed at once */
  private refreshDrawer(v: DrawerView): void {
    if (v.plug || v.lip) this.fillClosed(v);
    if (v.drawer) this.markDrawer(v);
    v.geom = '';
    if (v.host.isConnected && (v.plug ?? v.drawer)?.isConnected) this.layoutDrawer(v);
  }

  /** the open drawer: its header (▼, name, CPU, ⏻), each effect as a full live card in signal order, the + slot */
  private drawerEl(v: DrawerView, effects: AssemblyInst[], perVoice: number): void {
    const el = document.createElement('div');
    const narrow = this.fxNarrow;
    el.className = `fx-drawer side-${v.side}` + (narrow ? ' under' : '') + (this.asmOffShown(v.d) ? ' off' : '') + (this.sliding.has(v.d.id) ? ' shut' : '');
    el.dataset.drawer = String(v.d.id);
    el.innerHTML = '<svg class="fx-shape" aria-hidden="true"><g><path class="body"/><path class="gut"/><path class="gutl"/><path class="edge"/></g></svg>';
    const layer = document.createElementNS(SVGNS, 'svg') as SVGSVGElement;
    layer.setAttribute('class', 'cables fx-layer');
    layer.innerHTML = '<g class="fx-deco"></g>';
    v.layer = layer;
    const head = document.createElement('div');
    head.className = 'fx-dh';
    const close = this.button('▼', `Close the FX drawer of ${v.label}`, () => {
      this.setDrawerOpen(v.d.id, false);
      this.ev.onLayout(this.patch);
    }, 'sm fx-close');
    const name = document.createElement('span');
    name.className = 'grow';
    name.textContent = `FX · ${v.label}`;
    const off = this.asmOffShown(v.d);
    const pw = this.button('⏻', 'The whole drawer on / off (each effect keeps its own switch)', () => this.switchAssembly(v.d), 'pw');
    pw.classList.toggle('on', !off);
    pw.setAttribute('aria-pressed', String(!off));
    head.append(close, name, this.costSlot(this.costs?.assemblies.get(v.d.id)), pw);
    this.drawerMenuOn(head, v);
    const row = document.createElement('div');
    row.className = 'fx-row';
    for (const e of effects) row.append(this.container(e, perVoice, undefined, { drawer: v.d }));
    const slot = document.createElement('button');
    slot.type = 'button';
    slot.className = 'fx-slot' + (effects.length ? '' : ' empty');
    slot.innerHTML = '<b>+</b><span>drop effects here</span>';
    slot.title = 'Add an effect to this drawer (or drag one here from the canvas or the Library)';
    slot.onclick = (e) => {
      e.stopPropagation();
      this.ev.onAddEffect?.(v.d.id, effects.length);
    };
    const mark = document.createElement('div');
    mark.className = 'fx-mark';
    mark.hidden = true;
    row.append(slot);
    el.append(layer, head, row, mark);
    el.addEventListener('pointerdown', (e) => { if (e.target === el || (e.target as Element).closest('.fx-dh, .fx-shape')) e.stopPropagation(); });
    v.drawer = el;
    if (this.sliding.delete(v.d.id)) requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('shut')));
  }

  /** the plugs (tabs, strips) and open drawers drawn and placed */
  private drawerBoxes(): HTMLElement[] {
    return [...this.drawerViews.values()].flatMap((v) => (v.geom ? [v.plug, v.lip, v.drawer].filter((el): el is HTMLElement => !!el) : []));
  }

  /** lay the drawers out (layoutDrawer); true when one changed */
  private layoutDrawers(): boolean {
    let changed = false;
    for (const v of this.drawerViews.values()) if (v.host.isConnected) {
      const was = v.geom;
      this.layoutDrawer(v);
      changed ||= v.geom !== was;
    }
    return changed;
  }

  /**
   * Place a drawer on its card (layout px), from where the card and its jacks are now. Closed on a wide canvas: the FX
   * tab 18 px under the card's edge, from beside the header (as far up as the free jacks above the chain's jacks allow)
   * down past the chain's jacks and its rows (planTab); a free jack between the chain's jacks shows through a window, the
   * band along the tab's outer edge passing it (fxdrawer4 design E). On a narrow canvas: the small plug, as tall as the
   * jacks it covers (two lobes round such a window), and the strip under the card. Open: the drawer starts 10 px below the
   * card's top and is as tall as its tallest effect card with its header and padding (drawerHeight), with a gutter beside
   * the card for the outputs it passes; on a narrow canvas, below the card, as tall as its rows.
   */
  private layoutDrawer(v: DrawerView): void {
    const z = this.zoom;
    const hr = v.host.getBoundingClientRect();
    const hx = v.host.offsetLeft, hy = v.host.offsetTop, hw = v.host.offsetWidth, hh = v.host.offsetHeight;
    const at = (el: Element): Pt => {
      const r = el.getBoundingClientRect();
      return { x: (r.left + r.width / 2 - hr.left) / z, y: Math.round((r.top + r.height / 2 - hr.top) / z) };
    };
    const ys = [...new Set(v.taps.map((t) => at(t).y))].sort((a, b) => a - b);
    const edge = v.side === 'r' ? hw : 0;
    const outs = [...v.host.querySelectorAll<HTMLElement>(`.dot[data-dir="${v.side === 'r' ? 'out' : 'in'}"]`)]
      .filter((d) => !v.taps.includes(d) && d.dataset.edge !== 'bottom' && !d.closest('.embedded') && Math.abs(at(d).x - edge) < 12)
      .map((d) => ({ d, y: at(d).y })).sort((a, b) => a.y - b.y);
    const row = v.drawer?.querySelector<HTMLElement>(':scope > .fx-row');
    const narrow = !!v.drawer?.classList.contains('under');
    const tabRows = v.plug?.querySelectorAll(':scope > .fx-tr').length;
    const geom = [hx, hy, hw, hh, ys, outs.map((o) => o.y), row?.offsetWidth, row?.offsetHeight, narrow && this.canvas.clientWidth / z, tabRows].join(' ');
    if (geom === v.geom) return;
    v.geom = geom;
    const place = (el: HTMLElement, x: number, y: number): void => {
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
    };
    const R = FX_R;
    if (v.lip) {
      place(v.lip, hx + 10, hy + hh - FX_TUCK);
      v.lip.style.width = `${hw - 20}px`;
    }
    if (v.plug?.classList.contains('fx-tab')) {
      const p = v.plug;
      const rows = [...p.querySelectorAll<HTMLElement>(':scope > .fx-tr:not(.more, .none)')];
      const plan = planTab(ys, outs.map((o) => o.y), hh, rows.length);
      const W = FX_TUCK + TAB_W, H = plan.h;
      place(p, v.side === 'r' ? hx + hw - FX_TUCK : hx - W + FX_TUCK, hy + plan.top);
      p.style.width = `${W}px`;
      p.style.height = `${H}px`;
      p.classList.toggle('window', !!plan.win);
      const svg = p.querySelector('svg')!, path = svg.querySelector('path')!;
      svg.setAttribute('width', String(W));
      svg.setAttribute('height', String(H));
      const hx1 = W - FX_BAND;
      path.setAttribute('d', `M0 0 H${W - R} A${R} ${R} 0 0 1 ${W} ${R} V${H - R} A${R} ${R} 0 0 1 ${W - R} ${H} H0 Z` + (plan.win
        ? ` M2 ${plan.win[0]} H${hx1 - 4} A4 4 0 0 1 ${hx1} ${plan.win[0] + 4} V${plan.win[1] - 4} A4 4 0 0 1 ${hx1 - 4} ${plan.win[1]} H2 Z` : ''));
      path.setAttribute('transform', v.side === 'r' ? '' : `translate(${W} 0) scale(-1 1)`);
      rows.forEach((r, i) => {
        r.hidden = i >= plan.shown;
        if (i < plan.shown) r.style.top = `${plan.rows[i]}px`;
      });
      const last = p.querySelector<HTMLElement>(':scope > .fx-tr:is(.more, .none)')!;
      last.hidden = last.classList.contains('more') && plan.shown >= rows.length;
      last.textContent = last.classList.contains('more') ? `+${rows.length - plan.shown} more` : last.textContent;
      last.style.top = `${plan.rows[plan.shown] ?? plan.rows[0]}px`;
      const meter = p.querySelector<HTMLElement>(':scope > .fx-meter')!;
      meter.style.top = `${TAB_HEAD}px`;
      meter.style.height = `${Math.max(8, (plan.win ? plan.win[0] - 4 : H - TAB_FOOT) - TAB_HEAD)}px`;
      v.ends.forEach((dot, i) => place(dot.parentElement!, v.side === 'r' ? W : 0, ys[Math.min(i, ys.length - 1)] - plan.top));
    } else if (v.plug) {
      const p = v.plug;
      const W = FX_TUCK + (p.classList.contains('empty') ? FX_PLUG_EMPTY_W : FX_PLUG_W);
      const y0 = ys[0], y1 = ys[ys.length - 1], H = y1 - y0 + 30;
      const win = outs.some((o) => o.y > y0 + 6 && o.y < y1 - 6);
      place(p, v.side === 'r' ? hx + hw - FX_TUCK : hx - W + FX_TUCK, hy + y0 - 15);
      p.style.width = `${W}px`;
      p.style.height = `${H}px`;
      p.classList.toggle('window', win);
      const svg = p.querySelector('svg')!, path = svg.querySelector('path')!;
      svg.setAttribute('width', String(W));
      svg.setAttribute('height', String(H));
      const hx1 = W - FX_BAND, wy0 = 28, wy1 = H - 28;
      path.setAttribute('d', `M0 0 H${W - 9} A9 9 0 0 1 ${W} 9 V${H - 9} A9 9 0 0 1 ${W - 9} ${H} H0 Z` +
        (win ? ` M2 ${wy0} H${hx1 - 4} A4 4 0 0 1 ${hx1} ${wy0 + 4} V${wy1 - 4} A4 4 0 0 1 ${hx1 - 4} ${wy1} H2 Z` : ''));
      path.setAttribute('transform', v.side === 'r' ? '' : `translate(${W} 0) scale(-1 1)`);
      const mid = FX_TUCK + (W - FX_TUCK - (win ? FX_BAND : 0)) / 2;
      const lx = v.side === 'r' ? mid : W - mid;
      const labels = p.querySelectorAll<HTMLElement>(':scope > .fx-pl');
      labels.forEach((l, i) => {
        l.hidden = i > 0 && !win;
        l.classList.toggle('roomy', !win && H > 40);
        place(l, lx, win ? (i ? H - 15 : 15) : H / 2);
      });
      v.ends.forEach((dot, i) => place(dot.parentElement!, v.side === 'r' ? W : 0, ys[Math.min(i, ys.length - 1)] - y0 + 15));
    }
    const el = v.drawer;
    if (!el || !row) return;
    if (narrow) {
      el.style.minWidth = `${hw}px`;
      el.style.maxWidth = `${Math.max(hw, this.canvas.clientWidth / z - 24)}px`;
      place(el, hx, hy + hh - FX_TUCK);
    } else {
      el.style.minHeight = '';
      el.style.minHeight = `${drawerHeight(el.offsetHeight, hh, ys[ys.length - 1] ?? 0)}px`;
      el.style.top = `${hy + FX_INSET}px`;
    }
    // the card's other outputs beside the drawer stay on its edge over the gutter (those below it are not covered)
    const others = narrow ? outs : outs.filter((o) => o.y < FX_INSET + el.offsetHeight + 8);
    const gut = others.length ? FX_GUTTER : FX_GUTTER_BARE;
    el.style.setProperty('--fx-lead', `${FX_TUCK + gut}px`);
    el.style.setProperty('--fx-band', `${FX_TUCK + 36}px`);
    const w = el.offsetWidth, h = el.offsetHeight;
    if (!narrow) el.style.left = `${v.side === 'r' ? hx + hw - FX_TUCK : hx + FX_TUCK - w}px`;
    const svg = el.querySelector<SVGSVGElement>(':scope > .fx-shape')!;
    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h));
    const set = (cls: string, d: string): void => svg.querySelector(`.${cls}`)!.setAttribute('d', d);
    if (narrow) {
      const band = FX_TUCK + 36, wide = w > hw + 1;
      const body = wide
        ? `M0 0 H${hw - 2} V${FX_TUCK} H${w - R} A${R} ${R} 0 0 1 ${w} ${FX_TUCK + R} V${h - R} A${R} ${R} 0 0 1 ${w - R} ${h} H${R} A${R} ${R} 0 0 1 0 ${h - R} Z`
        : `M0 0 H${w} V${h - R} A${R} ${R} 0 0 1 ${w - R} ${h} H${R} A${R} ${R} 0 0 1 0 ${h - R} Z`;
      set('body', body);
      set('edge', body);
      set('gut', wide ? `M0 0 H${hw - 2} V${FX_TUCK} H${w - R} A${R} ${R} 0 0 1 ${w} ${FX_TUCK + R} V${band} H0 Z` : `M0 0 H${w} V${band} H0 Z`);
      set('gutl', `M0 ${band} H${w}`);
      svg.querySelector('g')!.removeAttribute('transform');
    } else {
      // the card's bottom in the drawer's own coordinates: a taller drawer shows below it as a rounded corner
      const below = h > hh - FX_INSET + 0.5;
      const foot = below ? `H${R} A${R} ${R} 0 0 1 0 ${h - R}` : 'H0';
      const body = `M0 0 H${w - R} A${R} ${R} 0 0 1 ${w} ${R} V${h - R} A${R} ${R} 0 0 1 ${w - R} ${h} ${foot} Z`;
      const g = FX_TUCK + gut;
      set('body', body);
      set('edge', body);
      set('gut', `M0 0 H${g} V${h} ${foot} Z`);
      set('gutl', `M${g} 0 V${h}`);
      const t = svg.querySelector('g')!;
      if (v.side === 'r') t.removeAttribute('transform');
      else t.setAttribute('transform', `translate(${w} 0) scale(-1 1)`);
    }
    // the drawer's jacks: level with the chain's ends on the last (first, for the Output) effect card, else with the card's
    const cards = [...row.querySelectorAll<HTMLElement>(':scope > .fx-card')];
    const endCard = v.side === 'r' ? cards[cards.length - 1] : cards[0];
    const chainDots = endCard ? [...endCard.querySelectorAll<HTMLElement>(`.dot.chain[data-dir="${v.side === 'r' ? 'out' : 'in'}"]`)] : [];
    const inDrawer = (dot: HTMLElement): Pt => this.center(dot, el);
    const deco = v.layer!.querySelector('.fx-deco')!;
    deco.replaceChildren();
    v.ends.forEach((dot, i) => {
      const from = chainDots[Math.min(i, chainDots.length - 1)];
      const tap = v.taps[Math.min(i, v.taps.length - 1)];
      const y = from ? inDrawer(from).y : narrow ? FX_TUCK + 36 + FX_HEAD + 50 + i * 24 : ys[Math.min(i, ys.length - 1)] - FX_INSET;
      place(dot.parentElement!, v.side === 'r' ? w : 0, y);
      // a dashed stub from the chain's end (or, empty, from the card's jack) to the drawer's jack
      const a = from ? inDrawer(from) : tap && !narrow ? inDrawer(tap) : null;
      if (!a) return;
      const b = { x: v.side === 'r' ? w : 0, y };
      const stub = document.createElementNS(SVGNS, 'path');
      stub.setAttribute('class', 'cable chain fixed');
      stub.setAttribute('d', v.side === 'r' ? this.curve(a, b) : this.curve(b, a));
      deco.append(stub);
    });
    // the card's other outputs beside the drawer stay on its edge, over the gutter: their cables run down it and out under
    // the drawer; the ones below it are not covered and cable as usual
    for (const o of outs) this.gutterJacks.delete(o.d);
    if (!narrow && v.side === 'r') others.forEach((o, k) => this.gutterJacks.set(o.d, { v, k }));
  }

  /** a gutter jack's cable: along to its lane in the gutter, down past the drawer's bottom, then out to its far end */
  private gutterRoute(from: HTMLElement, to: HTMLElement): Pt[] | undefined {
    const g = this.gutterJacks.get(from);
    if (!g?.v.drawer?.isConnected || !from.isConnected) return undefined;
    const s = this.center(from), t = this.center(to), r = this.worldRect(g.v.drawer);
    const gx = s.x + 14 + g.k * 12, ey = r.y + r.h + 18 + g.k * 10;
    const line = (a: Pt, b: Pt): Pt[] => [{ x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 }, { x: a.x + (2 * (b.x - a.x)) / 3, y: a.y + (2 * (b.y - a.y)) / 3 }, b];
    const c1 = { x: gx, y: s.y }, p1 = { x: gx - 6, y: s.y }, p2 = { x: gx, y: s.y + 6 };
    const c2 = { x: gx, y: ey }, p3 = { x: gx, y: ey - 6 }, p4 = { x: gx + 6, y: ey };
    return [s, ...line(s, p1), c1, c1, p2, ...line(p2, p3), c2, c2, p4, ...this.curvePts(p4, t, 'side', this.endOf(to)).slice(1)];
  }

  /** which cables are an FX drawer's chain wiring (fx-drawer.ts rewire): drawn dashed inside the drawer, never grabbed */
  private chainTest(): (c: Cable) => boolean {
    const outs = new Set<string>(), ins = new Set<string>(), into = new Set<number>();
    const k = (t: Endpoint): string => `${t.module}:${t.port}`;
    for (const d of drawers(this.patch)) {
      const es = effectsOf(this.patch, d);
      const output = ownerOf(this.patch, d) === 'output';
      if (!es.length) continue;
      if (output) {
        for (const m of this.patch.modules) if (m.type === 'output') into.add(m.id);
      } else for (const t of d.drawer?.taps ?? []) outs.add(k(t));
      es.forEach((e, i) => {
        if (!e.chain) return;
        for (const ix of e.chain.ins) if (e.inputs[ix]) for (const t of targetsOf(e.inputs[ix])) ins.add(k(t));
        if (output || i < es.length - 1) for (const ix of e.chain.outs) if (e.outputs[ix]) for (const t of targetsOf(e.outputs[ix])) outs.add(k(t));
      });
    }
    return (c) => outs.has(k(c.from)) && (ins.has(k(c.to)) || into.has(c.to.module));
  }

  /** the layers a cable needs a copy in, over a drawer or a card with embedded cards: it ends on a jack inside one (it would
   *  run under it otherwise), or leaves by an open drawer's gutter */
  private coverLayers(from: HTMLElement, to: HTMLElement): { layer: SVGSVGElement; origin: HTMLElement }[] {
    const out = new Map<HTMLElement, SVGSVGElement>();
    for (const j of [from, to]) {
      const box = j.closest<HTMLElement>('.fx-drawer');
      const v = box ? this.drawerViews.get(Number(box.dataset.drawer)) : undefined;
      if (box && v?.layer && !j.classList.contains('fx-end')) out.set(box, v.layer);
      const host = j.closest('.embed-cards')?.closest<HTMLElement>('.module:not(.embedded)');
      if (host) out.set(host, this.embedLayer(host));
    }
    const g = this.gutterJacks.get(from);
    if (g?.v.drawer && g.v.layer) out.set(g.v.drawer, g.v.layer);
    return [...out].map(([origin, layer]) => ({ origin, layer }));
  }

  /** a card's layer for the cables to its embedded cards' jacks, over its rows and under the embedded cards */
  private embedLayer(card: HTMLElement): SVGSVGElement {
    let svg = card.querySelector<SVGSVGElement>(':scope > svg.embed-cables');
    if (!svg) {
      svg = document.createElementNS(SVGNS, 'svg') as SVGSVGElement;
      svg.setAttribute('class', 'cables embed-cables');
      card.append(svg);
    }
    return svg;
  }

  /** a drawer's element where it shows (the plug while closed); null when it is not drawn (Quick patch, Q3) */
  drawerElement(drawerId: number): HTMLElement | null {
    const v = this.drawerViews.get(drawerId);
    const el = v?.drawer ?? v?.plug;
    return el?.isConnected ? el : null;
  }

  /** slide a drawer out from behind its card, or back (0.2 s): a view change, not an undo step (the plug, ▼, Quick patch Q3,
   *  a drag held over the plug). The patch keeps the state (`open`) */
  setDrawerOpen(drawerId: number, open: boolean): void {
    const d = assemblyById(this.patch, drawerId);
    if (!d?.drawer || !!d.open === open) return;
    const still = typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches;
    d.open = open;
    if (open) {
      if (!still) this.sliding.add(drawerId);
      return this.rebuild();
    }
    const el = this.drawerViews.get(drawerId)?.drawer;
    if (!el || still) return this.rebuild();
    el.classList.add('shut');
    window.setTimeout(() => { if (!assemblyById(this.patch, drawerId)?.open) this.rebuild(); }, FX_SLIDE_MS + 10);
  }

  /** once a drawer the user opened has slid out: the cards it covers move aside (as an expanded assembly's frame pushes
   *  them, tidy.ts pushAside), so their jacks stay in reach; one undo step */
  private clearForDrawer(drawerId: number): void {
    window.setTimeout(() => {
      const v = this.drawerViews.get(drawerId);
      if (!v?.drawer?.isConnected) return;
      const before = this.mark();
      const own = ownerOf(this.patch, v.d);
      const inAsm = new Set(assembliesOf(this.patch).flatMap((a) => a.modules));
      const docked = this.docked();
      const rect = (el: HTMLElement): Rect => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
      const items: { r: Rect; move: (dx: number, dy: number) => void }[] = [];
      for (const m of this.patch.modules) {
        const el = this.cards.get(m.id);
        if (el && el !== v.host && m !== docked && !inAsm.has(m.id)) items.push({ r: rect(el), move: (dx, dy) => { m.x += dx; m.y += dy; } });
      }
      for (const a of assembliesOf(this.patch)) {
        const el = a.open ? this.frames.get(a.id) : this.containers.get(a.id);
        if (el && a !== own && !a.drawer && !parentOf(this.patch, a.id)) items.push({ r: rect(el), move: (dx, dy) => moveAssembly(this.patch, a, dx, dy) });
      }
      pushAside(rect(v.drawer), items.map((it) => it.r)).forEach((r, k) => {
        if (r.x !== items[k].r.x || r.y !== items[k].r.y) items[k].move(r.x - items[k].r.x, r.y - items[k].r.y);
      });
      if (!this.commit(before)) return;
      this.rebuild();
      this.ev.onLayout(this.patch);
    }, FX_SLIDE_MS + 40);
  }

  /** what a card drag can put into a drawer: one audio effect module on its own, or one top-level assembly (any: one that
   *  cannot be an effect is refused on the drop, its reason in the status line) */
  private fxCandidate(set: { mods: ModuleInst[]; asms: AssemblyInst[] }): { module: number } | { assembly: number } | null {
    if (set.mods.length + set.asms.length !== 1) return null;
    const m = set.mods[0];
    if (m) return !assemblyOf(this.patch, m.id) && effectKind(m.type) ? { module: m.id } : null;
    const a = set.asms[0];
    if (parentOf(this.patch, a.id) || a.drawer || childrenOf(this.patch, a).some((c) => c.drawer)) return null;
    return { assembly: a.id };
  }

  /**
   * A card into a drawer at a spot: the user's own assembly not set by Use as an effect… that can sit more than one way
   * (one audio input: an L/R pair or wet) asks how first, in a small menu at `at` (client px, or under `from`). False only
   * when it cannot be an effect at all: nothing changed, the status line says why (an insert that fails reports itself
   * and leaves the patch as it was, change()).
   */
  private fxOffer(spot: FxSpot, what: { module: number } | { assembly: number }, at: { x: number; y: number; from?: HTMLElement }): boolean {
    const a = 'assembly' in what ? assemblyById(this.patch, what.assembly) : undefined;
    const modes = a && !a.fxMode ? effectModes(this.patch, a) : [];
    if (typeof modes === 'string') {
      this.ev.onError(modes);
      return false;
    }
    if (modes.length > 1) {
      const items = modes.map((m): MenuItem => ({ ...MODE_CHOICES[m], run: () => this.fxInsert(spot, what, m) }));
      popMenu(items, at.from ?? null, at.from ? undefined : { x: at.x, y: at.y });
    } else this.fxInsert(spot, what, modes[0]);
    return true;
  }

  /** a top-level assembly of the canvas into a drawer at `at` from its + list (main.ts): as a drag puts it in (fxOffer),
   *  a menu under the drawer's + when it asks how */
  addToDrawerFromCanvas(assemblyId: number, drawerId: number, at: number): boolean {
    const slot = this.drawerViews.get(drawerId)?.drawer?.querySelector<HTMLElement>('.fx-slot') ?? undefined;
    const r = this.canvas.getBoundingClientRect();
    return this.fxOffer({ id: drawerId, at }, { assembly: assemblyId }, { x: r.left + r.width / 2, y: r.top + r.height / 2, from: slot?.isConnected ? slot : undefined });
  }

  /** the drawer spot at a point (client px): a gap in an open drawer's chain, or a closed plug (a margin round it); `skip`:
   *  the effect being dragged, left out of the gaps */
  private fxSpotAt(x: number, y: number, skip?: number): FxSpot | null {
    const m = 16 * this.zoom;
    for (const v of this.drawerViews.values()) {
      if (v.drawer) {
        const r = v.drawer.getBoundingClientRect();
        if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
        let at = 0;
        for (const c of v.drawer.querySelectorAll<HTMLElement>(':scope > .fx-row > .fx-card')) {
          if (Number(c.dataset.asm) === skip) continue;
          const b = c.getBoundingClientRect();
          if (y > b.bottom || (y >= b.top && x > b.left + b.width / 2)) at++;
        }
        return { id: v.d.id, at };
      }
      for (const el of [v.plug, v.lip]) {
        const r = el?.getBoundingClientRect();
        if (r && x >= r.left - m && x <= r.right + m && y >= r.top - m && y <= r.bottom + m) return { id: v.d.id, at: null };
      }
    }
    return null;
  }

  /** a drag's spot shown: the plug lit (with what a drop does), or the purple line at the gap */
  private fxShow(spot: FxSpot | null): void {
    for (const v of this.drawerViews.values()) {
      const hot = spot?.id === v.d.id;
      for (const el of [v.plug, v.lip]) el?.classList.toggle('hot', hot);
      v.drawer?.classList.toggle('hot', hot);
      const mark = v.drawer?.querySelector<HTMLElement>(':scope > .fx-mark');
      const row = v.drawer?.querySelector<HTMLElement>(':scope > .fx-row');
      if (!mark || !row) continue;
      mark.hidden = !hot || spot!.at === null;
      if (mark.hidden) continue;
      const at = spot!.at!;
      const cards = [...row.querySelectorAll<HTMLElement>(':scope > .fx-card')].filter((c) => !c.classList.contains('lifting'));
      const next = cards[at], prev = cards[at - 1], slot = row.querySelector<HTMLElement>(':scope > .fx-slot')!;
      const ref = next ?? prev ?? slot;
      const x = next ? next.offsetLeft - FX_GAP / 2 : prev ? prev.offsetLeft + prev.offsetWidth + FX_GAP / 2 : slot.offsetLeft - 8;
      mark.style.left = `${x - 2}px`;
      mark.style.top = `${ref.offsetTop}px`;
      mark.style.height = `${Math.max(ref.offsetHeight, 40)}px`;
    }
  }

  /**
   * A drag that can drop an effect moved (client px, null: off the canvas): the spot under it shown; held over a closed plug
   * for 0.45 s, the drawer springs open; leaving a drawer that sprung open closes it again.
   */
  private fxDragMove(pt: Pt | null, skip?: number): FxSpot | null {
    const st = this.fxDrag;
    const spot = pt ? this.fxSpotAt(pt.x, pt.y, skip) : null;
    if (spot && spot.at === null) {
      if (!st.timer || st.spot?.id !== spot.id) {
        clearTimeout(st.timer);
        const id = spot.id;
        st.timer = window.setTimeout(() => {
          st.timer = 0;
          st.sprung = id;
          this.setDrawerOpen(id, true);
        }, FX_SPRING_MS);
      }
    } else if (st.timer) {
      clearTimeout(st.timer);
      st.timer = 0;
    }
    if (st.sprung !== null && spot?.id !== st.sprung) {
      const id = st.sprung;
      st.sprung = null;
      this.setDrawerOpen(id, false);
    }
    st.spot = spot;
    this.fxShow(spot);
    return spot;
  }

  /** the end of such a drag (at `pt`, null: cancelled): the spot it was let go over; a drawer that sprung open for it and
   *  got nothing closes again */
  private fxDragEnd(pt: Pt | null, skip?: number): FxSpot | null {
    const spot = pt ? this.fxSpotAt(pt.x, pt.y, skip) : null;
    clearTimeout(this.fxDrag.timer);
    const sprung = this.fxDrag.sprung;
    this.fxDrag = { spot: null, timer: 0, sprung: null };
    this.fxShow(null);
    if (sprung !== null && spot?.id !== sprung) this.setDrawerOpen(sprung, false);
    return spot;
  }

  /** an effect into a drawer at a spot (its end, over the closed plug): one undo step; fx-drawer.ts wraps a module or a
   *  mono assembly for the stereo chain and rewires it */
  private fxInsert(spot: FxSpot, what: { module: number } | { assembly: number } | { type: string } | { def: AssemblyDef }, mode?: ChainMode): boolean {
    const d = assemblyById(this.patch, spot.id);
    return !!d && this.change(() => insertEffect(this.patch, d, what, spot.at ?? undefined, mode));
  }

  /** a drag from the Library's effects moved over the canvas (client px; null: it was cancelled or left): plugs light up,
   *  a held plug springs its drawer open, an open drawer shows the gap a drop goes to */
  dragEffectOver(x: number | null, y = 0): void {
    if (x === null) this.fxDragEnd(null);
    else this.fxDragMove({ x, y });
  }

  /** that drag let go (client px): into the drawer under it (at the gap, or the end over a plug), else a new card at the
   *  point; false when the point is off the canvas. One undo step */
  dropEffect(source: { type: string } | { def: AssemblyDef }, x: number, y: number): boolean {
    const spot = this.fxDragEnd({ x, y });
    if (spot) return this.fxInsert(spot, source);
    const c = this.canvas.getBoundingClientRect();
    if (x < c.left || x > c.right || y < c.top || y > c.bottom) return false;
    const w = this.world.getBoundingClientRect();
    return !!this.placeCard(source, { x: (x - w.left) / this.zoom, y: (y - w.top) / this.zoom });
  }

  /** an effect card's header in a drawer: drag it to another gap, into another drawer, or out onto the canvas (an ordinary
   *  card again; the chain closes the gap) */
  private effectDrag(head: HTMLElement, card: HTMLElement, d: AssemblyInst, a: AssemblyInst): void {
    head.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, select, .preset-chip')) return;
      e.preventDefault();
      e.stopPropagation();
      const x0 = e.clientX, y0 = e.clientY;
      let moving = false;
      const lift = (ev: PointerEvent): void => {
        const el = this.embeds.get(a.id) ?? card;   // (a drawer springing open draws it again)
        el.classList.add('lifting');
        el.closest('.fx-drawer')?.classList.add('dragging');   // (shown past the drawer's edge on its way out)
        el.style.transform = `translate(${(ev.clientX - x0) / this.zoom}px, ${(ev.clientY - y0) / this.zoom}px)`;
      };
      const move = (ev: PointerEvent): void => {
        if (!moving && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
        if (!moving) {
          moving = true;
          this.touch();
          const host = this.drawerViews.get(d.id)?.host;
          if (host) this.raiseCard(host);
        }
        lift(ev);
        this.fxDragMove({ x: ev.clientX, y: ev.clientY }, a.id);
      };
      const up = (ev: PointerEvent): void => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
        removeEventListener('pointercancel', up);
        if (!moving) return;
        const spot = this.fxDragEnd(ev.type === 'pointerup' ? { x: ev.clientX, y: ev.clientY } : null, a.id);
        const el = this.embeds.get(a.id);
        const box = el?.isConnected ? this.worldRect(el) : null;
        const own = assemblyById(this.patch, d.id);
        const done = ev.type !== 'pointerup' || !own ? false
          : spot?.id === own.id ? spot.at !== null && this.change(() => moveEffect(this.patch, own, a.id, spot.at!))
          : spot ? this.change(() => {
            takeOut(this.patch, a.id, a.x, a.y);
            insertEffect(this.patch, assemblyById(this.patch, spot.id)!, { assembly: a.id }, spot.at ?? undefined);
          })
          : !!box && this.change(() => takeOut(this.patch, a.id, Math.round(box.x), Math.round(box.y)));
        if (!done) this.rebuild();
      };
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
      addEventListener('pointercancel', up);
    });
  }

  /** right-click on a drawer's plug (tab, strip) or open drawer's header: its menu at the pointer */
  private drawerMenuOn(el: HTMLElement, v: DrawerView): void {
    el.addEventListener('contextmenu', (e) => {
      if ((e.target as HTMLElement).closest('.dot')) return;
      e.preventDefault();
      e.stopPropagation();
      const w = this.world.getBoundingClientRect();
      this.drawerMenu(v.d, { x: (e.clientX - w.left) / this.zoom, y: (e.clientY - w.top) / this.zoom });
    });
  }

  /** a drawer's menu: an empty drawer can go, leaving the patch as without it (one undo step, D-1348); one with effects
   *  says to take them out first */
  private drawerMenu(d: AssemblyInst, at: MenuAt): void {
    const empty = !effectsOf(this.patch, d).length;
    this.popMenu([
      { text: empty ? 'Remove FX drawer' : 'Remove FX drawer (take the effects out first)', danger: empty,
        run: () => this.change(() => removeDrawer(this.patch, d.id)) },
    ], at);
  }

  /** an effect card's ⋯ in a drawer */
  private effectMenu(d: AssemblyInst, a: AssemblyInst, at: MenuAt): void {
    this.popMenu([
      { text: a.bypass ? 'Turn on' : 'Bypass', run: () => this.switchAssembly(a) },
      { text: 'Rename', key: 'dbl-click', run: () => this.rename(a) },
      { text: 'Take out onto the canvas', run: () => this.takeOutEffect(d, a) },
      { text: 'Save to library', rule: true, run: () => this.saveAssembly(a) },
      ...this.passFixItems(a),
      ...this.presetItems(a),
      { text: 'Remove', danger: true, rule: true, run: () => this.change(() => removeEffect(this.patch, a.id)) },
    ], at);
  }

  /** an effect out of its drawer onto the canvas, beside the drawer: an ordinary card with its own cables */
  private takeOutEffect(d: AssemblyInst, a: AssemblyInst): void {
    const el = this.drawerViews.get(d.id)?.drawer;
    const r = el?.isConnected ? this.worldRect(el) : { x: a.x, y: a.y, w: 0, h: 0 };
    this.change(() => takeOut(this.patch, a.id, Math.round(r.x + r.w + 24), Math.round(r.y)));
  }

  // ---- arranging a collapsed assembly card: the order of its rows and jacks, column breaks, headings

  /** the collapsed assembly whose card is being arranged (its menu's Arrange the card), else null */
  private arrangeAsm: number | null = null;
  /** a heading just added (`asm:row`): drawn as an empty field with the focus until it gets a text */

  /** a layout change of an assembly card: undoable, saved, no engine reload */
  private layoutChange(fn: () => void): void {
    const before = this.mark();
    fn();
    if (!this.commit(before)) return this.rebuild();
    this.rebuild();
    this.ev.onLayout(this.patch);
  }

  /** a heading above row `i` on the collapsed card: plain text (double-click renames; empty removes it) */
  private heading(a: AssemblyInst, i: number): HTMLElement {
    const r = a.params[i];
    const h = document.createElement('div');
    h.className = 'ehead';
    h.textContent = r.head ?? '';
    h.title = 'double-click to rename';
    h.ondblclick = () => {
      const v = window.prompt('Heading (empty removes it)', r.head ?? '');
      if (v !== null) this.layoutChange(() => setHeading(a.params, i, v));
    };
    return h;
  }

  /** while arranging: the mark of a column break above the column's first row, with a button to join the columns */
  private columnChip(a: AssemblyInst, i: number): HTMLElement {
    const c = document.createElement('div');
    c.className = 'ebreak';
    c.textContent = 'new column';
    c.append(this.button('×', 'Join with the column before', () => this.layoutChange(() => setColumnBreak(a.params, i, false)), 'sm arr-x'));
    return c;
  }

  /** while arranging: on a row's top edge, a column break before it; on a display that could reach across `room`
   * columns, ↔ steps how many it spans (1 .. room, then back to 1) */
  private arrangeTools(a: AssemblyInst, i: number, room = 0): HTMLElement {
    const t = document.createElement('span');
    t.className = 'arr-tools';
    const r = a.params[i];
    if (i > 0 && !r.col) t.append(this.button('↦ column', 'Start a new column with this row', () => this.layoutChange(() => setColumnBreak(a.params, i, true)), 'sm'));
    if (room > 1) {
      const now = Math.min(r.span ?? 1, room);
      const next = now >= room ? 1 : now + 1;
      t.append(this.button(`↔ span ${now}`, next > 1 ? `Reach across ${next} columns` : 'Back to its own column', () => this.layoutChange(() => setSpan(a.params, i, next)), 'sm arr-span'));
    }
    const c = r.copies;
    t.append(this.button(c ? `⧉ ${c.count} × ${c.rows}` : '⧉ one at a time',
      'Copies of the same controls the original edits one at a time (the CZ\'s envelope steps): the card shows one, picked by a step row; the FM-1 starts each on a new page',
      () => this.askCopies(a, i), 'sm'));
    for (const b of t.querySelectorAll('button')) b.addEventListener('pointerdown', (e) => e.stopPropagation());
    return t;
  }

  /** ask how many copies of how many rows start at row `i` (`RowCopies`): "8 x 2 step" = eight steps of two rows */
  private askCopies(a: AssemblyInst, i: number): void {
    const c = a.params[i].copies;
    const v = window.prompt(`Copies shown one at a time from this row: how many copies, of how many rows each, and the picker's name (e.g. "8 x 2 step": eight steps of a rate and a level; up to ${COPIES_MAX} of ${COPY_ROWS_MAX} rows). Empty: plain rows again`, c ? `${c.count} x ${c.rows} ${c.name ?? 'step'}` : '8 x 2 step');
    if (v === null) return;
    const m = /^\s*(\d+)\s*[x×*]\s*(\d+)\s*(.*)$/i.exec(v);
    this.layoutChange(() => setCopies(a.params, i, m ? Number(m[2]) : 0, m ? Number(m[1]) : 0, m?.[3]));
  }

  // ---- Arrange mode's rows (D-616): sections (a heading and its rows) cut into pages (one FM-1 page each), read from
  // and written back through arrange.ts. An overlay over the card draws a faint outline around each section and each
  // page, the page's handle on its outline, the one line where a drag would land, + heading, + page break and the × of
  // a page break set by hand.

  /** "ci:at" of the heading field Arrange mode shows before it exists (+ heading): `${assembly id}:${column}:${index}` */
  private newHeading: string | null = null;

  /** whether a row takes a knob, is a display, or is not drawn (set from a module's screen, or gone): arrange.ts KnobOf */
  private knobOf(): KnobOf {
    return (r) => {
      const m = this.patch.modules.find((x) => x.id === r.module);
      const pd = m && rowDef(DEFS[m.type], r.param);
      return !pd || pd.onScreen ? null : !pd.screen;
    };
  }

  /** the rows of the card being arranged, from its layout tree; the overlay follows once the card is on the page */
  private arrangeRows(a: AssemblyInst, body: HTMLElement, spanRoom: number[]): EdgeParam[] {
    const knob = this.knobOf();
    const layout = layoutOf(a.params, a.heads);
    // + heading clicked: a field with no name yet, a new section there (or the name of the rows a column starts with)
    let transient: Sec | null = null;
    const want = this.newHeading?.startsWith(`${a.id}:`) ? this.newHeading.split(':').slice(1).map(Number) : null;
    if (want && layout[want[0]]) {
      const col = layout[want[0]];
      if (want[1] === 0 && col.secs[0]?.head === undefined) transient = col.secs[0];
      else col.secs.splice(want[1], 0, (transient = { rows: [] }));
      transient.head = '';
    }
    const ctx: ArrangeCtx = { a, layout, knob, body, secs: [], transient, line: null };
    const idx = new Map(a.params.map((r, i) => [rowKey(r), i]));
    const out: EdgeParam[] = [];
    layout.forEach((col, ci) => {
      let pending: HTMLElement[] = [];
      let firstInCol = true;
      let last: EdgeParam | null = null;
      col.secs.forEach((sec, si) => {
        const head = sec.head !== undefined ? this.arrangeHeading(ctx, sec, ci, si) : null;
        const entry: ArrSec = { sec, col: ci, index: si, head, empty: null,
          pages: pagesOf(sec, knob).map((rows) => ({ rows, drawn: rows.filter((r) => knob(r) !== null), els: [] })) };
        ctx.secs.push(entry);
        if (!entry.pages.some((pg) => pg.drawn.length)) {
          if (!head) return;
          const box = document.createElement('div');
          box.className = 'eempty';
          box.textContent = 'empty: drop rows here';
          entry.empty = box;
          head.classList.add('arr-secstart');
          pending.push(head, box);
          return;
        }
        let firstRow = true;
        for (const pg of entry.pages) for (const r of pg.drawn) {
          const i = idx.get(rowKey(r))!;
          const orig = a.params[i];
          const m = this.patch.modules.find((x) => x.id === r.module)!;
          const def = DEFS[m.type];
          const pd = rowDef(def, r.param)!;
          const row = this.paramRow(m, def, pd, { label: orig.label, rename: () => this.renameRef(orig, 'parameter'), ...this.rowShow(orig, null) });
          row.classList.add('arr-row');
          const above: HTMLElement[] = [];
          if (firstInCol && ci > 0) above.push(this.columnChip(a, i));
          above.push(...pending);
          pending = [];
          if (firstRow) {
            if (head) above.push(head);
            (head ?? row).classList.add('arr-secstart');
          } else if (!pg.els.length) row.classList.add('arr-pgstart');
          pg.els.push(row);
          this.arrangeRow(row, ctx, rowKey(r), this.selectable(row, orig));
          row.append(this.arrangeTools(a, i, pd.screen ? spanRoom[i] : 0));
          last = { el: row, input: pd.input ? { module: m.id, port: pd.input } : undefined, col: firstInCol && out.length > 0, above, span: pd.screen ? orig.span : undefined };
          out.push(last);
          firstInCol = false;
          firstRow = false;
        }
      });
      // headings with no rows at the column's end; the column's last element leaves room for + heading under it
      const tail = last as EdgeParam | null;
      if (tail && pending.length) tail.below = pending;
      if (tail) (tail.below?.[tail.below.length - 1] ?? tail.el).classList.add('arr-colend');
    });
    requestAnimationFrame(() => this.drawArrange(ctx));
    return out;
  }

  /** a heading of the card being arranged: its grip (drags the section), the field with the FM-1's page name in it, × */
  private arrangeHeading(ctx: ArrangeCtx, sec: Sec, ci: number, si: number): HTMLElement {
    const fresh = sec === ctx.transient;
    const h = document.createElement('div');
    h.className = 'ehead arr-head';
    if (!fresh) {
      const grip = document.createElement('span');
      grip.className = 'arr-grip';
      grip.textContent = '⠿';
      grip.title = 'Drag: move this section with its pages (between sections, in any column)';
      grip.addEventListener('pointerdown', (e) => this.dragSection(e, ctx, sec, h));
      h.append(grip);
    }
    const field = document.createElement('label');
    field.className = 'hfield';
    const input = document.createElement('input');
    input.type = 'text';
    input.value = sec.head ?? '';
    input.placeholder = 'heading';
    input.maxLength = 40;
    input.setAttribute('aria-label', 'Heading');
    const fm = document.createElement('span');
    fm.className = 'fm1';
    fm.title = "The FM-1's name for these pages";
    const name = (): void => { fm.textContent = `(${fm1Name(input.value, NAME_MAX)})`; };
    name();
    let done = false;
    const commit = (): void => {
      if (done) return;
      done = true;
      if (fresh && !input.value.trim()) {
        this.newHeading = null;
        this.rebuild();
        return;
      }
      if (!fresh && input.value.trim() === sec.head) return;
      this.arrangeChange(ctx, () => renameHeading(ctx.layout, sec, input.value));
    };
    input.oninput = name;
    input.onchange = commit;
    input.onblur = () => { if (fresh || !input.value.trim()) commit(); };
    input.onkeydown = (e) => {
      e.stopPropagation(); // typing is not shortcuts
      if (e.key === 'Enter' || e.key === 'Escape') input.blur();
    };
    input.onpointerdown = (e) => e.stopPropagation();
    field.append(input, fm);
    const x = this.button('×', sec.rows.length ? 'Remove the heading (its rows join the section above)' : 'Remove the heading', () => {
      if (fresh) { this.newHeading = null; this.rebuild(); return; }
      this.arrangeChange(ctx, () => removeHeading(ctx.layout, sec));
    }, 'sm arr-x');
    h.append(field, x);
    h.dataset.sec = `${ci}:${si}`;
    if (fresh) requestAnimationFrame(() => input.focus());
    return h;
  }

  /** an edit of the layout tree, written back to the card as one undo step */
  private arrangeChange(ctx: ArrangeCtx, fn: () => void): void {
    this.newHeading = null;
    this.layoutChange(() => {
      fn();
      // a + heading field that got no name is not part of the card
      const t = ctx.transient;
      if (t?.head === '') {
        if (t.rows.length) delete t.head;
        else for (const col of ctx.layout) col.secs = col.secs.filter((s) => s !== t);
      }
      setLayout(ctx.a, ctx.layout);
    });
  }

  /** the outlines of the sections and pages in client coordinates, measured now */
  private arrangeBoxes(ctx: ArrangeCtx): { sec: Box | null; pages: (Box | null)[] }[] {
    const rect = (el: HTMLElement): Box => el.getBoundingClientRect();
    const union = (bs: Box[]): Box | null => (bs.length ? { left: Math.min(...bs.map((b) => b.left)), top: Math.min(...bs.map((b) => b.top)),
      right: Math.max(...bs.map((b) => b.right)), bottom: Math.max(...bs.map((b) => b.bottom)) } : null);
    return ctx.secs.map((e) => {
      const pages = e.pages.map((pg) => {
        const u = union(pg.els.map(rect));
        return u && { left: u.left - ARR_HANDLE, top: u.top - 2, right: u.right + 2, bottom: u.bottom + 2 };
      });
      const u = union([...(e.head ? [rect(e.head)] : []), ...(e.empty ? [rect(e.empty)] : []), ...pages.filter((b): b is Box => !!b)]);
      return { sec: u && { left: u.left - 3, top: u.top - 3, right: u.right + 3, bottom: u.bottom + 3 }, pages };
    });
  }

  /** draw the overlay of the card being arranged (after layout: it measures the rows) */
  private drawArrange(ctx: ArrangeCtx): void {
    const body = ctx.body;
    if (!body.isConnected) return;
    body.querySelector(':scope > .arr-ov')?.remove();
    const ov = document.createElement('div');
    ov.className = 'arr-ov';
    body.append(ov);
    const br = body.getBoundingClientRect();
    const k = br.width / (body.offsetWidth || 1) || 1;
    const put = (el: HTMLElement, b: Box): HTMLElement => {
      Object.assign(el.style, { left: `${(b.left - br.left) / k}px`, top: `${(b.top - br.top) / k}px`, width: `${(b.right - b.left) / k}px`, height: `${(b.bottom - b.top) / k}px` });
      ov.append(el);
      return el;
    };
    const div = (cls: string): HTMLElement => { const d = document.createElement('div'); d.className = cls; return d; };
    const boxes = this.arrangeBoxes(ctx);
    const act = (fn: () => void) => () => this.arrangeChange(ctx, fn);
    ctx.secs.forEach((e, si) => {
      const b = boxes[si];
      if (b.sec) put(div('arr-secbox'), b.sec);
      e.pages.forEach((pg, pi) => {
        const pb = b.pages[pi];
        if (!pb) return;
        const box = put(div('arr-pgbox'), pb);
        const grip = div('arr-pghandle');
        grip.textContent = '⠿';
        grip.title = 'Drag: move this page (one FM-1 page)';
        grip.addEventListener('pointerdown', (ev) => this.dragPage(ev, ctx, e, pi, box));
        put(grip, { left: pb.left, top: pb.top, right: pb.left + ARR_HANDLE * k, bottom: pb.top + 20 * k });
        // between two rows of a page: + page break
        pg.els.forEach((el, j) => {
          if (j === 0) return;
          const y = (pg.els[j - 1].getBoundingClientRect().bottom + el.getBoundingClientRect().top) / 2;
          const z = put(div('arr-zone'), { left: pb.left + ARR_HANDLE * k, top: y - 5 * k, right: pb.right, bottom: y + 5 * k });
          const key = rowKey(pg.drawn[j]);
          z.append(this.button('+ page break', 'Start a new FM-1 page here', act(() => addBreak(ctx.layout, key, ctx.knob)), 'sm arr-zbtn'));
        });
        // a page break set by hand: its × between the two pages
        const prev = b.pages[pi - 1];
        if (pi > 0 && prev && pg.rows[0].group) {
          const y = (prev.bottom + pb.top) / 2;
          const z = put(div('arr-brk'), { left: pb.left + ARR_HANDLE * k, top: y - 7 * k, right: pb.right, bottom: y + 7 * k });
          const key = rowKey(pg.rows[0]);
          z.append(this.button('page break ×', 'Remove this page break: the two pages join', act(() => removeBreak(ctx.layout, key)), 'sm arr-brkx'));
        }
      });
    });
    // + heading: at the top of each column and under each section
    ctx.layout.forEach((col, ci) => {
      const own = ctx.secs.map((e, i) => ({ e, b: boxes[i].sec })).filter((x) => x.e.col === ci && x.b);
      if (!own.length) return;
      const add = (at: number, y: number, b: Box): void => {
        const z = put(div('arr-zone arr-hzone'), { left: b.left, top: y - 6 * k, right: b.right, bottom: y + 6 * k });
        z.append(this.button('+ heading', 'A heading here (it stays when it has no rows)', () => {
          this.newHeading = `${ctx.a.id}:${ci}:${at}`;
          this.rebuild();
        }, 'sm arr-zbtn'));
      };
      if (!ctx.transient || ctx.secs.find((e) => e.sec === ctx.transient)?.col !== ci) add(0, own[0].b!.top - 8 * k, own[0].b!);
      own.forEach((x) => add(x.e.index + 1, x.b!.bottom + 8 * k, x.b!));
    });
    ctx.line = div('arr-line');
    ctx.line.hidden = true;
    ov.append(ctx.line);
  }

  /** show the drop line at a spot (none: hide it); what arrangeDrag marks */
  private arrangeLine(ctx: ArrangeCtx, spot: ArrSpot | null): { el: HTMLElement; after: boolean } | null {
    const line = ctx.line;
    if (!line) return null;
    line.hidden = !spot;
    line.parentElement?.classList.toggle('lining', !!spot);   // (the drop line hides the + page break and × buttons)
    if (!spot) return null;
    const br = ctx.body.getBoundingClientRect();
    const k = br.width / (ctx.body.offsetWidth || 1) || 1;
    Object.assign(line.style, { left: `${(spot.x1 - br.left) / k}px`, top: `${(spot.y - br.top) / k - 1.5}px`, width: `${(spot.x2 - spot.x1) / k}px` });
    return { el: line, after: false };
  }

  /** the spot nearest the pointer, if one is close */
  private nearestSpot(spots: ArrSpot[], x: number, y: number): ArrSpot | null {
    let best: ArrSpot | null = null;
    let dist = 80;
    for (const s of spots) {
      const dx = Math.max(s.x1 - x, 0, x - s.x2);
      const d = Math.hypot(dx * 2, y - s.y);
      if (d < dist) { dist = d; best = s; }
    }
    return best;
  }

  /** where rows (their keys) can land: inside a page at its start, between its rows or at its end; into an empty
   * section. Never where nothing would change, and one knob row never into another page that has PAGE_ROWS knobs */
  private rowSpots(ctx: ArrangeCtx, keys: string[]): ArrSpot[] {
    const set = new Set(keys);
    const one = keys.length === 1 ? keys[0] : null;
    const oneKnob = one ? !!ctx.secs.flatMap((e) => e.sec.rows).find((r) => rowKey(r) === one && ctx.knob(r)) : false;
    const boxes = this.arrangeBoxes(ctx);
    const spots: ArrSpot[] = [];
    const go = (to: RowSpot) => () => moveRows(ctx.layout, keys, to, ctx.knob);
    ctx.secs.forEach((e, si) => {
      if (e.empty) {
        const r = e.empty.getBoundingClientRect();
        spots.push({ x1: r.left, x2: r.right, y: (r.top + r.bottom) / 2, act: go({ sec: e.sec }) });
        return;
      }
      e.pages.forEach((pg, pi) => {
        const b = boxes[si].pages[pi];
        if (!b) return;
        const own = pg.rows.some((r) => set.has(rowKey(r)));
        if (one && oneKnob && !own && pg.rows.filter((r) => ctx.knob(r)).length >= PAGE_ROWS) return;
        const x1 = b.left + ARR_HANDLE;
        const first = rowKey(pg.rows[0]);
        if (!set.has(first)) spots.push({ x1, x2: b.right, y: b.top + 3, act: go({ sec: e.sec, before: first, start: true }) });
        pg.drawn.forEach((r, j) => {
          if (j === 0) return;
          const key = rowKey(r);
          if (set.has(key) || set.has(rowKey(pg.drawn[j - 1]))) return;
          const y = (pg.els[j - 1].getBoundingClientRect().bottom + pg.els[j].getBoundingClientRect().top) / 2;
          spots.push({ x1, x2: b.right, y, act: go({ sec: e.sec, before: key }) });
        });
        const lastKey = rowKey(pg.rows[pg.rows.length - 1]);
        if (!set.has(lastKey)) spots.push({ x1, x2: b.right, y: b.bottom - 3, act: go({ sec: e.sec, after: lastKey }) });
      });
    });
    return spots;
  }

  /** a row of the card being arranged: dragging it (or the selection it is in) to a spot; Shift / Cmd / Ctrl-click
   * selects (#186); a finger drags after a long press */
  private arrangeRow(el: HTMLElement, ctx: ArrangeCtx, key: string, sel: string): void {
    el.classList.add('arr-item');
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('.arr-tools, input[type=text]')) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey || e.metaKey || e.ctrlKey) return this.rowClick(sel, e.shiftKey);
      const card = el.closest<HTMLElement>('.module')!;
      const touch = e.pointerType === 'touch';
      const block = (): boolean => this.rowSel.has(sel) && this.rowSel.size > 1;
      const keys = (): string[] => (block() ? ctx.secs.flatMap((s) => s.sec.rows.map(rowKey)).filter((k) => this.rowSel.has(k)) : [key]);
      let spots: ArrSpot[] | null = null;
      let spot: ArrSpot | null = null;
      this.arrangeDrag(e, card, {
        live: !touch || (this.rowTouch && this.rowSel.has(sel)),
        moving: () => (block() ? this.selRows.filter((r) => this.rowSel.has(r.key)).map((r) => r.el) : [el]),
        held: () => this.rowHeld(sel),
        tap: () => touch && this.rowTouch && this.rowClick(sel, false),
        aim: (x, y) => {
          spots ??= this.rowSpots(ctx, keys());
          spot = this.nearestSpot(spots, x, y);
          return this.arrangeLine(ctx, spot);
        },
        drop: () => { const s = spot; if (s) this.arrangeChange(ctx, s.act); },
      });
    }, true);
  }

  /** a page's handle: the page moves whole, between pages or into an empty section */
  private dragPage(e: PointerEvent, ctx: ArrangeCtx, entry: ArrSec, pi: number, box: HTMLElement): void {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const keys = entry.pages[pi].rows.map(rowKey);
    let spot: ArrSpot | null = null;
    let spots: ArrSpot[] | null = null;
    const make = (): ArrSpot[] => {
      const boxes = this.arrangeBoxes(ctx);
      const out: ArrSpot[] = [];
      ctx.secs.forEach((e2, si) => {
        const go = (to: RowSpot) => () => moveRows(ctx.layout, keys, to, ctx.knob, true);
        if (e2.empty) {
          const r = e2.empty.getBoundingClientRect();
          out.push({ x1: r.left, x2: r.right, y: (r.top + r.bottom) / 2, act: go({ sec: e2.sec }) });
          return;
        }
        const pbs = boxes[si].pages;
        const n = pbs.length;
        for (let q = 0; q <= n; q++) {
          if (e2 === entry && (q === pi || q === pi + 1)) continue;
          const b = pbs[Math.min(q, n - 1)];
          if (!b) continue;
          const y = q === 0 ? b.top - 4 : q === n ? b.bottom + 4 : (pbs[q - 1]!.bottom + b.top) / 2;
          out.push({ x1: b.left, x2: b.right, y, act: go(q < n ? { sec: e2.sec, before: rowKey(e2.pages[q].rows[0]) } : { sec: e2.sec }) });
        }
      });
      return out;
    };
    this.arrangeDrag(e, ctx.body.closest<HTMLElement>('.module')!, {
      live: e.pointerType !== 'touch',
      moving: () => [box, ...entry.pages[pi].els],
      aim: (x, y) => { spots ??= make(); spot = this.nearestSpot(spots, x, y); return this.arrangeLine(ctx, spot); },
      drop: () => { const s = spot; if (s) this.arrangeChange(ctx, s.act); },
    });
  }

  /** a heading's grip: the section moves whole, to the top or end of a column or between two sections */
  private dragSection(e: PointerEvent, ctx: ArrangeCtx, sec: Sec, head: HTMLElement): void {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const entry = ctx.secs.find((x) => x.sec === sec)!;
    let spot: ArrSpot | null = null;
    let spots: ArrSpot[] | null = null;
    const make = (): ArrSpot[] => {
      const boxes = this.arrangeBoxes(ctx);
      const out: ArrSpot[] = [];
      ctx.layout.forEach((_, ci) => {
        const own = ctx.secs.map((x, i) => ({ x, b: boxes[i].sec })).filter((y) => y.x.col === ci && y.b);
        const n = own.length;
        for (let q = 0; q <= n; q++) {
          if (q < n && own[q].x.sec.head === undefined) continue; // never above the rows a column goes on with
          if (q < n && own[q].x === entry) continue;
          if (q > 0 && own[q - 1].x === entry) continue;
          const b = own[Math.min(q, n - 1)].b!;
          const y = q === 0 ? b.top - 5 : q === n ? b.bottom + 5 : (own[q - 1].b!.bottom + b.top) / 2;
          const before = q < n ? own[q].x.sec : undefined;
          out.push({ x1: b.left, x2: b.right, y, act: () => moveSection(ctx.layout, sec, { col: ci, before }) });
        }
      });
      return out;
    };
    this.arrangeDrag(e, ctx.body.closest<HTMLElement>('.module')!, {
      live: e.pointerType !== 'touch',
      moving: () => [head, ...(entry.empty ? [entry.empty] : []), ...entry.pages.flatMap((pg) => pg.els)],
      aim: (x, y) => { spots ??= make(); spot = this.nearestSpot(spots, x, y); return this.arrangeLine(ctx, spot); },
      drop: () => { const s = spot; if (s) this.arrangeChange(ctx, s.act); },
    });
  }

  /**
   * While arranging, a row or jack can be dragged before or after another of its kind (rows among rows, inputs among
   * inputs, outputs among outputs). A mouse drags at once, a finger after a long press. A selected row (`key`, #186)
   * drags the whole selection as one block; Shift / Cmd / Ctrl-click selects. A finger's long press starts a selection
   * (and can drag on at once), then taps add or remove rows and a selected row drags at once.
   */
  private arrangeItem(el: HTMLElement, a: AssemblyInst, kind: 'in' | 'out', index: number, key?: string): void {
    el.dataset.arrKind = kind;
    el.dataset.arrIndex = String(index);
    el.classList.add('arr-item');
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('.arr-tools, input[type=text]')) return;
      e.preventDefault();
      e.stopPropagation();
      if (key && (e.shiftKey || e.metaKey || e.ctrlKey)) return this.rowClick(key, e.shiftKey);
      const card = el.closest<HTMLElement>('.module')!;
      const touch = e.pointerType === 'touch';
      // the rows that move: the selection when this row is in it (more than one), else this row
      const block = (): number[] | null => {
        if (!key || !this.rowSel.has(key) || this.rowSel.size < 2) return null;
        return a.params.map((r, i) => (this.rowSel.has(`${r.module}:${r.param}`) ? i : -1)).filter((i) => i >= 0);
      };
      const moving = (): HTMLElement[] => (block() ? this.selRows.filter((r) => this.rowSel.has(r.key)).map((r) => r.el) : [el]);
      this.arrangeDrag(e, card, {
        live: !touch || (this.rowTouch && !!key && this.rowSel.has(key)),
        moving,
        held: () => key && this.rowHeld(key),
        tap: () => key && touch && this.rowTouch && this.rowClick(key, false),
        aim: (x, y) => {
          const b = block();
          const skip = (c: HTMLElement): boolean => c === el || (!!b && b.includes(Number(c.dataset.arrIndex)));
          return this.arrangeTarget(card, kind, skip, x, y);
        },
        drop: (t) => {
          const to = Number(t.el.dataset.arrIndex);
          const after = t.after && !t.el.dataset.arrBefore;
          const b = block();
          this.layoutChange(() => {
            if (kind === 'in') a.inputs = moveRef(a.inputs, index, to, after);
            else a.outputs = moveRef(a.outputs, index, to, after);
          });
        },
      });
    }, true);
  }

  /**
   * An arrange drag from a press on `card`: a mouse drags at once, a finger after a long press (or at once when `live`).
   * `aim` finds the drop place under the pointer (marked before / after an element), `drop` acts on it; a press that does
   * not move is a tap.
   */
  private arrangeDrag(e: PointerEvent, card: HTMLElement, o: {
    live: boolean;
    moving: () => HTMLElement[];
    held?: () => unknown;
    tap?: () => unknown;
    aim: (x: number, y: number) => { el: HTMLElement; after: boolean } | null;
    drop: (t: { el: HTMLElement; after: boolean }) => void;
  }): void {
    const x0 = e.clientX, y0 = e.clientY;
    let live = o.live;
    let started = false;
    let held = false;
    let moving: HTMLElement[] = [];
    let target: { el: HTMLElement; after: boolean } | null = null;
    const hold = live ? 0 : window.setTimeout(() => {
      live = true;
      held = true;
      o.held?.();
      moving = o.moving();
      for (const m of moving) m.classList.add('arr-held');
    }, LONG_PRESS_MS);
    const mark = (t: typeof target): void => {
      card.querySelectorAll('.arr-before, .arr-after').forEach((x) => x.classList.remove('arr-before', 'arr-after'));
      if (t) t.el.classList.add(t.after ? 'arr-after' : 'arr-before');
    };
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      if (!live) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 8) end(); // a swipe, not a long press
        return;
      }
      if (!started && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      if (!started) {
        started = true;
        moving = o.moving();
        for (const m of moving) m.classList.add('arr-dragging');
      }
      target = o.aim(ev.clientX, ev.clientY);
      mark(target);
    };
    const end = (): void => {
      window.clearTimeout(hold);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', end);
      for (const m of moving) m.classList.remove('arr-dragging', 'arr-held');
      mark(null);
    };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      const t = target;
      end();
      if (!started) {
        if (!held) o.tap?.();
        return;
      }
      if (t) o.drop(t);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', end);
  }

  /** the item of `kind` nearest the pointer on the card (not one `skip` says), and whether the drop goes after it (below;
   * right of a bottom jack) */
  private arrangeTarget(card: HTMLElement, kind: string, skip: (c: HTMLElement) => boolean, x: number, y: number): { el: HTMLElement; after: boolean } | null {
    let best: { el: HTMLElement; after: boolean } | null = null;
    let dist = Infinity;
    for (const c of card.querySelectorAll<HTMLElement>(`[data-arr-kind="${kind}"]`)) {
      if (skip(c)) continue;
      const r = c.getBoundingClientRect();
      const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
      if (d >= dist) continue;
      dist = d;
      const across = c.classList.contains('bottom');
      best = { el: c, after: across ? x > r.left + r.width / 2 : y > r.top + r.height / 2 };
    }
    return best;
  }

  /** a Drum map row's name (the roll shows it; at most TRACK_NAME_MAX characters, empty: the default) */
  private renameDrumRow(m: ModuleInst, r: number): void {
    const was = drumRowName(m.names, r);
    const v = window.prompt(`Name of row ${r + 1} (${TRACK_NAME_MAX} characters; empty: ${drumRowName(undefined, r)})`, was);
    if (v === null) return;
    const name = trackName(v);
    if (name === (m.names?.[r] ?? '')) return;
    this.change(() => {
      m.names = Array.from({ length: DRUM_ROWS }, (_, k) => (k === r ? name : m.names?.[k] ?? ''));
      fixTrack(m);
    });
  }

  /** the copy each run of copies on a card shows (by `asm:first row`), 0 until another is picked; not saved */
  private copyAt = new Map<string, number>();
  private copyPicked(a: AssemblyInst, run: { at: number; count: number }): number {
    return Math.min(run.count - 1, this.copyAt.get(`${a.id}:${run.at}`) ?? 0);
  }

  /** the row that picks which copy of a run a collapsed card shows ("step 1 .. 8", the CZ's step select) */
  private copyPicker(a: AssemblyInst, run: { at: number; count: number; name: string }): HTMLElement {
    const row = document.createElement('div');
    row.className = 'param bar choice sel copy-pick';
    const name = document.createElement('span');
    name.textContent = run.name;
    const sel = selector({
      label: `${a.label} ${run.name}`,
      names: Array.from({ length: run.count }, (_, k) => String(k + 1)),
      get: () => this.copyPicked(a, run),
      set: (k) => {
        this.copyAt.set(`${a.id}:${run.at}`, k);
        this.rebuild();
      },
    });
    row.title = `Which ${run.name} the rows below set: the card shows one at a time, as the original does (the FM-1: each starts a new page)`;
    row.append(name, sel.element);
    return row;
  }

  /** what a collapsed card's row shows besides its parameter (#357, #358): how many parameters it sets (a nested card's
   * row's too), its positions' names (its own, else a nested card's row's) */
  private rowShow(r: ParamRef, tie: Ties | null): { names?: string[]; ties?: number } {
    const n = tie ? tie.tied(r.module, r.param).length : 1 + (r.also?.length ?? 0);
    const names = r.names ?? tie?.names(r.module, r.param);
    return { ...(n > 1 ? { ties: n } : {}), ...(names ? { names } : {}) };
  }

  /** the names of a Selector's positions on its card row (#358): typed as a list, position 1 first */
  private nameRow(a: AssemblyInst, r: ParamRef): void {
    const v = window.prompt(`Names of the positions of "${r.label}", separated by commas, position 1 first (up to ${ROW_NAMES_MAX} of ${ROW_NAME_MAX} characters; none: the numbers)`, r.names?.join(', ') ?? '');
    if (v === null) return;
    const i = a.params.indexOf(r);
    this.change(() => setRowNames(a.params, i, v.split(',')));
  }

  /**
   * On a parameter of a card row inside an expanded assembly, in pick mode (#357, #358): a "one row with…" list of the
   * card's other rows of the same range (the row then sets both), a button to split a row that sets several, and on a
   * Selector's position row a button for its positions' names.
   */
  private rowTools(a: AssemblyInst, m: ModuleInst, pd: ParamDef): HTMLElement[] {
    const ref = rowOf(a, m.id, pd.name);
    if (!ref) return [];
    const out: HTMLElement[] = [];
    const primary = ref.module === m.id && ref.param === pd.name;
    const stop = (el: HTMLElement): HTMLElement => {
      el.addEventListener('pointerdown', (e) => e.stopPropagation());
      el.addEventListener('click', (e) => e.stopPropagation());
      return el;
    };
    if (primary && ref.also?.length) out.push(stop(this.button('split', `Split "${ref.label}": one row per parameter again`, () => this.change(() => splitRow(a, m.id, pd.name)), 'sm')));
    if (primary && m.type === 'select' && pd.name === 'pos') out.push(stop(this.button('names', `Name the positions of "${ref.label}": the card, the Selector and the FM-1 show the names`, () => this.nameRow(a, ref), 'sm')));
    const pdOf = (r: ParamRef): ParamDef | undefined => { const x = this.patch.modules.find((q) => q.id === r.module); return x && x.type !== 'alloc' ? rowDef(DEFS[x.type], r.param) : undefined; };
    const others = m.type === 'alloc' ? [] : a.params.filter((r) => r !== ref && pdOf(r) && sameRange(pd, pdOf(r)!));
    if (others.length) {
      const sel = document.createElement('select');
      sel.className = 'merge';
      sel.title = `Let another row of the "${a.label}" card set this parameter too: one row for both (the same range only)`;
      sel.setAttribute('aria-label', `set ${ref.label} with another row`);
      sel.append(new Option('one row with…', ''));
      for (const r of others) sel.append(new Option(r.label, `${r.module}:${r.param}`));
      sel.onchange = () => {
        const [mod, ...rest] = sel.value.split(':');
        if (!mod) return;
        this.change(() => mergeRows(this.patch, a, DEFS, { module: Number(mod), param: rest.join(':') }, { module: m.id, param: pd.name }));
      };
      out.push(stop(sel));
    }
    if (!out.length) return [];
    const box = document.createElement('span');
    box.className = 'row-tools';
    box.append(...out);
    return [box];
  }

  private renameRef(r: { label: string }, what: string): void {
    const v = window.prompt(`Label of this ${what}`, r.label)?.trim();
    if (v && v !== r.label) this.change(() => (r.label = v));
  }

  /** the frame around an expanded assembly's cards, with its header; placed by layoutFrames() once the cards have a size */
  private frame(a: AssemblyInst, perVoice: number): HTMLElement {
    const el = document.createElement('div');
    el.className = 'frame' + (this.asmOffShown(a) ? ' off' : '') + (this.selectedAsm.has(a.id) ? ' selected' : '');
    el.dataset.asm = String(a.id);
    const head = document.createElement('div');
    head.className = 'fhead';
    const tools = document.createElement('span');
    tools.className = 'tools';
    if (this.picking(a)) tools.append(...this.pickBar(a));
    tools.append(this.pickButton(a), ...this.assemblyButtons(a));
    el.classList.toggle('picking', this.picking(a));
    const title = this.titleOf(a, perVoice);
    title.prepend(this.tag(null, a));
    const chip = parentOf(this.patch, a.id) ? null : this.presetChip(a);   // (expanded too: the same ‹ name › as its card)
    head.append(this.chevron(a), title, ...(chip ? [chip] : []), tools);
    this.headMenu(head, (at) => this.assemblyMenu(a, at));
    el.append(head);
    this.frames.set(a.id, el);
    const parent = parentOf(this.patch, a.id);
    if (parent) tools.prepend(this.outButton(parent, () => this.takeOutAssembly(parent, a)));
    this.frameDrag(head, a);
    this.resizeAssembly(el, a);
    return el;
  }

  /**
   * The box around what an expanded assembly shows: its member cards, its children's cards (collapsed) or frames (expanded), in
   * canvas coordinates; `exclude` leaves cards out and `excludeAsm` children (while they are dragged)
   */
  private frameRect(a: AssemblyInst, exclude?: Set<number>, excludeAsm?: number): Rect | null {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    const take = (r: Rect): void => {
      x0 = Math.min(x0, r.x);
      y0 = Math.min(y0, r.y);
      x1 = Math.max(x1, r.x + r.w);
      y1 = Math.max(y1, r.y + r.h);
    };
    const box = (c: HTMLElement): Rect => ({ x: c.offsetLeft, y: c.offsetTop, w: c.offsetWidth, h: c.offsetHeight });
    for (const id of a.modules) {
      if (exclude?.has(id)) continue;
      const c = this.cards.get(id);
      if (c) take(box(c));
    }
    for (const ch of childrenOf(this.patch, a)) {
      if (ch.id === excludeAsm) continue;
      const c = this.containers.get(ch.id);
      if (c) take(box(c));
      else if (ch.open) {
        const r = this.frameRect(ch, exclude, excludeAsm);
        if (r) take(r);
      }
    }
    if (x0 === Infinity) return null;
    const head = FRAME_HEAD;
    return { x: x0 - FRAME_PAD_X, y: y0 - FRAME_PAD - head, w: Math.max(x1 - x0 + 2 * FRAME_PAD_X, a.frameSize?.width ?? 0), h: Math.max(y1 - y0 + 2 * FRAME_PAD + head, a.frameSize?.height ?? 0) };
  }

  private layoutFrames(exclude?: Set<number>, excludeAsm?: number): void {
    // (the far levels hide the cards: they are measured shown)
    if (this.farState && !this.farShown) return this.domShown(() => this.layoutFrames(exclude, excludeAsm));
    for (const a of assembliesOf(this.patch)) {
      const el = this.frames.get(a.id);
      if (!el) continue;
      const r = this.frameRect(a, exclude, excludeAsm) ?? this.frameRect(a);
      if (!r) continue;
      el.style.left = `${r.x}px`;
      el.style.top = `${r.y}px`;
      el.style.width = `${r.w}px`;
      el.style.height = `${r.h}px`;
    }
  }

  // ---- dragging and selection

  /** pointer drag on a handle: `move` gets the delta since the previous event, `up` runs at the end */
  private dragOn(handle: HTMLElement, start: (e: PointerEvent) => boolean, move: (dx: number, dy: number) => void, up: () => void): void {
    handle.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      if (!start(e)) return;
      e.preventDefault();
      let lx = e.clientX;
      let ly = e.clientY;
      // a long press (touch, no movement) opens the context menu instead of dragging
      const card = handle.closest('.module') as HTMLElement | null;
      const sx = e.clientX, sy = e.clientY;
      let press = 0;
      if (e.pointerType === 'touch' && card?.dataset.id) {
        press = window.setTimeout(() => {
          press = 0;
          onUp();
          const m = this.patch.modules.find((x) => x.id === Number(card.dataset.id));
          if (m) this.contextMenu(m, DEFS[m.type], { x: m.x + 20, y: m.y + 30 });
        }, LONG_PRESS_MS);
      }
      // near the canvas's edge it scrolls on its own (#1075): what is dragged moves along, so it stays under the pointer
      const edge = this.edgePan((dx, dy) => {
        move(dx / this.zoom, dy / this.zoom);
        this.sizeCanvas();
      });
      const onMove = (ev: PointerEvent): void => {
        if (press && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 8) {
          clearTimeout(press);
          press = 0;
        }
        this.dragPointer = { x: ev.clientX, y: ev.clientY };
        move((ev.clientX - lx) / this.zoom, (ev.clientY - ly) / this.zoom);
        lx = ev.clientX;
        ly = ev.clientY;
        edge.move(ev);
      };
      // `drop`: stop without finishing (a second finger landed; the pinch puts the patch back)
      const stop = (): void => {
        if (press) clearTimeout(press);
        edge.stop();
        press = 0;
        if (this.oneFinger === drop) this.oneFinger = null;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      const drop = (): void => stop();
      const onUp = (): void => {
        stop();
        up();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      if (e.pointerType === 'touch') this.oneFinger = drop;
    });
  }

  private place(m: ModuleInst, dx: number, dy: number): void {
    m.x += dx;
    m.y += dy;
    const el = this.cards.get(m.id);
    if (el) {
      el.style.left = `${m.x}px`;
      el.style.top = `${m.y}px`;
    }
  }

  /**
   * What a drag of the selection moves: the selected assemblies that are not inside another selected one (each with
   * everything inside it) and the selected modules that none of those holds.
   */
  private dragSet(): { mods: ModuleInst[]; asms: AssemblyInst[] } {
    const sel = assembliesOf(this.patch).filter((a) => this.selectedAsm.has(a.id));
    const asms = sel.filter((a) => !sel.some((b) => b !== a && descendants(this.patch, b).some((d) => d.id === a.id)));
    const covered = new Set(asms.flatMap((a) => allModules(this.patch, a)));
    const mods = this.patch.modules.filter((m) => this.selected.has(m.id) && !covered.has(m.id));
    return { mods, asms };
  }

  /** move a drag set by (dx, dy): model and elements; the frames follow (a member pushes its frame's edge out) */
  private moveSet(set: { mods: ModuleInst[]; asms: AssemblyInst[] }, dx: number, dy: number): void {
    for (const m of set.mods) this.place(m, dx, dy);
    // the selected comment boxes go along (#518)
    const notes = this.selectedNotes();
    moveComments(notes, dx, dy);
    for (const c of notes) this.placeComment(c);
    for (const a of set.asms) this.moveTree(a, dx, dy, false);
    this.layoutFrames();
    this.drawCables();
  }

  /** a press on a card's or frame's handle: shift toggles the item in the selection, else the drag takes the selection with it */
  private groupDrag(handle: HTMLElement, item: { module?: ModuleInst; asm?: AssemblyInst }, drop: (set: { mods: ModuleInst[]; asms: AssemblyInst[] }) => void): void {
    let set: { mods: ModuleInst[]; asms: AssemblyInst[] } = { mods: [], asms: [] };
    // one audio effect dragged alone can go into an FX drawer: dropped on a plug or into an open drawer; one refused there
    // goes back to where it was (`from`)
    let fx: { module: number } | { assembly: number } | null = null;
    let from: Pt = { x: 0, y: 0 };
    this.dragOn(
      handle,
      (e) => {
        const on = item.module ? this.selected.has(item.module.id) : this.selectedAsm.has(item.asm!.id);
        if (e.shiftKey) {
          if (item.module) this.toggleSelect(item.module.id);
          else this.toggleSelectAsm(item.asm!.id);
          return false;
        }
        if (!on) this.select(item.module ? [item.module.id] : [], item.asm ? [item.asm.id] : []);
        set = this.dragSet();
        fx = this.fxCandidate(set);
        const at = item.asm ?? item.module!;
        from = { x: at.x, y: at.y };
        this.dragPointer = null;
        this.touch();
        return true;
      },
      (dx, dy) => {
        this.moveSet(set, dx, dy);
        if (fx) this.fxDragMove(this.dragPointer);
      },
      () => {
        this.sizeCanvas();
        this.ev.onLayout(this.patch);
        const spot = fx ? this.fxDragEnd(this.dragPointer) : null;
        const pt = this.dragPointer ?? { x: 0, y: 0 };
        if (fx && spot && this.fxOffer(spot, fx, pt)) return;
        if (fx && spot) {
          const at = item.asm ?? item.module!;
          this.moveSet(set, from.x - at.x, from.y - at.y);
          this.ev.onLayout(this.patch);
        }
        drop(set);
      },
    );
  }

  private moduleDrag(handle: HTMLElement, m: ModuleInst): void {
    this.groupDrag(handle, { module: m }, (set) => this.dropped(set, true));
  }

  /**
   * After a drag: modules and collapsed assemblies that belong to no assembly join the innermost expanded frame they are
   * dropped into. A member never leaves its assembly by a drag (its frame grows to hold it): the ⇱ button takes it out.
   */
  private dropped(set: { mods: ModuleInst[]; asms: AssemblyInst[] }, nest: boolean): void {
    const movedIds = new Set(set.mods.map((m) => m.id));
    const moving = new Set(set.asms.flatMap((a) => [a.id, ...descendants(this.patch, a).map((d) => d.id)]));
    const ops: (() => void)[] = [];
    const innermost = (el: HTMLElement, skip: (b: AssemblyInst) => boolean): AssemblyInst | undefined => {
      const cx = el.offsetLeft + el.offsetWidth / 2;
      const cy = el.offsetTop + HEAD_Y; // where the hand is: the card's header, not its middle (cards are tall)
      let target: AssemblyInst | undefined;
      for (const b of assembliesOf(this.patch)) {
        if (!b.open || skip(b) || !this.frames.has(b.id)) continue;
        const r = this.frameRect(b, movedIds);
        if (r && cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h && (!target || depthOf(this.patch, b) > depthOf(this.patch, target))) target = b;
      }
      return target;
    };
    for (const m of set.mods) {
      if (assemblyOf(this.patch, m.id)) continue;
      const c = this.cards.get(m.id);
      const target = c && innermost(c, (b) => moving.has(b.id));
      if (target) ops.push(() => addMember(this.patch, target, m.id));
    }
    if (nest)
      for (const a of set.asms) {
        const el = this.containers.get(a.id);
        if (!el || parentOf(this.patch, a.id)) continue;
        const target = innermost(el, (b) => moving.has(b.id));
        if (target) ops.push(() => addChild(this.patch, target, a.id));
      }
    if (!ops.length) {
      this.layoutFrames();
      return;
    }
    const keep = [...this.selected], keepAsm = [...this.selectedAsm];
    if (this.change(() => ops.forEach((op) => op()))) this.select(keep, keepAsm);
  }

  /** the ⇱ on a member's header: take it out of its assembly (one level up), placed beside the frame */
  private outButton(a: AssemblyInst, run: () => void): HTMLButtonElement {
    return this.button('⇱', `Take out of "${a.label}"`, run, 'sm out');
  }

  private takeOutModule(a: AssemblyInst, m: ModuleInst): void {
    const r = this.frameRect(a, new Set([m.id]));
    const up = parentOf(this.patch, a.id);
    this.change(() => {
      removeMember(this.patch, a, m.id);
      if (up && assembliesOf(this.patch).includes(up)) addMember(this.patch, up, m.id);
      if (r) { m.x = r.x + r.w + 24; m.y = r.y; }
    });
  }

  private takeOutAssembly(parent: AssemblyInst, a: AssemblyInst): void {
    const r = this.frameRect(parent, undefined, a.id);
    const up = parentOf(this.patch, parent.id);
    this.change(() => {
      removeChild(this.patch, parent, a.id);
      if (up && assembliesOf(this.patch).includes(up)) addChild(this.patch, up, a.id);
      if (r) {
        const box = a.open ? this.frameRect(a) : { x: a.x, y: a.y };
        if (box) moveAssembly(this.patch, a, r.x + r.w + 24 - box.x, r.y - box.y);
      }
    });
  }

  /** move an assembly with everything inside it, model and elements; `layout` = redraw the frames and cables too */
  private moveTree(a: AssemblyInst, dx: number, dy: number, layout = true): void {
    moveAssembly(this.patch, a, dx, dy);
    const asms = [a, ...descendants(this.patch, a)];
    const ids = new Set(asms.flatMap((x) => x.modules));
    for (const m of this.patch.modules) {
      const el = this.cards.get(m.id);
      if (!ids.has(m.id) || !el) continue;
      el.style.left = `${m.x}px`;
      el.style.top = `${m.y}px`;
    }
    for (const x of asms) {
      const el = this.containers.get(x.id);
      if (!el) continue;
      el.style.left = `${x.x}px`;
      el.style.top = `${x.y}px`;
    }
    if (!layout) return;
    this.layoutFrames();
    this.drawCables();
  }

  private assemblyDrag(_el: HTMLElement, handle: HTMLElement, a: AssemblyInst): void {
    this.groupDrag(handle, { asm: a }, (set) => this.dropped(set, true));
  }

  private frameDrag(handle: HTMLElement, a: AssemblyInst): void {
    this.groupDrag(handle, { asm: a }, (set) => this.dropped({ mods: set.mods, asms: [] }, false));
  }

  private select(ids: number[], asms: number[] = [], comments: number[] = []): void {
    this.selected.clear();
    this.selectedAsm.clear();
    this.selectedComments.clear();
    for (const id of ids) this.selected.add(id);
    for (const id of asms) this.selectedAsm.add(id);
    for (const id of comments) this.selectedComments.add(id);
    this.showSelection();
  }

  /** Ctrl / Cmd+A: every module and assembly at the top of the canvas (the docked Main is not a card) */
  selectAll(): boolean {
    const docked = this.docked();
    const inAsm = new Set(assembliesOf(this.patch).flatMap((a) => a.modules));
    const mods = this.patch.modules.filter((m) => m !== docked && !inAsm.has(m.id)).map((m) => m.id);
    const asms = assembliesOf(this.patch).filter((a) => !parentOf(this.patch, a.id)).map((a) => a.id);
    const notes = (this.patch.comments ?? []).map((c) => c.id);
    if (!mods.length && !asms.length && !notes.length) return false;
    this.select(mods, asms, notes);
    return true;
  }

  private toggleSelect(id: number): void {
    if (this.selected.has(id)) this.selected.delete(id);
    else this.selected.add(id);
    this.showSelection();
  }

  private toggleSelectAsm(id: number): void {
    if (this.selectedAsm.has(id)) this.selectedAsm.delete(id);
    else this.selectedAsm.add(id);
    this.showSelection();
  }

  private showSelection(): void {
    for (const [id, el] of this.commentEls) el.classList.toggle('selected', this.selectedComments.has(id));
    for (const [id, el] of this.cards) el.classList.toggle('selected', this.selected.has(id));
    for (const [id, el] of [...this.containers, ...this.frames]) el.classList.toggle('selected', this.selectedAsm.has(id));
  }

  /** a drag on empty canvas selects the cards it touches; a click on empty canvas clears the selection */
  private rubberBand(e: PointerEvent): void {
    const t = e.target as HTMLElement;
    if (e.button !== 0) return;
    // touch: one finger on a card's body (not on a control) pans as on the empty canvas (.canvas is touch-action: none,
    // so the browser no longer scrolls it)
    const body = e.pointerType === 'touch' && !this.armed && !!t.closest('.module')
      && !t.closest('.mhead, .fhead, .dot, button, input, select, textarea, summary, label, output, .ctx, .sel-track, .dial, .step, .resize-handle, .arr-item, .param.screen, .rename, .slider-thumb, .slider-knob');
    // in pick and arrange mode a band may also start on a card's empty space: it selects rows (#186)
    const rowMode = this.inRowMode();
    const cardSpace = rowMode && e.pointerType !== 'touch' && !!t.closest('.module')
      && !t.closest('.mhead, .dot, .param, .port, .ehead, .ebreak, .arr-item, button, input, select, textarea, summary, label, .ctx, .resize-handle');
    if (!body && !cardSpace && t.closest('.module, .fhead, .dot, button, input, select, textarea, .ctx, .comment-box')) return;
    e.preventDefault();
    // a click on the empty canvas drops an armed jack's ghost cable
    if (this.armed) return this.cancelArm();
    if (e.pointerType === 'touch') {
      // one finger on the empty canvas pans it (a rubber band needs a mouse or shift); a tap there ends a finger's row
      // selection (#186)
      const x0 = e.clientX, y0 = e.clientY;
      let lx = e.clientX, ly = e.clientY;
      const pan = (ev: PointerEvent): void => {
        if (ev.pointerId !== e.pointerId) return;
        this.canvas.scrollBy(lx - ev.clientX, ly - ev.clientY);
        lx = ev.clientX;
        ly = ev.clientY;
      };
      const stop = (ev?: PointerEvent): void => {
        if (ev && ev.pointerId !== e.pointerId) return;
        if (ev?.type === 'pointerup' && this.rowTouch && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 8) this.clearRows();
        if (this.oneFinger === stop) this.oneFinger = null;
        window.removeEventListener('pointermove', pan);
        window.removeEventListener('pointerup', stop);
        window.removeEventListener('pointercancel', stop);
      };
      window.addEventListener('pointermove', pan);
      window.addEventListener('pointerup', stop);
      window.addEventListener('pointercancel', stop);
      this.oneFinger = stop; // a second finger: the pinch pans
      return;
    }
    // (the world's box moves as the canvas scrolls and its space grows: read it at every move)
    const at = (ev: PointerEvent): Pt => {
      const w = this.world.getBoundingClientRect();
      return { x: (ev.clientX - w.left) / this.zoom, y: (ev.clientY - w.top) / this.zoom };
    };
    const o = at(e);
    const box = document.createElement('div');
    box.className = rowMode ? 'rubber rows' : 'rubber';
    this.modulesEl.append(box);
    let r: Rect = { x: o.x, y: o.y, w: 0, h: 0 };
    let last = e;
    const draw = (ev: PointerEvent): void => {
      const p = at(ev);
      r = { x: Math.min(o.x, p.x), y: Math.min(o.y, p.y), w: Math.abs(p.x - o.x), h: Math.abs(p.y - o.y) };
      Object.assign(box.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
    };
    // near the canvas's edge it scrolls on its own (#1075), and the band grows with it
    const edge = this.edgePan(() => draw(last));
    const move = (ev: PointerEvent): void => {
      last = ev;
      draw(ev);
      edge.move(ev);
    };
    const up = (): void => {
      edge.stop();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (rowMode) {
        // the rows the band touches; a click on empty space clears the selection
        const b = box.getBoundingClientRect();
        box.remove();
        const big = r.w > 4 || r.h > 4;
        const hit = !big ? [] : this.selRows.filter((x) => {
          const q = x.el.getBoundingClientRect();
          return q.left < b.right && q.right > b.left && q.top < b.bottom && q.bottom > b.top;
        });
        if (!(e.shiftKey || e.metaKey || e.ctrlKey)) this.rowSel.clear();
        for (const x of hit) this.rowSel.add(x.key);
        this.rowTouch = false;
        return this.showRowSel();
      }
      box.remove();
      const hit: number[] = [];
      const hitAsm: number[] = [];
      const hitNotes: number[] = [];
      if (r.w > 4 || r.h > 4) {
        const touches = (c: HTMLElement): boolean => c.offsetLeft < r.x + r.w && c.offsetLeft + c.offsetWidth > r.x && c.offsetTop < r.y + r.h && c.offsetTop + c.offsetHeight > r.y;
        const holds = (c: HTMLElement): boolean => c.offsetLeft >= r.x && c.offsetLeft + c.offsetWidth <= r.x + r.w && c.offsetTop >= r.y && c.offsetTop + c.offsetHeight <= r.y + r.h;
        // a frame is taken when the band holds all of it (a band inside a frame picks cards in it), a collapsed card when touched
        for (const [id, f] of this.frames) if (holds(f)) hitAsm.push(id);
        for (const [id, c] of this.containers) if (touches(c)) hitAsm.push(id);
        const taken = assembliesOf(this.patch).filter((a) => hitAsm.includes(a.id));
        const coveredMods = new Set(taken.flatMap((a) => allModules(this.patch, a)));
        const coveredAsm = new Set(taken.flatMap((a) => descendants(this.patch, a).map((d) => d.id)));
        for (const id of [...hitAsm]) if (coveredAsm.has(id)) hitAsm.splice(hitAsm.indexOf(id), 1);
        for (const [id, c] of this.cards) if (!coveredMods.has(id) && touches(c)) hit.push(id);
        for (const [id, c] of this.commentEls) if (touches(c)) hitNotes.push(id);
      }
      if (e.shiftKey) {
        hit.forEach((id) => this.selected.add(id));
        hitAsm.forEach((id) => this.selectedAsm.add(id));
        hitNotes.forEach((id) => this.selectedComments.add(id));
      } else this.select(hit, hitAsm, hitNotes);
      this.showSelection();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  // ---- cables

  private center(el: HTMLElement, origin = this.world): Pt {
    const r = el.getBoundingClientRect();
    const c = origin.getBoundingClientRect();
    return { x: (r.left - c.left + r.width / 2) / this.zoom - origin.clientLeft, y: (r.top - c.top + r.height / 2) / this.zoom - origin.clientTop };
  }

  /**
   * A cable's Bézier points from a to b. An end leaves its jack sideways (out to the right, in from the left), upwards on
   * a docked jack (the dock is below the canvas) and downwards on a jack on a card's bottom edge. Taut, it is one curve
   * (split in two at its middle). Slack drops only the middle and puts a short straight stub at each end (`CABLE_STUB` at
   * full slack): a plug holds the cable straight and it bends most where it hangs free, so a drooping cable still leaves
   * its jack square, and one from a docked jack to a module just below the view still rises out of the dock before it falls.
   */
  private curvePts(a: Pt, b: Pt, dirA: CableEnd = 'side', dirB: CableEnd = 'side'): Pt[] {
    const stub = this.sway * CABLE_STUB;
    if (stub <= 0) return this.spanPts(a, b, dirA, dirB);
    const away = (p: Pt, dir: CableEnd, sx: number, t: number): Pt =>
      dir === 'up' ? { x: p.x, y: p.y - t } : dir === 'down' ? { x: p.x, y: p.y + t } : { x: p.x + sx * t, y: p.y };
    const sa = (t: number): Pt => away(a, dirA, 1, t);
    const sb = (t: number): Pt => away(b, dirB, -1, t);
    return [a, sa(stub / 3), sa((2 * stub) / 3), ...this.spanPts(sa(stub), sb(stub), dirA, dirB), sb((2 * stub) / 3), sb(stub / 3), b];
  }

  /** the curve between the stubs: two cubic segments joined in the middle; slack drops the middle, the ends stay square */
  private spanPts(a: Pt, b: Pt, dirA: CableEnd, dirB: CableEnd): Pt[] {
    const dx = Math.max(40, Math.abs(b.x - a.x) / 2);
    const dy = Math.max(60, Math.abs(b.y - a.y) / 2);
    const handle = (p: Pt, dir: CableEnd, sx: number): Pt => (dir === 'up' ? { x: p.x, y: p.y - dy } : dir === 'down' ? { x: p.x, y: p.y + dy } : { x: p.x + sx, y: p.y });
    const mid = (u: Pt, v: Pt): Pt => ({ x: (u.x + v.x) / 2, y: (u.y + v.y) / 2 });
    const p1 = handle(a, dirA, dx);
    const p2 = handle(b, dirB, -dx);
    // de Casteljau split at t = 1/2
    const q0 = mid(a, p1), q1 = mid(p1, p2), q2 = mid(p2, b);
    const r0 = mid(q0, q1), r1 = mid(q1, q2), m = mid(r0, r1);
    // slack: the middle drops by a share of the cable's length, so a long cable droops more than a short one
    const sag = this.sway * 0.75 * (0.6 * Math.hypot(b.x - a.x, b.y - a.y) + 40);
    if (sag <= 0) return [a, q0, r0, m, r1, q2, b];
    const lead = (p: Pt, q: Pt): Pt => {
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      // the lead shortens as the slack grows, so the bend comes close to the plug
      const k = (len * (1 - 0.55 * this.sway) + 0.08 * sag) / len;
      return { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k };
    };
    const drop = (p: Pt): Pt => ({ x: p.x, y: p.y + sag });
    return [a, lead(a, q0), drop(r0), drop(m), drop(r1), lead(b, q2), b];
  }

  private curve(a: Pt, b: Pt, dirA: CableEnd = 'side', dirB: CableEnd = 'side'): string {
    return pathOf(this.curvePts(a, b, dirA, dirB));
  }

  /** which way a cable leaves this jack */
  private endOf(el: HTMLElement): CableEnd {
    return this.inDock(el) ? 'up' : el.dataset.edge === 'bottom' ? 'down' : 'side';
  }

  /** the cables' continuation over the dock (see positionCables) */
  private get dockCables(): SVGSVGElement | null {
    return (this.dock?.parentElement?.querySelector('svg.dock-cables') as SVGSVGElement | null) ?? null;
  }
  /** a cable's copy on the dock overlay, clipped to the strip above each docked jack it ends at */
  private overPaths = new Map<SVGPathElement, { copy: SVGPathElement; clips: { rect: SVGRectElement; jack: HTMLElement }[] }>();

  private inDock(el: HTMLElement): boolean {
    return !!this.dock?.contains(el) || !!this.wheelHost?.contains(el);
  }

  /**
   * Cable paths are retained so animation only moves their endpoints. A cable to a docked jack is clipped by the canvas;
   * its copy on the dock's overlay draws the rest (the same curve, mapped from world to overlay space), but only the
   * strip between the jack and the dock's top edge: a cable to a module below the canvas's view stays under the panel.
   */
  /** the sidebar sliders' source cables, over everything up to their thumbs; each hidden while either end is not shown */
  /** the layer over the whole window for the cables into the sidebar sliders and the cable being dragged */
  private sideOverlay(): SVGSVGElement {
    if (!this.sideLayer) {
      this.sideLayer = document.createElementNS(SVGNS, 'svg') as SVGSVGElement;
      this.sideLayer.setAttribute('class', 'cables slack-cable');
      this.sideLayer.setAttribute('aria-hidden', 'true');
      document.body.append(this.sideLayer);
    }
    return this.sideLayer;
  }

  // ---- Main's knobs: K1..K4 edit the rows of the device page in focus (pages.ts)

  /** the device and page in focus */
  private focusedDevice(): Device | undefined { return this.gloOn ? this.gloDevice() : this.devices.find((d) => d.key === this.focus?.device); }
  private focusedPage(): Page | undefined { return this.gloOn ? this.gloDevice().pages[0] : this.focusedDevice()?.pages[this.focus!.page]; }

  // ---- GLO (#199, #395): the FM-1's own menu (pages_ui.c menu_tab_page: MIDI channel, clock in, MIDI out, clock out; LEDs; ...), never the
  // patch's: the editor has no rows for it (the patch's tempo and morph are on Main's device page, #196). Not one of the
  // devices: the pickers leave it, the focus stays where it was.
  private gloOn = false;
  private gloDevice(): Device {
    return { key: '$glo', name: 'Menu (the FM-1’s own)', pages: [{ name: 'Menu', part: 0, parts: 1, rows: [] }] };
  }

  /** GLO's page on (or off: back to the focus it left) */
  private setGlo(on: boolean): void {
    if (on === this.gloOn) return;
    this.gloOn = on;
    if (on && this.pageOn) this.pageOn = null;
    this.fillFocus();
    this.markFocus();
    this.syncPageButtons();
    this.dock?.querySelector<HTMLElement>('.panel-btn[data-button="glo"]')?.setAttribute('aria-pressed', String(on));
  }

  /** the dock's knob column: the four dials, the DEVICE and PAGE pickers (the FM-1's SELECT and ALGO) under them */
  private fillFocus(): void {
    const col = this.focusCol;
    if (!col) return;
    this.parameterDisplays = this.parameterDisplays.filter((d) => !d.el || (d.el.isConnected && col.contains(d.el) === false));
    const dev = this.focusedDevice();
    const pg = this.focusedPage();
    const pick = (label: string, text: string, count: number, get: () => number, set: (i: number) => void): HTMLElement => {
      const value = document.createElement('span');
      value.textContent = value.title = text;
      const el = picker({ label, value, count: () => count, get, set });
      el.classList.add('focus-pick');
      return el;
    };
    const pickers = document.createElement('div');
    pickers.className = 'focus-pickers';
    const di = this.devices.findIndex((d) => d.key === dev?.key);
    pickers.append(
      pick('device (SELECT)', dev?.name ?? 'no device', this.devices.length, () => di, (i) => this.setFocus({ device: this.devices[i].key, page: 0 })),
      pick('page (ALGO)', dev && pg && dev.pages.includes(pg) ? pageLabel(dev, dev.pages.indexOf(pg)) : pg ? pageTitle(pg) : '—', dev?.pages.length ?? 0, () => this.focus?.page ?? 0, (i) => this.setFocus({ device: dev!.key, page: i })),
    );
    // one page (or none): nothing to pick, the picker only names the knobs
    if ((dev?.pages.length ?? 0) <= 1) for (const b of pickers.lastElementChild!.querySelectorAll('button')) b.disabled = true;
    pickers.title = 'The device and the page Main\u2019s knobs turn (SELECT and ALGO on the FM-1). Click any row on a card to put its page on the knobs.';
    const knobs = document.createElement('div');
    knobs.className = 'deck-knobs';
    this.dials = [];
    this.knobJacks = [];
    for (let i = 0; i < PAGE_ROWS; i++) knobs.append(this.boundKnob(i, pg?.rows[i]));
    // the pickers under the knobs' captions, so the binding wires (from the jacks on the edge) never cross them
    col.replaceChildren(knobs, pickers);
  }

  /** knob K(i + 1) on the dock, bound to a row of the page in focus (or idle when the page has fewer rows) */
  private boundKnob(i: number, r: PageRow | undefined): HTMLElement {
    const k = `k${i + 1}`;
    const box = document.createElement('div');
    box.className = 'deck-knob';
    box.dataset.param = k;
    box.style.setProperty('--knob', `var(--${k})`);
    const dial = document.createElement('div');
    dial.className = 'dial';
    const name = document.createElement('span');
    name.className = 'dial-name';
    name.textContent = `K${i + 1}`;
    dial.append(name);
    const caption = document.createElement('span');
    caption.className = 'dial-caption';
    // the binding wire's fixed end on the dock's top edge, a stem down to the dial: not a patch point
    const jack = document.createElement('span');
    jack.className = 'knob-jack';
    const stem = document.createElement('span');
    stem.className = 'knob-stem';
    box.append(jack, stem, dial, caption);
    this.dials[i] = dial;
    this.knobJacks[i] = jack;
    const m = r && this.patch.modules.find((x) => x.id === r.module);
    const pd = m && DEFS[m.type].params.find((q) => q.name === r!.param);
    if (!r || !m || !pd) {
      box.classList.add('off');
      caption.textContent = r && m && isVoiceRow(r.param) ? r.label : '—';
      dial.title = r && m && isVoiceRow(r.param) ? `K${i + 1}: ${r.label}, a value of the DX7's voice: edit it on the card, or turn K${i + 1} on the FM-1`
        : `K${i + 1}: this page has no row for it`;
      return box;
    }
    caption.textContent = r.label;
    // the dial is the row's position in its range (octaves for a log parameter; a Selector's positions in use, #358);
    // choices and switches snap
    const rd = (): ParamDef => rowRange(m.type, m.params, pd);
    const unitOf = (v: number): number => (pd.choices ? (pd.choices.length > 1 ? Math.round(v) / (pd.choices.length - 1) : 0) : toUnit(rd(), v));
    // a value the dial aims at: by steps from the row's value (a tenth of one with Shift), not back onto the grid (#538)
    const valueOf = (u: number, fine = false): number => {
      if (pd.toggle) return u >= 0.5 ? 1 : 0;
      if (pd.choices) return Math.round(u * (pd.choices.length - 1));
      return stepToward(rd(), this.shownParam(m, r.param), fromUnit(rd(), u), { fine, hi: rd().max });
    };
    const text = (v: number): string => {
      if (pd.choices) return choiceName(m.type, pd.name, pd.choices[Math.round(v)] ?? '');
      if (r.names?.[Math.round(v) - pd.min]) return r.names[Math.round(v) - pd.min];   // a Selector's named position (#358)
      const f = formatValue(v, pd.unit, pd.min < 0);
      return f.unit ? `${f.num} ${f.unit}` : f.num;
    };
    const c = dragControl(dial, `K${i + 1}: ${r.label}`, 0, 1, unitOf(this.shownParam(m, r.param)), (u, fine) => this.turnRow(m.id, r.param, valueOf(u, fine)), {
      reset: unitOf(pd.default),
      text: (u) => text(valueOf(u)),
      nudge: (notches, fine) => this.nudgeKnob(i, notches, fine),
      draw: (u) => dial.style.setProperty('--v', String(u)),
    });
    (dial as HTMLElement & { sync?: () => void }).sync = () => c.set(unitOf(this.shownParam(m, r.param)));
    return box;
  }

  /** the dials follow their rows' base values (a slider moved, an undo, the FM-1) */
  private syncDials(): void {
    for (const d of this.dials) (d as HTMLElement & { sync?: () => void }).sync?.();
  }

  /** colour the rows of the page in focus with their knobs (a badge and a ring, K1..K4); while an assembly is arranged,
   * every row of it shows its knob and where its pages start */
  private markFocus(): void {
    for (const el of this.modulesEl.querySelectorAll<HTMLElement>('.param.bound, .param.page-start')) {
      el.classList.remove('bound', 'page-start', 'focused');
      delete el.dataset.kn;
      delete el.dataset.page;
      el.style.removeProperty('--knob');
    }
    const rowEls = (r: PageRow): HTMLElement[] => [...this.modulesEl.querySelectorAll<HTMLElement>(`.param[data-mod="${r.module}"][data-param="${r.param}"]`)];
    // the page in focus also fills its bars in the knobs' colours (`focused`), as the FM-1's page does
    const mark = (pg: Page, start: boolean): void => pg.rows.forEach((r, i) => rowEls(r).forEach((el) => {
      el.classList.add('bound');
      el.classList.toggle('focused', !start);
      el.dataset.kn = String(i + 1);
      el.style.setProperty('--knob', `var(--k${i + 1})`);
      if (start && i === 0) { el.classList.add('page-start'); el.dataset.page = pageTitle(pg); }
    }));
    const arranging = this.devices.find((d) => d.asm !== undefined && d.asm === this.arrangeAsm);
    if (arranging) arranging.pages.forEach((pg) => mark(pg, true));
    const pg = this.focusedPage();
    if (pg) mark(pg, false);
    this.positionBindings();
  }

  /** a press on a row: its device page goes on the knobs */
  private focusRow(module: number, param: string): void {
    const at = findRow(this.devices, module, param);
    if (at) this.setFocus({ device: this.devices[at.device].key, page: at.page });
  }

  /** put a device page on Main's knobs; `notify` tells the host (the FM-1 follows with Live on) */
  setFocus(f: { device: string; page: number } | null, notify = true): void {
    const next = fixFocus(this.devices, f);
    if (this.gloOn && !this.listMoving) {   // a device page chosen on GLO's page: GLO is left
      this.setGlo(false);
      const i = PANEL_BUTTONS.indexOf('glo');
      if (i >= 0) this.ev.onButton?.(i, false);
    }
    if (next?.device === this.focus?.device && next?.page === this.focus?.page) return;
    if (!this.listMoving && this.pageOn) {   // the focus moved some other way: the Page button's list is left
      const i = PANEL_BUTTONS.indexOf(this.pageOn.b);
      this.pageOn = null;
      if (i >= 0) this.ev.onButton?.(i, false);
      this.syncPageButtons();
    }
    this.focus = next;
    this.fillFocus();
    this.markFocus();
    if (notify && next) this.ev.onFocus?.(next.device, next.page);
  }

  /** Down / Up arrows: the next / previous page of the device in focus, wrapping within it (GLO's page: the device it left);
   *  false when there is no device */
  stepPage(d: number): boolean {
    const dev = this.devices.find((x) => x.key === this.focus?.device) ?? this.devices[0];
    if (!dev) return false;
    const at = this.focus?.device === dev.key && !this.gloOn ? this.focus.page : d > 0 ? -1 : 0;
    this.setFocus({ device: dev.key, page: (((at + d) % dev.pages.length) + dev.pages.length) % dev.pages.length });
    return true;
  }

  /** Left / Right arrows: the previous / next device's first page, wrapping; false when there is no device */
  stepDevice(d: number): boolean {
    const n = this.devices.length;
    if (!n) return false;
    const i = this.devices.findIndex((x) => x.key === this.focus?.device);
    const next = i < 0 ? (d > 0 ? 0 : n - 1) : this.gloOn ? i : (((i + d) % n) + n) % n;
    this.setFocus({ device: this.devices[next].key, page: 0 });
    return true;
  }

  /** a held 1..4 and the wheel: K(i + 1) by `notches` (a hundredth of its range each; a choice or a switch: one position),
   *  by steps from its value; `fine` (Shift): a tenth of a step each (#538) */
  nudgeKnob(i: number, notches: number, fine = false): boolean {
    const r = this.focusedPage()?.rows[i];
    const m = r && this.patch.modules.find((x) => x.id === r.module);
    const pd = m && DEFS[m.type].params.find((q) => q.name === r!.param);
    if (!r || !m || !pd) return false;
    const v = this.sweeps.get(`${m.id}/${r.param}`)?.value ?? this.shownParam(m, r.param);   // (a live P-lock sweep: from its value)
    const rd = rowRange(m.type, m.params, pd);   // (a Selector's positions in use, #358)
    const w = fine ? v + notches * stepOf(pd) * FINE : fromUnit(rd, Math.min(1, Math.max(0, toUnit(rd, v) + notches / 100)));
    this.turnRow(m.id, r.param, pd.toggle ? (notches > 0 ? 1 : 0)
      : pd.choices ? Math.min(pd.choices.length - 1, Math.max(0, Math.round(v) + Math.sign(notches)))
      : stepToward(rd, v, w, { fine, atLeastOne: true, hi: fine ? topOf(rd) : Math.max(rd.max, Math.min(topOf(rd), v)) }));
    return true;
  }

  /** the FM-1 shows another page (patchbin.ts editorPage turns its indices into this) */
  focusFrom(f: { device: string; page: number }): void {
    this.setFocus(f, false);
  }

  /** a knob turned elsewhere (MIDI CC 16..19, the FM-1): K(i + 1) to position u (0..1) of its row's range */
  turnKnob(i: number, u: number): void {
    const r = this.focusedPage()?.rows[i];
    if (r) this.setRowAt(r.module, r.param, u);
  }

  /** a row to position u (0..1) of its range, as a knob turns it (K1..K4, a learned MIDI source): choices and switches snap */
  setRowAt(module: number, param: string, u: number): void {
    const m = this.patch.modules.find((x) => x.id === module);
    const pd = m && DEFS[m.type].params.find((q) => q.name === param);
    if (!m || !pd) return;
    const x = Math.min(1, Math.max(0, u));
    const rd = rowRange(m.type, m.params, pd);   // (a Selector's positions in use, #358: as the FM-1's pages_set_unit)
    // (a row without a grid: by steps from its value, so a value typed off the grid stays off it, #538)
    const v = pd.toggle ? (x >= 0.5 ? 1 : 0) : pd.choices ? Math.round(x * (pd.choices.length - 1)) : rd !== pd ? Math.round(fromUnit(rd, x))
      : wholeSteps(pd) ? Number(fromUnit(pd, x).toFixed(6)) : stepToward(pd, this.shownParam(m, param), fromUnit(pd, x), { hi: pd.max });
    this.setParam(m.id, param, v);
  }

  // ---- MIDI learn (#1067, midi-learn.ts)

  /** the learn wait and the learned sources' moves: main.ts hands it every message from a MIDI controller (not an FM-1) */
  readonly learn = new MidiLearn({
    patch: () => this.patch,
    setRow: (module, param, u) => this.setRowAt(module, param, u),
    switchAt: (module, param) => {
      const m = this.patch.modules.find((x) => x.id === module);
      const pd = m && DEFS[m.type].params.find((q) => q.name === param);
      return m && pd && switchRow(pd) && pd.max > pd.min ? (this.shownParam(m, param) - pd.min) / (pd.max - pd.min) : null;
    },
    learned: (b, also) => this.bindLearned(b, also),
    waiting: (row) => {
      for (const el of this.modulesEl.querySelectorAll<HTMLElement>('.param.learning')) el.classList.remove('learning');
      if (row) for (const el of this.modulesEl.querySelectorAll<HTMLElement>(`.param[data-mod="${row.module}"][data-param="${row.param}"]`)) el.classList.add('learning');
      this.ev.onLearn?.(row && this.rowName(row));
    },
  });
  /** the row last pressed: Commands' MIDI learn… acts on it */
  private lastRow: LearnRow | null = null;
  /** the "also sent" warnings of this session's learns (#1067; not saved), by source: the row learned and the fixed-job
   *  CCs its input also sent (midi-learn.ts alsoSentText). Shown beside the binding while that source still moves that row */
  private alsoSent = new Map<LearnSource, { row: LearnRow; ccs: number[] }>();

  /** a row's name for the status line and the bindings list: its device and its card row ("Briefcase 3 › x") */
  rowName(r: LearnRow): string {
    const at = findRow(this.devices, r.module, r.param);
    if (at) return `${this.devices[at.device].name} › ${this.devices[at.device].pages[at.page].rows[at.row].label}`;
    const m = this.patch.modules.find((x) => x.id === r.module);
    return m ? `${m.name || moduleName(m.type, DEFS[m.type].label)} › ${longName(m.type, r.param)}` : r.param;
  }

  /** the row Commands' MIDI learn… acts on: the one row selected in pick or Arrange mode, else the row last pressed */
  learnTarget(): LearnRow | null {
    const sel = this.selectedRows();
    const r = sel.length === 1 ? sel[0] : this.lastRow;
    return r && this.patch.modules.some((m) => m.id === r.module) ? r : null;
  }

  /** wait for the MIDI source of a row (its ⋮ menu, Commands). A switch or a two-way choice may take a button */
  startLearn(r: LearnRow): void {
    const m = this.patch.modules.find((x) => x.id === r.module);
    const pd = m && DEFS[m.type].params.find((q) => q.name === r.param);
    if (pd) this.learn.start(r, switchRow(pd));
  }

  /** a source's "also sent" warning for its row (none: forgotten) */
  private warnAlso(b: MidiBinding, ccs: number[]): void {
    if (alsoSentText(ccs)) this.alsoSent.set(b.src, { row: { module: b.module, param: b.param }, ccs });
    else this.alsoSent.delete(b.src);
  }

  /** learn found the row's source: an undo step that reloads nothing; refused when the patch holds MIDI_LEARN_MAX others.
   *  `also`: the fixed-job CCs the same input also sent meanwhile, a warning in the status line and the list */
  private bindLearned(b: MidiBinding, also: number[]): void {
    let fits = true;
    this.warnAlso(b, also);
    this.editBindings((p) => void (fits = bindRow(p, b)));
    if (!fits) return this.warnAlso(b, []), this.ev.onError(`A patch holds ${MIDI_LEARN_MAX} MIDI controls at most: remove one in FM-1 & MIDI first.`);
    const job = sourceJob(b.src), warn = alsoSentText(also);
    const meanwhile = sourceNote(b.src) !== null ? ' While it is learned, it plays no note in this patch.' : job ? ` While it is learned, it no longer moves ${job}.` : '';
    this.ev.onError(`${sourceName(b.src)} now moves ${this.rowName(b)}.${meanwhile}${warn ? ` ${warn}.` : ''} Unlearn it from the row’s ⋮ menu or in FM-1 & MIDI.`);
  }

  /** forget a row's MIDI source (its ⋮ menu, Commands): an undo step */
  unlearn(r: LearnRow): void {
    this.editBindings((p) => unbindRow(p, r));
  }

  /** forget a MIDI source (the list in FM-1 & MIDI): an undo step */
  removeBinding(src: LearnSource): void {
    this.editBindings((p) => unbindSource(p, src));
  }

  /** where a row's source lands in its range (the list in FM-1 & MIDI): lo for its lowest value, hi for its highest; an undo step */
  setLearnRange(r: LearnRow, lo: number, hi: number): void {
    this.editBindings((p) => setLearnRange(p, r, lo, hi));
  }

  /** does the FM-1 play this binding (patchbin.ts mapRecord: a row on one of its pages, not a poly setting, not set at load) */
  private onFm1(b: MidiBinding): boolean {
    const dev = deviceView(this.patch, true).patch;
    return mapRecord({ ...this.patch, midiLearn: [b] }, dev, deviceSection(this.patch, dev)).length > 0;
  }

  /** the patch's learned sources for the list in FM-1 & MIDI: each with its row's name, the job it gets back once removed,
   *  its range, whether the FM-1 plays it and this session's "also sent" warning for it ('' none) */
  bindings(): { src: LearnSource; source: string; row: string; job: string | null; at: LearnRow; lo: number; hi: number; fm1: boolean; also: string }[] {
    return (this.patch.midiLearn ?? []).filter((b) => this.patch.modules.some((m) => m.id === b.module)).map((b) => {
      const w = this.alsoSent.get(b.src);
      const also = w && w.row.module === b.module && w.row.param === b.param ? alsoSentText(w.ccs) : '';
      return { src: b.src, source: sourceName(b.src), row: this.rowName(b), job: sourceJob(b.src), at: { module: b.module, param: b.param }, lo: b.lo ?? 0, hi: b.hi ?? 1, fm1: this.onFm1(b), also };
    });
  }

  /** the FM-1 rebuilt device `device`'s FX drawer loading drawer preset `name` keyed `key` (EFFECT DRAWER_NOW, Q1): the
   *  same load here (device-presets.ts applyDrawerNow; `record`, the FM-1's copy, when the editor's list has not got it),
   *  one undo step, the patch edited as by any change from the FM-1 (main.ts marks it: nothing goes back). False when it
   *  could not be done (nothing changed) */
  drawerPresetFromDevice(device: number, key: string, name: string, record?: Preset): boolean {
    const done = { a: null as AssemblyInst | null };
    this.change(() => (done.a = applyDrawerNow(this.patch, device, key, name, record)));
    return done.a !== null;
  }

  /** the FM-1's mappings after a learn or a clear there (MAP_NOW, device-form indices; protocol.ts parseMapNow): the rows
   *  it plays take its sources, the bindings it does not play stay; one undo step. `also`: a learn's "also sent" tail
   *  (the learned source byte and the fixed-job CCs), kept beside that binding as the editor's own learn keeps it */
  takeDeviceMaps(list: MapEntry[], also: { src: number; ccs: number[] } | null = null): void {
    const dev = deviceView(this.patch, true).patch;
    const ours = (this.patch.midiLearn ?? []).filter((b) => !this.onFm1(b));
    const theirs = list.flatMap((e) => {
      const m = dev.modules[e.module], pd = m && !(e.param & 0x80) ? DEFS[m.type].params[e.param] : undefined;
      return m && pd ? [{ src: mapSource(e.src), module: m.id, param: pd.name, lo: e.lo / 255, hi: e.hi / 255 }] : [];
    });
    const all = fixMidiLearn([...ours, ...theirs], this.patch.modules, DEFS);
    const learned = also && all.find((b) => b.src === mapSource(also.src));
    if (learned) this.warnAlso(learned, also.ccs);
    this.editBindings((p) => {
      if (all.length) p.midiLearn = all;
      else delete p.midiLearn;
    });
  }

  /** a change to the bindings: one undo step, no engine reload (the FM-1 hears of it through onMaps: MAP) */
  private editBindings(fn: (p: Patch) => void): void {
    const before = this.mark();
    fn(this.patch);
    if (this.commit(before)) (this.rebuild(), this.ev.onLayout(this.patch), this.ev.onMaps?.());
  }

  /** the rows of the page in focus (the FM-1's device page, the knobs' targets) */
  focusRows(): PageRow[] { return this.focusedPage()?.rows ?? []; }

  /** the dotted lines from the dials to the rows they turn, drawn over everything; a row out of view gets none */
  private positionBindings(): void {
    if (!this.bindLayer) {
      this.bindLayer = document.createElementNS(SVGNS, 'svg') as SVGSVGElement;
      this.bindLayer.setAttribute('class', 'bind-cables');
      this.bindLayer.setAttribute('aria-hidden', 'true');
      document.body.append(this.bindLayer);
    }
    const layer = this.bindLayer;
    const view = this.canvas.getBoundingClientRect();
    const paths: SVGPathElement[] = [];
    const pg = this.focusedPage();
    const roll = this.roll?.view.el.getBoundingClientRect();
    const under = (p: Pt): boolean => !!roll && p.x >= roll.left && p.x <= roll.right && p.y >= roll.top && p.y <= roll.bottom;
    if (pg && this.canvas.offsetParent !== null) pg.rows.forEach((r, i) => {
      const dial = this.dials[i];
      if (!dial?.isConnected) return;
      const thumb = this.sliderPorts.find((s) => s.m.id === r.module && s.pd.name === r.param)?.jack;
      const row = this.modulesEl.querySelector<HTMLElement>(`.param[data-mod="${r.module}"][data-param="${r.param}"]`);
      const end = thumb?.isConnected && thumb.offsetParent !== null ? thumb : row;
      if (!end || end.offsetParent === null) return;
      const e = end.getBoundingClientRect();
      const b = { x: e.left + e.width / 2, y: e.top + e.height / 2 };
      if (b.x < view.left || b.x > view.right || b.y < view.top || b.y > view.bottom) return;
      if (under(b)) return; // (a row under the roll)
      const d = (this.knobJacks[i]?.isConnected ? this.knobJacks[i] : dial).getBoundingClientRect();
      const a = { x: d.left + d.width / 2, y: d.top };
      const lift = Math.max(40, (a.y - b.y) * 0.45);
      const path = document.createElementNS(SVGNS, 'path');
      path.setAttribute('class', 'bind');
      path.style.setProperty('--knob', `var(--k${i + 1})`);
      path.setAttribute('d', `M${a.x} ${a.y} C${a.x} ${a.y - lift} ${b.x} ${b.y + lift} ${b.x} ${b.y}`);
      paths.push(path);
    });
    paths.push(...this.virtualRoutes(view));
    layer.replaceChildren(...paths);
    // (the open roll covers them: the lines from the dock to the cards above it pass under it, the #136 follow-up)
    layer.style.clipPath = roll ? `path(evenodd, "M0 0H${innerWidth}V${innerHeight}H0Z M${roll.left} ${roll.top}H${roll.right}V${roll.bottom}H${roll.left}Z")` : '';
  }

  /** the arm's virtual cables (#190, #418; arm.ts `virtualCables`): Main's keys into each keys input the arm routes them
   * to that no cable feeds, each drawn as a keys ribbon cut into dashes (the ribbon, its core, its middle wire) along the
   * curve a cable there would take, into that jack. Virtual: not saved, no undo, no click. Nothing is drawn for a keys
   * input a real cable feeds: that cable lights up instead (`markArm`). One is left out while either end is out of view */
  private virtualRoutes(view: DOMRect): SVGPathElement[] {
    const main = this.patch.modules.find((m) => m.type === 'fm1');
    if (!this.armedSet.size || !main || this.canvas.offsetParent === null) return [];
    const from = this.ports.get(this.key(main.id, 'keys', 'out'));
    if (!from?.isConnected) return [];
    const w = this.world.getBoundingClientRect();
    const screen = (p: Pt): Pt => ({ x: (p.x + this.world.clientLeft) * this.zoom + w.left, y: (p.y + this.world.clientTop) * this.zoom + w.top });
    const out: SVGPathElement[] = [];
    for (const v of armDrawing(this.patch, this.armedSet).virtual) {
      const jack = this.inputJack(v.to);
      // (the jack on a collapsed card, else the device's card: a Steps track's grid, a module's or an assembly's card)
      const card = (this.containers.get(assembliesOf(this.patch).find((a) => deviceModules(this.patch, a).includes(v.to.module))?.id ?? -1) ?? this.embeds.get(drawers(this.patch).flatMap((d) => effectsOf(this.patch, d)).find((e) => allModules(this.patch, e).includes(v.to.module))?.id ?? -1))
        ?? this.stepGrids.get(v.to.module)?.el ?? this.cards.get(v.to.module);
      const to = [jack, card].find((e) => e?.isConnected && e.offsetParent !== null);
      if (!to) continue;
      const t = to.getBoundingClientRect();
      const end = to === jack ? { x: t.left + t.width / 2, y: t.top + t.height / 2 } : { x: t.left, y: t.top + Math.min(12, t.height / 2) };
      if (end.x < view.left || end.x > view.right || end.y < view.top || end.y > view.bottom) continue;
      const pts = to === jack
        ? this.curvePts(this.center(from), this.center(to), this.endOf(from), this.endOf(to)).map(screen)
        : this.curvePts(this.center(from), { x: (end.x - w.left) / this.zoom - this.world.clientLeft, y: (end.y - w.top) / this.zoom - this.world.clientTop }, this.endOf(from), 'side').map(screen);
      const d = pathOf(pts);
      for (const part of ['arm', 'arm-core', 'arm-wire']) {
        const path = document.createElementNS(SVGNS, 'path');
        path.setAttribute('class', `bind ${part}`);
        path.setAttribute('d', d);
        out.push(path);
      }
    }
    return out;
  }

  positionSideCables(): void {
    this.sideOverlay();
    const w = this.world.getBoundingClientRect();
    const keep = new Set<SVGPathElement>();
    for (const [key, thumb] of this.sideThumbs) {
      const from = this.patch[key];
      const src = from && this.ports.get(this.key(from.module, from.port, 'out'));
      if (!src || !src.isConnected || this.canvas.offsetParent === null || thumb.offsetParent === null) continue;
      let path = this.sideLayer!.querySelector<SVGPathElement>(`path[data-key="${key}"]`);
      if (!path) {
        path = document.createElementNS(SVGNS, 'path');
        path.dataset.key = key;
        path.addEventListener('click', () => this.setSideSource(key, null));
        this.sideLayer!.append(path);
      }
      keep.add(path);
      const m = this.patch.modules.find((x) => x.id === from!.module)!;
      const kind = DEFS[m.type].outputs.find((o) => o.name === from!.port)?.kind ?? 'control';
      path.setAttribute('class', `cable ${kind}`);
      path.setAttribute('aria-label', 'A sidebar slider\'s source: click to unplug');
      // into the thumb's centre (it moves with the live value), from above
      const r = thumb.getBoundingClientRect();
      const b = { x: (r.left + r.width / 2 - w.left) / this.zoom, y: (r.top + r.height / 2 - w.top) / this.zoom };
      path.setAttribute('d', this.curve(this.center(src), b, this.endOf(src), 'up'));
      path.setAttribute('transform', `translate(${w.left} ${w.top}) scale(${this.zoom})`);
    }
    for (const p of [...this.sideLayer!.querySelectorAll<SVGPathElement>('path[data-key]')]) if (!keep.has(p)) p.remove();
  }

  private positionCables(): void {
    this.viewPlaced = this.viewKey();
    this.positionSideCables();
    this.positionBindings();
    this.positionTraces();
    this.layoutDrawers();
    this.placeCables(this.cablePaths, this.ribbonRoutes());
  }

  /** a scroll's or zoom's update of the cables, due at the next frame */
  private viewFrame = 0;
  /** the canvas view (viewKey) the cables at docked jacks were last placed for */
  private viewPlaced = '';
  private viewKey(): string { return `${this.canvas.scrollLeft} ${this.canvas.scrollTop} ${this.zoom}`; }

  /** the view scrolled (the canvas or the dock): its cables follow once per frame (positionViewCables) */
  private viewMoved(): void {
    if (this.viewFrame) return;
    this.viewFrame = requestAnimationFrame(() => {
      this.viewFrame = 0;
      this.positionViewCables();
    });
  }

  /**
   * The view scrolled or zoomed: a cable between two cards is drawn in world coordinates and moves with the world, so only
   * what is drawn against the window follows (the docked jacks stay put while the world moves under them): the cables at a
   * docked jack with their copies over the dock and their glow, the sidebar sliders' cables and the dials' lines. Every
   * other cable keeps its path, unless a docked one moved past it in a ribbon (movedRibbonRoutes).
   */
  private positionViewCables(): void {
    this.viewPlaced = this.viewKey();
    this.positionSideCables();
    this.positionBindings();
    const docked = (e: { from: HTMLElement; to: HTMLElement }): boolean => this.inDock(e.from) || this.inDock(e.to);
    if (!this.cablePaths.some(docked)) return;
    const { routes, moved } = this.movedRibbonRoutes((el) => this.inDock(el), this.ribbonState?.docked ?? []);
    this.placeCables(this.cablePaths.filter((e) => docked(e) || moved.get(e.from)?.has(e.to)), routes);
    if (this.glowing.some(docked)) this.glow(this.glowing);
  }

  /**
   * Live values moved these jacks (a slider's thumb, a selector's choice, a switch's thumb): the cables that end on one
   * follow, with their copies and glow, and the dials' lines when one is a focused row's. Every other cable keeps its path,
   * unless one of these moved past it in a ribbon (movedRibbonRoutes; one in no ribbon moves no other).
   */
  private jacksMoved(jacks: Set<HTMLElement>): void {
    const at = (e: { from: HTMLElement; to: HTMLElement }): boolean => jacks.has(e.from) || jacks.has(e.to);
    if (this.cablePaths.some(at)) {
      const st = this.ribbonState;
      const ends = st ? st.entries.flatMap((e, i) => (at(e) && st.drawn[i] ? [i] : [])) : [];
      const { routes, moved } = this.movedRibbonRoutes((el) => jacks.has(el), ends);
      this.placeCables(this.cablePaths.filter((e) => at(e) || moved.get(e.from)?.has(e.to)), routes);
      if (this.glowing.some(at)) this.glow(this.glowing);
    }
    const rows = this.focusRows();
    if ([...jacks].some((j) => rows.some((r) => j.dataset.mod === String(r.module) && j.dataset.param === r.param))) this.positionBindings();
  }

  /** set these cables' paths (and their copies over the dock) along their ribbon routes, gutter routes or curves */
  private placeCables(paths: CablePath[], routed: Map<HTMLElement, Map<HTMLElement, Pt[]>>): void {
    const w = this.world.getBoundingClientRect();
    const o = this.dockCables?.getBoundingClientRect();
    for (const { path, from, to, origin } of paths) {
      let pts = routed.get(from)?.get(to) ?? this.gutterRoute(from, to);
      if (pts && origin !== this.world) {
        // a copy on a card: the same route in the card's coordinates
        const a = this.center(to, origin), b = this.center(to);
        pts = pts.map((p) => ({ x: p.x + a.x - b.x, y: p.y + a.y - b.y }));
      }
      pts ??= this.curvePts(this.center(from, origin), this.center(to, origin), this.endOf(from), this.endOf(to));
      path.setAttribute('d', pathOf(pts));
      const over = this.overPaths.get(path);
      if (!over || !o) continue;
      over.copy.setAttribute('d', pathOf(pts.map((p) => ({ x: p.x * this.zoom + w.left - o.left, y: p.y * this.zoom + w.top - o.top }))));
      for (const { rect, jack } of over.clips) {
        const j = jack.getBoundingClientRect();
        rect.setAttribute('x', String(j.left - o.left - CLIP_HALF));
        rect.setAttribute('width', String(j.width + 2 * CLIP_HALF));
        rect.setAttribute('y', '0');
        rect.setAttribute('height', String(Math.max(0, j.top - o.top + j.height / 2)));
      }
    }
    this.placeMarks();
  }

  /** a frame's box in world coordinates (as `center`) */
  private worldRect(el: HTMLElement): Rect {
    const r = el.getBoundingClientRect();
    const c = this.world.getBoundingClientRect();
    return { x: (r.left - c.left) / this.zoom - this.world.clientLeft, y: (r.top - c.top) / this.zoom - this.world.clientTop, w: r.width / this.zoom, h: r.height / this.zoom };
  }

  private clampLayer: SVGGElement | null = null;
  /** what the last ribbonRoutes measured (the frames, the cables' ends in world coordinates, each cable's route as drawn),
   *  so a scroll or zoom works the routes out again with only the docked ends moved; null: no expanded frame */
  private ribbonState: { frames: RibbonFrame[]; entries: CablePath[]; cables: RibbonCable[]; docked: number[]; drawn: string[] } | null = null;

  /**
   * The routes of the cables that cross an expanded assembly's border (ribbons.ts, #85), by their drawn ends, in world
   * coordinates; also draws the ribbons' clamps. Every copy of a cable (on a card, over the dock) follows the same route.
   */
  private ribbonRoutes(): Map<HTMLElement, Map<HTMLElement, Pt[]>> {
    const out = new Map<HTMLElement, Map<HTMLElement, Pt[]>>();
    if (!this.clampLayer || !this.clampLayer.isConnected) {
      this.clampLayer = document.createElementNS(SVGNS, 'g') as SVGGElement;
      this.clampLayer.setAttribute('class', 'ribbon-clamps');
      this.svg.append(this.clampLayer);
    }
    this.clampLayer.replaceChildren();
    const frames: RibbonFrame[] = [];
    for (const [id, el] of this.frames) {
      const a = assemblyById(this.patch, id);
      if (!a?.open || !el.isConnected || !el.offsetWidth) continue;
      const nIn = a.inputs.length;
      frames.push({
        id,
        rect: this.worldRect(el),
        members: new Set(allModules(this.patch, a)),
        depth: depthOf(this.patch, a),
        rank: (dir, module, port, param) => {
          const t = { module, port };
          const i = param !== undefined
            ? a.params.findIndex((r) => r.module === module && r.param === param)
            : (dir === 'in' ? a.inputs : a.outputs).findIndex((r) => targetsOf(r).some((x) => sameEnd(x, t)));
          return i < 0 ? undefined : param !== undefined ? nIn + i : i;
        },
      });
    }
    if (!frames.length) {
      this.ribbonState = null;
      return out;
    }
    const entries = this.cablePaths.filter((e) => e.origin === this.world && e.cable && !e.path.classList.contains('alias'));
    const cables: RibbonCable[] = entries.map(({ from, to, cable }) => ({
      from: { pt: this.center(from), dir: this.endOf(from), module: cable!.from.module, port: cable!.from.port },
      to: { pt: this.center(to), dir: this.endOf(to), module: cable!.to.module, port: cable!.to.port, param: to.dataset.param },
    }));
    const { routes, clamps } = ribbons(frames, cables, (a, b, da, db) => this.curvePts(a, b, da, db));
    const drawn = entries.map((_, i) => { const pts = routes.get(i); return pts ? pathOf(pts) : ''; });
    const docked = entries.flatMap(({ from, to }, i) => (this.inDock(from) || this.inDock(to) ? [i] : []));
    this.ribbonState = { frames, entries, cables, docked, drawn };
    this.routeMap(entries, routes, out);
    for (const c of clamps) {
      const r = document.createElementNS(SVGNS, 'rect');
      r.setAttribute('x', String(c.x));
      r.setAttribute('y', String(c.y));
      r.setAttribute('width', String(c.w));
      r.setAttribute('height', String(c.h));
      r.setAttribute('rx', '2');
      this.clampLayer.append(r);
    }
    return out;
  }

  /** the routes by drawn ends (from, then to) */
  private routeMap(entries: CablePath[], routes: Map<number, Pt[]>, out = new Map<HTMLElement, Map<HTMLElement, Pt[]>>()): Map<HTMLElement, Map<HTMLElement, Pt[]>> {
    for (const [i, pts] of routes) {
      const { from, to } = entries[i];
      if (!out.has(from)) out.set(from, new Map());
      out.get(from)!.set(to, pts);
    }
    return out;
  }

  /**
   * The ribbon routes after some cable ends moved, without measuring the canvas again: the frames and the other ends stay
   * where the last ribbonRoutes measured them (world coordinates), the ends `moves` picks on the cables `ends` (indices in
   * ribbonState) are measured anew. `moved`: the other cables whose routes that changed (one of these taking another slot
   * in a shared ribbon), by drawn ends.
   */
  private movedRibbonRoutes(moves: (el: HTMLElement) => boolean, ends: number[]): { routes: Map<HTMLElement, Map<HTMLElement, Pt[]>>; moved: Map<HTMLElement, Set<HTMLElement>> } {
    const routes = new Map<HTMLElement, Map<HTMLElement, Pt[]>>(), moved = new Map<HTMLElement, Set<HTMLElement>>();
    const st = this.ribbonState;
    if (!st || !ends.length) return { routes, moved };
    for (const i of ends) {
      const { from, to } = st.entries[i], c = st.cables[i];
      if (moves(from)) c.from.pt = this.center(from);
      if (moves(to)) c.to.pt = this.center(to);
    }
    const next = ribbons(st.frames, st.cables, (a, b, da, db) => this.curvePts(a, b, da, db)).routes;
    const own = new Set(ends);
    st.entries.forEach(({ from, to }, i) => {
      if (own.has(i)) return;
      const pts = next.get(i);
      const d = pts ? pathOf(pts) : '';
      if (d === st.drawn[i]) return;
      st.drawn[i] = d;
      if (!moved.has(from)) moved.set(from, new Set());
      moved.get(from)!.add(to);
    });
    return { routes: this.routeMap(st.entries, next, routes), moved };
  }

  /** a cable end as the status line names it: the module and its port */
  private endName(e: Endpoint): string {
    const m = this.patch.modules.find((x) => x.id === e.module);
    return m ? `${this.nameOf(m)} ${e.port}` : e.port;
  }

  /** the cables glowing now (glow): a scroll moves the glow of one at a docked jack with it */
  private glowing: { path: SVGPathElement; from: HTMLElement; to: HTMLElement }[] = [];

  /** the hovered cable's glow (design A): a copy over the cards, so its whole run shows where it passes behind one, and
   * rings on its jacks on the canvas; it takes no pointer */
  private glow(paths: { path: SVGPathElement; from: HTMLElement; to: HTMLElement }[]): void {
    const layer = this.glowLayer;
    if (!layer) return;
    this.glowing = paths;
    layer.replaceChildren();
    for (const { path, from, to } of paths) {
      const d = path.getAttribute('d');
      if (!d) continue;
      const g = document.createElementNS(SVGNS, 'g');
      g.setAttribute('class', `glow ${['audio', 'control', 'gate', 'keys'].find((k) => path.classList.contains(k)) ?? 'audio'}`);
      for (const cls of ['halo', 'core']) {
        const e = document.createElementNS(SVGNS, 'path');
        e.setAttribute('class', cls);
        e.setAttribute('d', d);
        g.append(e);
      }
      for (const jack of [from, to]) {
        if (this.inDock(jack)) continue;
        const c = this.center(jack);
        const ring = document.createElementNS(SVGNS, 'circle');
        ring.setAttribute('class', 'ring');
        ring.setAttribute('cx', String(c.x));
        ring.setAttribute('cy', String(c.y));
        ring.setAttribute('r', '9');
        g.append(ring);
      }
      layer.append(g);
    }
  }

  /** glow these cables (the ARP menu's rows show what they would take over); none: off */
  glowCables(cables: Cable[]): void {
    this.glow(this.cablePaths.filter((x) => x.origin === this.world && x.cable && cables.some((c) => sameEnd(c.from, x.cable!.from) && sameEnd(c.to, x.cable!.to))));
  }

  private inputJack(to: Endpoint): HTMLElement | undefined {
    return this.ports.get(this.key(to.module, to.port, 'in')) ?? [...this.ports.values()].find((dot) =>
      dot.dataset.dir === 'in' && dot.dataset.also && (JSON.parse(dot.dataset.also) as Target[]).some((t) => sameEnd(t, to)));
  }

  /** A shared source can belong to several summed output jacks; the other sources identify its visible cable. */
  private outputJack(from: Endpoint, to: Endpoint): HTMLElement | undefined {
    return this.ports.get(this.key(from.module, from.port, 'out')) ?? [...this.ports.values()].find((dot) =>
      dot.dataset.dir === 'out' && dot.dataset.also &&
      (JSON.parse(dot.dataset.also) as Target[]).some((t) => sameEnd(t, from)) &&
      this.patch.cables.some((c) => c.from.module === Number(dot.dataset.mod) && c.from.port === dot.dataset.port && sameEnd(c.to, to)));
  }

  /** the cables' L / R / L+R marks (#1141) and gain and offset (#1475), made again with the cables, in markLayer */
  private cableMarks: { text: SVGTextElement; entry: CablePath; jack: boolean }[] = [];
  private markLayer: SVGSVGElement;

  /** put each mark on its cable, upright: a mark by the jack ends MARK_GAP screen px before the input jack, along the cable,
   *  whatever the zoom; a side cable's L / R at its middle. Its type is the same size on screen at every zoom (style.css) */
  private placeMarks(): void {
    this.markLayer.style.setProperty('--mark-z', String(this.zoom));
    for (const { text, entry, jack } of this.cableMarks) {
      const { path, to, origin } = entry;
      if (typeof path.getTotalLength !== 'function' || !path.getAttribute('d')) continue;   // (jsdom draws nothing)
      const shown = path.checkVisibility();   // (a cable on a closed card or drawer: no mark)
      text.style.display = shown ? '' : 'none';
      if (!shown) continue;
      const len = path.getTotalLength();
      const at = jack ? Math.max(0, len - MARK_GAP / this.zoom - text.getComputedTextLength() / 2) : len / 2;
      let p: Pt = path.getPointAtLength(at);
      if (origin !== this.world) {
        const a = this.center(to, origin), b = this.center(to);
        p = { x: p.x - a.x + b.x, y: p.y - a.y + b.y };
      }
      text.setAttribute('x', p.x.toFixed(1));
      text.setAttribute('y', p.y.toFixed(1));
    }
  }

  /** what a cable's mark says and whether it sits by the input jack (#1141): its side on a side cable; L+R by the jack on a
   *  stereo cable into a mono jack, which averages the two (C2); L by the jack on a Stereo utility's stereo outlet into a
   *  mono jack, which takes its left (#1324); none where the sides go on (stereo.ts cableSides) */
  private cableMark(c: Cable): { text: string; jack: boolean } | null {
    if (c.side) return { text: c.side.toUpperCase(), jack: false };
    const sides = cableSides(this.patch, c);
    return sides === 'avg' ? { text: 'L+R', jack: true } : sides === 'left' ? { text: 'L', jack: true } : null;
  }

  /** does cable c go into a keys input (it carries notes: no gain or offset, patch.ts normCableScale) */
  private keysCable(c: Cable): boolean {
    const m = this.patch.modules.find((x) => x.id === c.to.module);
    return !!m && DEFS[m.type]?.inputs.find((p) => p.name === c.to.port)?.kind === 'keys';
  }

  /** a cable's right-click menu (#1475): its gain and its offset, each typed in a small field by the pointer, back to ×1 +0,
   *  and disconnect (`remove`, as a click). `cables`: the patch cables drawn as this one, set together with the ones a card
   *  row ties to them (#357, as a removal takes them) */
  private cableMenu(cables: Cable[], remove: () => void, e: MouseEvent): void {
    const all = [...new Set(cables.flatMap((c) => [c, ...this.tiedCables(c).flatMap((end) => this.patch.cables.filter((x) => sameEnd(x.from, c.from) && sameEnd(x.to, end)))]))];
    const c = cables[0];
    const range = `${-CABLE_SCALE_MAX}..${CABLE_SCALE_MAX}`;
    const ask = (k: 'gain' | 'offset'): void => void askName({
      title: k === 'gain' ? `Gain: what the cable carries is multiplied by it (−1 inverts it; ${range})` : `Offset: added to what the cable carries, after the gain (${range})`,
      initial: scaleEntryText(c[k] ?? (k === 'gain' ? 1 : 0)),
      at: { x: e.clientX, y: e.clientY },
      ok: 'Set',
    }).then((text) => {
      if (text === null) return;
      const v = parseScale(text);
      if (v === null) this.ev.onError(`${k}: "${text}" is not a number`);
      else this.scaleCables(all, (x) => { x[k] = cableValue(v); });
    });
    const w = this.world.getBoundingClientRect();
    this.popMenu(cableScaleItems(c, {
      gain: () => ask('gain'),
      offset: () => ask('offset'),
      reset: () => this.scaleCables(all, (x) => { delete x.gain; delete x.offset; }),
      disconnect: remove,
    }), { x: (e.clientX - w.left) / this.zoom, y: (e.clientY - w.top) / this.zoom });
  }

  /** `set` on each of these cables' gain or offset, held as the FM-1 holds them (normCableScale): one undo step, which
   *  reloads the browser's engine and sends the patch to a linked FM-1 like every structural change (change, onStructure) */
  private scaleCables(cables: Cable[], set: (c: Cable) => void): void {
    this.change(() => {
      for (const was of cables) {
        // (the patch's own cable: the same object, unless an undo came while the field was open)
        const c = this.patch.cables.includes(was) ? was : this.patch.cables.find((x) => sameEnd(x.from, was.from) && sameEnd(x.to, was.to) && x.side === was.side);
        if (!c) continue;
        set(c);
        normCableScale(c, this.keysCable(c));
      }
    });
  }

  /** Outside cables end at side jacks; internal branches are editable input-to-parameter routes. */
  drawCables(): void {
    this.positionSideCables();
    for (const { path } of this.cablePaths) path.remove();
    this.cablePaths = [];
    for (const { text } of this.cableMarks) text.remove();
    this.cableMarks = [];
    this.dockCables?.replaceChildren();
    this.overPaths.clear();
    // a removed path gets no pointerleave: the hovered cable's glow would stay behind (#150)
    this.glow([]);
    for (const svg of this.modulesEl.querySelectorAll('.internal-cables, .entry-cables, .embed-cables')) svg.remove();
    // a card's cables are drawn over its thumbs (a layer that takes no pointer events), while their click areas lie
    // under the thumbs, so a thumb under a cable still drags and patches
    const cardLayers = new Map<HTMLElement, Map<string, SVGSVGElement>>();
    const cardLayer = (card: HTMLElement, cls: 'internal-cables' | 'entry-cables', hits = false): SVGSVGElement => {
      const key = `${cls}${hits ? ' hits' : ''}`;
      let byKey = cardLayers.get(card);
      if (!byKey) cardLayers.set(card, (byKey = new Map()));
      let svg = byKey.get(key);
      if (!svg) {
        svg = document.createElementNS(SVGNS, 'svg') as SVGSVGElement;
        svg.setAttribute('class', `cables ${key}`);
        card.append(svg);
        byKey.set(key, svg);
      }
      return svg;
    };
    for (const dot of [...this.ports.values(), ...this.sliderPorts.map((p) => p.jack)]) dot.classList.remove('connected');
    // the patch cables a drawn cable stands for (a card jack that feeds several inner inputs is drawn once), filled below:
    // its right-click menu scales them together (#1475)
    const together = new Map<Cable, Cable[]>();
    const add = (from: HTMLElement, to: HTMLElement, kind: string, remove: (() => void) | null, titleOf: string | (() => string), internal = false, cable?: Cable, own?: { layer: SVGSVGElement; origin: HTMLElement }): void => {
      // (#1475) a cable that can be removed and does not carry notes: a right-click sets its gain and offset (cableMenu)
      const scales = cable && remove && !this.keysCable(cable) ? together.get(cable) ?? [cable] : null;
      const titled = (): string => {
        const t = typeof titleOf === 'string' ? titleOf : titleOf();
        return cable ? cableTitle(t, cable, !!scales) : t;
      };
      const title = titled();
      const menu = scales && remove ? (e: MouseEvent): void => {
        e.preventDefault();
        e.stopPropagation();
        this.cableMenu(scales, remove, e);
      } : null;
      // Alt-click on a cable: listen to its source (#939) instead of disconnecting it
      const listen = (e: MouseEvent): boolean => !!cable && e.altKey && (this.toggleListen(cable.from), true);
      const path = document.createElementNS(SVGNS, 'path');
      // (#1141) a cable that carries both sides, or averages them into a mono jack: a double line (stereo.ts cableSides)
      const sides = cable && cableSides(this.patch, cable);
      const stereo = sides === 'both' || sides === 'avg';
      path.setAttribute('class', `cable ${kind}${internal ? ' alias' : ''}${remove ? '' : ' fixed'}${stereo ? ' stereo' : ''}`);
      path.setAttribute('aria-label', title);
      if (remove) {
        path.setAttribute('role', 'button');
        path.setAttribute('tabindex', '0');
        path.addEventListener('pointerdown', (e) => e.stopPropagation());
        path.addEventListener('click', (e) => { e.stopPropagation(); if (!listen(e)) remove(); });
        path.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); remove(); }
        });
        if (menu) path.addEventListener('contextmenu', menu);
      }
      const hint = document.createElementNS(SVGNS, 'title'); hint.textContent = title; path.append(hint);
      const titles: SVGTitleElement[] = [hint];
      // a title from a function (a cable's source range) is worked out again when the pointer comes
      const retitle = (): void => { if (typeof titleOf !== 'string') { const t = titled(); for (const h of titles) h.textContent = t; } };
      let layer = this.svg;
      let origin = this.world;
      if (internal) {
        const card = to.closest<HTMLElement>('.module');
        if (card && from.closest('.module') === card) {
          origin = card;
          layer = cardLayer(card, 'internal-cables');
        }
      }
      // an FX drawer's chain wire: in the drawer's own layer only
      if (own) {
        origin = own.origin;
        layer = own.layer;
      }
      layer.prepend(path);
      this.cablePaths.push({ path, from, to, origin, cable });
      // its mark (#1141): L / R at the middle of a side cable, L+R by the input jack where a mono input averages the sides;
      // its gain and offset by the input jack when it is scaled (#1475), in the same label. Over the cards (placeMarks)
      const mark = cable && cableLabel(this.cableMark(cable), cable);
      if (mark) {
        path.id = `cable-path-${this.cablePaths.length}`;
        const text = document.createElementNS(SVGNS, 'text');
        text.setAttribute('class', 'cable-mark');
        text.dataset.cable = path.id;
        text.textContent = mark.text;
        this.markLayer.append(text);
        this.cableMarks.push({ text, entry: this.cablePaths[this.cablePaths.length - 1], jack: mark.jack });
      }
      // a gate's rail, a keys ribbon (#156) and a stereo cable's two lines: their inner lines are extra paths over the
      // cable, in the same place (positionCables sets them like the cable; they take no pointer, carry no `cable`, so the
      // ribbon routing and the glow see only the cable). `inner` makes them for one copy of the cable, after it.
      const role = ['role-gate', 'role-keys', 'stereo'].find((r) => path.classList.contains(r));
      const inner = (after: SVGPathElement, at: HTMLElement): SVGPathElement[] => {
        if (!role) return [];
        const out = (role === 'role-keys' ? ['cable-core', 'cable-wire'] : ['cable-core']).map((cls) => {
          const e = document.createElementNS(SVGNS, 'path');
          e.setAttribute('class', `${cls} ${role}`);
          return e;
        });
        after.after(...out);
        for (const e of out) this.cablePaths.push({ path: e, from, to, origin: at });
        return out;
      };
      // hovering any part of a cable highlights all of it: the path and its copies on a card and over the dock
      const lines = inner(path, origin);
      const group: SVGPathElement[] = [path, ...lines];
      const hover = (on: boolean): void => {
        if (on) retitle();
        group.forEach((g) => g.classList.toggle('hover', on));
        if (origin === this.world) this.glow(on ? [{ path, from, to }] : []);
      };
      path.addEventListener('pointerenter', () => hover(true));
      path.addEventListener('pointerleave', () => hover(false));
      const over = this.dockCables;
      if (over && origin === this.world && (this.inDock(from) || this.inDock(to))) {
        const copy = document.createElementNS(SVGNS, 'path');
        copy.setAttribute('class', path.getAttribute('class')!);
        const clip = document.createElementNS(SVGNS, 'clipPath');
        clip.id = `dock-clip-${this.overPaths.size}`;
        const clips = [from, to].filter((j) => this.inDock(j)).map((jack) => {
          const rect = document.createElementNS(SVGNS, 'rect');
          clip.append(rect);
          return { rect, jack };
        });
        copy.setAttribute('clip-path', `url(#${clip.id})`);
        over.append(clip, copy);
        this.overPaths.set(path, { copy, clips });
        group.push(copy);
        // the rail's / ribbon's inner lines over the dock: copies of the main path's inner lines, clipped alike
        for (const e of lines) {
          const c = document.createElementNS(SVGNS, 'path');
          c.setAttribute('class', e.getAttribute('class')!);
          c.setAttribute('clip-path', `url(#${clip.id})`);
          over.append(c);
          this.overPaths.set(e, { copy: c, clips });
          group.push(c);
        }
      }
      // a cable into a card's interior (to a thumb, a picker's or a switch's jack) runs under the card like every cable;
      // a copy on the card, clipped to it, draws the stretch over the card up to the jack
      const card = !internal && origin === this.world ? to.closest<HTMLElement>('.module') : null;
      if (card && to.classList.contains('slider-port')) {
        const copy = document.createElementNS(SVGNS, 'path');
        copy.setAttribute('class', path.getAttribute('class')!);
        cardLayer(card, 'entry-cables').append(copy);
        this.cablePaths.push({ path: copy, from, to, origin: card, cable });
        group.push(copy, ...inner(copy, card));
        if (remove) {
          const hit = document.createElementNS(SVGNS, 'path');
          hit.setAttribute('class', 'cable-hit');
          hit.addEventListener('pointerdown', (e) => e.stopPropagation());
          hit.addEventListener('click', (e) => { e.stopPropagation(); if (!listen(e)) remove(); });
          hit.addEventListener('pointerenter', () => hover(true));
          hit.addEventListener('pointerleave', () => hover(false));
          if (menu) hit.addEventListener('contextmenu', menu);
          const t = document.createElementNS(SVGNS, 'title'); t.textContent = title; hit.append(t);
          titles.push(t);
          cardLayer(card, 'entry-cables', true).append(hit);
          this.cablePaths.push({ path: hit, from, to, origin: card });
        }
      }
      // a cable to a jack inside an open drawer or an embedded card, or down a drawer's gutter, runs under that drawer or
      // card like every cable: a copy in its layer draws the stretch over it
      if (origin === this.world) for (const cover of this.coverLayers(from, to)) {
        const copy = document.createElementNS(SVGNS, 'path');
        copy.setAttribute('class', path.getAttribute('class')!);
        cover.layer.append(copy);
        this.cablePaths.push({ path: copy, from, to, origin: cover.origin, cable });
        group.push(copy, ...inner(copy, cover.origin));
        copy.addEventListener('pointerenter', () => hover(true));
        copy.addEventListener('pointerleave', () => hover(false));
        if (remove) {
          copy.addEventListener('pointerdown', (e) => e.stopPropagation());
          copy.addEventListener('click', (e) => { e.stopPropagation(); if (!listen(e)) remove(); });
          if (menu) copy.addEventListener('contextmenu', menu);
        }
      }
      if (internal && remove) {
        // a thin route is hard to hit: an invisible path 1.5x as wide takes the clicks, above the card's controls but
        // under its thumbs
        const hit = document.createElementNS(SVGNS, 'path');
        hit.setAttribute('class', 'cable-hit');
        hit.addEventListener('pointerdown', (e) => e.stopPropagation());
        hit.addEventListener('click', (e) => { e.stopPropagation(); remove(); });
        hit.addEventListener('pointerenter', () => hover(true));
        hit.addEventListener('pointerleave', () => hover(false));
        (origin === this.world ? layer : cardLayer(origin, 'internal-cables', true)).append(hit);
        this.cablePaths.push({ path: hit, from, to, origin });
      }
    };
    // Show the assignment even without an upstream cable, so it can be edited before patching a source. A dedicated
    // input's link (ParamDef.input) is built into the module: drawn grey, not editable.
    for (const { m, pd, jack } of this.sliderPorts) for (const port of parameterInputs(m, pd)) {
      const side = this.inputJack({ module: m.id, port });
      if (!side || (this.inDock(side) && this.inDock(jack))) continue; // the dock draws no routes inside itself
      if (port === pd.input) add(side, jack, 'control', null, `Built in: ${port} sets ${pd.name}`, true);
      else add(side, jack, 'control', () => this.change(() => {
        setInputRoute(m, DEFS[m.type], port, pd.name, false);
      }), `Disconnect ${this.nameOf(m)} ${port} → ${pd.name}`, true);
    }
    const physicalCables = new Map<string, Cable[]>();
    const chain = this.chainTest();
    for (const c of this.patch.cables) {
      if (chain(c)) {
        // an FX drawer's chain wire: drawn dashed inside its open drawer, never grabbed (closed: not drawn)
        const a = this.outputJack(c.from, c.to), b = this.inputJack(c.to);
        const box = b?.closest<HTMLElement>('.fx-drawer') ?? a?.closest<HTMLElement>('.fx-drawer');
        const v = box ? this.drawerViews.get(Number(box.dataset.drawer)) : undefined;
        if (!a || !b || !box || !v?.layer || a.classList.contains('fx-end') || b.classList.contains('fx-end')) continue;
        a.classList.add('connected');
        b.classList.add('connected');
        add(a, b, 'chain', null, `${v.label}’s FX chain, wired by the drawer: drag an effect to change it`, false, c, { layer: v.layer, origin: box });
        continue;
      }
      const thumbs = this.sliderPorts.filter(({ m, pd }) => m.id === c.to.module && parameterInputs(m, pd).includes(c.to.port));
      // (a closed drawer's effects: their cables end on its plug)
      const a = this.outputJack(c.from, c.to) ?? this.fxAnchors.get(c.from.module);
      const b = this.inputJack(c.to) ?? (thumbs.length ? undefined : this.fxAnchors.get(c.to.module));
      // (both ends inside the same closed drawer: its own wiring, hidden with it)
      if ((a && a === b) || (this.fxAnchors.has(c.from.module) && this.fxAnchors.get(c.from.module) === this.fxAnchors.get(c.to.module))) continue;
      for (const j of [a, b]) if (j?.classList.contains('dot')) j.classList.add('connected');
      for (const { jack } of thumbs) jack.classList.add('connected');
      if (!a) continue;
      const src = this.patch.modules.find((m) => m.id === c.from.module)!;
      // drawn by the role of the input it lands on (cable-role.ts), not the kind of the output
      const role = cableRole(DEFS[this.patch.modules.find((x) => x.id === c.to.module)!.type], c.to.port);
      const kind = `${role === 'signal' ? 'audio' : role === 'mod' ? 'control' : role} role-${role}`;
      if (b) {
        const key = `${a.dataset.mod}:${a.dataset.port}:${b.dataset.mod}:${b.dataset.port}`;
        const same = physicalCables.get(key);
        if (same) same.push(c);
        else {
          const drawn = [c];
          physicalCables.set(key, drawn);
          together.set(c, drawn);
          add(a, b, kind, () => this.removeCable(c), () => withRange(`${this.endName(c.from)} → ${this.endName(c.to)}. Click to disconnect it`, src, c.from.port), false, c);
        }
      } else
        // a pin has no jack: its cable is drawn to every thumb it feeds, and each drawn cable removes just that route
        for (const { jack, pd } of thumbs) add(a, jack, kind, () => this.change(() => {
          // (a card row that sets several parameters, #357: the same output's routes into the others go too)
          const tied = this.tiedCables(c).flatMap((end) => this.patch.cables.filter((x) => sameEnd(x.from, c.from) && sameEnd(x.to, end)));
          removeRoute(this.patch, c, pd.name);
          for (const x of tied) for (const t of tiedTo(this.patch, c.to.module, pd.name).slice(1)) if (t.module === x.to.module) removeRoute(this.patch, x, t.param);
        }), () => withRange(`${this.endName(c.from)} → ${longName(this.patch.modules.find((x) => x.id === c.to.module)!.type, pd.name)}. Click to disconnect it`, src, c.from.port), false, c);
    }
    // (at the sliders level a card shows only its wired jacks: marked just now, so its size may have changed)
    if (this.lod !== LOD_FULL) this.layoutFrames();
    this.positionCables();
    this.markArm();
    this.markListen();
  }

  /** Main's tempo row while the tempo is global (D-907, tempo.ts): it shows and sets the global tempo, which every patch
   * plays at, and says so; the patch's own tempo stays as it is (the row's tooltip names it) */
  private globalTempoRow(m: ModuleInst, def: ModuleDef, pd: ParamDef, o: Parameters<Editor['paramRow']>[3] = {}): HTMLElement {
    const params = new Proxy(m.params, {
      get: (t, k) => (k === pd.name ? tempo.bpm : Reflect.get(t, k)),
      set: (t, k, v) => (k === pd.name ? (tempo.set({ bpm: Number(v) }), true) : Reflect.set(t, k, v)),
    });
    const row = this.paramRow({ ...m, params }, def, pd, { ...o, label: 'global tempo', globalTempo: true });
    row.classList.add('global-tempo');
    row.title = `The global tempo: every patch plays at it (FM-1 & MIDI > Tempo: Global). This patch's own tempo, ${patchTempo(this.patch)} bpm, is kept for Tempo: Patch.`;
    return row;
  }

  /** a parameter's value as the rows and knobs show it: Main's tempo is the global tempo while that is on (D-907) */
  private shownParam(m: ModuleInst, name: string): number {
    return isGlobalTempo(m.type, name) ? tempo.bpm : m.params[name];
  }

  /** the global tempo moved (its row elsewhere, the FM-1, the knobs): Main's tempo row and the knobs follow; the setting
   *  itself switched: the rows are made again (Main's tempo row says what it is) */
  tempoChanged(modeChanged: boolean): void {
    if (modeChanged) return this.rebuild();
    const main = this.patch.modules.find((x) => x.type === 'fm1');
    if (main) this.showDisplays(new Map(), main.id);
    this.syncDials();
  }

  /** set a parameter from outside the cards (the deck's knobs): as a slider would, the card follows on its next refresh */
  /** a Delay's length stops at what the FM-1's memory has left besides the patch's other lines (patchbin.ts
   * delayRoom), and a note says so and what takes the memory; any other value: `v`. A patch whose lines are already past
   * the memory is a sandbox patch, with no FM-1 limits: its lengths go to the row's end */
  private lengthCap(m: ModuleInst, name: string, v: number): number {
    const was = m.params.length ?? DEFS.delay.params.find((q) => q.name === 'length')!.default;
    if (m.type !== 'delay' || name !== 'length' || v <= was || !lineBudget(this.patch, this.bufferAllocation).fits) return v;
    const cap = Math.max(was, delayRoom(this.patch, m.id, this.bufferAllocation));
    if (v <= cap) return v;
    showToast(`${linesAdvice(this.patch, m.id, this.bufferAllocation)} This Delay stops at ${cap} ms.`, 6000);
    return cap;
  }

  setParam(id: number, name: string, v: number): void {
    const m = this.patch.modules.find((x) => x.id === id);
    if (m && isGlobalTempo(m.type, name)) return tempo.set({ bpm: v });   // (the global tempo, not the patch's: D-907)
    if (m) v = this.lengthCap(m, name, v);
    if (!m || m.params[name] === v) return;
    this.touch();
    m.params[name] = v;
    this.ev.onParam(id, name, v);
    this.mirror(id, name, v);
    this.chipsSoon();
    this.syncDials();
    this.showDisplays(new Map(), id);
    this.relock(id);
  }

  /** the parameters card rows tie to this one (#357) take its new value too, each clamped to its range (they share it) */
  private mirror(id: number, name: string, v: number): void {
    if (!assembliesOf(this.patch).some((a) => a.params.some((r) => r.also))) return;
    for (const t of tiedTo(this.patch, id, name).slice(1)) {
      const m = this.patch.modules.find((x) => x.id === t.module);
      const pd = m && DEFS[m.type].params.find((q) => q.name === t.param);
      if (!m || !pd) continue;
      const w = Math.min(topOf(pd), Math.max(pd.min, v));
      if (m.params[t.param] === w) continue;
      m.params[t.param] = w;
      this.ev.onParam(m.id, t.param, w);
      this.showDisplays(new Map(), m.id);
      this.relock(m.id);
    }
  }

  /** Remove all hidden ordinary cables represented by a bundled jack, including tied parameter destinations. */
  private removeCable(c: Cable): void {
    const hidden = hiddenModules(this.patch);
    const more: Endpoint[] = [...this.tiedCables(c)];
    const sources: Endpoint[] = [c.from];
    for (const a of assembliesOf(this.patch)) {
      const ref = findRef(a, 'in', c.to.module, c.to.port);
      if (!ref?.also?.length) continue;
      for (const t of targetsOf(ref)) if (hidden.has(t.module) && !sameEnd(t, c.to) && !more.some((x) => sameEnd(x, t))) more.push(t);
    }
    const jack = this.outputJack(c.from, c.to);
    if (jack?.dataset.also) {
      const ends: Endpoint[] = [{ module: Number(jack.dataset.mod), port: jack.dataset.port! }, ...JSON.parse(jack.dataset.also) as Target[]];
      for (const t of ends) if (hidden.has(t.module) && !sources.some((x) => sameEnd(x, t))) sources.push(t);
    }
    this.change(() => {
      for (const from of sources) {
        disconnect(this.patch, { from, to: c.to });
        for (const to of more) disconnect(this.patch, { from, to });
      }
    });
  }

  /** the ends of the cables from c's output into the parameters tied to those c feeds (#357: a cable made on a row) */
  private tiedCables(c: Cable): Endpoint[] {
    const m = this.patch.modules.find((x) => x.id === c.to.module);
    if (!m || !assembliesOf(this.patch).some((a) => a.params.some((r) => r.also))) return [];
    const out: Endpoint[] = [];
    const feeds = (x: ModuleInst, pd: ParamDef, port: string): boolean => pd.input === port || ((port === 'p1' || port === 'p2') && !!x.map?.[port]?.includes(pd.name));
    for (const pd of DEFS[m.type].params) {
      if (!feeds(m, pd, c.to.port)) continue;
      for (const t of tiedTo(this.patch, m.id, pd.name).slice(1)) {
        const tm = this.patch.modules.find((x) => x.id === t.module);
        const tp = tm && DEFS[tm.type].params.find((q) => q.name === t.param);
        if (!tm || !tp) continue;
        for (const port of [tp.input, 'p1', 'p2']) {
          const end = { module: tm.id, port: port ?? '' };
          if (port && feeds(tm, tp, port) && this.patch.cables.some((x) => sameEnd(x.from, c.from) && sameEnd(x.to, end)) && !out.some((e) => sameEnd(e, end))) out.push(end);
        }
      }
    }
    return out;
  }

  private internalPair(a: HTMLElement, b: HTMLElement): [HTMLElement, HTMLElement] | null {
    if (a.dataset.dir !== 'in' || b.dataset.dir !== 'in' || !!a.dataset.param === !!b.dataset.param) return null;
    return a.dataset.param ? [b, a] : [a, b]; // side jack, parameter thumb
  }

  private connectJacks(a: HTMLElement, b: HTMLElement): void {
    const internal = this.internalPair(a, b);
    if (internal) {
      const [side, thumb] = internal;
      this.change(() => {
        const m = this.patch.modules.find((m) => m.id === Number(thumb.dataset.mod))!;
        const pd = DEFS[m.type].params.find((pd) => pd.name === thumb.dataset.param)!;
        const targets: Target[] = [{ module: Number(side.dataset.mod), port: side.dataset.port! },
          ...(side.dataset.also ? JSON.parse(side.dataset.also) as Target[] : [])];
        const target = targets.find((t) => t.module === m.id);
        if (!target) throw new Error('Use a side input belonging to this parameter’s module.');
        setInputRoute(m, DEFS[m.type], target.port, pd.name, true);
      });
      return;
    }
    if (a.dataset.dir === b.dataset.dir) return this.ev.onError('connect an output to an input');
    const [out, input] = a.dataset.dir === 'out' ? [a, b] : [b, a];
    const sources: Endpoint[] = [{ module: Number(out.dataset.mod), port: out.dataset.port! },
      ...(out.dataset.also ? JSON.parse(out.dataset.also) as Target[] : [])];
    this.cabling(() => {
      // a chain jack of an FX drawer is wired by the drawer: refused with the reason (fx-drawer.ts chainCableProblem)
      const refuse = (from: Endpoint, to?: Endpoint): void => {
        const why = to ? chainCableProblem(this.patch, from, to) : chainJackProblem(this.patch, from, 'out');
        if (why) throw new Error(why);
      };
      const wire = (from: Endpoint, to: Endpoint): void => {
        refuse(from, to);
        if (!this.patch.cables.some((c) => sameEnd(c.from, from) && sameEnd(c.to, to)) && !connect(this.patch, DEFS, from, to))
          throw new Error(from.port === 'keys' ? keyRouteError(this.patch, { from, to }) ?? 'Cannot connect these ports.' : 'Cannot connect these ports.');
      };
      for (const from of sources) {
        let to: Endpoint;
        if (input.dataset.param) {
          refuse(from);
          to = connectParameter(this.patch, DEFS, from, Number(input.dataset.mod), input.dataset.param);
          // A card row that sets several parameters: the cable reaches every one of them.
          for (const t of tiedTo(this.patch, Number(input.dataset.mod), input.dataset.param).slice(1)) connectParameter(this.patch, DEFS, from, t.module, t.param);
        } else {
          to = { module: Number(input.dataset.mod), port: input.dataset.port! };
          wire(from, to);
        }
        // A thumb alias of a merged assembly jack feeds the same group of inputs.
        const physical = this.inputJack(to);
        const also = input.dataset.also ?? physical?.dataset.also;
        if (also) {
          if (physical) wire(from, { module: Number(physical.dataset.mod), port: physical.dataset.port! });
          for (const target of JSON.parse(also) as Target[]) wire(from, target);
        }
      }
      // a cable into the Output while it has a drawer goes into the drawer's first effect
      const od = outputDrawer(this.patch);
      if (od && this.patch.modules.find((m) => m.id === Number(input.dataset.mod))?.type === 'output') rewire(this.patch, od);
    });
  }

  private beginDrag(e: PointerEvent, start: HTMLElement): void {
    e.preventDefault();
    e.stopPropagation();
    const armed = this.armed;
    this.cancelArm();
    if (armed && (armed.dataset.dir !== start.dataset.dir || this.internalPair(armed, start))) {
      this.connectJacks(armed, start);
      return;
    }
    const kind = start.dataset.dir;
    const { path, move, stop } = this.ghostCable(start);
    this.setPatching(true);
    // near the canvas's edge it scrolls on its own (#1075); the ghost cable follows the scroll
    const edge = this.edgePan();
    const cancel = (): void => {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('pointermove', edge.move);
      edge.stop();
      stop();
      this.drag = null;
      this.setPatching(false);
    };
    const up = (ev: PointerEvent): void => {
      const t = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const dot = t?.closest('.dot') as HTMLElement | null;
      cancel();
      // an output dropped on the sidebar's cable slack bar sways the cables
      // an output dropped on a sidebar slider whose thumb is a jack (cable slack, zoom) patches it
      const side = kind === 'out' ? (t?.closest('[data-side]') as HTMLElement | null)?.dataset.side as SideKey | undefined : undefined;
      if (side) return this.setSideSource(side, { module: Number(start.dataset.mod), port: start.dataset.port! });
      // Alt-click on an output: listen to it (#939); Alt-drag still patches
      if (dot === start && ev.altKey && kind === 'out' && start.dataset.mod) return void this.toggleListen({ module: Number(start.dataset.mod), port: start.dataset.port! }, start.dataset.also ? JSON.parse(start.dataset.also) as Endpoint[] : []);
      if (dot === start) {
        this.armed = start;
        start.classList.add('armed');
        this.setPatching(true);
        // click-to-connect: a ghost cable follows the pointer, as while dragging, until the second click or Esc
        const ghost = this.ghostCable(start);
        ghost.move(ev);
        this.armGhost = ghost.stop;
      } else if (dot?.dataset.mod) this.connectJacks(start, dot);
    };
    this.drag = { path, cancel };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointermove', edge.move);
    window.addEventListener('pointercancel', cancel);
    move(e);
  }

  /**
   * A cable from a jack to the pointer, following it until `stop`. It is drawn in the layer over the whole window (not the
   * canvas's), so it shows over the sidebar on its way to a sidebar slider's thumb.
   */
  private ghostCable(start: HTMLElement): { path: SVGPathElement; move: (ev: PointerEvent) => void; stop: () => void } {
    const kind = start.dataset.dir;
    const path = document.createElementNS(SVGNS, 'path');
    path.setAttribute('class', 'cable pending');
    this.sideOverlay().append(path);
    let last: PointerEvent | null = null;
    const move = (ev: PointerEvent): void => {
      last = ev;
      const c = this.world.getBoundingClientRect();
      const p = { x: (ev.clientX - c.left) / this.zoom, y: (ev.clientY - c.top) / this.zoom };
      const s = this.center(start);
      const end = this.endOf(start);
      path.setAttribute('d', kind === 'out' ? this.curve(s, p, end) : this.curve(p, s, 'side', end));
      path.setAttribute('transform', `translate(${c.left} ${c.top}) scale(${this.zoom})`);
    };
    // the canvas scrolling or zooming moves the jack under a still pointer
    const again = (): void => { if (last) move(last); };
    window.addEventListener('pointermove', move);
    this.canvas.addEventListener('scroll', again);
    return {
      path, move,
      stop: () => {
        window.removeEventListener('pointermove', move);
        this.canvas.removeEventListener('scroll', again);
        path.remove();
      },
    };
  }
}

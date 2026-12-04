// SPDX-License-Identifier: GPL-3.0-only
// The palette (#1196): up to 8 sounds collected for a project, kept on the FM-1 (HOME + black key 1..8 switches to one,
// held 1 s saves the current sound there). An entry is a bank slot checked by the patch's name (MISSING when the slot no
// longer holds it), every device's preset as it was saved, and the selected pattern. The FM-1 holds the palette; the
// editor shows it as 8 chips (palette-view.ts), collects into it, reorders and removes, and opens an entry from this
// browser's copy of its patch: the editor's own version or a saved patch its slot holds byte for byte (SLOT_GET), the copy
// this browser kept of each sound it put into the palette (PALETTE_COPIES), else a saved patch of the slot's name and
// binary length (D-605); with none, from the FM-1 itself (firmware 1.26 or later: the slot's binary and the stored
// patterns it links, rebuilt by patch-reader.ts with the assemblies this browser knows, bank.ts readFm1Slot). Adding a
// sound first saves on the FM-1 what it needs to play it as the editor shows it: a sound
// it reaches from a slot it has with device presets (D-1240: the same patch, other card values, tempo or patterns)
// points at that slot with them, each preset it lacks sent (PRESET_PUT); any other sound is stored into a free slot, with
// the user presets its entry names. A saved palette (saved-palettes.ts) is sent whole by the same rules (send: its sounds
// carry their own presets, sent by their names; `from` says which one the FM-1's palette still is), and the FM-1's palette
// is captured as sounds (capture: each position's copy with its entry applied, the presets only the FM-1 has read back).
// The link: protocol.ts PALETTE / PALETTE_NOW / PALETTE_ENTRY (feature bit 31). With no FM-1 the chips show the last
// palette read, read-only (kept in this browser).
import { assemblyById } from './assembly';
import { binLength, deviceName, knownCopy, readFm1Bin, readFm1Slot, type Candidate, type KnownCopy } from './bank';
import { readLabel } from './patch-reader';
import { capturePreset, fm1Copy, fm1Refusal, forgetReplaced, keepUserPresets, markSent, presetsFor, presetsOf, rememberedPreset, rememberFm1Replaced, replaceUserPresets, sameName, userPresets, type Preset } from './device-presets';
import { identityOf, instrumentOf, isOlder, presetVersion, translatePreset, versionOf } from './instrument';
import { parseBinary } from './bin-parse';
import { convertible, olderInstruments, updateInstrumentsIn, updateLine } from './patch-update';
import { FM1_PRESETS } from './presets';
import { fm1Takes } from './preset-sync';
import type { Patch } from './patch';
import { deviceBudget, layout } from './patchbin';
import { devicePresetName, holdsPatch, NAME_BYTES, PAL_EMPTY, PAL_GO_CANCELLED, PAL_GO_WAITING, PAL_MISSING, PAL_REFUSED, PALETTE_SIZE, paletteHash, PRESET_FLAG_V2, PRESET_VALUES_MAX, PRESET_VALUES_V2_MAX, STATUS_PRESETS_FULL, type Ack, type DevicePresetEntry, type PaletteEntry, type PaletteNow, type PalettePos, type SlotInfo } from './protocol';
import { addsToDrawer, applyEntry, asSlot, binCards, binCore, binLineage, binStructure, bringToSlot, cardsKey, drawerDifference, entryOf, fm1Presets, narrowTo, NO_SAME_STRUCTURE, paletteDevices, patchStructure, presetFit, q16, sameBytes, samePatch, samePreset, slotPlays, takeTempoAndPatterns, truePresetNames, unheldChanges, unheldSettings, upgradeToSlot, withSlotEffects, type Brought, type PresetFit } from './preset-fit';
import { drawerScope } from './fx-preset';
import { withDcRows } from './fx-drawer';
import { withSlotScOut } from './factory-bank';
import { archivedBase, relocatedPatches } from './community-factory';
import { soundOf, type PaletteSound } from './saved-palettes';
import { stepRow, type ConsolidateStep, type UpdateRow } from './update-palette-view';
import { structureAndRows, structureOf } from './structure';
import { drawerRecordFor, olderDrawerRelease, olderDrawers, todayDrawer } from './older-drawer';
import { factoryOlderDrawers } from './fm1-older-presets';

/** the values a preset holds at most on this FM-1: a 1.34 one's v2 record takes PRESET_VALUES_V2_MAX (D-1683) */
const presetValuesMax = (d: { presetFits(n: number): boolean }): number => d.presetFits(PRESET_VALUES_V2_MAX) ? PRESET_VALUES_V2_MAX : PRESET_VALUES_MAX;

/** where this browser keeps the last palette read (the chips show it, greyed, with no FM-1) */
export const PALETTE_STORE = 'matryoshka.palette';
/** where it keeps its copies of the sounds it put into the palette (PaletteCopy), apart: a patch is tens of kB, and a
 *  store too full for them still keeps the palette */
export const PALETTE_COPIES = 'matryoshka.palette-copies';
/** where it keeps what Send to FM-1 left there: the saved palette's id and name, and each position's hash as it left
 *  them (0 empty) */
export const PALETTE_FROM = 'matryoshka.palette-from';
/** where it keeps the slots Consolidate widened (WidenRecord), so a FACTORY RESET that puts a narrow patch back is noticed
 *  when the FM-1 connects (owner 2026-11-28, #1406 E3) */
export const PALETTE_WIDENED = 'matryoshka.palette-widened';
/** the user presets the entry of `patch` names, as this browser keeps them, each under the name the entry gives it: the
 *  ones the FM-1 needs to be sent (a factory preset is on it already; a name this browser has no preset of has nothing
 *  to send, and the device plays the slot's own values on the FM-1). One made on another version of the device's
 *  instrument is the card's listed one (its original goes, translated, sendPresets). `extra`: a saved sound's own
 *  presets, looked up after this browser's (a sound from another browser sends its presets by their names) */
export function entryPresets(patch: Patch, extra: readonly Preset[] = []): { name: string; preset: Preset }[] {
  const devs = layout(patch).devs;
  return paletteDevices(patch).flatMap((d) => {
    const asm = devs[d.dev].asm, a = asm === undefined ? undefined : assemblyById(patch, asm);
    if (!a) return [];
    const known = rememberedPreset(patch, a);
    if (known?.factory) return [];
    if (known?.older && !known.older.original.factory) return [{ name: d.name, preset: known }];
    const own = known && userPresets().find((x) => x.structure === known.structure && sameName(x.name, known.name));
    if (own) return [{ name: d.name, preset: own }];
    const mine = [structureAndRows(patch, a).structure, drawerScope(patch, a)?.structure];
    const theirs = extra.find((x) => mine.includes(x.structure) && samePreset(x.name, d.name) && (!d.pstructure || parseInt(x.structure, 16) >>> 0 === d.pstructure));
    return theirs ? [{ name: d.name, preset: theirs }] : [];
  });
}

/** this browser's copy of a sound it put into the palette: the patch FM-1 slot `slot` holds under its name `name`, as
 *  Add to palette stored it there (or found it there byte for byte), or as a hold-save on the FM-1 stored the patch the
 *  editor played. It opens that sound whatever the editor shows by then (owner 2026-11-24: a switch to a sound of
 *  another instrument left the editor behind once its candidates were gone) */
export interface PaletteCopy { slot: number; name: string; patch: Patch }

/** the FM-1 slot a patch the palette opened came from (catch-up.ts writes it back, D-1238): its number and name, the
 *  bytes it held then (SLOT_GET), and the patch those bytes are when this browser had it byte for byte or read it back
 *  from them (the entry's presets not applied); null: the copy opened is one of the slot's name and length that the
 *  slot does not hold byte for byte, so its patch is read back from `bin` when needed */
export interface SlotOrigin { slot: number; name: string; bin: Uint8Array; patch: Patch | null }

/** a slot name `label` numbered k, as Add to palette names a slot whose name another patch has (the preset rule, "Bright
 *  2"), within the NAME_BYTES characters the FM-1 keeps: "MY PAD 2" */
const numberedName = (label: string, k: number): string => `${label.slice(0, NAME_BYTES - 1 - String(k).length)} ${k}`;

/** slot name `name` is `label` numbered */
export function isNumbered(name: string, label: string): boolean {
  const m = / ([1-9]\d*)$/.exec(name);
  return !!m && numberedName(label, Number(m[1])) === name;
}

/** "preset A" or "presets A, B" */
const presetWord = (names: string[]): string => `preset${names.length > 1 ? 's' : ''} ${names.join(', ')}`;

/** this browser's copy of a position's patch by the slot's name and binary length now: the copy it kept of the sound it
 *  put there (`kept`), else a saved patch (D-605), or null */
export function positionCopy(p: PalettePos, candidates: Candidate[], length: (p: Patch) => number = binLength, kept: readonly PaletteCopy[] = []): KnownCopy | null {
  if (p.state !== 1) return null;
  const mine = kept.find((x) => x.slot === p.slot && x.name === p.name && length(x.patch) === p.len);
  return mine ? { name: '', patch: mine.patch, factory: false } : knownCopy({ slot: p.slot, used: true, length: p.len, name: p.name }, candidates, length);
}

/** ORDER's `from` that moves position `from` onto `to`: onto an empty position it moves, onto a full one the two swap */
export function moveOrder(from: number, to: number): number[] {
  const order = Array.from({ length: PALETTE_SIZE }, (_, i) => i);
  [order[from], order[to]] = [order[to], order[from]];
  return order;
}

/** the PUTs Send bank needs (#1196): an entry whose patch moved to another slot points at the new one. `moves`: old slot
 *  → new slot of each patch that stayed in the bank (bank.ts slotMoves); an entry whose patch left is not touched (the
 *  FM-1 reports it MISSING by its name rule) */
export function repointed(now: PaletteNow, entries: readonly (PaletteEntry | null)[], moves: ReadonlyMap<number, number>): { pos: number; entry: PaletteEntry }[] {
  const out: { pos: number; entry: PaletteEntry }[] = [];
  now.positions.forEach((p, pos) => {
    const e = entries[pos];
    const to = p.state && e ? moves.get(e.slot) : undefined;
    if (e && to !== undefined && to !== e.slot) out.push({ pos, entry: { ...e, slot: to } });
  });
  return out;
}

/** what the last palette read leaves in this browser */
interface Kept { now: PaletteNow; entries: (PaletteEntry | null)[] }
function loadKept(storage: Pick<Storage, 'getItem'> | null): Kept | null {
  try {
    const k = JSON.parse(storage?.getItem(PALETTE_STORE) ?? 'null') as Kept | null;
    return k && Array.isArray(k.now?.positions) && k.now.positions.length === PALETTE_SIZE && Array.isArray(k.entries) ? k : null;
  } catch {
    return null;
  }
}

/** the copies this browser kept of the sounds it put into the palette, as stored (as the candidates are kept, D-972: a
 *  patch put through validatePatch can encode to other bytes than the slot holds) */
function loadCopies(storage: Pick<Storage, 'getItem'> | null): PaletteCopy[] {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(PALETTE_COPIES) ?? '[]');
    return Array.isArray(raw) ? raw.filter((x: Partial<PaletteCopy>) => typeof x?.slot === 'number' && typeof x.name === 'string' && Array.isArray(x.patch?.modules)) : [];
  } catch {
    return [];
  }
}

/** what Send to FM-1 left on the FM-1 (PALETTE_FROM): the saved palette, each position's hash then (0 empty), and the
 *  record's sequence number then (PALETTE_NOW seq) */
interface SentFrom { id: string; name: string; hashes: number[]; seq?: number }
function loadFrom(storage: Pick<Storage, 'getItem'> | null): SentFrom | null {
  try {
    const f = JSON.parse(storage?.getItem(PALETTE_FROM) ?? 'null') as Partial<SentFrom> | null;
    return f && typeof f.id === 'string' && typeof f.name === 'string' && Array.isArray(f.hashes) && f.hashes.length === PALETTE_SIZE ? (f as SentFrom) : null;
  } catch {
    return null;
  }
}

/** a slot Consolidate widened (#1406): its number and name, its binary before (narrow) and after (wide), base64, and the
 *  effects it added */
interface WidenRecord { slot: number; name: string; narrow: string; wide: string; adds: string[] }
const toB64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b));
const fromB64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function loadWidened(storage: Pick<Storage, 'getItem'> | null): WidenRecord[] {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(PALETTE_WIDENED) ?? '[]');
    return Array.isArray(raw) ? raw.filter((r: Partial<WidenRecord>) => typeof r?.slot === 'number' && typeof r.name === 'string' && typeof r.narrow === 'string' && typeof r.wide === 'string' && Array.isArray(r.adds)) : [];
  } catch {
    return [];
  }
}
/** "a Drive", "a Drive and a Chorus" */
const effectsSaid = (names: readonly string[]): string => {
  const xs = names.map((n) => `${/^[aeiou]/i.test(n) ? 'an' : 'a'} ${n}`);
  return xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
};

/** each position's hash in a palette read, 0 empty */
const hashesOf = (now: PaletteNow): number[] => now.positions.map((p) => (p.state ? p.hash : 0));
const sameHashes = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** a chip as palette-view.ts draws it */
export interface Chip {
  pos: number;
  state: 'empty' | 'ok' | 'missing';
  name: string;
  /** its devices' preset names */
  presets: string[];
  pattern: number;
  /** playing on the FM-1 / waiting for the bar line there */
  cur: boolean;
  next: boolean;
  /** this browser has a copy of its patch (false: a click cannot open it here, unless `fromFm1`) */
  copy: boolean;
  /** the FM-1 linked can send the slot back (firmware 1.26 or later): a position with no copy opens from the FM-1 */
  fromFm1?: boolean;
  /** the playing chip while the sound the editor plays is its sound with an engine's values changed (the live asterisk,
   *  owner 2026-12-02, N7) */
  star?: boolean;
}

/** what the palette needs from the editor */
export interface PalettePorts {
  device: {
    readonly connected: boolean;
    readonly hasPalette: boolean;
    readPalette(): Promise<PaletteNow>;
    readPaletteEntry(pos: number): Promise<PaletteEntry | null>;
    putPaletteEntry(pos: number, e: PaletteEntry | null): Promise<void>;
    /** the FM-1 keeps an entry's tempo (FEATURE26_PALETTE_TEMPO, Q11a); absent: it does not */
    readonly paletteTempo?: boolean;
    orderPalette(from: readonly (number | null)[]): Promise<void>;
    goPalette(pos: number | null): Promise<Ack>;
    readBank(): Promise<SlotInfo[]>;
    uploadSlot(slot: number, name: string, patch: Patch): Promise<unknown>;
    /** a slot's binary stored as it was read (Consolidate's Undo) */
    uploadSlotBin(slot: number, name: string, bin: Uint8Array): Promise<void>;
    eraseSlot(slot: number): Promise<void>;
    /** the binary a patch takes in a slot of this FM-1 (DeviceLink.encodeFor) */
    encodeFor(patch: Patch): Uint8Array;
    /** SLOT_GET: a slot's binary as stored (firmware that readsSlots), null when empty */
    readonly readsSlots: boolean;
    readSlotBin(slot: number): Promise<Uint8Array | null>;
    /** PAT_GET: a stored pattern's payload, null when the FM-1 has no such id */
    getPattern(id: number): Promise<Uint8Array | null>;
    /** the user preset store (INFO feature bit 7) */
    readonly hasPresets: boolean;
    presetFits(n: number, preset?: { structure: string; values: number[] }): boolean;
    listPresets(): Promise<DevicePresetEntry[]>;
    getPreset(structure: string, name: string): Promise<number[] | null>;
    /** `more`: an FX drawer preset's effects (a Preset's `fx`), what a 1.34 FM-1's v2 record names (device.ts PresetSend) */
    putPreset(structure: string, name: string, values: number[], more?: { fx?: readonly { structure: string }[] }): Promise<void>;
    deletePreset(structure: string, name: string): Promise<void>;
    /** a user preset of a factory preset's name wins over the factory one there (D-1235, INFO byte 25 bit 6) */
    readonly presetsOverFactory: boolean;
  };
  /** this browser's patches that can be an entry's copy (bank.ts bankCandidates) */
  candidates(): Candidate[];
  /** the editor's own versions of its patch: the patch on screen, the current patch and the candidates (a sound added
   *  from one has no other copy: its slot is matched byte for byte, ownCopy) */
  versions(): Patch[];
  /** Live sync is on and the FM-1 plays the editor's patch */
  live(): boolean;
  /** the patch the editor plays as it is now: the candidate on screen (A, the current patch, or another), which Live sends
   *  to the FM-1 */
  current(): Patch;
  /** open `patch` in the editor as the current patch, keeping its candidates (the patch it replaces joins them);
   *  `adopt`: the FM-1 plays it already (a switch under Live): no upload; `slot`: the FM-1 slot it came from, as it held
   *  it (none when the firmware cannot send a slot back or its read failed) */
  open(patch: Patch, o: { adopt: boolean; from: string; slot?: SlotOrigin }): void;
  /** under Live the FM-1 plays a palette position that holds the editor's patch as it is (it saved it there: HOME + a
   *  black key held): the editor keeps its patch, and Live edits go on to the FM-1's; `slot`: that position's slot, which
   *  holds it byte for byte */
  kept(slot?: SlotOrigin): void;
  /** turn Live sync off and say why */
  liveOff(why: string): void;
  say(text: string): void;
  /** Add to palette found no empty position: say `text` where the chips are, offering `replace` (the same sound into
   *  the position picked) (#1258) */
  full(text: string, replace: (pos: number) => void): void;
  /** an add replaced something (the sound at its position, a preset of a name it gave, D-1229): say `line` with Undo,
   *  which puts them back and says what it did */
  undoable?(line: string, undo: () => Promise<string>): void;
  /** a sound was stored into an FM-1 slot on its way into the palette: the Library's FM-1 column reads the bank again */
  banked?(): void;
  /** the editor's bank list (Send bank) has a patch of slot name `name`: Consolidate never frees its slot */
  inBank?(name: string): boolean;
  /** an add stored a patch because the slot of its patch holds that patch from older factory sounds: say `text`,
   *  offering the factory update (D-1503) */
  factoryOlder?(text: string): void;
  /** the chips changed: draw them again */
  changed(): void;
}

/** the reason the palette cannot be changed now, or null */
const SWITCH_WAITS = 'The FM-1 is waiting to switch at the bar line: try again after it switched';
/** what Add to palette says with no empty position */
export const PALETTE_FULL = 'Palette full: drag onto a chip to replace';

/** a change Consolidate offers (planConsolidate): the step its confirmation lists, and what doing it needs: the sound the
 *  entry plays afterwards (its slot's patch with the entry applied; with Fold anyway, with the base's settings), the
 *  presets only the FM-1 had (and those earlier steps make), the entry as it was, the extra slot's binary as read (Undo
 *  stores it again), and with widening the base slot's binary widened and as read */
export interface ConsolidateItem { step: ConsolidateStep; sound: Patch; extra: Preset[]; was: PaletteEntry; bin: Uint8Array; widen?: { bin: Uint8Array; was: Uint8Array; adds: string[] } }

/** what Update palette does to one entry (planUpdate, owner 2026-12-02, Q15): the row its confirmation lists, the words
 *  its summary says, and either a fold (Consolidate's step: onto a slot as presets) or what an update writes: its own
 *  slot rewritten with today's instruments (the binary read, kept for Undo), the presets translated for today's
 *  versions sent (and kept in this browser), and the entry afterwards */
export interface UpdateItem {
  pos: number;
  name: string;
  row: UpdateRow;
  says: string;
  fold?: ConsolidateItem;
  rewrite?: { slot: number; label: string; patch: Patch; was: Uint8Array };
  presets: Preset[];
  entry?: PaletteEntry;
}

/** the slot names of the factory patches (a slot of one holding an older version is the factory update's, D-1503) */
const FACTORY_SLOTS = new Set(Object.keys(FM1_PRESETS).map((n) => deviceName(n)));
/** a structure fingerprint as the protocol's number */
const hex = (n: number): string => (n >>> 0).toString(16).padStart(8, '0');
/** a planConsolidate `skipped` line ("3 · NAME (why)") as Update palette's summary says it */
const keptLine = (s: string): string => s.replace(/ \((.*)\)$/, ' kept as a patch because $1');
/** the same values as the FM-1 keeps them (Q16) */
const sameQ16 = (a: readonly number[] | null, b: readonly number[]): boolean => !!a && a.length === b.length && a.every((v, i) => q16(v) === q16(b[i]));

/** a record keyed to an older form of a slot's FX drawer that an entry's device names (older-drawer.ts, 1.34.1): the
 *  record as the FM-1 holds it, its translation for the drawer the slot holds (under the record's own name), the values of
 *  the current record of that name there (null none), the release the older drawer is from, and the namespace the entry
 *  then names (a 1.34 FM-1 keeps it as a v2 record under the instrument's structure, D-1683) */
export interface DrawerMove { dev: number; from: Preset; put: Preset; there: number[] | null; release: string; pstructure: number }

/** a sound reached from a slot with device presets (presetFit) as presetPlace finds it: the slot, its name, the patch it
 *  holds as compared, the presets known, the effects of its FX drawers the sound lacks, switched off, what a later factory
 *  revision gives it (`takes`), the devices the slot adds around its engine as the sound plays them and what the slot
 *  plays otherwise (`around`, `differs`: aroundEngines), and `note`: what the line says first (Community's original) */
type Placed = PresetFit & { slot: number; label: string; held: Patch; known: Preset[]; off?: string[]; takes?: string[]; around?: string[]; differs?: string[]; note?: string };

export class Palette {
  /** the palette as last read (from the FM-1, or kept in this browser); null never read */
  now: PaletteNow | null;
  /** each position's entry with its presets, as far as read */
  entries: (PaletteEntry | null)[];
  /** entries by their hash: a position whose hash is known needs no ENTRY_GET */
  private byHash = new Map<number, PaletteEntry>();
  /** the last palette taken whole (its entries read): a switch is a change of `cur` from it, so a newer report that
   *  overtakes the switch's own while that one reads an entry still follows it */
  private taken: PaletteNow | null = null;
  /** the position of a switch whose follow a newer report of the same position overtook (rig 2026-12-04: a second
   *  PALETTE_NOW while the editor read the slot): that report follows it, though its `cur` is no change; null none */
  private unfollowed: number | null = null;
  /** each position's copy in this browser (worked out when the palette changes: a binary length costs an encode) */
  private hasCopy: boolean[] = [];
  /** the copies this browser kept of the sounds it put into the palette, one per slot */
  private copies: PaletteCopy[];
  /** an FM-1 linked that keeps a palette: the chips are live (otherwise read-only, the last read) */
  linked = false;
  /** the editor's patch when the FM-1 last said it plays a slot (slotNow), until a switch is followed */
  private atSlot: Patch | null = null;
  /** what Send to FM-1 left (PALETTE_FROM), until a palette read whose hashes differ */
  private sentFrom: SentFrom | null;
  /** each slot's binary, structure (binStructure), devices (binCore), its devices' structures (the instrument versions)
   *  and patch (readFm1Bin, once asked: slotPatch) as last read, with the name and binary length it had then
   *  (slotStructure); dropped when an FM-1 connects */
  private structures = new Map<number, { name: string; length: number; bin: Uint8Array; key: string | null; core: string | null; versions: string[]; read?: Patch | null }>();

  constructor(private ports: PalettePorts, private storage: Pick<Storage, 'getItem' | 'setItem'> | null = globalThis.localStorage ?? null) {
    const kept = loadKept(storage);
    this.now = kept?.now ?? null;
    this.entries = kept?.entries ?? Array<PaletteEntry | null>(PALETTE_SIZE).fill(null);
    this.entries.forEach((e) => { if (e) this.byHash.set(paletteHash(e), e); });
    this.copies = loadCopies(storage);
    this.sentFrom = loadFrom(storage);
    this.findCopies();
  }

  /** the saved palette Send to FM-1 put there, while the FM-1's palette still is what it left; null otherwise */
  get from(): { id: string; name: string } | null {
    const f = this.sentFrom;
    return f && this.now && sameHashes(hashesOf(this.now), f.hashes) ? { id: f.id, name: f.name } : null;
  }

  private storeFrom(f: SentFrom | null): void {
    this.sentFrom = f;
    try {
      this.storage?.setItem(PALETTE_FROM, JSON.stringify(f));
    } catch {
      /* storage blocked: `from` lasts until the page closes */
    }
  }

  /** an FM-1 connected (or went away): read its palette when it keeps one */
  async connected(): Promise<void> {
    const d = this.ports.device;
    this.linked = d.connected && d.hasPalette;
    this.structures.clear();
    this.ports.changed();
    if (!this.linked) return;
    try {
      await this.take(await d.readPalette(), false);
    } catch (e) {
      this.ports.say(`Reading the FM-1's palette failed: ${(e as Error).message}`);
    }
  }

  /** an INFO the editor did not ask for, as the FM-1 answers another program's HELLO (a second editor window, a tool on
   *  the computer): after any HELLO it sends PALETTE_NOW unasked only once asked again (proto.c m1_pal_asked), so the
   *  chips would stop following it (its writes, switches and hold-saves). The palette is read again, which asks */
  async infoHeard(): Promise<void> {
    if (this.linked) await this.connected();
  }

  /** a PALETTE_NOW the FM-1 sent unasked (a switch, a hold-save, a write, a slot gone MISSING) */
  received(now: PaletteNow): void {
    if (this.linked) void this.take(now, true);
  }

  /** the FM-1 says it plays a slot (SLOT_NOW), before the editor takes it in (the editor drops its pattern origins then):
   *  the editor's patch as it is now, which a hold-save stored as it was (follow), is kept for the PALETTE_NOW after it */
  slotNow(): void {
    this.atSlot = this.linked ? structuredClone(this.ports.current()) : null;
  }

  /** take a palette read: fetch the entries whose hash is new, keep it, and under Live follow a switch. A palette other
   *  than Send to FM-1 left drops `from` */
  private async take(now: PaletteNow, follow: boolean): Promise<void> {
    this.now = now;
    // (only a newer record than Send left drops it: a report of a write during the Send can arrive after it; the getter
    // compares the hashes in any case)
    const f = this.sentFrom, newer = !f || f.seq === undefined || (((now.seq - f.seq) & 0xffff) > 0 && ((now.seq - f.seq) & 0xffff) < 0x8000);
    if (f && newer && !sameHashes(hashesOf(now), f.hashes)) this.storeFrom(null);
    this.entries = now.positions.map((p) => (p.state ? this.byHash.get(p.hash) ?? null : null));
    this.findCopies();
    this.ports.changed();
    for (let pos = 0; pos < PALETTE_SIZE; pos++) {
      const p = now.positions[pos];
      if (!p.state || this.entries[pos]) continue;
      const e = await this.ports.device.readPaletteEntry(pos).catch(() => null);
      if (this.now !== now) return;   // (a newer palette came meanwhile: it fetches its own)
      if (e) this.byHash.set(p.hash, e);
      this.entries[pos] = e;
    }
    this.keep();
    this.ports.changed();
    const was = this.taken, at = this.atSlot;
    this.taken = now;
    this.atSlot = null;   // (one read after the SLOT_NOW: an FM-1 SAVE outside the palette leaves none behind)
    if (follow && was && now.cur !== null && (now.cur !== was.cur || now.cur === this.unfollowed) && this.ports.live()) await this.follow(now, now.cur, at ?? this.ports.current());
  }

  private keep(): void {
    try {
      this.storage?.setItem(PALETTE_STORE, JSON.stringify({ now: this.now, entries: this.entries }));
    } catch {
      /* storage blocked: the chips show the palette while connected only */
    }
  }

  /** keep this browser's copy of the sound slot `slot` holds under `name` (it put it there, or a hold-save stored the
   *  editor's patch there): it replaces the slot's earlier one, and copies of slots no position points at go */
  private keepCopy(slot: number, name: string, patch: Patch): void {
    const used = new Set((this.now?.positions ?? []).filter((p) => p.state).map((p) => p.slot));
    this.copies = [{ slot, name, patch: structuredClone(patch) }, ...this.copies.filter((x) => x.slot !== slot && used.has(x.slot))];
    this.storeCopies();
    this.findCopies();
    this.ports.changed();
  }

  private storeCopies(): void {
    try {
      this.storage?.setItem(PALETTE_COPIES, JSON.stringify(this.copies));
    } catch {
      /* storage full or blocked: the copies open the sounds until the page closes */
    }
  }

  /** work out which positions this browser has a copy of (after the palette, the browser's patches or the candidates
   *  changed): the editor's own versions count, and the copies it kept */
  findCopies(): void {
    const known = [...this.ports.versions().map((v) => ({ name: v.name, patch: () => v })), ...this.ports.candidates()];
    this.hasCopy = (this.now?.positions ?? []).map((p) => !!positionCopy(p, known, undefined, this.copies));
  }

  /** the chips to draw */
  chips(): Chip[] {
    return Array.from({ length: PALETTE_SIZE }, (_, pos) => {
      const p = this.now?.positions[pos];
      const e = this.entries[pos];
      return {
        pos,
        state: !p || !p.state ? 'empty' : p.state === 2 ? 'missing' : 'ok',
        name: p?.state ? p.name : '',
        presets: e?.devices.map((d) => d.name) ?? [],
        pattern: p?.pattern ?? 0,
        cur: this.linked && this.now?.cur === pos,
        next: this.linked && this.now?.next === pos,
        copy: !!this.hasCopy[pos],
        fromFm1: this.linked && this.ports.device.readsSlots,
      };
    });
  }

  /** why the palette cannot be changed now, or null (no FM-1, firmware without it, a switch waiting) */
  private blocked(): string | null {
    if (!this.ports.device.connected) return 'Connect the FM-1 to collect sounds into its palette';
    if (!this.linked) return 'The palette needs FM-1 firmware 1.26: update the FM-1';
    if (this.now?.next !== null && this.now?.next !== undefined) return SWITCH_WAITS;
    return null;
  }

  /** the first empty position, or null */
  firstEmpty(): number | null {
    const i = this.now?.positions.findIndex((p) => !p.state) ?? 0;
    return i < 0 ? null : i;
  }

  /**
   * Put a sound into the palette: at `pos` (a drop on a chip: it replaces what is there), or the first empty position
   * (Add to palette), saving first on the FM-1 what it needs to play the sound as the editor shows it (owner
   * 2026-11-23). A sound the FM-1 can reach from a slot it has with device presets is pointed at that slot (owner
   * 2026-11-24: "it should first determine if it's a preset of the instrument the fm1 has already. if so, send the
   * preset to the fm1 and add it to the palette"; presetPlace): each preset it names that the FM-1 lacks is sent, one it
   * makes is kept in this browser too, and no slot is written; the entry plays that slot's tempo and patterns, and says
   * so when they differ from the sound's. Otherwise the patch is stored into the first free slot, named after it, or
   * numbered ("MY PAD 2") when another patch has that name, and the line says why it took a patch; each user preset its
   * entry names goes to the FM-1's preset store when it has none of that name and structure or one with other values (a
   * factory preset is there already). A preset the FM-1 cannot take (its store full, firmware without presets or too old
   * for that preset) is left out of that entry: the slot's patch carries its values. `slot`: an FM-1 slot dragged from
   * the FM-1 column, pointed at as it is; `patch` null: one this browser has no copy of (its entry keeps no presets,
   * pattern 1). A failure takes back what was stored for it and says so. False when nothing was added. `presets`: a
   * saved sound's own presets, looked up after this browser's; one the entry uses joins this browser's presets. What it
   * replaced (the sound at `pos`, a preset of the browser's or the FM-1's of a name it gives, D-1229) comes back with the
   * Undo it offers (ports.undoable).
   */
  async add(name: string, patch: Patch | null, o: { pos?: number; slot?: { slot: number; name: string }; presets?: Preset[] } = {}): Promise<boolean> {
    const why = this.blocked();
    if (why) return this.ports.say(why), false;
    const pos = o.pos ?? this.firstEmpty();
    if (pos === null) return this.ports.full(PALETTE_FULL, (at) => void this.add(name, patch, { ...o, pos: at })), false;
    if (!patch && !o.slot) return false;
    const d = this.ports.device;
    const prev = this.now?.positions[pos]?.state ? this.entries[pos] ?? (await d.readPaletteEntry(pos).catch(() => null)) : null;
    const prevName = this.now?.positions[pos]?.name || 'its sound';
    const back: (() => Promise<unknown>)[] = [];
    const r = await this.place(name, patch, { ...o, pos, back });
    this.ports.say(r.line);
    if (r.ok && r.older) this.ports.factoryOlder?.(`${r.older[0].toUpperCase()}${r.older.slice(1)} holds this patch from older factory sounds: update them, then Update palette makes "${name}" a preset on it`);
    if (r.ok && prev) back.unshift(() => d.putPaletteEntry(pos, prev));
    if (r.ok && back.length) {
      const was = prev ? `palette ${pos + 1} holds ${prevName} again` : '';
      this.ports.undoable?.(r.line, async () => {
        for (const b of [...back].reverse()) await b();
        this.ports.changed();
        return [was, back.length > (prev ? 1 : 0) ? 'the presets it replaced are back' : ''].filter(Boolean).join('; ');
      });
    }
    return r.ok;
  }

  /** add's work at position `pos` (not blocked, a patch or a slot given): the line it says, whether it was added, whether
   *  it stored a patch, and how many presets it sent or updated on the FM-1. Progress goes to ports.say */
  private async place(name: string, patch: Patch | null, o: { pos: number; slot?: { slot: number; name: string }; presets?: Preset[]; back?: (() => Promise<unknown>)[] }): Promise<{ ok: boolean; line: string; stored: boolean; sent: number; older?: string }> {
    const pos = o.pos, d = this.ports.device, back = o.back ?? [];
    /** what was written to the FM-1 for this sound (and to this browser's presets), to take back on a failure */
    const undo: (() => Promise<unknown>)[] = [];
    let erased = false;
    try {
      /** why the sound takes a patch of its own */
      let patchWhy = '', older = '';
      const bank = o.slot ? null : await d.readBank();
      if (patch && bank) {
        const fit = await this.presetPlace(patch, name, bank, o.presets);
        const done = 'why' in fit ? fit.why : await this.addOnSlot(pos, name, fit, undo, back);
        if (typeof done !== 'string') return { ok: true, stored: false, ...done };
        patchWhy = done;
        older = 'why' in fit ? fit.older ?? '' : '';
      }
      const where = o.slot ? { slot: o.slot.slot, label: o.slot.name, store: false } : this.placeFor(deviceName(name.trim() || 'PATCH'), bank!);
      if (!where) return { ok: false, line: `The FM-1's bank is full: "${name}" was not added to the palette`, stored: false, sent: 0 };
      // (the entry names a device's preset only while the device plays it, D-1226: a stale "Init" after knob edits is
      // left out, and so is its preset)
      const told = patch && truePresetNames(patch, o.presets);
      const want = told ? entryPresets(told, o.presets) : [];
      const presets = await this.sendPresets(want, undo, back);
      const lost = new Set(presets.lost.map((x) => x.name));
      // (a saved sound's own preset the entry names joins this browser's presets, as a made one does)
      const join = [...new Set(want.filter((w) => o.presets?.includes(w.preset) && !lost.has(w.name)).map((w) => w.preset))];
      if (join.length) {
        const since = Date.now(), was = keepUserPresets(join);
        const restore = async (): Promise<void> => { replaceUserPresets(join, was); forgetReplaced(join, since); };
        undo.push(restore);
        if (was.length) back.push(restore);
      }
      if (where.store) {
        this.ports.say(`Storing "${name}" into FM-1 slot ${where.slot + 1}…`);
        await d.uploadSlot(where.slot, where.label, patch!);
        undo.push(() => d.eraseSlot(where.slot).then(() => { erased = true; }));
        this.ports.banked?.();
      }
      const entry: PaletteEntry = told ? this.held(entryOf(told, where.slot, where.label)) : { slot: where.slot, pattern: 0, name: where.label, devices: [] };
      entry.devices = entry.devices.filter((x) => !lost.has(x.name));
      const uses = entry.devices.map((x) => x.name);
      this.byHash.set(paletteHash(entry), entry);
      await d.putPaletteEntry(pos, entry);
      // (the sound as this browser put it there: a switch to it opens it whatever the editor shows by then; a slot dragged
      // from the FM-1 column holds what it holds, its copy found by name and length)
      if (patch && !o.slot) this.keepCopy(where.slot, where.label, patch);
      const notes = [
        ...(uses.length ? [`uses ${presetWord(uses)}`] : []),
        ...(where.store && patchWhy ? [`stored as a new patch in slot ${where.slot + 1}, as ${patchWhy}`] : []),
        ...(presets.sent.length ? [`${presetWord(presets.sent)} sent to the FM-1`] : []),
        ...(presets.updated.length ? [`${presetWord(presets.updated)} updated on the FM-1`] : []),
        ...(where.store && where.clash !== undefined ? [`slot ${where.clash + 1} holds another "${deviceName(name.trim() || 'PATCH')}", so it is stored as "${where.label}"`] : []),
      ];
      const fallback = presets.lost.length
        ? `. The FM-1 could not take ${presets.lost.map((x) => `preset ${x.name} (${x.why})`).join(', ')}: palette ${pos + 1} plays the values stored with the patch in slot ${where.slot + 1}`
        : '';
      // (the slot holds the patch from older factory sounds: after the update it holds the sound's patch, and Consolidate
      // folds the stored copy into a preset on it)
      const update = older && where.store ? '. Update the FM-1\'s factory sounds, then Update palette makes it a preset on that slot' : '';
      const line = `"${name}" is palette ${pos + 1}${notes.length ? ` (${notes.join('; ')})` : ''}${fallback}${update}`;
      return { ok: true, line, stored: where.store, sent: presets.sent.length + presets.updated.length, ...(update ? { older } : {}) };
    } catch (e) {
      const failed = `Adding "${name}" to the palette failed: ${(e as Error).message}`;
      let line = failed;
      if (undo.length) {
        try {
          for (const back of undo.reverse()) await back();
          line = `${failed}. Nothing was added: what it stored on the FM-1 for it is taken back`;
        } catch (e2) {
          line = `${failed}. Taking back what it stored on the FM-1 failed too (${(e2 as Error).message}): check Library > Presets and the FM-1 column`;
        }
      }
      if (erased) this.ports.banked?.();
      return { ok: false, line, stored: false, sent: 0 };
    }
  }

  /**
   * The FM-1 slot from which device presets reach `sound` (presetFit), or why none does. The slot is recognised by the
   * structure it holds, not by its name (owner 2026-11-27, D-1227: "recognize the actual patch it belongs to rather than
   * the patch it's saved with"): every used slot is a candidate, a slot named as the sound's patch first (its name, or
   * that name numbered), then one named as the name it is added under, then the others, lowest first. A slot must hold,
   * byte for byte (SLOT_GET: firmware that cannot send a slot back has none), a patch of the sound's structure: one this
   * browser knows (the sound itself, the editor's candidates, the copies it kept, a saved or factory patch of a slot's
   * name), else what the slot holds read back and taken as the sound with that slot's card values, preset names, tempo
   * and patterns (asSlot: a slot stored by an earlier add, an FM-1 hold-save of its own edits, another browser). A slot
   * whose FX drawers hold every effect the sound's do and more is that patch too: the sound is taken with those effects
   * switched off (withSlotEffects, which plays the same), and `off` names them. A slot is read only when a known patch has
   * its binary length or its structure may be the sound's: each slot's structure is kept by its name and length
   * (slotStructure), so a later add reads only the slots that may match. A slot holding a later factory revision of one
   * of the sound's engines is its slot too (D-1227): the sound is brought up to it (upgradeToSlot), and `takes` names what
   * it takes. A slot holding the sound's instruments with the devices a factory patch added around them since (an FX
   * drawer, a Harmonizer, a track: aroundEngines, #1563) is its slot too: the sound goes on it as a preset, `around` and
   * `differs` saying what it plays there (Community's archived originals of today's engines, "Monolith D v1.13", whose
   * line says so in `note`). Nothing is written. `extra`: a saved sound's own presets (presetFit); `from`: the binary the
   * sound was read back from (Consolidate), whose engines' structures count. Why none does names the slot of the sound's
   * patch's name when there is one: `older` (that slot) when it holds that patch from older factory sounds (binLineage the
   * other way round: what the factory added since, DUCK or a revised engine, is in the sound, and no preset takes it out),
   * else that it holds another patch of that name (Community's preserved former factory instruments have the factory
   * names; one opened by its Community title, "Monolith D v1.13", goes by the factory name it was, #1532)
   */
  private async presetPlace(sound: Patch, name: string, bank: SlotInfo[], extra: readonly Preset[] = [], from?: Uint8Array): Promise<Placed | { why: string; older?: string }> {
    const d = this.ports.device;
    if (!d.readsSlots) return { why: 'this FM-1 cannot send its slots back to compare' };
    const encode = (p: Patch): Uint8Array => d.encodeFor(p);
    const used = bank.filter(holdsPatch);
    const named = (s: SlotInfo, x: string): boolean => deviceName(s.name) === x || isNumbered(deviceName(s.name), x);
    const base = archivedBase(sound.name.trim());
    const own = [deviceName(base || 'PATCH'), deviceName(name.trim() || 'PATCH')];
    const shape = patchStructure(sound);
    let mineBin: Uint8Array | null = null;
    try {
      mineBin = encode(sound);
    } catch {
      /* over the FM-1's budget: no slot holds it, and none is read back */
    }
    const want = mineBin && binStructure(mineBin), core = mineBin && binCore(mineBin), lineBin = from ?? mineBin;
    const cards = cardsKey(sound), binned = mineBin && binCards(mineBin);
    const known = [
      sound,
      ...this.ports.versions(),
      ...this.copies.map((x) => x.patch),
      ...this.ports.candidates().filter((c) => used.some((s) => named(s, deviceName(c.name)))).map((c) => c.patch()),
    ];
    /** the binaries of the patches this browser knows with the sound's structure, or with its effects and more (the
     *  sound taken with the others off), or a later factory revision of one of its engines (the sound brought up to it),
     *  or its instruments with devices the factory added around them (aroundEngines) */
    const pairs: { held: Patch; bin: Uint8Array; sound: Patch; off?: string[]; takes?: string[]; around?: string[]; differs?: string[] }[] = [];
    const seen = new Set<string>();
    for (const held of known) {
      let bin: Uint8Array;
      try {
        bin = encode(held);
      } catch {
        continue;   // (over the FM-1's budget: not a patch it holds)
      }
      const key = bin.join();
      if (seen.has(key)) continue;
      if (patchStructure(held) === shape) pairs.push({ held, bin, sound });
      else {
        const related = (core && binCore(bin) === core) || (lineBin && binLineage(lineBin, bin)) || (cards && cardsKey(held) === cards);
        const r = related ? bringToSlot(sound, held, encode, { sound: from }) : null;
        if (!r) continue;
        pairs.push({ ...r, held, bin, sound: r.patch });
      }
      seen.add(key);
    }
    const rank = (s: SlotInfo): number => (named(s, own[0]) ? 0 : named(s, own[1]) ? 1 : 2);
    const order = [...used].sort((a, b) => rank(a) - rank(b) || a.slot - b.slot);
    const bins = new Map<number, Uint8Array | null>();
    const onFm1 = new Map<Patch, Preset[]>();
    /** a slot read back that may hold a later factory revision of the sound's engines, or its instruments with devices
     *  the factory added around them: one named as its patch, or the one slot asked about (Consolidate's base); read only
     *  then */
    const lineage = async (s: SlotInfo): Promise<boolean> => {
      if (!lineBin || (rank(s) > 1 && bank.length > 1)) return false;
      const there = await this.readSlot(s, bins);
      return !!there && (binLineage(lineBin, there) || (!!binned && binCards(there) === binned));
    };
    let why = '', older = '';
    for (const s of order) {
      const mine = pairs.filter((p) => p.bin.length === s.length);
      if (!mine.length && (!want || ((await this.slotStructure(s, bins)) !== want && (await this.slotStructure(s, bins, true)) !== core && !(await lineage(s))))) continue;
      const there = await this.readSlot(s, bins);
      if (!there) continue;
      const pair = mine.find((p) => sameBytes(there, p.bin));
      let held = pair?.held, taken = pair?.sound ?? sound, off = pair?.off, takes = pair?.takes, around = pair?.around, differs = pair?.differs;
      if (!held) {
        // (what the slot holds, read back: no patch this browser knows matches it)
        const same = binStructure(there) === want;
        const later = !same && !!lineBin && binLineage(lineBin, there);
        if (!want || !mineBin || (!same && !later && binCore(there) !== core && binCards(there) !== binned)) continue;
        const read = await readFm1Bin(d, there, s.name);
        if (!read) continue;
        if (!same) {
          // (the slot's effects it lacks switched off, or a later factory revision of its patch, or both, or devices added
          // around its instruments: brought up as the sound read back, as the slot was, D-1227)
          let r: Brought | null = withSlotEffects(sound, read.patch, encode);
          if (!r) {
            const back = from ? sound : (await readFm1Bin(d, mineBin, name))?.patch;
            r = back ? bringToSlot(back, read.patch, encode, { sound: lineBin ?? undefined, slot: there }) : null;
          }
          if (!r) {
            if (!why && binLineage(there, mineBin)) [older, why] = [`slot ${s.slot + 1} · ${s.name}`, `slot ${s.slot + 1} · ${s.name} holds this patch from older factory sounds`];
            else if (!later) why ||= drawerDifference(mineBin, there, `slot ${s.slot + 1} · ${s.name}`);
            continue;
          }
          [taken, off, takes, around, differs] = [r.patch, r.off, r.takes, r.around, r.differs];
        }
        const as = asSlot(taken, read.patch);
        if (!as) continue;
        let bin: Uint8Array;
        try {
          bin = encode(as);
        } catch {
          continue;
        }
        if (!sameBytes(bin, there)) {
          // (what differs, both read as the reader numbers modules: the binary's order, the same in both)
          const ours = !why && (await readFm1Bin(d, bin, s.name));
          why ||= `slot ${s.slot + 1} · ${s.name} differs from it in ${ours ? unheldSettings(ours.patch, read.patch) : 'settings no device preset holds'}`;
          continue;
        }
        held = as;
      }
      const theirs = onFm1.get(taken) ?? (await fm1Presets(taken, d));
      onFm1.set(taken, theirs);
      const fit = presetFit(taken, held, name, encode, theirs, extra, { overFactory: d.presetsOverFactory, maxValues: presetValuesMax(d) });
      if (!('why' in fit)) {
        // (Community's archived original of today's engine, #1532: said first)
        const community = relocatedPatches[base], title = sound.name.trim();
        const note = around && community && patchStructure(community()) === shape
          ? `this ${title} is Community's: the factory ${base}'s engine, in its patch from before the FX drawer, so it goes on slot ${s.slot + 1}${fit.picks.length ? ' as a preset' : ', whose presets hold it'}`
          : '';
        return { ...fit, slot: s.slot, label: s.name, held, known: [...theirs, ...extra], ...(off?.length ? { off } : {}), ...(takes ? { takes } : {}), ...(around ? { around } : {}), ...(differs?.length ? { differs } : {}), ...(note ? { note } : {}) };
      }
      why ||= fit.why;
    }
    if (!why) {
      // (no slot of its structure: a slot of its patch's name holds another patch, such as the factory one for Community's)
      const mate = used.find((s) => named(s, own[0]));
      const community = relocatedPatches[base];
      if (mate && community && patchStructure(community()) === shape) {
        // (the same engines as the factory patch, in the patch from before its FX drawer, or an earlier engine)
        const factory = FM1_PRESETS[base]?.(), title = sound.name.trim();
        const theirs = new Set((factory?.assemblies ?? []).map((a) => structureOf(factory!, a)));
        const same = !!factory && (sound.assemblies ?? []).filter((a) => !a.drawer).every((a) => theirs.has(structureOf(sound, a)));
        why = same
          ? `this ${title} is Community's: the factory ${base}'s engine, in its patch from before the FX drawer, and no preset turns that patch into the one in slot ${mate.slot + 1}: save its engine as a preset, then open the factory ${base} from Library › Patches and load it there to add it as a preset`
          : `this ${title} is Community's, an earlier instrument than the factory ${base} in slot ${mate.slot + 1}, and no preset turns one into the other: open the factory ${base} from Library › Patches to add it as a preset`;
      } else if (mate) why = `slot ${mate.slot + 1} · ${mate.name} holds another patch of that name, with other modules or cables`;
    }
    return { why: why || NO_SAME_STRUCTURE, ...(older ? { older } : {}) };
  }

  /** slot `s`'s binary as the FM-1 holds it now (SLOT_GET), read once per add (`bins`); null when empty or unread. Each
   *  read keeps the slot's structure (slotStructure) */
  private async readSlot(s: SlotInfo, bins: Map<number, Uint8Array | null>): Promise<Uint8Array | null> {
    if (!bins.has(s.slot)) {
      const bin = await this.ports.device.readSlotBin(s.slot).catch(() => null);
      bins.set(s.slot, bin);
      if (bin) this.structures.set(s.slot, { name: s.name, length: s.length, bin, key: binStructure(bin), core: binCore(bin), versions: (parseBinary(bin)?.extras ?? []).flatMap((e) => (e.structure ? [hex(e.structure)] : [])) });
    }
    return bins.get(s.slot) ?? null;
  }

  /** slot `s`'s structure (binStructure; `core`: binCore): kept from its last read while the slot keeps its name and
   *  binary length (the FM-1 keeps no revision of a slot, D-1227), else read now (`bins`, readSlot). A slot that may match
   *  is read again before it is used, so a kept structure only spares the reads of slots that cannot */
  private async slotStructure(s: SlotInfo, bins: Map<number, Uint8Array | null>, core = false): Promise<string | null> {
    const kept = this.structures.get(s.slot);
    if (kept && kept.name === s.name && kept.length === s.length) return core ? kept.core : kept.key;
    const bin = await this.readSlot(s, bins);
    return bin ? (core ? binCore : binStructure)(bin) : null;
  }

  /** slot `s`'s patch as read back (readFm1Bin): kept with its structure while the slot keeps its name and binary length
   *  (slotStructure), else read now (`bins`, readSlot); null when it cannot be read */
  private async slotPatch(s: SlotInfo, bins: Map<number, Uint8Array | null>): Promise<Patch | null> {
    const kept = this.structures.get(s.slot), same = kept && kept.name === s.name && kept.length === s.length ? kept : null;
    if (same?.read !== undefined) return same.read;
    const bin = same ? same.bin : await this.readSlot(s, bins);
    const read = bin ? ((await readFm1Bin(this.ports.device, bin, s.name))?.patch ?? null) : null;
    const now = this.structures.get(s.slot);
    if (now && now.bin === bin) now.read = read;
    return read;
  }

  /** how many entries play a slot holding an instrument made on an older version of it, or name a preset the FM-1 keeps
   *  for an older form of the slot's FX drawer (olderDrawerRecord: it plays the bare patch then; 1.34.1) (Update palette's
   *  count, owner 2026-12-02, Q15): each slot's devices and patch as last read while its name and length stay
   *  (slotStructure, slotPatch), else read now: counted again as the palette changes, it reads only the slots that
   *  changed. Null without an FM-1 that keeps a palette and sends its slots back */
  async olderEntries(): Promise<number | null> {
    const d = this.ports.device;
    if (!this.linked || !d.readsSlots || !this.now) return null;
    const bins = new Map<number, Uint8Array | null>();
    const list: { on?: DevicePresetEntry[] } = {};
    let n = 0;
    for (const [pos, p] of this.now.positions.entries()) {
      if (p.state !== 1) continue;
      const s: SlotInfo = { slot: p.slot, used: true, length: p.len, name: p.name };
      const kept = this.structures.get(p.slot);
      if (!kept || kept.name !== s.name || kept.length !== s.length) await this.readSlot(s, bins);
      if (this.structures.get(p.slot)?.versions.some((v) => isOlder(identityOf(v), v)) || (await this.namesOlderDrawer(pos, s, bins, list))) n++;
    }
    return n;
  }

  /** entry `pos` on slot `s` names a record of an older form of the slot's FX drawer (olderDrawerRecord) */
  private async namesOlderDrawer(pos: number, s: SlotInfo, bins: Map<number, Uint8Array | null>, list: { on?: DevicePresetEntry[] }): Promise<boolean> {
    const e = this.entries[pos];
    if (!e?.devices.some((x) => x.name) || !this.ports.device.hasPresets) return false;
    const slot = await this.slotPatch(s, bins);
    if (!slot) return false;
    for (const x of e.devices) if (await this.olderDrawerRecord(slot, x, list)) return true;
    return false;
  }

  /**
   * The record device `x` of an entry names on slot patch `slot` when it is keyed to an older form of the slot's FX drawer
   * (older-drawer.ts: 1.34.0 refuses it there and the entry plays the bare patch), as a DrawerMove; null otherwise. The
   * FM-1 looks the name up under the entry's namespace (pstructure), else under the instrument's structure and then its
   * drawer's: a namespace that is an older form of the drawer, or with none a name only an older form holds, is one.
   * `list.on` keeps the FM-1's preset list for the next.
   */
  private async olderDrawerRecord(slot: Patch, x: PaletteEntry['devices'][number], list: { on?: DevicePresetEntry[] }): Promise<DrawerMove | null> {
    const d = this.ports.device, asm = layout(slot).devs[x.dev]?.asm, a = asm === undefined ? undefined : assemblyById(slot, asm);
    const td = a && x.name ? todayDrawer(slot, a) : null;
    const forms = td ? olderDrawers(td.base, td.effects).map((f) => f.key) : [];
    if (!td || !forms.length || !d.hasPresets) return null;
    list.on ??= await d.listPresets();
    const named = list.on.filter((f) => samePreset(f.name, x.name));
    const ns = x.pstructure ? hex(x.pstructure) : null;
    // (an older v1 record under its own key; a v2 one, under the instrument's structure, the editor lists under its key)
    const old = ns && forms.includes(ns) ? named.find((f) => f.structure === ns)
      : (!ns || ns === td.base) && !named.some((f) => f.structure === td.base || f.structure === td.key) ? forms.flatMap((k) => named.filter((f) => f.structure === k))[0] : undefined;
    const values = old ? await d.getPreset(old.structure, old.name) : null;
    const from: Preset | null = old && values ? { structure: old.structure, name: old.name, values } : null;
    const put = from && drawerRecordFor(from, td);
    if (!from || !put) return null;
    const cur = named.find((f) => f.structure === td.key);
    const there = cur ? await d.getPreset(cur.structure, cur.name) : null;
    // (where the record the entry then names is: one there of the same values where it is, else where a send puts it)
    const v2 = cur && sameQ16(there, put.values) ? !!((cur.flags ?? 0) & PRESET_FLAG_V2) : presetValuesMax(d) === PRESET_VALUES_V2_MAX;
    return { dev: x.dev, from, put, there, release: olderDrawerRelease(from.structure, td), pstructure: parseInt(v2 ? td.base : td.key, 16) >>> 0 };
  }

  /**
   * After the connect banner's Update (fm1-older-presets.ts, 1.34.1): each entry naming a record of an older form of its
   * slot's FX drawer (olderDrawerRecord) whose translation the FM-1 now holds, with the same values, is pointed at that
   * one, so it plays it. The positions changed, and an Undo that puts their entries back.
   */
  async repointOlderDrawers(): Promise<{ done: number[]; undo: () => Promise<void> }> {
    const d = this.ports.device, done: { pos: number; was: PaletteEntry }[] = [];
    if (this.linked && d.readsSlots && d.hasPresets) {
      await this.take(await d.readPalette(), false);
      const now = this.now!, bins = new Map<number, Uint8Array | null>(), list: { on?: DevicePresetEntry[] } = {};
      for (const [pos, p] of now.positions.entries()) {
        const e = this.entries[pos];
        if (p.state !== 1 || !e?.devices.length) continue;
        const bin = await this.readSlot({ slot: p.slot, used: true, length: p.len, name: p.name }, bins), read = bin && (await readFm1Bin(d, bin, p.name));
        if (!read) continue;
        const devices: PaletteEntry['devices'] = [];
        for (const x of e.devices) {
          const m = await this.olderDrawerRecord(read.patch, x, list);
          devices.push(m && sameQ16(m.there, m.put.values) ? { ...x, pstructure: m.pstructure } : x);
        }
        if (devices.every((x, i) => x === e.devices[i])) continue;
        const entry = { ...e, devices };
        this.byHash.set(paletteHash(entry), entry);
        await d.putPaletteEntry(pos, entry);
        done.push({ pos, was: e });
      }
      if (done.length) await this.take(await d.readPalette(), false).catch(() => undefined);
    }
    return {
      done: done.map((x) => x.pos),
      undo: async () => {
        for (const { pos, was } of [...done].reverse()) {
          this.byHash.set(paletteHash(was), was);
          await d.putPaletteEntry(pos, was);
        }
      },
    };
  }

  /** point position `pos` at the slot `fit` found, with the presets it names: the ones the FM-1 lacks are sent first, a
   *  new one, one only the saved sound brought and one only the FM-1 had join this browser's presets (Library > Presets,
   *  Mine: the entry opens here as the FM-1 plays it). Its line and how many presets it sent or updated when added; a
   *  preset the FM-1 cannot take makes it take back what it sent and return why the sound needs a patch; any other
   *  failure throws (each write's undo is on `undo`) */
  private async addOnSlot(pos: number, name: string, fit: Placed, undo: (() => Promise<unknown>)[], back: (() => Promise<unknown>)[] = []): Promise<{ line: string; sent: number } | string> {
    const send = fit.picks.filter((p) => p.from === 'browser' || p.from === 'sound' || p.from === 'new').map((p) => ({ name: p.preset.name, preset: p.preset }));
    const mark = undo.length, markBack = back.length;
    const presets = await this.sendPresets(send, undo, back);
    if (presets.lost.length) {
      back.splice(markBack);
      for (const b of undo.splice(mark).reverse()) await b();
      return `the FM-1 could not take ${presets.lost.map((x) => `preset ${x.name} (${x.why})`).join(', ')}`;
    }
    const keep = fit.picks.filter((p) => p.from === 'new' || p.from === 'sound' || p.from === 'fm1').map((p) => p.preset);
    if (keep.length) {
      const since = Date.now(), was = keepUserPresets(keep);
      const restore = async (): Promise<void> => { replaceUserPresets(keep, was); forgetReplaced(keep, since); };
      undo.push(restore);
      if (was.length) back.push(restore);
    }
    const entry = this.fitEntry(fit);
    this.byHash.set(paletteHash(entry), entry);
    await this.ports.device.putPaletteEntry(pos, entry);
    this.keepCopy(fit.slot, fit.label, fit.held);
    const names = fit.picks.map((p) => p.preset.name);
    const notes = [
      ...(fit.note ? [fit.note] : []),
      ...(fit.takes?.length ? [`takes ${fit.takes.join(', ')}`] : []),
      ...(fit.off?.length ? [`${fit.off.join(', ')} switched off, not in this sound`] : []),
      ...(fit.around?.length ? [`${fit.around.join(', ')}, not in this sound`] : []),
      ...(fit.differs?.length ? [`unlike this sound: ${fit.differs.join(', ')}`] : []),
      ...(presets.sent.length ? [`${presetWord(presets.sent)} sent to the FM-1`] : []),
      ...(presets.updated.length ? [`${presetWord(presets.updated)} updated on the FM-1`] : []),
    ];
    // (a sound on a slot that adds devices around its engine names the slot even with no preset of its own)
    const at = names.length || fit.around ? `: slot ${fit.slot + 1} · ${fit.label}${names.length ? `, uses ${presetWord(names)}` : ''}` : '';
    const line = `"${name}" is palette ${pos + 1}${at}${notes.length ? ` (${notes.join('; ')})` : ''}${fit.plays ? `. It plays the ${fit.plays} of slot ${fit.slot + 1}` : ''}`;
    return { line, sent: presets.sent.length + presets.updated.length };
  }

  /** a free slot for a patch named `label` (its device name) in `bank`, numbered when a used slot has that name
   *  (`clash`: that slot); null when the bank is full. Nothing is written */
  private placeFor(label: string, bank: SlotInfo[]): { slot: number; label: string; store: boolean; clash?: number } | null {
    const free = bank.find((s) => !s.used);
    if (!free) return null;
    const taken = new Set(bank.filter(holdsPatch).map((s) => deviceName(s.name)));
    let as = label;
    for (let k = 2; taken.has(as); k++) as = numberedName(label, k);
    const clash = bank.find((s) => holdsPatch(s) && deviceName(s.name) === label)?.slot;
    return { slot: free.slot, label: as, store: true, ...(clash === undefined ? {} : { clash }) };
  }

  /** send the FM-1 the user presets `want` (each under the name the entry gives it) that it has not got, or has with
   *  other values (compared in Q16, as it keeps them): each one it replaces there goes onto the replaced presets (D-1230),
   *  and each write's undo onto `undo`. A preset made on another version of its instrument goes as its stored original
   *  translated for the device's version, under its stored name, and the original is marked sent (fm1Copy, Q6). A preset
   *  the FM-1 cannot take (its store full, firmware without presets or too old for it, one that version lists under its
   *  version's tag) is `lost`, with why; a user preset in a factory one's place its firmware would not recall stays in
   *  this browser (the entry's slot carries its values, D-1229); any other failure throws */
  private async sendPresets(want: { name: string; preset: Preset }[], undo: (() => Promise<unknown>)[], back: (() => Promise<unknown>)[] = []): Promise<{ sent: string[]; updated: string[]; lost: { name: string; why: string }[] }> {
    const d = this.ports.device;
    const out = { sent: [] as string[], updated: [] as string[], lost: [] as { name: string; why: string }[] };
    const copies = want.filter((w) => fm1Takes(w.preset, d, presetVersion(w.preset))).map((w) => ({ name: w.name, ...fm1Copy(w.preset, presetVersion(w.preset)) }));
    if (!copies.length) return out;
    if (!d.hasPresets) return { ...out, lost: copies.map((w) => ({ name: w.name, why: 'update the FM-1 to store presets on it' })) };
    const on = await d.listPresets();
    const done = new Set<string>();
    const since = Date.now();
    for (const { name, stored, send: preset, why } of copies) {
      if (!preset) {
        out.lost.push({ name, why: why! });
        continue;
      }
      const key = `${preset.structure}/${devicePresetName(preset.name).toLowerCase()}`;
      if (done.has(key)) continue;
      done.add(key);
      if (!d.presetFits(preset.values.length, preset)) {
        out.lost.push({ name, why: 'update the FM-1 to store this preset on it' });
        continue;
      }
      const has = (structure: string, n: string): boolean => on.some((e) => e.structure === structure && devicePresetName(e.name).toLowerCase() === devicePresetName(n).toLowerCase());
      // (a fork's preset the FM-1 would file over its original's, B1)
      const refused = fm1Refusal(preset, has);
      if (refused) {
        out.lost.push({ name, why: refused });
        continue;
      }
      const there = has(preset.structure, preset.name);
      const old = there ? await d.getPreset(preset.structure, preset.name) : null;
      if (old && old.length === preset.values.length && old.every((v, i) => q16(v) === q16(preset.values[i]))) {
        markSent(stored.structure, stored.name, stored.instrument);
        continue;
      }
      try {
        await d.putPreset(preset.structure, preset.name, preset.values, preset);
      } catch (e) {
        if (!(e instanceof Error && 'status' in e && e.status === STATUS_PRESETS_FULL)) throw e;
        out.lost.push({ name, why: 'its preset store is full' });
        continue;
      }
      markSent(stored.structure, stored.name, stored.instrument);
      if (old) rememberFm1Replaced(preset.structure, preset.name, old, since);
      const restore = old ? () => d.putPreset(preset.structure, preset.name, old, preset) : () => d.deletePreset(preset.structure, preset.name);
      undo.push(restore);
      if (old) back.push(restore);
      (old ? out.updated : out.sent).push(name);
    }
    return out;
  }

  /** empty position `pos` (its ×) */
  async remove(pos: number): Promise<void> {
    const why = this.blocked();
    if (why) return this.ports.say(why);
    try {
      await this.ports.device.putPaletteEntry(pos, null);
    } catch (e) {
      this.ports.say(`Removing palette ${pos + 1} failed: ${(e as Error).message}`);
    }
  }

  /** move position `from` onto `to` (a chip dragged onto another): one ORDER */
  async move(from: number, to: number): Promise<void> {
    if (from === to) return;
    const why = this.blocked();
    if (why) return this.ports.say(why);
    try {
      await this.ports.device.orderPalette(moveOrder(from, to));
    } catch (e) {
      this.ports.say(`Moving palette ${from + 1} failed: ${(e as Error).message}`);
    }
  }

  /** after Send bank moved patches to other slots: each entry follows its patch (bank.ts slotMoves), and so does each
   *  copy this browser kept (one whose patch left the bank goes) */
  async repoint(moves: ReadonlyMap<number, number>): Promise<void> {
    if (!this.linked || !this.now) return;
    this.copies = this.copies.flatMap((x) => { const to = moves.get(x.slot); return to === undefined ? [] : [{ ...x, slot: to }]; });
    this.storeCopies();
    const now = await this.ports.device.readPalette().catch(() => this.now!);
    for (const { pos, entry } of repointed(now, this.entries, moves)) {
      try {
        this.byHash.set(paletteHash(entry), entry);
        await this.ports.device.putPaletteEntry(pos, entry);
      } catch (e) {
        this.ports.say(`Palette ${pos + 1} could not follow "${entry.name}" to slot ${entry.slot + 1}: ${(e as Error).message}`);
      }
    }
  }

  /** Convert (D-1668): each entry `change` gives another for (its slot now holds the factory patch, the entry naming its
   *  presets) is put in its place on the FM-1; the positions changed, each with its entry before (Undo puts those back
   *  the same way). Nothing without a linked FM-1 */
  async rewriteEntries(change: (e: PaletteEntry, pos: number) => PaletteEntry | null): Promise<{ pos: number; was: PaletteEntry }[]> {
    if (!this.linked || !this.now) return [];
    const done: { pos: number; was: PaletteEntry }[] = [];
    for (const [pos, e] of this.entries.entries()) {
      const entry = e && this.now.positions[pos]?.state ? change(e, pos) : null;
      if (!e || !entry) continue;
      this.byHash.set(paletteHash(entry), entry);
      await this.ports.device.putPaletteEntry(pos, entry);
      done.push({ pos, was: e });
    }
    return done;
  }

  /**
   * A click on a chip: a linked FM-1 switches to it (stopped at once, playing at the bar line). Under Live the editor
   * follows when the FM-1 says it switched (received); otherwise the editor opens the entry now, from this browser's
   * copy, or read from the FM-1 without one. With no FM-1 it opens the entry only.
   */
  async click(pos: number): Promise<void> {
    const p = this.now?.positions[pos];
    if (!p?.state) return this.ports.say(`Palette ${pos + 1} is empty: drag a patch onto it, or use Add to palette`);
    if (this.linked) {
      let ack: Ack;
      try {
        ack = await this.ports.device.goPalette(pos);
      } catch (e) {
        return this.ports.say(`Switching the FM-1 failed: ${(e as Error).message}`);
      }
      if (ack.status === PAL_EMPTY) return this.ports.say(`Palette ${pos + 1} is empty on the FM-1`);
      if (ack.status === PAL_MISSING) return this.ports.say(`Palette ${pos + 1} is MISSING: slot ${p.slot + 1} no longer holds "${p.name}"`);
      if (ack.status === PAL_REFUSED) return this.ports.say('The FM-1 is in sandbox mode: it keeps the patch');
      if (ack.status) return this.ports.say(`The FM-1 refused palette ${pos + 1} (error ${ack.status})`);
      if (ack.aux === PAL_GO_CANCELLED) return this.ports.say(`Switch to palette ${pos + 1} cancelled`);
      if (ack.aux === PAL_GO_WAITING) this.ports.say(`The FM-1 switches to palette ${pos + 1} · ${p.name} at the next bar line`);
      if (this.ports.live()) return;   // (it follows the switch when the FM-1 reports it)
    } else if (p.state === 2) return this.ports.say(`Palette ${pos + 1} was MISSING when last read: slot ${p.slot + 1} no longer held "${p.name}"`);
    if (!(await this.open(pos, false))) this.ports.say(`Palette ${pos + 1} · ${p.name}: no copy of this patch in this browser`);
  }

  /** open position `pos` from this browser's copy, its presets and pattern applied; false without a copy and without a
   *  patch the FM-1 sent back (true, nothing opened, when `stale` says a newer palette came meanwhile). A copy its slot
   *  holds byte for byte comes first (exactCopy), kept for the switches after (keepCopy); then a saved patch of the slot's
   *  name and length, or with firmware that cannot send a slot back, first the copy this browser kept of the sound it put
   *  there; with none, the slot read from the FM-1 (as readFm1Slot), said with `lead` before the position's name. The
   *  editor is told the slot and the bytes it held (SlotOrigin) whenever they were read */
  private async open(pos: number, adopt: boolean, stale = (): boolean => false, lead = `Palette ${pos + 1}`): Promise<boolean> {
    const p = this.now?.positions[pos];
    if (!p) return false;
    const d = this.ports.device, bins = new Map<number, Uint8Array | null>();
    const copy = await this.copyAt(p, bins);
    if (stale()) return true;   // (a newer palette came meanwhile: it follows on its own)
    // (exactCopy read the slot already when this browser has a patch of its length)
    const held = bins.get(p.slot) ?? (copy || p.state !== 1 || !d.readsSlots ? null : await d.readSlotBin(p.slot).catch(() => null));
    const read = copy || !held ? null : await readFm1Bin(d, held, p.name);
    if (stale()) return true;
    const from = copy?.patch ?? read?.patch;
    if (!from) return false;
    const patch = structuredClone(from);
    const e = this.entries[pos];
    const gone = e ? applyEntry(patch, e) : [];
    const own = this.ownVersion(patch);
    const slot = held ? { slot: p.slot, name: p.name, bin: held, patch: copy?.exact ? structuredClone(copy.patch) : read?.patch ?? null } : undefined;
    this.ports.open(own ?? patch, { adopt, from: !copy || copy.factory ? '' : copy.name, slot });
    // (the candidate heard keeps its own tempo and patterns, the FM-1 plays the slot's, D-1240: said, nothing sent back)
    const plays = own ? slotPlays(own, patch) : '';
    const lacks = gone.length ? `this browser has not got the preset${gone.length > 1 ? 's' : ''} ${gone.join(', ')}` : '';
    if (read) this.ports.say(`${lead} · ${p.name}: ${readLabel(read)}${lacks ? `; ${lacks}` : plays ? `; it plays the ${plays} of slot ${p.slot + 1}` : ''}`);
    else if (lacks) this.ports.say(`Palette ${pos + 1} · ${p.name}: ${lacks}`);
    else if (plays) this.ports.say(`Palette ${pos + 1} · ${p.name} plays the ${plays} of slot ${p.slot + 1}`);
    return true;
  }

  /** this browser's copy of position `p`'s patch, as a switch opens it: one its slot holds byte for byte first
   *  (exactCopy, `exact`), kept for the switches after (keepCopy); then a saved patch of the slot's name and length, or
   *  with firmware that cannot send a slot back, first the copy this browser kept of the sound it put there. Null without
   *  one. The slot's bytes, when read, go into `bins` */
  private async copyAt(p: PalettePos, bins = new Map<number, Uint8Array | null>()): Promise<(KnownCopy & { exact?: true }) | null> {
    const exact = await this.exactCopy(p, bins);
    if (exact) this.keepCopy(p.slot, p.name, exact.patch);
    return exact ? { ...exact, exact: true } : positionCopy(p, this.ports.candidates(), undefined, this.ports.device.readsSlots ? [] : this.copies);
  }

  /**
   * Send to FM-1 (a saved palette's `sounds`, PALETTE_SIZE long): it replaces the FM-1's whole palette. Each sound goes
   * to its position by add's rules (place: device presets on a slot the FM-1 has where it fits, tempo and patterns never
   * forcing a patch; a patch otherwise, with its reason), its own presets looked up after this browser's; a position the
   * saved palette leaves empty is emptied, and so is one whose sound fails. Then the palette is read again and `from`
   * kept. Says one line: the count, then each position's line. False when blocked or nothing was written.
   */
  async send(sounds: readonly (PaletteSound | null)[], from: { id: string; name: string }): Promise<boolean> {
    const why = this.blocked();
    if (why) return this.ports.say(why), false;
    const d = this.ports.device;
    let wrote = false, added = 0, stored = 0, sent = 0;
    const lines: string[] = [];
    for (let pos = 0; pos < PALETTE_SIZE; pos++) {
      const s = sounds[pos] ?? null;
      if (s) {
        const r = await this.place(s.name, s.patch, { pos, presets: s.presets });
        if (r.ok) {
          wrote = true;
          added++;
          if (r.stored) stored++;
          sent += r.sent;
          lines.push(r.line);
          continue;
        }
        lines.push(`${pos + 1} failed: ${r.line}`);
      } else if (!this.now?.positions[pos]?.state) continue;
      try {
        await d.putPaletteEntry(pos, null);
        wrote = true;
      } catch (e) {
        if (!s) lines.push(`${pos + 1} could not be emptied: ${(e as Error).message}`);
      }
    }
    try {
      await this.take(await d.readPalette(), false);
      if (this.now) this.storeFrom({ id: from.id, name: from.name, hashes: hashesOf(this.now), seq: this.now.seq });
    } catch {
      /* the FM-1's own reports keep the chips; `from` is not kept */
    }
    const counts = [
      ...(stored ? [`${stored} stored as new patch${stored > 1 ? 'es' : ''}`] : []),
      ...(sent ? [`${sent} preset${sent > 1 ? 's' : ''} sent`] : []),
    ];
    this.ports.say(`${from.name} is on the FM-1: ${added} sound${added === 1 ? '' : 's'}${counts.length ? ` (${counts.join(', ')})` : ''}${lines.length ? ` · ${lines.join(' · ')}` : ''}`);
    return wrote;
  }

  /**
   * The FM-1's palette as sounds (Save from FM-1), each named as its slot. Linked: the palette is read again, each
   * position's copy is the one a switch opens (copyAt, else the slot read from the FM-1), and the entry's presets this
   * browser has not got are read from
   * the FM-1 (PRESETS + PRESET_GET: its name, in any case, of the entry's structure or namespace, any structure when the
   * entry does not know the namespace) and applied with it; they join the sound's presets. Offline: the last palette
   * read, each position's copy from the copies this browser kept first, then the editor's versions, the candidates and
   * saved patches by the slot's name and length; presets from this browser only. `missed`: each position it could not
   * include. Null (said) when the palette was never read.
   */
  async capture(): Promise<{ sounds: (PaletteSound | null)[]; missed: string[] } | null> {
    if (!this.now) return this.ports.say("The FM-1's palette was never read in this browser"), null;
    const d = this.ports.device, linked = this.linked && d.connected;
    if (linked) await this.take(await d.readPalette(), false);
    const now = this.now;
    const known = [...this.ports.versions().map((v) => ({ name: v.name, patch: () => v })), ...this.ports.candidates()];
    const list: { on?: DevicePresetEntry[] } = {};
    const sounds: (PaletteSound | null)[] = [], missed: string[] = [];
    for (let pos = 0; pos < PALETTE_SIZE; pos++) {
      const p = now.positions[pos], e = this.entries[pos];
      const copy = p.state !== 1 ? null : linked ? (await this.copyAt(p)) ?? (await readFm1Slot(d, p.slot, p.name)) : positionCopy(p, known, undefined, this.copies);
      if (!copy) {
        if (p.state) missed.push(`${pos + 1} · ${p.name} (${p.state === 2 ? 'MISSING' : 'no copy in this browser'})`);
        sounds.push(null);
        continue;
      }
      const { patch, extra } = await this.played(copy.patch, e, linked && d.hasPresets ? list : null);
      sounds.push(soundOf(p.name, patch, extra));
    }
    return { sounds, missed };
  }

  /** a copy of `copy` (a slot's patch) with entry `e` applied as the FM-1 plays it, and the presets it names that this
   *  browser has not got, read from the FM-1 when `list` is given (PRESETS + PRESET_GET: its name, in any case, of the
   *  entry's structure or namespace, any structure when the entry does not know the namespace); `list.on` keeps the
   *  FM-1's preset list for the next */
  private async played(copy: Patch, e: PaletteEntry | null, list: { on?: DevicePresetEntry[] } | null): Promise<{ patch: Patch; extra: Preset[] }> {
    const d = this.ports.device, patch = structuredClone(copy), extra: Preset[] = [];
    if (e && list) {
      const gone = applyEntry(structuredClone(patch), e);
      for (const x of e.devices.filter((x) => gone.includes(x.name))) {
        list.on ??= await d.listPresets();
        const spaces = [x.structure, x.pstructure].map((n) => (n >>> 0).toString(16).padStart(8, '0'));
        for (const f of list.on) {
          if (devicePresetName(f.name).toLowerCase() !== devicePresetName(x.name).toLowerCase() || (x.pstructure && !spaces.includes(f.structure))) continue;
          const values = await d.getPreset(f.structure, f.name);
          if (values) extra.push({ structure: f.structure, name: f.name, values });
        }
      }
    }
    if (e) applyEntry(patch, e, extra);
    return { patch, extra };
  }

  /** the entry `fit` gives: its slot, its pattern, and each device's preset while it plays it (D-1226: a device that keeps
   *  the slot's values keeps the slot's preset name only while it plays that preset) */
  private fitEntry(fit: PresetFit & { slot: number; label: string; known: Preset[] }): PaletteEntry {
    return this.held(entryOf(truePresetNames(fit.named, [...fit.known, ...fit.picks.map((p) => p.preset)]), fit.slot, fit.label));
  }
  /** the entry as the FM-1 linked keeps it: its tempo only on one with FEATURE26_PALETTE_TEMPO (so its hash is the FM-1's) */
  private held(e: PaletteEntry): PaletteEntry {
    if (this.ports.device.paletteTempo || e.tempo === undefined) return e;
    const { tempo: _, ...rest } = e;
    return rest;
  }

  /**
   * What Consolidate offers (owner 2026-11-27, D-1441: an entry an older editor stored as an extra whole patch becomes a
   * preset on the slot it was made from). The palette and the bank are read again. For each entry, its slot's structure
   * (binStructure) is compared with every other used slot's (slotStructure: read only as needed). Its base is a slot of
   * the same structure whose name its slot's name starts with ("HERA 6" for "HERA 6 PLUCKPAD", or the name before its
   * number), the longest such, else the lowest such slot below it; a slot whose name starts with its own is never its
   * base. The entry's sound (its slot read back, the entry applied, its presets only the FM-1 has read from it) must
   * reach the base with device presets (presetPlace, tempo and patterns noted). Else, when the base's patch with the
   * sound's device presets does (asSlot the other way round: the sound differs only in settings no device preset holds),
   * the step is offered as Fold anyway (owner 2026-11-28: "fold anyway (b)"): its sound takes the base's settings, which
   * `adopts` lists, and the confirmation shows it unticked. Otherwise it is left out, said in `skipped`. With no slot of
   * its structure, a slot found the same way with its devices (binCore) is its base: one whose FX drawers hold every
   * effect the sound's do and more takes it as a preset with those switched off (presetPlace, `off`), which plays the
   * same; one whose drawers hold others, or with other cables, leaves it, and `skipped` says what differs (owner
   * 2026-11-28: Consolidate left 4 entries without a word). A slot that is another step's base keeps its own entry. A step
   * frees its slot when no other position points at it and the editor's bank list has no patch of its name (inBank).
   * Nothing is written. A string: why not now.
   */
  async planConsolidate(): Promise<{ items: ConsolidateItem[]; skipped: string[] } | string> {
    const why = this.blocked();
    if (why) return why;
    const d = this.ports.device;
    if (!d.readsSlots) return 'Update palette needs an FM-1 that sends its slots back: update the FM-1';
    await this.take(await d.readPalette(), false);
    const now = this.now!;
    const used = (await d.readBank()).filter(holdsPatch);
    const bins = new Map<number, Uint8Array | null>();
    const list: { on?: DevicePresetEntry[] } = {};
    const items: ConsolidateItem[] = [], skipped: string[] = [], planned: Preset[] = [];
    for (let pos = 0; pos < PALETTE_SIZE; pos++) {
      const p = now.positions[pos], e = this.entries[pos];
      const x = p.state === 1 && e ? used.find((s) => s.slot === p.slot) : undefined;
      const key = x && (await this.slotStructure(x, bins));
      if (!x || !e || !key) continue;
      const mine = deviceName(x.name);
      const named = (s: SlotInfo): boolean => mine.startsWith(`${deviceName(s.name)} `) || isNumbered(mine, deviceName(s.name));
      /** the slot the entry's was made from, by its structure (binStructure) or its devices (binCore, `core`); a slot that
       *  holds a later factory revision of its patch (binLineage: an engine revised, or the keys path) counts as one of its
       *  structure, presetPlace bringing the sound up to it (D-1227) */
      const at = await this.readSlot(x, bins);
      const baseBy = async (core: boolean, k: string): Promise<SlotInfo | undefined> => {
        const same: SlotInfo[] = [];
        for (const s of used) {
          if (s.slot === x.slot || deviceName(s.name).startsWith(`${mine} `)) continue;
          if ((await this.slotStructure(s, bins, core)) === k) same.push(s);
          else if (!core && at) {
            const there = await this.readSlot(s, bins);
            if (there && binLineage(at, there)) same.push(s);
          }
        }
        return same.filter(named).sort((a, b) => b.name.length - a.name.length)[0] ?? same.find((s) => s.slot < x.slot);
      };
      // (no slot of its structure: one of its devices whose FX drawers hold more effects is its base too, presetPlace taking
      // the sound with those effects off; one whose drawers hold others is left, said in `skipped`)
      const core = await this.slotStructure(x, bins, true);
      const base = (await baseBy(false, key)) ?? (core ? await baseBy(true, core) : undefined);
      if (!base) continue;
      const bin = await this.readSlot(x, bins);
      const read = bin && (await readFm1Bin(d, bin, x.name));
      if (!bin || !read) {
        skipped.push(`${pos + 1} · ${x.name} (its slot could not be read back)`);
        continue;
      }
      // (#1408: the presets the steps before it make, ticked as offered, are known too, so its row names the preset its
      // fold takes: one of the same values made a step earlier rather than a new one)
      const played = await this.played(read.patch, e, d.hasPresets ? list : null), extra = [...played.extra, ...planned];
      let sound = played.patch, adopts: string[] | undefined, widen: ConsolidateItem['widen'];
      let fit = await this.presetPlace(sound, x.name, [base], extra, bin);
      if ('why' in fit) {
        // (Fold anyway, owner 2026-11-28 "fold anyway (b)": the base slot's patch with the sound's device presets, so with
        // the base's settings no device preset holds, offered unticked with each of them listed. A base whose FX drawers
        // hold more effects: its patch without them, read back so its modules are numbered as the sound's. A base of a
        // later factory revision: compared with the sound brought up to it)
        const there = await this.readSlot(base, bins), held = there && (await readFm1Bin(d, there, base.name));
        let adopted: Patch | null = null, against = sound, takes: string[] | undefined;
        const up = held && binLineage(bin, there) ? upgradeToSlot(sound, held.patch, { sound: bin, slot: there }) : null;
        if (held && binStructure(there) === key) adopted = asSlot(held.patch, sound);
        else if (held && up) [adopted, against, takes] = [asSlot(held.patch, up.patch), up.patch, up.takes];
        else if (held) {
          // (a sound whose drawer Drives are from before the dc row, onto a base whose have it: given the row first, every
          // switch as it was, as bringToSlot does, so the two compare; it plays the same, #1513)
          const lifted = (!withDcRows(held.patch) && withDcRows(sound)) || null;
          const narrow = narrowTo(lifted ?? sound, held.patch, false, lifted ? undefined : bin), as = narrow && asSlot(narrow.patch, lifted ?? sound);
          try {
            adopted = as ? (await readFm1Bin(d, d.encodeFor(as), base.name))?.patch ?? null : null;
            if (adopted && lifted) against = lifted;
          } catch {
            adopted = null;
          }
        }
        const changes = adopted ? unheldChanges(against, adopted) : [];
        const again = adopted && changes.length ? await this.presetPlace(adopted, x.name, [base], extra) : null;
        // (every difference it drops is listed, owner 2026-12-03: "conversions never lose settings"; what the base plays
        // otherwise outside every card, aroundEngines' `differs`, among them)
        if (adopted && again && !('why' in again)) [sound, fit, adopts] = [adopted, takes ? { ...again, takes } : again, [...changes, ...(again.differs ?? [])]];
        else {
          // (widening, owner 2026-11-28 #1406: a base its FX drawers hold fewer effects than the sound's, widened with them)
          const w = there && binStructure(there) !== key ? await this.widening(sound, x.name, base, bins, extra) : null;
          if (!w || 'why' in w) {
            skipped.push(`${pos + 1} · ${x.name} (${fit.why}${w ? `; widening slot ${base.slot + 1} · ${base.name} instead: ${w.why}` : ''})`);
            continue;
          }
          [fit, widen] = [w.fit, { bin: w.bin, was: w.was, adds: w.adds }];
        }
      }
      // (a fold that would play what the base plays otherwise outside every card loses those settings: only as Fold
      // anyway, unticked, each listed; owner 2026-12-03, "conversions never lose settings")
      if (!adopts && !widen && fit.differs?.length) adopts = fit.differs;
      const widened = widen && `it adds ${effectsSaid(widen.adds)}, switched off, to slot ${base.slot + 1} · ${base.name}; every sound on the slot plays the same; the slot no longer gets factory updates`;
      const step: ConsolidateStep = { pos, from: { slot: x.slot, name: x.name }, to: { slot: base.slot, name: base.name }, presets: this.fitEntry(fit).devices.map((v) => v.name), free: false, ...(fit.plays ? { plays: fit.plays } : {}), ...(adopts ? { adopts } : {}), ...(fit.off ? { off: fit.off } : {}), ...(widened ? { widen: widened } : {}), ...(fit.takes ? { takes: fit.takes } : {}), ...(fit.around ? { around: fit.around } : {}) };
      items.push({ step, sound, extra, was: e, bin, ...(widen ? { widen } : {}) });
      if (!adopts && !widen) planned.push(...fit.picks.filter((k) => k.from === 'new').map((k) => k.preset));
    }
    return { items: this.freeing(items, now), skipped };
  }

  /** fold steps `items` without those whose extra slot is another step's base (that slot keeps its own entry), each one
   *  left freeing its slot when no other position points at it and the editor's bank list has no patch of its name
   *  (inBank); else `keep` says why */
  private freeing(items: readonly ConsolidateItem[], now: PaletteNow): ConsolidateItem[] {
    const bases = new Set(items.map((i) => i.step.to.slot));
    const kept = items.filter((i) => !bases.has(i.step.from.slot));
    for (const { step } of kept) {
      const other = now.positions.findIndex((q, k) => q.state && q.slot === step.from.slot && !kept.some((i) => i.step.pos === k));
      if (other >= 0) step.keep = `palette ${other + 1} also uses it`;
      else if (this.ports.inBank?.(step.from.name)) step.keep = 'it is in your bank list';
      step.free = !step.keep;
    }
    return kept;
  }

  /**
   * Widening (owner 2026-11-28, #1406: "1.31, as an opt-in Consolidate choice"; "Accept, as long as the choice says so"):
   * base slot `base`'s patch with the effects `sound`'s FX drawers hold and it lacks, each switched off, as the sound holds
   * them (their structures and order: withSlotEffects the other way round, which proves it plays as the slot does), its
   * binary and the binary it replaces, and the fit of `sound` on it. Null when the sound holds no effect more; a reason
   * when it cannot be done: the slot's binary does not come back byte for byte from its read (its stored pattern links
   * could be lost), an effect would go into a drawer that holds effects already (its presets with their drawer would no
   * longer fit), it would not fit the FM-1's memory, or the sound does not reach it by presets. Nothing is written.
   */
  private async widening(sound: Patch, name: string, base: SlotInfo, bins: Map<number, Uint8Array | null>, extra: readonly Preset[]): Promise<{ fit: Placed; bin: Uint8Array; was: Uint8Array; adds: string[] } | { why: string } | null> {
    const d = this.ports.device, encode = (p: Patch): Uint8Array => d.encodeFor(p);
    const was = await this.readSlot(base, bins), held = was && (await readFm1Bin(d, was, base.name));
    if (!was || !held) return null;
    // (a kit from before its SC OUT with the slot's, off as made: D-1241, bringToSlot)
    const kit = withSlotScOut(sound, held.patch) ?? sound;
    const w = withSlotEffects(held.patch, kit, encode);
    if (!w) return null;
    let same = false, bin: Uint8Array;
    try {
      same = sameBytes(encode(held.patch), was);
      bin = encode(w.patch);
    } catch (e) {
      return { why: (e as Error).message };
    }
    if (!same) return { why: 'its binary does not come back as stored, so its stored patterns could be lost' };
    const into = addsToDrawer(held.patch, w.patch);
    if (into) return { why: `${into}'s FX drawer holds effects already, and its presets with them would no longer fit` };
    // (every effect it adds: one the factory added since the slot's patch too, DUCK, as the slot never had it)
    const adds = [...w.off, ...w.asMade];
    const budget = deviceBudget(w.patch);
    if (!budget.fits) return { why: `with ${effectsSaid(adds)} it would not fit the FM-1 (${Math.round(budget.use * 100)} % of what it can hold)` };
    const onFm1 = await fm1Presets(kit, d);
    const fit = presetFit(kit, w.patch, name, encode, onFm1, extra, { overFactory: d.presetsOverFactory, maxValues: presetValuesMax(d) });
    if ('why' in fit) return fit;
    return { fit: { ...fit, slot: base.slot, label: base.name, held: w.patch, known: [...onFm1, ...extra] }, bin, was, adds };
  }

  /** the slots this browser widened (PALETTE_WIDENED), kept or dropped */
  private widened(update?: (list: WidenRecord[]) => WidenRecord[]): WidenRecord[] {
    const list = loadWidened(this.storage);
    if (!update) return list;
    const next = update(list);
    try {
      this.storage?.setItem(PALETTE_WIDENED, JSON.stringify(next));
    } catch {
      /* storage full or blocked: a FACTORY RESET is not noticed */
    }
    return next;
  }

  /**
   * A slot this browser widened (Consolidate, #1406) that holds its narrow patch again, byte for byte, while a palette
   * entry still points at it: a FACTORY RESET puts the factory patch back, and the entry's preset with the added effects
   * no longer fits it (owner 2026-11-28, E3: "The editor notices on connect and offers to widen again"). The offer's text
   * and what doing it does (the slot widened again, as before; its line), or null. A record whose slot holds neither its
   * narrow nor its wide patch is dropped. Nothing is written here.
   */
  async widenAgain(): Promise<{ text: string; run: () => Promise<string> } | null> {
    const d = this.ports.device;
    const records = this.widened();
    if (!records.length || !this.linked || !d.readsSlots || !this.now) return null;
    const bank = await d.readBank();
    const drop: number[] = [];
    let offer: { r: WidenRecord; uses: number[] } | null = null;
    for (const r of records) {
      const s = bank.find((x) => x.slot === r.slot && x.used && x.name === r.name);
      const narrow = fromB64(r.narrow), wide = fromB64(r.wide);
      if (s?.length === wide.length) continue;
      const now = s?.length === narrow.length ? await d.readSlotBin(r.slot).catch(() => null) : null;
      if (!now || !sameBytes(now, narrow)) {
        drop.push(r.slot);
        continue;
      }
      const uses = this.now.positions.flatMap((p, i) => (p.state && p.slot === r.slot ? [i + 1] : []));
      if (uses.length && !offer) offer = { r, uses };
    }
    if (drop.length) this.widened((list) => list.filter((x) => !drop.includes(x.slot)));
    if (!offer) return null;
    const { r, uses } = offer, label = `slot ${r.slot + 1} · ${r.name}`;
    return {
      text: `${label[0].toUpperCase()}${label.slice(1)} holds its patch from before Update palette widened it (after a FACTORY RESET?), so palette ${uses.join(', ')} plays without ${uses.length > 1 ? 'their' : 'its'} ${r.adds.join(', ')}. Widen it again: it adds ${effectsSaid(r.adds)}, switched off; every sound on the slot plays the same; the slot no longer gets factory updates`,
      run: async () => {
        try {
          const now = await d.readSlotBin(r.slot);
          if (!now || !sameBytes(now, fromB64(r.narrow))) return `${label} changed since: nothing written`;
          await d.uploadSlotBin(r.slot, r.name, fromB64(r.wide));
          this.structures.delete(r.slot);
          this.ports.banked?.();
          return `${label} widened again: ${effectsSaid(r.adds)} added, switched off`;
        } catch (e) {
          return `Widening ${label} again failed: ${(e as Error).message}`;
        }
      },
    };
  }

  /**
   * Do the Consolidate steps `items` (planConsolidate's, the ones ticked), in order: a widening step writes its base slot
   * first (when it still holds what was read), then each sound reaches its base again (presetPlace on that slot alone, as
   * it is now) and its position points there with its presets (addOnSlot: the presets the FM-1 lacks sent first). A step
   * that no longer fits, or fails, stops the rest, its own writes taken back; the steps done stay. Then each extra slot is
   * erased when, read again, no position points at it, the editor's bank list has no patch of its name and it still holds
   * what was read. Its line, and its Undo while anything was done: the erased slots stored again from the binaries read,
   * each entry put back, the presets sent taken back, each widened slot stored again as it was.
   */
  async consolidate(items: readonly ConsolidateItem[]): Promise<{ line: string; undo: (() => Promise<string>) | null; done: number[]; freed: number[]; stop: string }> {
    const why = this.blocked();
    if (why) return { line: why, undo: null, done: [], freed: [], stop: why };
    const d = this.ports.device;
    const done: { item: ConsolidateItem; undo: (() => Promise<unknown>)[] }[] = [];
    let stop = '';
    for (const item of items) {
      const { step } = item, undo: (() => Promise<unknown>)[] = [];
      const at = `${step.pos + 1} · ${step.from.name}`;
      try {
        let base = (await d.readBank()).find((s) => s.slot === step.to.slot && s.used && s.name === step.to.name);
        let fit: Placed | { why: string } | null = base ? null : { why: `slot ${step.to.slot + 1} no longer holds ${step.to.name}` };
        // (widening, #1406: the base slot written first, as planned; Undo stores its binary as read again)
        const widen = item.widen;
        if (base && widen) {
          const now = await d.readSlotBin(base.slot);
          if (now && sameBytes(now, widen.was)) {
            const slot = base.slot, label = base.name;
            await d.uploadSlotBin(slot, label, widen.bin);
            this.structures.delete(slot);
            this.widened((list) => [...list.filter((x) => x.slot !== slot), { slot, name: label, narrow: toB64(widen.was), wide: toB64(widen.bin), adds: widen.adds }]);
            undo.push(async () => {
              await d.uploadSlotBin(slot, label, widen.was);
              this.structures.delete(slot);
              this.widened((list) => list.filter((x) => x.slot !== slot));
            });
            this.ports.banked?.();
            base = (await d.readBank()).find((s) => s.slot === slot && s.used && s.name === label);
          } else if (!now || !sameBytes(now, widen.bin)) fit = { why: `slot ${base.slot + 1} · ${base.name} changed since it was read` };
        }
        if (!fit) fit = base ? await this.presetPlace(item.sound, step.from.name, [base], item.extra, item.bin) : { why: `slot ${step.to.slot + 1} no longer holds ${step.to.name}` };
        const r = 'why' in fit ? fit.why : await this.addOnSlot(step.pos, step.from.name, fit, undo);
        if (typeof r === 'string') {
          for (const back of undo.reverse()) await back().catch(() => undefined);
          stop = `${at} was left as it is: ${r}`;
          break;
        }
        done.push({ item, undo });
      } catch (e) {
        for (const back of undo.reverse()) await back().catch(() => undefined);
        stop = `${at} failed: ${(e as Error).message}`;
        break;
      }
    }
    const freed: { slot: number; name: string; bin: Uint8Array }[] = [];
    let keepWhy = '';
    if (done.length) {
      try {
        await this.take(await d.readPalette(), false);
        const bank = await d.readBank();
        for (const { item: { step, bin } } of done) {
          if (freed.some((f) => f.slot === step.from.slot)) continue;
          const s = bank.find((x) => x.slot === step.from.slot);
          if (this.now?.positions.some((p) => p.state && p.slot === step.from.slot) || this.ports.inBank?.(step.from.name) || !s?.used || s.name !== step.from.name || s.length !== bin.length) continue;
          await d.eraseSlot(step.from.slot);
          this.structures.delete(step.from.slot);
          freed.push({ slot: step.from.slot, name: step.from.name, bin });
        }
      } catch (e) {
        keepWhy = `; freeing the extra slots stopped: ${(e as Error).message}`;
      }
      if (freed.length) this.ports.banked?.();
    }
    const freedText = freed.length ? `; slot${freed.length > 1 ? 's' : ''} ${freed.map((f) => f.slot + 1).join(', ')} freed` : '';
    const line = `${done.length ? `Consolidated ${done.map(({ item: { step } }) => `${step.pos + 1} onto slot ${step.to.slot + 1} · ${step.to.name}`).join(', ')}${freedText}${keepWhy}` : 'Nothing consolidated'}${stop ? `. ${stop}` : ''}`;
    const result = { done: done.map(({ item }) => item.step.pos), freed: freed.map((f) => f.slot), stop: stop || keepWhy.slice(2) };
    if (!done.length) return { line, undo: null, ...result };
    const undo = async (): Promise<string> => {
      try {
        for (const f of freed) {
          await d.uploadSlotBin(f.slot, f.name, f.bin);
          this.structures.delete(f.slot);
        }
        if (freed.length) this.ports.banked?.();
        for (const { item, undo: back } of [...done].reverse()) {
          this.byHash.set(paletteHash(item.was), item.was);
          await d.putPaletteEntry(item.step.pos, item.was);
          for (const b of back.reverse()) await b();
        }
        return 'Consolidate undone: each entry is back on its own slot';
      } catch (e) {
        return `Undoing Consolidate failed: ${(e as Error).message}. Check the FM-1 column and the palette`;
      }
    };
    return { line, undo, ...result };
  }

  /**
   * What Update palette does to the FM-1's palette (owner 2026-12-02, Q15: "translates older presets (sends the new
   * bodies to the FM-1), folds stored whole patches onto factory slots as presets [...] wherever they now fit, updates
   * instruments inside the user's patches (Q14); per-entry summary; one Undo. Replaces the Consolidate / Fold anyway /
   * Widen trio as the user-facing action (they remain its steps)"). First Consolidate's plan (planConsolidate: an entry
   * stored as an extra slot becomes presets on the slot it was made from, Fold anyway and Widen offered unticked; its
   * lineage step translates an older instrument version, upgradeToSlot). Then each other entry, its slot read back and
   * the entry applied: its older instruments updated (patch-update.ts updateInstrumentsIn); when that makes it a factory
   * patch plus what presets hold (convertible, Q19), it folds onto the slot of that factory patch as presets, a step
   * like Consolidate's; else, updated, its own slot is rewritten with today's instruments and the presets its devices
   * name are captured from it for today's versions (a slot of a factory patch's name is left to the factory update,
   * D-1503); else each preset it names that the FM-1 holds only for an older version of the device's instrument (or
   * this browser only, made on one) is translated for the slot's version (instrument.ts translatePreset). Every other
   * entry is up to date (`current`), or kept as a patch, `kept` saying why. Nothing is written. A string: why not now.
   */
  async planUpdate(): Promise<{ items: UpdateItem[]; kept: string[]; current: number } | string> {
    const plan = await this.planConsolidate();
    if (typeof plan === 'string') return plan;
    const d = this.ports.device, now = this.now!;
    const used = (await d.readBank()).filter(holdsPatch);
    const bins = new Map<number, Uint8Array | null>();
    const list: { on?: DevicePresetEntry[] } = {};
    // (an entry whose only fold is Fold anyway or Widen, opt-in steps that change its sound or its base slot, while its
    // slot holds an older instrument: updated in place instead, which keeps its sound, Q14)
    const olderSlot = (slot: number): boolean => !!this.structures.get(slot)?.versions.some((v) => isOlder(identityOf(v), v));
    const folds: ConsolidateItem[] = plan.items.filter((i) => !(i.step.adopts || i.step.widen) || !olderSlot(i.step.from.slot)), updates: UpdateItem[] = [];
    const kept = plan.skipped.map(keptLine), skippedAt = new Set(plan.skipped.map((s) => Number.parseInt(s, 10) - 1));
    let current = 0;
    for (let pos = 0; pos < PALETTE_SIZE; pos++) {
      const p = now.positions[pos], e = this.entries[pos];
      if (p.state !== 1 || !e || folds.some((i) => i.step.pos === pos)) continue;
      const x = used.find((s) => s.slot === p.slot);
      const bin = x ? await this.readSlot(x, bins) : null;
      const read = x && bin ? await readFm1Bin(d, bin, x.name) : null;
      if (!x || !bin || !read) {
        if (!skippedAt.has(pos)) kept.push(`${pos + 1} · ${p.name} kept as it is: its slot could not be read back`);
        continue;
      }
      // (this browser's copy of the slot's patch, byte for byte, knows its older instruments' definitions; one read back
      // from the FM-1 has a card rebuilt from its pages for an engine this editor no longer ships)
      const slotPatch = (await this.exactCopy(p))?.patch ?? read.patch;
      const played = await this.played(slotPatch, e, d.hasPresets ? list : null);
      const up = olderInstruments(played.patch).length ? updateInstrumentsIn(played.patch) : null;
      const sound = up?.patch ?? played.patch, lines = up?.updated.map(updateLine) ?? [];
      // (Convert, Q19: a factory patch plus what presets hold, a later factory revision or an older version of its
      // instruments brought up first, onto the slot of that factory patch; the sound as it is, else updated)
      const conv = convertible(played.patch, x.name, (q) => d.encodeFor(q), { revisions: true });
      let why = '';
      if (conv && patchStructure(conv.base) !== patchStructure(played.patch)) {
        const base = used.find((s) => s.slot !== x.slot && deviceName(s.name) === deviceName(conv.factory));
        let fit: Placed | { why: string } = { why: `no slot holds the factory ${conv.factory}` }, as = played.patch;
        for (const q of base ? [played.patch, ...(up ? [up.patch] : [])] : []) {
          fit = await this.presetPlace(q, x.name, [base!], played.extra, q === played.patch ? bin : undefined);
          as = q;
          if (!('why' in fit)) break;
        }
        if (base && !('why' in fit)) {
          const updates = as === played.patch ? [] : lines;
          // (what the factory slot plays otherwise outside every card would be lost: Fold anyway only, unticked, each
          // listed; owner 2026-12-03, "conversions never lose settings")
          const step: ConsolidateStep = { pos, from: { slot: x.slot, name: x.name }, to: { slot: base.slot, name: base.name }, presets: this.fitEntry(fit).devices.map((v) => v.name), free: false, ...(fit.plays ? { plays: fit.plays } : {}), ...(fit.off ? { off: fit.off } : {}), ...(fit.takes ? { takes: fit.takes } : {}), ...(fit.around ? { around: fit.around } : {}), ...(fit.differs?.length ? { adopts: fit.differs } : {}), ...(updates.length ? { updates } : {}) };
          folds.push({ step, sound: as, extra: played.extra, was: e, bin });
          continue;
        }
        if ('why' in fit) why = fit.why;
      }
      if (up) {
        const slotUp = FACTORY_SLOTS.has(deviceName(x.name)) ? null : updateInstrumentsIn(slotPatch);
        if (!slotUp) {
          kept.push(`${pos + 1} · ${x.name} kept as it is: ${FACTORY_SLOTS.has(deviceName(x.name)) ? `slot ${x.slot + 1} holds older factory sounds; update the FM-1's factory sounds (FM-1 & MIDI), then Update palette again` : 'its slot\'s instruments could not be updated'}`);
          continue;
        }
        // (the presets its updated devices name, captured for today's versions; a factory one of that name and values
        // there already is named, not sent)
        const presets = up.updated.flatMap((u) => {
          const a = assemblyById(sound, u.asm), name = a?.preset;
          if (!a || !name) return [];
          const fresh = capturePreset(sound, a, name);
          const factory = presetsOf(sound, a).some((f) => f.factory && f.structure === fresh.structure && sameName(f.name, name) && f.values.length === fresh.values.length && f.values.every((v, i) => q16(v) === q16(fresh.values[i])));
          return factory ? [] : [fresh];
        });
        const entry = this.held(entryOf(truePresetNames(sound, presets), x.slot, x.name));
        const says = `updated ${lines.join('; ')}; slot ${x.slot + 1} rewritten with today's version${lines.length > 1 ? 's' : ''}${presets.length ? `; ${presetWord(presets.map((q) => q.name))} sent for ${lines.length > 1 ? 'them' : 'it'}` : ''}`;
        const notes = [...lines.map((l) => `updated ${l}`), `slot ${x.slot + 1} · ${x.name} rewritten with today's version${lines.length > 1 ? 's' : ''}`, ...(presets.length ? [`${presetWord(presets.map((q) => q.name))} sent to the FM-1`] : []), ...(why ? [`not folded: ${why}`] : [])];
        updates.push({ pos, name: x.name, row: { line: `${pos + 1} · ${x.name}`, notes }, says, rewrite: { slot: x.slot, label: x.name, patch: slotUp.patch, was: bin }, presets, entry });
        continue;
      }
      if (olderSlot(x.slot)) {
        if (!skippedAt.has(pos)) kept.push(`${pos + 1} · ${x.name} kept as it is: ${FACTORY_SLOTS.has(deviceName(x.name)) ? `slot ${x.slot + 1} holds older factory sounds; update the FM-1's factory sounds (FM-1 & MIDI), then Update palette again` : `slot ${x.slot + 1} holds an older instrument and this browser has no copy of its patch to update it from`}`);
        continue;
      }
      const older = await this.olderNamed(read.patch, e, list);
      if (older.presets.length || older.devices.size) {
        const moved = new Set(older.drawers.map((m) => m.put));
        const names = older.presets.filter((q) => !moved.has(q)).map((q) => q.name);
        const entry = { ...e, devices: e.devices.map((v) => older.devices.get(v.dev) ?? v) };
        // (1.34.1: a record of an older form of the slot's FX drawer, which the FM-1 refused there, the entry playing the
        // bare patch: its name kept, never numbered; one there of that name with other values is replaced only ticked)
        const drawerSays = older.drawers.map((m) => sameQ16(m.there, m.put.values)
          ? `it plays preset ${m.put.name} again: the FM-1 holds it for today's FX drawer already, and the entry named its ${m.release} one, which the FM-1 refuses there`
          : `preset ${m.put.name} from the ${m.release} FX drawer, which the FM-1 refuses on today's, translated and sent${m.there ? ', replacing the FM-1’s other preset of that name' : ''}, so the entry plays it again`);
        const clash = older.drawers.filter((m) => m.there && !sameQ16(m.there, m.put.values)).map((m) => `The FM-1 already has a preset ${m.put.name} for today's FX drawer, with other values: ticked, the ${m.release} one translated replaces it (that one goes to Library › Presets › Replaced); unticked, nothing changes`);
        const says = [...(names.length ? [`${presetWord(names)} translated from ${older.from.join(', ')} and sent${older.dropped.length ? ` (not carried: ${older.dropped.join('; ')})` : ''}`] : []), ...drawerSays].join('; ');
        updates.push({ pos, name: x.name, row: { line: `${pos + 1} · ${x.name}`, notes: [says, ...clash], ...(clash.length ? { opt: 'replace' as const } : {}) }, says, presets: older.presets, entry });
      } else if (why && !skippedAt.has(pos)) kept.push(`${pos + 1} · ${x.name} kept as a patch because ${why}`);
      else current++;
    }
    const fold = this.freeing(folds, now);
    const items = [
      ...fold.map((f): UpdateItem => ({ pos: f.step.pos, name: f.step.from.name, row: stepRow(f.step), says: `folded onto slot ${f.step.to.slot + 1} · ${f.step.to.name}${f.step.presets.length ? ` as ${presetWord(f.step.presets)}` : ''}${f.step.updates?.length ? `; updated ${f.step.updates.join(', ')}` : ''}`, fold: f, presets: [] })),
      ...updates,
    ].sort((a, b) => a.pos - b.pos);
    return { items, kept, current };
  }

  /**
   * The presets entry `e` names on the devices of its slot's patch `slot` that the FM-1 lacks for the device's version
   * but has for an older version of its instrument (any structure of that name whose version, presetVersion, is of the
   * same instrument), else this browser has made on one (presetsFor's older ones): each translated for the device's
   * version under the entry's name (an FX drawer preset only when it comes out for the drawer the slot holds), the entry's
   * devices as they then name them, the versions they came from and the rows not carried. A factory preset of that
   * name there needs nothing. A record of an older form of the slot's FX drawer (olderDrawerRecord, 1.34.1) comes first:
   * its translation (sent unless the current record of its name there has its values) and the namespace the entry then
   * names, each in `drawers`.
   */
  private async olderNamed(slot: Patch, e: PaletteEntry, list: { on?: DevicePresetEntry[] }): Promise<{ presets: Preset[]; devices: Map<number, PaletteEntry['devices'][number]>; from: string[]; dropped: string[]; drawers: DrawerMove[] }> {
    const d = this.ports.device, devs = layout(slot).devs;
    const out = { presets: [] as Preset[], devices: new Map<number, PaletteEntry['devices'][number]>(), from: [] as string[], dropped: [] as string[], drawers: [] as DrawerMove[] };
    if (!d.hasPresets) return out;
    for (const x of e.devices) {
      const asm = devs[x.dev]?.asm, a = asm === undefined ? undefined : assemblyById(slot, asm);
      if (!x.name || !a) continue;
      const s = structureAndRows(slot, a).structure, ps = drawerScope(slot, a)?.structure ?? null;
      // (a record of an older form of its FX drawer, 1.34.1: translated, sent under its own name unless the current one
      // of that name there has those values, and the entry pointed at it)
      const moved = await this.olderDrawerRecord(slot, x, list);
      if (moved) {
        if (!sameQ16(moved.there, moved.put.values)) out.presets.push(moved.put);
        out.devices.set(x.dev, { ...x, structure: parseInt(s, 16) >>> 0, pstructure: moved.pstructure });
        out.drawers.push(moved);
        continue;
      }
      const named = (n: string): boolean => devicePresetName(n).toLowerCase() === devicePresetName(x.name).toLowerCase();
      list.on ??= await d.listPresets();
      if (list.on.some((f) => named(f.name) && (f.structure === s || f.structure === ps))) continue;
      if (presetsOf(slot, a).some((f) => f.factory && named(f.name) && [s, ps].includes(f.structure))) continue;
      const id = instrumentOf(slot, a);
      let source: Preset | null = null;
      for (const f of list.on.filter((f) => named(f.name))) {
        const values = await d.getPreset(f.structure, f.name);
        const q = values && { structure: f.structure, name: f.name, values };
        if (q && identityOf(presetVersion(q)) === id) {
          source = q;
          break;
        }
      }
      source ??= presetsFor(id, s).find((l) => l.older && named(l.older.original.name))?.older?.original ?? null;
      const t = source && translatePreset(source, s, id);
      if (!source || !t || ![s, ps].includes(t.preset.structure)) continue;
      const put = { ...t.preset, name: x.name };
      out.presets.push(put);
      out.devices.set(x.dev, { ...x, structure: parseInt(s, 16) >>> 0, pstructure: put.structure === s ? 0 : parseInt(put.structure, 16) >>> 0 });
      out.from.push(`${a.label || a.name} ${versionOf(id, presetVersion(source))?.tag ?? 'an older version'}`);
      if (t.dropped.length) out.dropped.push(`${x.name}: ${t.dropped.map((r) => r.label).join(', ')}`);
    }
    return out;
  }

  /**
   * Do Update palette's `items` (planUpdate's, the ones ticked): first each update (a rewrite stores its slot again with
   * today's instruments when it still holds what was read, once per slot; the presets go to the FM-1 and join this
   * browser's; the entry is put), an entry that fails taking its own writes back; then the folds, by Consolidate
   * (consolidate: the extra slots freed). The summary, one line per entry, and one Undo for all of it.
   */
  async update(items: readonly UpdateItem[]): Promise<{ entries: string[]; undo: (() => Promise<string>) | null }> {
    const why = this.blocked();
    if (why) return { entries: [why], undo: null };
    const d = this.ports.device;
    const backs: (() => Promise<unknown>)[] = [], entries: string[] = [];
    const rewritten = new Set<number>();
    for (const it of items.filter((i) => !i.fold)) {
      const at = `${it.pos + 1} · ${it.name}`, undo: (() => Promise<unknown>)[] = [];
      try {
        const r = it.rewrite;
        if (r && !rewritten.has(r.slot)) {
          const held = await d.readSlotBin(r.slot);
          if (!held || !sameBytes(held, r.was)) {
            entries.push(`${at} left as it is: slot ${r.slot + 1} changed since it was read`);
            continue;
          }
          await d.uploadSlot(r.slot, r.label, r.patch);
          this.structures.delete(r.slot);
          rewritten.add(r.slot);
          undo.push(async () => {
            await d.uploadSlotBin(r.slot, r.label, r.was);
            this.structures.delete(r.slot);
            rewritten.delete(r.slot);
          });
          this.ports.banked?.();
        }
        const sent = await this.sendPresets(it.presets.map((q) => ({ name: q.name, preset: q })), undo);
        if (sent.lost.length) {
          for (const b of undo.reverse()) await b();
          entries.push(`${at} left as it is: the FM-1 could not take ${sent.lost.map((l) => `preset ${l.name} (${l.why})`).join(', ')}`);
          continue;
        }
        if (it.presets.length) {
          const since = Date.now(), was = keepUserPresets(it.presets), put = it.presets;
          undo.push(async () => { replaceUserPresets(put, was); forgetReplaced(put, since); });
        }
        const before = this.entries[it.pos];
        if (it.entry) {
          this.byHash.set(paletteHash(it.entry), it.entry);
          await d.putPaletteEntry(it.pos, it.entry);
          if (before) undo.push(() => { this.byHash.set(paletteHash(before), before); return d.putPaletteEntry(it.pos, before); });
          if (it.rewrite) this.keepCopy(it.rewrite.slot, it.rewrite.label, it.rewrite.patch);
        }
        backs.push(...undo);
        entries.push(`${at}: ${it.says}`);
      } catch (e) {
        for (const b of undo.reverse()) await b().catch(() => undefined);
        entries.push(`${at} failed: ${(e as Error).message}`);
      }
    }
    const folds = items.flatMap((i) => (i.fold ? [i] : []));
    let foldUndo: (() => Promise<string>) | null = null;
    if (folds.length) {
      const r = await this.consolidate(folds.map((i) => i.fold!));
      foldUndo = r.undo;
      for (const i of folds) {
        const s = i.fold!.step, done = r.done.includes(s.pos);
        entries.push(done ? `${s.pos + 1} · ${s.from.name}: ${i.says}${r.freed.includes(s.from.slot) ? `; slot ${s.from.slot + 1} freed` : ''}` : `${s.pos + 1} · ${s.from.name} left as it is${r.stop ? `: ${r.stop}` : ''}`);
      }
    }
    entries.sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10));
    if (folds.length || backs.length) await this.take(await d.readPalette(), false).catch(() => undefined);
    if (!backs.length && !foldUndo) return { entries, undo: null };
    const undoFolds = foldUndo;
    return {
      entries,
      undo: async () => {
        try {
          const folded = undoFolds ? await undoFolds() : '';
          if (folded.startsWith('Undoing')) return folded;
          for (const b of [...backs].reverse()) await b();
          if (backs.length) this.ports.banked?.();
          await this.take(await d.readPalette(), false).catch(() => undefined);
          return 'Update palette undone: every entry, slot and preset is back as it was';
        } catch (e) {
          return `Undoing Update palette failed: ${(e as Error).message}. Check the FM-1 column and the palette`;
        }
      },
    };
  }

  /** the editor's own version that sounds as `patch` (a slot's patch with its entry applied) plays: the same patch
   *  (samePatch) and binary but for the preset names its cards show, its pattern origins, and its tempo and patterns,
   *  which a palette entry takes from the slot (presetFit: they make no other sound in the palette, owner 2026-11-24),
   *  so a switch to it opens that candidate. A copy, or null */
  private ownVersion(patch: Patch): Patch | null {
    const d = this.ports.device;
    let bin: Uint8Array;
    try {
      bin = d.encodeFor(patch);
    } catch {
      return null;
    }
    for (const v of this.ports.versions()) {
      if (!samePatch(v, patch)) continue;
      const q = structuredClone(v);
      q.name = patch.name;   // (the same as the FM-1 keeps names)
      for (const a of q.assemblies ?? []) {
        const n = assemblyById(patch, a.id)?.preset;
        if (n) a.preset = n;
        else delete a.preset;
      }
      takeTempoAndPatterns(q, patch);
      try {
        if (sameBytes(d.encodeFor(q), bin)) return structuredClone(v);
      } catch {
        /* over the FM-1's budget: not what it plays */
      }
    }
    return null;
  }

  /** the copy of `p`'s patch that its slot holds byte for byte (SLOT_GET; firmware that cannot send a slot back: none):
   *  the editor's own version first (versions: the patch on screen, the current patch, the candidates: a sound added from
   *  a candidate has no other copy), then a saved patch of the slot's name or the name before its number, then the copy
   *  this browser kept of the sound it put there (a candidate gone since, another patch opened since). The slot's bytes,
   *  when read, go into `bins` */
  private async exactCopy(p: PalettePos, bins = new Map<number, Uint8Array | null>()): Promise<KnownCopy | null> {
    const d = this.ports.device;
    if (p.state !== 1 || !d.readsSlots) return null;
    const known: KnownCopy[] = [
      ...this.ports.versions().map((v) => ({ name: '', patch: v, factory: false })),
      ...this.ports.candidates().filter((c) => deviceName(c.name) === p.name || isNumbered(p.name, deviceName(c.name))).map((c) => ({ name: c.name, patch: c.patch(), factory: !!c.factory })),
      ...this.copies.filter((x) => x.slot === p.slot && x.name === p.name).map((x) => ({ name: '', patch: x.patch, factory: false })),
    ];
    const fits: { c: KnownCopy; bin: Uint8Array }[] = [];
    for (const c of known) {
      try {
        const bin = d.encodeFor(c.patch);
        if (bin.length === p.len) fits.push({ c, bin });
      } catch {
        /* over the FM-1's budget: not a patch it plays */
      }
    }
    if (!fits.length) return null;
    const held = await d.readSlotBin(p.slot).catch(() => null);
    bins.set(p.slot, held);
    return (held && fits.find((x) => sameBytes(held, x.bin))?.c) ?? null;
  }

  /**
   * The FM-1 plays position `pos` under Live (`now` the read that said so): a switch opens its copy, or the slot read
   * from the FM-1 without one, without sending it back (Live goes on), or turns Live off with neither. A position that
   * holds the editor's patch (`at`: as it was when the FM-1 said it
   * plays the slot) is no switch: the FM-1 saved the patch it played from the editor there (HOME + a black key held,
   * #1244), so the editor keeps its patch and Live rather than open a copy of that name and length, which can be an older
   * one, or turn Live off for want of one. A position that holds anything else is a switch, whatever made it. A newer
   * report that overtakes it follows the same position in its place (unfollowed).
   */
  private async follow(now: PaletteNow, pos: number, at: Patch): Promise<void> {
    const p = now.positions[pos];
    this.unfollowed = pos;
    const mine = await this.holds(pos, at);
    if (this.taken !== now) return;   // (a newer palette came meanwhile: it follows on its own)
    if (mine) {
      this.unfollowed = null;
      this.keepCopy(p.slot, p.name, at);   // (the FM-1 stored the editor's patch there: a switch back opens it)
      return this.ports.kept({ slot: p.slot, name: p.name, bin: mine, patch: structuredClone(at) });
    }
    const opened = await this.open(pos, true, () => this.taken !== now, `FM-1 switched to palette ${pos + 1}`);
    if (this.taken !== now) return;
    this.unfollowed = null;
    if (!opened) this.ports.liveOff(`FM-1 switched to palette ${pos + 1} · ${p.name}: no copy in this browser, so Live sync is off`);
  }

  /** position `pos` plays `patch` as it is: its entry sets nothing on it, and its slot holds it byte for byte (SLOT_GET;
   *  firmware that cannot send a slot back: never): the slot's bytes, else null */
  private async holds(pos: number, patch: Patch): Promise<Uint8Array | null> {
    const d = this.ports.device, p = this.now?.positions[pos], e = this.entries[pos];
    if (!p || p.state !== 1 || !e || !d.readsSlots) return null;
    let bin: Uint8Array;
    try {
      const applied = structuredClone(patch);
      applyEntry(applied, e);
      bin = d.encodeFor(patch);
      if (bin.length !== p.len || !sameBytes(d.encodeFor(applied), bin)) return null;
    } catch {
      return null;   // (over the FM-1's budget: not the patch it plays)
    }
    const held = await d.readSlotBin(p.slot).catch(() => null);
    return held && sameBytes(held, bin) ? held : null;
  }
}

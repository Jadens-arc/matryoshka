// SPDX-License-Identifier: GPL-3.0-only
// What changed since the last visit: the About card links to this version's release notes, and someone who used an
// earlier version sees a card once with the main changes of the new one (a minor or major version: a patch release
// shows nothing). A first visit shows nothing; the tutorial's welcome is for them.
import { version } from '../package.json';

const REPO = 'https://github.com/glvno/matryoshka';
const SEEN = 'matryoshka.seen-version';
/** keys that only someone who used the app before has */
const USED = ['matryoshka.patch', 'matryoshka.patches', 'modular-1.patch', 'modular-1.patches'];

/** the main changes, by "major.minor"; a version without an entry shows no card */
export const HIGHLIGHTS: Record<string, string[]> = {
  '1.35': [
    'On the FM-1, turning PRESET to an FX drawer preset with other effects now swaps the drawer to those effects. While the sequencer plays, the swap fades out and back in on the bar line.',
    'A drawer preset keeps every setting of its effects, and a swap never drops one: an effect that stays keeps its settings, one that comes in takes the preset\'s.',
    'The FM-1 keeps the definitions of your own effects that a preset needs, also after a restart. The Library\'s effects come with the factory sounds.',
    'Factory sounds version 30 carry the boot logo too. An FM-1 without them shows MATRYOSHKA in letters while it starts.',
  ],
  '1.34': [
    'Speak: a new module that says what you type, with the klatt voice on the Voices shelf. A patch with a Speak needs firmware 1.34 on the FM-1; every other patch still syncs with 1.33.',
    'Presets glide into place instead of clicking, on the FM-1 and in the editor (under Live too), and a preset on the FM-1 can hold up to 351 values with its pattern.',
    'SAVE on the FM-1 keeps your changes as presets, and the FM-1 names a sound by its presets: VELOUR BASS* while you have changed it.',
    'A palette entry keeps its patch\'s tempo (HOME + a black key held). Mute and solo a drum kit\'s rows: SEQ held + a black key mutes, + a white key solos.',
    'Factory sounds version 29 for firmware 1.34: Cassia 1 gets Duck and drawer Drives a dc row, both off. Patches load faster.',
  ],
  '1.33': [
    'Update your FM-1 to firmware 1.33 before you sync it with this editor: install it from Install firmware. Until then the editor says "update it to sync".',
    'Sidechain across two FM-1s: ARP on a drum kit switches SC OUT on, and Duck in an instrument\'s FX drawer ducks it on every kick (factory sounds version 28).',
    'Dilla mode: record with QUANTIZE OFF, then FEEL, a late snare row and HUMAN. Flams in Steps, and the 909 Kit refitted around them.',
    'On the FM-1\'s SEQ page: K1–K4 set length, rate, swing and gate; SEQ + a white key solos; hold PLAY and tap GLO for the tempo; SEQ + ALGO shifts the pattern. Turn knobs while REC records to lock steps live. Tie a note round the loop onto its own step and it drones, on the piano roll too.',
    'Every cable can have its own gain and offset, a Wavetable can play your own frames, and saving under a name in use replaces it, with Undo.',
  ],
  '1.32': [
    'Meridian 8 has the Landscape NOON\'s patch points: cable an LFO into odd cv or a Steps track\'s trig into a gate (factory sounds version 27).',
    'Every jack sits on its card\'s edge, however many: inputs on the left, outputs on the right and along the bottom. Zoomed out to the sliders level, cards show only their wired jacks.',
    'MPE is OFF, AUTO or ON (MENU > MIDI 2/4 on the FM-1): AUTO turns it on when your controller announces MPE. Poly aftertouch now plays each key\'s voice.',
    'Fixed on the FM-1: the crackle while a Drive\'s SYM is up. MASTER now holds steady at rest and changes smoothly when you turn it.',
    'Cable a Voicing into a plain patch and the editor makes the voices for you, with Undo.',
  ],
  '1.31': [
    'Update your FM-1 to firmware 1.31 before you sync it with this editor: install it from Install firmware. Until then the editor says "update it to sync".',
    'Oracle V, Cassia 1, Silver Box and Algo Four now follow how hard you play (factory sounds version 26); Velocity to level makes every patch follow it, off as made.',
    'Zoom far out: cards keep their controls, then show their names, then each assembly as a block. Zooming and playing big patches is faster.',
    'New: the Stereo utility module, Widen in Consolidate, and MPE (experimental, off by default).',
  ],
  '1.30': [
    'Update your FM-1 to firmware 1.30 before you sync it with this editor: install it from Install firmware. Until then the editor says "update it to sync".',
    'New: the DX7 module. Import a DX7 SysEx bank onto its card, or try our own voices and the DX7 Piano example; on the FM-1, K1 on its operator page picks the operator.',
    'Black keys 1 to 11 play drum sounds: Verona Drum 1\'s hi-hats are on keys 9 and 10.',
    'Tidy lays a patch out along its signal, and Consolidate turns extra palette patches into presets.',
  ],
  '1.29': [
    'Update your FM-1 to firmware 1.29 before you sync it with this editor: install it from Install firmware. Until then the editor says "update it to sync".',
    'Any sound can be the carrier in an FM patch: cable a modulator into the Freq shifter\'s new pm input, with shift at 0 Hz. Try the new Library voice wavetable fm.',
    'An effect\'s page on the FM-1 says NAME OFF in its header while the effect is off.',
  ],
  '1.28': [
    'Update your FM-1 to firmware 1.28 before you sync it with this editor: install it from Install firmware. Until then the editor says "update it to sync".',
    'Inversion keys on the Harmonizer: turn on its inversion keys row (INVKEYS on the FM-1) and the three highest keys, F, F♯ and G, choose the 1st, 2nd and 3rd inversion of the chord.',
    'SEL on the FM-1 switches an effect on the canvas on and off, as it does for an effect in an FX drawer.',
  ],
  '1.27': [
    'Update your FM-1 to firmware 1.27 before you sync it with this editor: install it from Install firmware. Until then the editor says "update it to sync".',
    'Stereo modules: the ST button on a Filter, VCA, Mixer, Drive, Compressor and other in-line modules plays left and right with one set of knobs. The Delay, Reverb and Chorus take a right input r.',
    'A patch can have up to 254 modules on the FM-1, and a pattern up to 256 notes. Pattern 1 goes to the pattern store when the patch runs out of room.',
    'The 909 Kit has an FX drawer with Drive and Reverb, off: the FX button opens them.',
    'P-lock paging: hold a step on the drum grid and turn ALGO to see the device\'s real pages; let go to return to the grid.',
  ],
  '1.26': [
    'The palette: up to 8 sounds to switch between on the FM-1. Hold HOME and hold a black key for a second to save the sound playing there; hold HOME and tap it to switch, on the next bar line while playing, with a short fade. The editor shows the 8 chips at the bottom of Sound design; drag patches onto them.',
    'Patterns 2 to 64 live in the FM-1\'s pattern store, so a patch no longer fills up with patterns. SEQ + SEL on the SEQ page lists the stored patterns to load one. The bank has 48 slots.',
    'Double a pattern: hold SEQ and press OCT+ on the FM-1, or press ×2 on a Steps card.',
    'The 808 Kit and the 909 Kit are one card and one device, with their sequencer inside. A row a cable sets now says SET BY on the FM-1.',
    'Install firmware 1.26 from Install firmware: it checks your bank first, installs the screen font right after the firmware, and warns before you go back to older firmware, with a backup of your bank.',
  ],
  '1.3': [
    'A big UI overhaul on the FM-1: paging is 6x faster, knobs answer 29x faster, and the header always shows your patch, device and page. Install the new firmware from Get started → Install firmware.',
    'Sandbox mode: a patch too big for the FM-1 plays here with no limits, and your FM-1 becomes its controller.',
    'XL patches: browser-only versions of the factory patches modeled on synths too big for the FM-1, faithful to the original architecture. In Open, each sits right under its FM-1 version.',
    'Community patches have their own section in LIBRARY.',
    'MIDI clock out (FM-1 & MIDI) keeps several FM-1s in time.',
  ],
  '1.2': [
    'One switch at the top: PATCH | EMU | LIBRARY. EMU is the FM-1 view, renamed; installing firmware is under Get started → Install firmware.',
    'LIBRARY manages what is stored: your patches, assemblies and presets, in this browser and on the FM-1, side by side. Open a patch with Open in the PATCH panel.',
    'Sequencing on the FM-1: drums on the black keys, an 8 × 16 drum grid and a piano roll on the SEQ page (SEL + a key picks the pitch); hold SEQ and press REC twice to clear a track.',
    'Every melodic factory patch has an arpeggiator (ARP) and an empty PATTERN track to fill; a new factory patch, <7PH (909 drums and an acid bass), and the first community patch, Lire + Elvira.',
    'New FM-1 firmware: quick SELECT and ALGO cards, a battery mark, and no key press lost while the screen draws. Install it from Get started; FACTORY RESET brings the new factory patches.',
  ],
};

/** "1.2" of "1.2.0" or "1.2.0-dev" */
export const minorOf = (v: string): string => v.split('-')[0].split('.').slice(0, 2).join('.');

const older = (a: string, b: string): boolean => {
  const [a1, a2] = minorOf(a).split('.').map(Number), [b1, b2] = minorOf(b).split('.').map(Number);
  return a1 !== b1 ? a1 < b1 : a2 < b2;
};

/** this version's release notes; a dev build has none yet, so the changelog on main */
export function notesUrl(v: string = version): string {
  return v.endsWith('-dev') ? `${REPO}/blob/main/CHANGELOG.md` : `${REPO}/releases/tag/v${v}`;
}

/** whether to show the card: someone who used the app before, last saw an older minor version (or none recorded:
 * versions before 1.2 kept no record), and this version has highlights */
export function shouldShow(seen: string | null, current: string, returning: boolean): boolean {
  if (!returning || !HIGHLIGHTS[minorOf(current)]) return false;
  return seen === null || older(seen, current);
}

/** read before the app writes anything, so a first visit is told apart from a returning one */
const RETURNING = ((): boolean => {
  try { return USED.some((k) => localStorage.getItem(k) !== null); } catch { return false; }
})();

/** shows the card if it is due, and records this version as seen either way; true if it showed */
export function whatsNew(): boolean {
  let seen: string | null = null;
  try {
    seen = localStorage.getItem(SEEN);
    localStorage.setItem(SEEN, version);
  } catch { return false; /* storage blocked: it could never be dismissed for good */ }
  if (!shouldShow(seen, version, RETURNING)) return false;
  const card = document.createElement('section');
  card.className = 'tutorial-offer spanel whats-new';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-labelledby', 'whats-new-title');
  const items = HIGHLIGHTS[minorOf(version)].map((t) => `<li>${t.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</li>`).join('');
  card.innerHTML = `<div class="shead"><span class="mtag mod">NEW</span><span class="stitle" id="whats-new-title">Matryoshka ${minorOf(version)}: what’s new</span></div>
    <div class="tutorial-body"><ul>${items}</ul>
    <div class="tour-actions"><button type="button" class="primary">Got it</button><a class="btn" href="${notesUrl()}" target="_blank" rel="noopener">All changes ↗</a></div></div>`;
  const onKey = (ev: KeyboardEvent): void => { if (ev.key === 'Escape') close(); };
  const close = (): void => { card.remove(); document.removeEventListener('keydown', onKey); };
  card.querySelector('button')!.onclick = close;
  document.body.append(card);
  document.addEventListener('keydown', onKey);
  card.querySelector('button')!.focus();
  return true;
}

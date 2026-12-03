# Vocabulary

Terms Matryoshka uses in a specific sense. One `### Term` heading each, in alphabetical order, defined in one or two sentences of plain words. A row that uses a term in bold links here. This file is written last: its terms come from the rows.

### Amendment

An in-place change to a row whose ruling still stands but whose facts moved. Written into the Decision cell as `**Amended <date> (<who>):**`.

### Arm

To make a device with a keys input hear Main's keys, cable or not. Several devices can be armed at once (a layer, or a split by their key ranges); while any is armed, only armed devices hear Main, and while none is, the cables decide. Arming reroutes only Main: other key sources keep playing what they drive. A device whose keys come through a track or an Arpeggiator arms them with it, so the keys reach it the way its cables take them. An Arpeggiator alone is not armed, and neither is an engine that no keys cable reaches. A Voicing set to its own MIDI channel hears that channel whatever is armed ([D-1367](link-and-midi.md#D-1367)).

### Arrange mode

The collapsed assembly card's mode (card menu "Arrange the card") where its rows and jacks are dragged into columns, headings, groups and spans.

### Assembly

A reusable nested building block of modules whose collapsed card shows only what it exposes. Avoid: macro, group, sub-patch.

### B side

A second set of parameter values for the same modules and cables; patch morphing fades between the patch and its B side.

### Band

How close an FM-1 factory instrument can come to full parity: `fit: full`, `reachable`, `tight`, `xl-only` or `unmeasured`. A script works it out from the instrument's full-parity cost and writes it on the instrument's sub-issue of issue #375 ([D-149](releases.md#D-149)).

### Bank

The FM-1's patch slots, its only patch list: 60 slots with the [pattern store](#pattern-store), 64 on an FM-1 without one. PRESET steps the occupied slots. The editor keeps one bank, its offline copy in the browser (several named banks: issue #220).

### Blueprint

A chain kept under a name in this browser from Quick patch. Stamping it makes its cards again, wired, as one undo step.

### Blurb

A factory engine's one-line description in the owner's wording, kept on the assembly definition.

### Boot check

`npm run emu:boot`: a firmware build run in the emulator for about 30 seconds. It checks that the build starts, draws its home page, makes sound from a key, enters update mode, answers the editor's HELLO, and answers the update handshake. Far shorter than the full emulator checks, it is enough only for the test rig while the owner iterates ([D-123](releases.md#D-123)).

### Browser-only ability

Something only the browser's engine can do, such as a Delay time past 700 ms on a morph B side. A patch that uses one is over the FM-1 budget, so it is a sandbox patch. `browserOnly` in `web/src/patchbin.ts` lists them.

### Budget meter

The editor's readout of how much of the FM-1's resources a patch uses; it turns red with a breakdown when the patch is over budget.

### Button kind

What a configurable patch button does in a patch: Nothing, Gate, Toggle (bypasses a module or assembly; `bypass` in code) or Page (a list of device pages).

### Candidate

A version of the patch to compare by ear, listed in the Sound design sidebar. Every candidate is alike: the one heard is the [current patch](#current-patch), and every edit goes into it at once. The patch as it was opened is candidate A, and the others are lettered B, C… in the order they are made, by Generate or Duplicate. A candidate stays until it is deleted. Each keeps a hidden original, the patch as it was made, which only revert uses. The candidates of one patch form its [candidate set](#candidate-set). They are never saved in the patch. The code calls them snapshots (`Snapshot`). Not the same as the [B side](#b-side) of patch morphing.

### Candidate set

The [candidates](#candidate) of one patch, kept in this browser (IndexedDB) and put away when another patch opens. Opening the patch again brings its set back. A set holds up to 32 candidates, and the browser keeps the sets of the 8 patches opened most recently. `CandidateSet` in the code.

### Capability

An ability an assembly exposes through a checkable contract, such as processing audio or playing patterns. In the capability design, an assembly can satisfy several contracts or none; they do not prescribe its place in the patch.

### Card row

A parameter an assembly promotes to its collapsed card; the card rows are what the FM-1 player and presets change.

### Card rows

The parameters an assembly promotes to its collapsed card; they are what the FM-1 player can change.

### Chord button

One of a [Harmonizer](#harmonizer)'s seven buttons that pick the chord its keys play: maj, min and dim pick the chord's kind, and sus2, sus4, 7 and 9 add notes to it. On the FM-1 they are its seven lowest keys ([Side layout](#side-layout)); from a MIDI keyboard they are the seven keys under the Harmonizer's split.

### Collapse

Folding an expanded assembly back into one card. Also called closed in the model.

### Commands

The searchable list of every editor action, module, assembly and patch, opened with `/` or Ctrl/Cmd+K. Avoid: command palette, palette (the palette is only the palette of sounds).

### Comment box

A box of free text on the editor's canvas, like a Max comment. It has no ports, is saved in the patch, and the FM-1 never gets it.

### Community shelf

Opt-in patches in Library > Community, including submitted patches and archived factory data. Each keeps its author, source and licence; adding an entry makes it available in Your patches and Commands.

### Compiled assembly

A factory assembly the FM-1 runs from C code made ahead of time (`firmware/src/aot_gen.h`), not on the engine's interpreter. It sounds the same, bit for bit, and takes less CPU. The FM-1 runs an assembly this way only when the patch holds it unchanged.

### Content-only release

A release that changes the factory region's image and not the firmware, so a factory preset or a factory patch outside the firmware tier changes without a firmware release ([D-1154](releases.md#D-1154)).

### Controls sheet

The FM-1's list of the controls that work in its current state, drawn as a card over the dimmed screen. Pressing OCT- and OCT+ together opens it ([D-245](device-ui.md#D-245)).

### Controls strip

A band under the emulated FM-1 in the [Emulator view](#emulator-view) that shows, in big type, the controls for what the FM-1 is doing now. It is made from the same table as the [controls sheet](#controls-sheet). While a button is held it shows what that button does with the other controls.

### Course

The whole tutorial as data: every chapter and step in `web/src/tutorial/course.json`.

### Current patch

The patch being worked on: the [candidate](#candidate) heard, with its latest edits. No candidate is special; a switch makes another candidate the current patch. Save, Store, Send, Share, the palette and the other exits take it.

### Cursor entry

Recording in the editor with the transport stopped: the keys held together fill the cursor's step, then the cursor moves on. The FM-1's counterpart is step record. Formerly called step entry.

### Decider

The person whose call a ruling is. Named in a `Proposed` status, in a subject file's current-state paragraph, or by default in [D-011](process.md#D-011).

### Dedicated input

An input a parameter is permanently wired to (a VCA's `cv`, a filter's cutoff `cv`); it cannot be disconnected.

### Demo set

In firmware 1.25 and its editor, a factory patch's patterns, pattern links, songs and pattern-1 origins as the patch shipped up to 1.24.1, kept in the factory region and loaded back into the patch in one step: SEQ held + SEL on the FM-1, or `demo set` on a Steps card in the editor. Firmware 1.26 and its editor have none ([D-840](steps.md#D-840)). Not the factory set, which is the list of factory patches a release installs ([D-887](patches-and-presets.md#D-887), [D-1020](patch-format.md#D-1020)).

### Derivative artifact

A document generated from this repository for someone: a PDF, a deck, a summary. Named by date and topic, bannered as generated and stale after a day, never committed.

### Device

A top-level module or assembly as the FM-1 player sees it, paged by SELECT, its card rows edited by K1..K4. Main is the first device and Output the last; Steps tracks are devices too. Avoid: device for the FM-1 itself (say "the FM-1").

### Device extras

The format 34 binary section after the device pages: per device its driving Steps track, structure fingerprint and remembered preset name.

### Device form

The form of a patch the engines and the FM-1 run (`deviceView`), in which every Voicing module becomes a Part module in each poly group it drives.

### Display

An editor-only row a module can have (a scope screen, an envelope shape); it is not a parameter.

### Drone

A note of a **Steps track** tied across the loop point back onto its own step: it starts once and holds while the track plays, never starting again (issue #384).

### Drum map

A module that sends each key to its own row's gate (mapped voicing), as a drum engine picks its drum.

### Drum-grid track

A **Steps track** that plays a **Drum map**: the FM-1's SEQ page shows it as a grid of the map's rows, and the editor's piano roll lists those rows, instead of a piano roll of pitches.

### Edit binding

Main's K1..K4 are bound to the rows of the page in focus; they edit those rows and are not signals in the patch.

### Effect memory

The FM-1's RAM for the lines of its line-type modules: every Delay, reverb, chorus, string, comb, Granular and Limiter. It is two areas, divided when a patch loads: what the patch's memory arena has left after its module copies, signal buffers and parameter values, and about 26 KB of other RAM. A patch fits only when every line does. A Delay's line holds its length, or two or four times that at a lower rate. The editor's budget shows how much a patch takes and which module takes what.

### Embedded card

A whole device inside an assembly shown as a card of its own on the assembly's collapsed card, beside the assembly's exposed rows. In an ordinary assembly its cables stay free and the FM-1 shows it as pages of the assembly. The [FX drawer](#fx-drawer) is the special case.

### Emulator view

The EMU view of the editor's top switch: the FM-1's firmware UI compiled to WebAssembly, running in the browser (`#emu`). Also called the FM-1 view or the FM-1 tab.

### Engine

An assembly that takes keys and makes audio: its voicing turns the keys into notes for its voices. It can be a device or sit inside one, and a patch can hold several. Avoid: machine, patch (an engine is never a whole patch).

### Engines shelf

The derived first shelf of the assembly browser and Commands, listing every engine.

### Environment

The patch's devices seen as a rack of equipment, from Main to Output; the ENV button opens it on the FM-1, and in the editor the canvas is the environment. Presets are picked and rows armed there. Avoid: rack, mixer, set list.

### Expand

Unfolding an assembly card into a frame around its member cards. Also called open in the model.

### Factory patch

A patch selected to ship as a default with the editor and firmware. The first boot of an empty store and explicit factory reset write the bundled defaults into the bank; a candidate under evaluation or an archived Community entry is not a selected default.

### Factory region

The factory content installed into the FM-1's flash outside the firmware: the factory patches not in the firmware tier, every factory engine preset and the factory drum patterns. It sits in the 18 sectors 0xEA000 to 0xFBFFF, and the editor or `tools/fm1_install.py` installs and updates it ([D-179](firmware-install.md#D-179), [D-1020](patch-format.md#D-1020)).

### Fallback patch

`FALLBACK_PATCH`, one small patch compiled into the firmware (saw into VCA with an ADSR), played when a slot does not load and in safe mode.

### Fill

A performance control for **trig conditions**: while it is held, notes with the FILL condition play and notes with NOT FILL rest. On the FM-1 it is SEQ held, then FX held; in the editor, a **Steps track** card's fill button ([D-830](steps.md#D-830)).

### Firmware tier

The factory patches compiled into every firmware, which play even without the factory region: those at full parity with their hardware and with the full FX rack, listed in `web/src/factory-tiers.ts` ([D-179](firmware-install.md#D-179)).

### Fixed button

A panel button whose job the firmware sets (GLO, SEL, ENV): a patch cannot give it a Toggle or Page role.

### Fixed point

Integer arithmetic with an implied binary point (Q16.16: 1.0 = 65536); the FM-1 has no floating-point unit.

### Flam

One note of a **Steps track** played twice: on its time, and again its track's FLAM interval later, from 10 to 38 ms. The second hit comes at most one step after the first ([D-1550](steps.md#D-1550)).

### Flaws

Per-part offsets of a poly assembly (detune, drift, brightness, envelope times, level) that make its voices differ like analog voice cards.

### FM-1 chip

The status-line indicator that shows the editor's link to the FM-1 (not connected, synced, not synced, patch too big to sync) and opens FM-1 & MIDI.

### Font area

The 10 flash sectors outside the firmware that hold the screen type's larger sizes, from 1.26. The installer writes them after the firmware, and without them the FM-1 shows only its small type ([D-184](firmware-install.md#D-184)).

### Format 35

The binary patch format that added the PD Osc, Env 8 and Selector modules, the parameters appended to existing modules, and the device page row extras ([D-266](patch-format.md#D-266), [D-267](patch-format.md#D-267)). The current format is `VERSION` in `web/src/patchbin.ts` and `ENG_PATCH_VERSION` in `firmware/src/engine.h`.

### Forwarder

The page at the old GitHub Pages address: it sends visitors to the Cloudflare site and offers to bring their browser data along.

### Full-parity cost

What an FM-1 factory instrument would take of the FM-1 with every open gap closed: its CPU estimate, its modules and its bytes. It is the factory patch or XL measured at the original's voice count, plus each gap that patch lacks, plus the estimated cost of each engine feature the instrument waits for.

### FX drawer

A tray of audio effects that slides out from an instrument card, neutral and raised like the card's own material. It holds the instrument's effects in signal order, and the editor wires them as one stereo chain itself, so the chain never goes silent. It belongs to the instrument: its presets include it, and on the FM-1 each effect in it is a device right after the instrument. An [Output drawer](#output-drawer) is the patch's own.

### FX plug

The closed [FX drawer](#fx-drawer): a tab on the instrument card's edge that covers only the output jacks the chain uses and lists the chain, each effect with its ⏻ and a mini bar of its mix, with a level meter. On a narrow canvas it is a small plug, with the chain on a strip under the card. Its other outputs stay free. When those jacks are not side by side, a window shows the free jack between them.

### Global

Belonging to the FM-1, not to any patch (the MENU, which GLO opens). Avoid: global for the patch's own tempo, morph and arpeggiators. The one exception is the [global tempo](#global-tempo).

### Global tempo

The one tempo every patch plays at while GLO > PANEL > TEMPO is GLOBAL, as made. It belongs to the FM-1 and to the editor, not to a patch: changing the patch leaves it. Each patch still keeps its own tempo, which plays while TEMPO is PATCH. Avoid: the patch's tempo, for this one.

### Golden kit

A small test patch that `tools/golden.sh` renders in both engines to check they agree.

### Group

Up to four card rows shown as one FM-1 page; groups fill in fours inside a section.

### Grouped order

The one order of devices shared by editor and firmware: Main; each Steps track with its key chain in signal order (a Harmonizer or Arpeggiator that feeds the track, the track, one it plays through), followed by the devices it drives; the rest in reading order; the Output last. The reading order is where the cards sit on the canvas, so a Tidy can change it ([D-1458](device-ui.md#D-1458)).

### Guide

The GUIDE tab of the FM-1's settings menu: a text that explains Matryoshka's ideas, such as patch, preset and device. It lists no controls; the controls sheet does.

### Hard fork

A copy of a repository that goes its own way for good: it takes no regular updates from the original and sends none back.

### Harmonizer

A module between the keys and an engine that plays a whole chord from one key, with that key as the chord's root, after the Telepathic Instruments Orchid. Its [chord buttons](#chord-button) pick the chord.

### ID block

The range of `D-###` numbers a subject file owns, declared under its title. A file that fills its block gets a second one. The ID alone tells you which file a row lives in.

### Identity

The product string a firmware reports over USB MIDI (`FM-1_<n>`, or `ota-FM-1_<n>` for an update loader); the app and installers use it to tell firmwares apart.

### Idle part

A part of a poly group that is released, has finished its envelopes and stayed silent a whole block; both engines skip it until a note reaches it.

### Install panel

The editor's firmware install page, shown as a panel over the main area and closed with its Close button (`#flash`). It is not a view of the top switch. Also called the Flash view or the Flash tab.

### Instrument identity

What makes an instrument the same instrument across its versions, so its presets stay with it ([D-1650](patches-and-presets.md#D-1650)): a factory instrument's (`f:` and its engine's name), one first seen as a structure of its own (`s:` and that structure's fingerprint), or one the user forked with "Save as new instrument" (`u:`). Not the [Identity](#identity) a firmware reports. Avoid: instrument ID, engine ID.

### Instrument version

One [structure](#structure) an [instrument identity](#instrument-identity) has had, known by its [structure fingerprint](#structure-fingerprint): a factory release's, an archived Community original's, or one a structural edit of the user's made. It is tagged with the release it shipped in where known ("v1.13"), else with its place in the list ("v3"). Avoid: revision, edition.

### Inversion key

One of a [Harmonizer](#harmonizer)'s three keys that set the chord's inversion, the 1st, the 2nd or the 3rd, while its `invkeys` row is on. On the FM-1 they are its three highest keys, F, F♯ and G at the right edge ([Side layout](#side-layout)); from a MIDI keyboard they are the notes 17 to 19 semitones over the Harmonizer's split, F5 to G5 as made.

### Kept copy

A stored pattern in the [pattern store](#pattern-store) that the user keeps under its own name, made by FX + SAVE on the FM-1 or Keep a copy in the editor (firmware 1.26). No patch has to link it. The FM-1 never frees it and never writes over it; only Delete removes it.

### Key source

What feeds an engine its keys from outside it: Main (the panel keys and MIDI), a Steps track, an Arpeggiator, a Harmonizer. Never part of an engine. Avoid: driver, controller.

### Keys in

The note-on / note-off input of a Steps track, carrying keys like Main's; Steps passes them through to keys out.

### Keys out

The note-on / note-off output of a Steps track or Main that plays an instrument.

### Lesson editor

The dev-server-only page (`/lesson-editor`) where the course is written and saved.

### Level row

The [**card row**](#card-row) of a factory [**engine**](#engine) that sets the level of its whole output, after any drive or distortion, so turning it changes how loud the engine is and nothing else. Some engines have two, one per output channel or per half of the output mixer, which move together. Each factory [**preset**](#preset) stores its own value, which is how the presets of one engine play at about the same loudness.

### Library

The editor's view for managing what is stored, in the browser and on the FM-1 (`#library`). Its sections are Patches, Assemblies and Presets; Patches and Presets show this browser and the FM-1 side by side. It opens nothing.

### Live

The editor–FM-1 sync. While it is on, the FM-1 plays the editor's patch and edits go both ways. Also called sync.

### Live take

Recording while the transport runs: played notes land on the nearest step and overdub the track.

### Living list

An issue kept open to collect many related gaps or checks in one place, such as issue #375, the FM-1 parity gaps. Agents read it before planning instead of auditing again.

### Macro

A module (format 29) holding one value 0..1 on one output; old knob cables migrate to Macro modules in a "Macros" assembly.

### Main

The FM-1 panel module (type `fm1`), the patch's only source of keys and MIDI.

### Main dock

The panel under the canvas where the patch's one Main module lives: knobs, device and page pickers, the FM-1's buttons.

### Master EQ

The FM-1's own three-band equalizer on its speaker and headphone jack: a setting of the FM-1 (GLO › EQ), not part of any patch, so it shapes every patch the same way. It is not a stage of a [master FX bus](#master-fx-bus).

### Master FX bus

An editable assembly of ordinary modules between an instrument and Output, with one to four present stages in Drive, Chorus, Delay, Reverb order, found by its graph, grouping and control bindings. It is the shape of patches before format 66. The editor turns one into an [FX drawer](#fx-drawer) or the [Output drawer](#output-drawer) when it opens the patch, and the FM-1 still plays it in a format 55–65 patch.

### Master channel

In an [MPE zone](#mpe-zone), the channel whose pitch bend and controls apply to every note: MIDI channel 1 in the lower zone.

### Matrix pin

One of the Matrix module's 16 amounts, from −1 to 1, that sets how much of one input goes to one output. Not a [Pin](#pin), the hidden parameter input p1 or p2 every module has.

### Member channel

In an [MPE zone](#mpe-zone), one of the channels a controller sends a single note on, so that the note's own pitch bend, pressure and timbre (CC 74) move only that note.

### Micro timing

How far one note of a **Steps track** plays off its step: up to 23 twenty-fourths of a step early or late. An early note on a pass's first step plays at the end of the pass before when the pattern plays again ([D-832](steps.md#D-832)).

### MIDI learn

Teaching a card row to follow one control of a MIDI controller: a control change (CC) number or pitch bend. The editor or the FM-1 waits for the control that moves, and from then on that control moves the row. The patch keeps what it learned, so the FM-1 plays it on its own too.

### MIDI profile

A per-firmware table that turns a connected FM-1's MIDI messages into panel inputs, so the web app can follow any firmware.

### MPE

MIDI Polyphonic Expression: a way of sending MIDI where each held note gets its own channel, so each note can bend, swell and change tone on its own. Experimental on the FM-1 and in the editor, with three choices: OFF; AUTO, on while the controller says it plays MPE (its MPE Configuration Message); and ON.

### MPE zone

The channels an [MPE](#mpe) controller uses: one [master channel](#master-channel) and a range of [member channels](#member-channel). The lower zone has master channel 1 and member channels from 2 up.

### Mutate result

A [candidate](#candidate) that Generate made, or that Mutate or Randomize changed last, until a save stores it under a name. While it differs from the presets its [sound name](#sound-name) comes from, an icon follows that name: a seedling for Mutate and Generate, dice for Randomize. Saving one always asks for a name. `Snapshot.grown` in the code.

### Not yet settled

The list at the end of every subject file: questions we know we have not answered, each with the ticket where it is being worked. Not rows; no IDs.

### Nudge

A short message in the FM-1's header (at most 26 characters) that says why a control did nothing where it was pressed, and where to go instead.

### Offline copy

The bank as the editor keeps it in the browser (`matryoshka.bank`): what Send bank to FM-1 writes, and what the Library's FM-1 column shows while no FM-1 is connected.

### Older-version preset

A [preset](#preset) made on another [instrument version](#instrument-version) than the one a card has: listed there, translated as it loads, and marked as made on that version until it is saved again or updated ([D-1654](patches-and-presets.md#D-1654)). Avoid: legacy preset, migrated preset.

### Output drawer

The [FX drawer](#fx-drawer) of the patch rather than of an instrument: one at most, in front of the Output module, for effects several instruments share. It is saved with the patch and never in a preset.

### Output range

What values a module output's signal takes, said in words and numbers: −1..1 for an LFO, 0..1 for an envelope, 1 per octave for a pitch. The editor shows it when the pointer is over an output or a cable.

### Over budget

A patch that exceeds the FM-1's limits (modules, cables, bytes, CPU) or uses a browser-only ability. It plays in the browser only, as a sandbox patch; the editor marks it SANDBOX.

### Overlay

Editor-only data laid over the flat module and cable list (assemblies, layout); the binary keeps only the parts the FM-1 uses.

### Page

Four rows of a device's card that K1..K4 turn at once on the FM-1.

### Palette

Up to 8 sounds collected for a project, in order, to switch among them. Each entry is a bank slot, checked by its patch's name, with every device's preset and the selected pattern. The FM-1 keeps one palette, the FM-1's palette, labelled ON THE FM-1 in the editor; HOME held with a black key switches to an entry or saves to it. The browser keeps any number of [saved palettes](#saved-palette) besides. It is unrelated to the colour palettes of the screen and the editor.

### Panel core

`firmware/src/panel.c`: the panel logic, separate from the hardware layer, shared by the device, host tests and the WebAssembly build.

### Parameter pins

The two inputs `p1` and `p2` most modules have, each with an attenuverter, routed onto parameters by a matrix.

### P-lock

A value of its own for one row of a device on one step of a Steps track's pattern (parameter lock, after Elektron's). The row plays it while the playhead is on that step and its normal value on the other steps. A knob turned while REC records writes P-locks on the steps it plays over.

### Paraphonic

An instrument with multiple independently pitched paths sharing some filter or amplitude articulation. State what is shared: a shared-filter/per-note-amplitude hybrid still gives each note its own amp envelope; a common amplitude contour does not provide independent attack and release for overlapping notes. Wanderer and Vernon 100 have two-pitch shared-articulation paths.

The engine's `paraMix` normalization is narrower: an ungated poly group mixes at 1 / cards. That implementation rule does not define every paraphonic graph or provide the membership and final-note release policy needed by a shared VCA.

### Part

The engine-only module that stands for one Voicing module inside a poly group in the device form.

### Patch

The top of the nesting: the whole stored thing (modules, cables, assemblies and values, with its own tempo, morph and arpeggiators), one bank slot on the FM-1. Its own tempo plays only while TEMPO is PATCH; otherwise the [global tempo](#global-tempo) does. Nothing contains a patch, and nothing inside one is a patch. Avoid: preset (that is one device's stored card values), program.

### Patch card

A PNG image of a patch drawn from its data, for sharing.

### Patch morphing

Fading every parameter of a patch towards its B side with Main's `morph` parameter and input.

### Pattern

One of a Steps track's note lists, numbered 1 to 64, with its own length and rate or the track's. The patch has one selected pattern number, and every track plays its pattern of that number; a track that has no pattern of that number plays its pattern 1. Pattern 1 is saved in the patch; each other pattern is saved in the patch or kept in the [pattern store](#pattern-store) and referred to by the patch.

### Pattern store

The FM-1's own store of patterns, outside the patches. A stored pattern is one pattern number across a patch's Steps tracks, with a name. A patch refers to it by a number, and loading the patch copies it in; any patch can load it. From firmware 1.26 the store holds only the user's patterns: it has no read-only factory entries ([D-1018](patch-format.md#D-1018)).

### Piano roll

A pitch-by-step grid for a Steps track's notes: the editor's drawer, and on the FM-1 a melodic track's SEQ page, 8 pitches at a time, paged by SELECT.

### Pick mode

The expanded assembly's mode (its `card · N` button) where member rows are check boxes choosing what the collapsed card shows.

### Pile

A patch whose cards mostly overlap, as one opened from a link without positions.

### Pin

One of a module's two hidden parameter inputs (p1, p2) that the editor assigns when a cable is dropped on a parameter.

### Play once

On the FM-1, a way to play the patch's pattern or song through once: one bar is counted in with a click, the pattern or each song entry plays once, and the transport stops by itself. SEQ held + PLAY starts it.

### Poly assembly

An assembly whose members run once per voice of the Voicing module that feeds it; also called a rack of voice cards.

### Port ring

Quick patch's see-through radial menu: rings of the current card's jack names round the card's name, the jacks that take a cable on the left half and the jacks that send on the right.

### Preset

A stored set of card row values for one structure; any assembly device of that structure can load it, in the editor and on the FM-1. A device has presets when some exist for its structure; a plain module never does. Avoid: variant, sound, candidate or snapshot (a version of the patch kept to compare), program.

### Preset chip

The ‹ name › control on an assembly device's card that picks one of its stored presets.

### Quick patch

The editor's keyboard way to build a patch: a radial menu in the middle of the canvas, with one field for module names, port names and typed chains and the current card's ports in rings round its name.

### Quick start

The card the FM-1 shows over its page after it starts. It lists how to move between devices, pages, presets and patches, how to set the tempo, and how to open the controls sheet.

### Ratchet

How many times one note of a **Steps track** plays inside its step, from 2 to 5, evenly spaced ([D-832](steps.md#D-832)).

### Rail

The look of a gate cable: a hollow line.

### Reference engine

The TypeScript engine in `web/src/engine.ts` and `modules.ts`; the firmware's `engine.c` is ported from it.

### Release package

The firmware package built by `release.yml` for version X.Y (`matryoshka-X.Y.fwsc` with its sidecar), the exact bytes that are device-checked, bundled with the app and attached to the GitHub release.

### Requirement

One thing a task step asks the learner to do, checked live against the patch and shown as a check box in the step's text.

### Return to stock

Installing M-VAVE's official V15 firmware, bundled with the app, in place of whatever the FM-1 runs.

### Ribbon

A cable passing an open assembly frame's border; also the three-wire look of a keys cable.

### Riff

A loop of notes (from a MIDI file) a tutorial step may store in the course. The course still validates and saves it, but nothing plays it: the tutorial has no Riff button ([D-663](tutorial.md#D-663)).

### Row

One ruling in a ledger table, with a stable ID, a Status, a Date, and a Source.

### Ruling

A choice that got a row: someone else needs to know it to do their work correctly, and it could reasonably have gone another way.

### Safe mode

A boot that plays the fallback patch compiled into the firmware and reads nothing from flash.

### Sandbox mode

The state the editor and a connected FM-1 are in when Live is on and the editor's patch is a sandbox patch. The FM-1's own sound is muted. Its keys, knobs and page buttons play and edit the patch in the browser, which makes the sound.

### Sandbox patch

A patch over the FM-1 budget: too big for the FM-1, or using a browser-only ability. It plays in the browser with no limits and is never sent to the FM-1. It is a normal patch, not an error; the editor marks it SANDBOX in gold.

### Saved palette

A palette the browser keeps, with a name ("Palette 1") and 8 positions, each empty or holding a whole sound: the patch as heard, the user presets it names and the name its chip shows. It never points at a Library patch or an FM-1 slot. It is edited in Library › Palettes, sent to the FM-1 in place of the FM-1's palette, and exported as a file.

### Second core

The FM-1 chip's other processor core (core 1). The firmware runs on core 0; the second core takes the jobs core 0 hands it, one at a time.

### Section

The rows under one card heading; it holds one or more groups.

### Selector

The control for a choice parameter: a notched groove with the jack on the live choice.

### SEQ page

The FM-1 screen, opened by SEQ, showing a track on an 8 × 16 grid. A drum track shows its Drum map rows: black keys pick rows and white keys enter steps. A melodic track shows a piano roll of 8 pitches: its keys play notes, or enter notes in step record.

### Settings record

The 65th record of the bank (`SL_SETTINGS`): the slot to boot, octave, LED mode and other FM-1 settings saved with SAVE.

### Share link

A URL whose fragment `#p=` carries the patch.

### Share sheet

The dialog that shares a patch: link, card image, Post to Reddit, file.

### Shedding

The FM-1's overload response: dropping the highest part of the busiest poly group.

### Side layout

How the FM-1's keys work while they reach a [Harmonizer](#harmonizer), after CoralFlower's layout of the same name: the seven lowest keys are its [chord buttons](#chord-button) at any octave, and every other key plays a root. Black keys 1 to 3 are maj, min and dim; white keys 1 to 4 are sus2, sus4, 7 and 9. With the Harmonizer's `invkeys` row on, the three highest keys are its [inversion keys](#inversion-key) instead.

### Sidecar

The `<package>.json` file `tools/build.py` writes next to a package: version, identity, size and sha256.

### Slop Disclosure

The About card's section of AI-usage figures: Blood (time), Sweat (human interventions) and Tears (AI spend).

### Slot

One of the bank's patch places on the FM-1, shown numbered from 01: 48 of them with the [pattern store](#pattern-store), 64 without (60 on an FM-1 whose bank was too full for 48). Program change 0 selects slot 01. A slot can hold one piece of a [stored sample](#stored-sample) instead of a patch.

### Song

A list of up to 64 entries, each a pattern number and a shift (a transpose of up to 12 semitones either way). While a song plays, each track plays one entry per pass of its own, in order, and starts again at the first entry after the last. A patch holds up to 8 songs.

### SONG page

The FM-1's page for a patch's songs, opened from the SEQ page by tapping SEL: one row per entry, the song's number, and whether the patch plays its songs or its selected pattern.

### Sound

On the FM-1, a device of a patch that plays the keys by itself, such as an instrument or a drum kit, counted together with the track or Arpeggiator in front of it. Main, a Steps track and an Arpeggiator alone are not sounds. A patch with two sounds can play them together: ENV, then SEL on each.

### Sound name

The name a sound shows in the editor: on a [candidate](#candidate) in the Sound design sidebar, on a device card's [preset chip](#preset-chip), and on a [palette](#palette) chip. It is the name of the [preset](#preset) each engine loaded, several joined with " + ", with an asterisk after a preset whose values the engine no longer holds exactly ("Velour Bass*"). An engine with no preset loaded takes the name of a preset whose values it holds exactly. With no such names, it is the patch's name, with an asterisk while the patch differs from the patch as saved. Not the same as a [sound](#sound) on the FM-1, which is a device.

### Source

Where a teammate can find the ruling being made: a pull request, an issue, a commit, a document, a meeting note. Never something only one person can open.

### Status line

The line under the deck with hover help, messages, the FM-1 budget and the FM-1 chip.

### Step record

Entering notes on the FM-1's SEQ page one step after another, the way a cursor moves through text: the keys held together become the cursor's step when let go, and the cursor moves on. REC starts and ends it while the transport is stopped, and REC held with a white key starts it on that step, stopped or playing. PLAY turns it into a live take. The editor's counterpart is cursor entry.

### Step write

Placing steps with the white keys, one key per step: on the FM-1's drum grid and on the editor's Steps card grid. It works with REC on or off, and while a live take records.

### Steps track

A Steps module: a key source that plays an engine through its keys out. It holds up to 64 patterns of notes. Avoid: sequence, and pattern for the track itself (a pattern is one of its note lists).

### Stereo module

A module that runs as two copies, L and R, with one set of parameters, switched on with the "ST" button on its card. A cable from it carries both sides. Avoid: stereo pair (two modules).

### Stored link

A share link `#s=<id>` whose patch is kept on the site because the inline link would be too long.

### Stored sample

A short mono recording kept on the FM-1 outside the patches, numbered 1 to 8, which any patch's Sampler module can play. It takes one or more [slots](#slot) of the bank.

### Structure

What makes two assemblies the same: their module types, cables, nesting and which (module, parameter) pairs are card rows; not values, positions, labels or row order.

### Structure fingerprint

A 32-bit hash of an assembly's module types, cables, nesting and card-row pairs, computed by the editor (`structure.ts`); presets are matched by it.

### Subject file

One markdown file in `docs/ledger/` covering one subject, with a current-state paragraph, a table, and a Not-yet-settled list.

### Task step

A tutorial step with requirements. A Continue step has none and only breaks up text or makes a listening pause.

### Through input

The input a bypassed module passes to its outputs: `in` by default, a mixer's `in1`, a crossfader's `a`.

### Thumb

The handle of a slider, which is also the parameter's input jack.

### Time signature

The meter every patch plays in: one of 2/4, 3/4, 4/4, 5/4, 6/8, 7/8, 9/8 and 12/8, 4/4 as made. Like the **global tempo** it belongs to the FM-1 and to the editor, not to a patch. It sets the bar that play once and REC count in and that the arpeggiator's bar rates fill. The tempo counts quarter notes in every meter.

### Tombstone

What a superseded row becomes: Status `Superseded by` the new row, Decision cell reduced to a pointer. The ID never dangles.

### Tour

The unnumbered tutorial chapter for experienced users, "Overview for advanced users".

### Trail

The list (at most 8) of screens a button press has opened; a HOME tap on one of them goes back one. On a device page a HOME tap moves between the pages instead ([D-243](device-ui.md#D-243)).

### Trig condition

A rule on one note of a **Steps track** that says on which passes of its pattern it plays: FILL, PRE (the last rule its track judged held), NEI (the same for the track before it), 1ST (the first pass), A:B (pass A of every B), or the opposite of one of them. It takes the place of the note's chance ([D-830](steps.md#D-830)).

### Unplugged

A part of a patch with no path to the Output: allowed and silent. A finished patch has none (editor-only modules such as a scope aside). Avoid: dead, disconnected (as an error).

### Untouched factory slot

A saved slot whose bytes match a bundled factory revision. Such a match does not authorize replacing its bytes or name during an update.

### Update loader

Felucca's loader (`ota-FM-1_700` for ours) that the running firmware stages during an install; it writes the flash and waits after a cut-off write for the same install to finish it.

### Update mode

An in-app mode with only USB and firmware updates running, no audio engine, left by switching the FM-1 off.

### Variation

A saved copy of the learner's patch kept by the tutorial, so work replaced by a chapter start or by Back can be restored.

### Version map

How the values of one [instrument version](#instrument-version)'s card rows become another's: for each row of the newer version, the row of the older one it takes (or a table or a line that converts it), or its default. Factory releases write one for every engine change; the editor records one for each of the user's structural edits ([D-1652](patches-and-presets.md#D-1652)). Avoid: migration table, mapping.

### Virtual cable

A dashed line the app draws to show a connection it makes for you, into the jack the connection goes to (Main's keys into an armed device's keys input that no cable feeds, a knob's target); never saved, no undo. A cable you made is solid; one the arm sends Main's keys over is drawn in the arm colour ([D-642](editor.md#D-642)). Avoid: ghost cable, route.

### Voice

What plays one note inside an engine: a gate in (usually a pitch too), audio out; a kick is a drum voice. On its own it is not an engine. Avoid: voice for the polyphony count (that is "voices").

### Voices

In the web app, polyphony (how many notes at once). Avoid: voice for a single note's assembly when the count is meant.

### Voicing

The part of an engine that turns keys into notes for its voices. Allocated voicing gives each key a free voice (one voice is monophony); mapped voicing sends each key to its own voice, as a drum engine picks its drum. Done by a Voicing module (allocated; also called "Voice allocator") or a Drum map (mapped).

### Wired

The keys' state with no device armed: Main's cables decide where the keys go. Every patch loads wired. The FM-1's footer says `KEYS WIRED`. The environment says `WIRED` on the rows of the devices the cables reach.

### XL

An archived full browser version of an instrument, named after it with "XL" ("Algo Four XL"), available through Community with its original attribution and licence. The name does not determine FM-1 eligibility; the patch’s contents determine its budget.

### Your patches

The user's own patches kept in browser storage (`matryoshka.patches`), listed in the Open picker and the Library.

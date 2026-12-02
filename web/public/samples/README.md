# Bundled samples

The samples Library › Samples offers under "Bundled sample" (docs/ledger/samples.md [D-1608](../../../docs/ledger/samples.md#D-1608), [D-1617](../../../docs/ledger/samples.md#D-1617)).

| File | What it is | Source | License |
|---|---|---|---|
| `grand-piano-c4.wav` | A Steinway Model B grand piano, C4, middle velocity, without the pedal, close microphones. Made into a 2.5 s one-shot: mono, 22,059 Hz, 16-bit, faded out over its last 0.7 s, peak at −1 dB (`web/scripts/bundle-grand-piano.ts`). | Versilian Community Sample Library (VCSL), <https://github.com/sgossner/VCSL>, `Chordophones/Zithers/Grand Piano, Steinway B/NoSus/JHPiano_NoSus_Close_C4_vl3_rr1.wav` at commit `c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e` | CC0 1.0 Universal (public domain dedication): no credit required |
| `trumpet-bb3.wav`, `trumpet-bb3.json` | A trumpet holding B♭3, loud, without vibrato. Made into a sample that loops while held: mono, 22,059 Hz, 16-bit, 1 ms in, a 0.3 s loop crossfaded in its audio over 50 ms, then the player's own breath-off after the loop end (the release point); peak at −1 dB (`web/scripts/bundle-trumpet.ts`). The JSON holds its root note (58) and points. | VS Chamber Orchestra: Community Edition (VSCO 2 CE), recorded by Sam Gossner and Simon Dalzell, <https://github.com/sgossner/VSCO-2-CE>, `Brass/Trumpet/sus/Sum_SHTrumpet_sus_A#3_v3_rr1.wav` | CC0 1.0 Universal (public domain dedication): no credit required |
| `guitar-c4.wav` | A Spanish classical guitar (nylon strings), C4. Made into a 1.6 s one-shot: mono, 22,059 Hz, 16-bit, 1 ms in, faded out over its last 0.4 s, peak at −1 dB (`web/scripts/bundle-guitar.ts`, from the FLAC converted to WAV with ffmpeg). | FreePats, recorded by roberto@zenvoid.org, <https://github.com/freepats/spanish-classical-guitar>, `samples/C4.flac` at commit `6f4eb1b092acc88f5448cea1a0001bd07b971af8` | CC0 1.0 Universal (public domain dedication): no credit required |

The synthesized trumpet is not a file: the editor makes it by additive synthesis (`web/src/sample-bank.ts`).

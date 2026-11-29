# Score format (score.mjs)

You write the music as JSON; `node {{SKILL_DIR}}/score.mjs <score.json> [--out music.wav]`
plays it and writes:

- `music.wav` — the track (instrumental, stereo, 48 kHz; the video renderer sets the loudness),
- `music.times.js` — `window.SCORE`, the music's timing for the visuals,
- a JSON report: final bpm, length, sections, drops, hits, warnings.

```json
{
  "preset": "corporate",
  "bpm": 108,
  "length": 24,
  "end": "ring",
  "seed": 3,
  "sections": [
    { "name": "intro", "bars": 2, "chords": "Am F", "play": ["pad", "arp"], "energy": 0.4 },
    { "name": "build", "bars": 2, "chords": "C G", "play": ["pad", "arp", "hats", "bass"], "build": true },
    { "name": "main", "bars": 4, "chords": "Am F C G", "play": ["pad", "bass", "arp", "drums", "lead"] },
    { "name": "outro", "bars": 2, "chords": "F G", "play": ["pad", "keys"], "energy": 0.3 }
  ],
  "hits": [
    { "at": 0.9, "sound": "whoosh" },
    { "bar": 10, "sound": "impact", "volume": 0.9 }
  ],
  "mix": { "lead": 0.5, "drums": 0.8 }
}
```

## Fields

| Field | What it does |
|---|---|
| `preset` | The sound and default instruments: **calm** (pads, electric piano, soft bass, no drums, big room — explainers, tutorials), **corporate** (pads, eighth-note bass, pluck arpeggio, light backbeat — product/business videos), **hype** (four-on-the-floor, offbeat bass, 16th arpeggio, saw lead, pumping — promos, launches, social), **cinematic** (slow pads, drone bass, toms and booms, huge reverb — trailers, reveals, emotional), **lofi** (swung drums, electric piano, warm and dusty — chill, study, lifestyle). |
| `bpm` | Tempo (default from the preset). |
| `length` | Seconds — the music is made exactly this long by nudging the tempo so the bars fit. Use the video's duration. A warning says if the tempo moved more than 15%; then change the number of bars. |
| `end` | `ring` (last chord rings ~2 s, default), `stop` (a hit and a crash on the final downbeat), `fade` (the last section fades out). |
| `seed` | Another number gives another auto melody and humanisation. |
| `sections[]` | Played in order. `bars` (4 beats each); `chords` one per bar, cycling if shorter — a string `"Am F C G"` or a list; `"Am*2"` = two bars. `play`: any of `pad`, `bass`, `arp`, `lead`, `keys`, `drums`, `hats` (hats only). `drums`: `four`, `backbeat`, `halftime`, `lofi`, `cinematic`, `none`. `energy` 0–1 (brightness, drum strength). `build: true` = tension rising through the section: snare roll in its last bar, filters opening, a riser — and the NEXT section starts with a **drop** (impact + crash). `melody`: write the lead yourself, e.g. `"E5:1 G5:0.5 A5:0.5 C6:2 r:1 B5:1"` (note:beats, `r` = rest); without it `lead` improvises a motif on the chords. |
| `hits[]` | Sound effects inside the music, at `at` (seconds) or `bar` (bar number from 0): `whoosh`, `swipe`, `riser`, `reverse`, `pop`, `click`, `tick`, `ding`, `chime`, `success`, `impact`, `boom`, `subdrop`, `crash`, `typing`, `notify`, `glitch`. `align`: `start` (default for hits), `end` (default for riser/reverse — they END at the time), `peak` (default for whoosh). `volume` 0–2. |
| `mix` | Level per instrument (default ≈ 0.5–0.9): `drums`, `bass`, `pad`, `arp`, `lead`, `keys`, `fx`. |

Chords: `C`, `Am`, `F#m`, `Bb`, `G7`, `Cmaj7`, `Dm7`, `Em9`, `Fmaj9`, `Gsus4`,
`Asus2`, `G7sus4`, `Cadd9`, `Bdim`, `Bm7b5`, `Caug`, `C6`, `Am6`, `D5`, slash
chords `C/E` (bass plays E).

## Good progressions

| Mood | Chords (one per bar) |
|---|---|
| Uplifting, pop | `C G Am F` · `F C G Am` · `C Am F G` |
| Warm, hopeful | `Fmaj7 G7sus4 Em7 Am7` · `Cmaj7 Fmaj7` |
| Serious, driving | `Am F C G` · `Am G F E` |
| Epic, cinematic | `Am F C G` slow, or `Dm Bb F C` · `Cm Ab Eb Bb` |
| Dark, tense | `Am Am Dm E` · `Cm Ab Fm G` |
| Chill, lo-fi | `Dm9 G7 Cmaj7 Am7` · `Fmaj7 Em7 Dm7 Cmaj7` |
| Calm, corporate | `Cadd9 G/B Am7 Fmaj7` |

## Writing music that fits the video

1. **Length and tempo first:** video length → `length`; pick bars so the tempo
   stays near the preset (bars ≈ length × bpm / 240). Then scene cuts land on bars.
2. **Shape follows the story:** quiet intro under the hook → build before the
   main reveal → drop exactly on the reveal (the section after `build`) → calmer
   outro under the end card. Put sections' `bars` where the storyboard's scenes are.
3. **Under a voice:** fewer instruments (pad, bass, soft drums or none), no `lead`,
   lower `energy`; the renderer ducks it under the voice anyway.
4. **Hits on the motion:** whoosh on transitions, impact on title landings,
   riser ending on a reveal — in `hits` (in time with the bar) or as separate
   `<audio data-track="sfx">` tags.

## Syncing the visuals to the music

Include the times before your script: `<script src="music.times.js"></script>`. Then:

```js
SCORE.bpm, SCORE.beat, SCORE.bar        // tempo, seconds per beat, seconds per bar
SCORE.bars      // start time of every bar   → scene cuts: --in: SCORE.bars[4]
SCORE.beats     // every beat
SCORE.kicks     // every kick drum hit       → pulse a logo/background on the kick
SCORE.snares    // every snare/clap
SCORE.sections  // [{ name, start, end, bars }]
SCORE.drops     // drop moments              → the big reveal
SCORE.hits      // [{ sound, at }]
SCORE.chords    // [{ at, chord }]
```

The template's `pulse(SCORE.kicks, t)` gives 1 on each kick and decays to 0 —
multiply a scale, glow or brightness by it in `renderFrame(t)`. Use the bar
times for scene `--in`/`--out` (write the numbers in, e.g. `--in: 7.2s`).

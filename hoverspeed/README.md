# Hoverspeed

A low-poly co-op hovercraft game. Find every goal marker in the sector, dodge
(or derez) the red patrol craft, and beat the clock — alone or with friends
who type the same room code.

Entirely client side: plain HTML + TypeScript compiled to ES modules, WebGL 1
for rendering, and nothing else at run time except pdf.js (Apache 2.0, copied into
`dist/` by the build and fetched only when a PDF of questions is dropped in). The only server involved is the
[lobbylink](https://github.com/danielrh/lobbylink) lobby at `pqrstuvw.xyz`,
which matches players by room code and then gets out of the way (game data
flows peer to peer over WebRTC).

## Build and run

```bash
npm install        # TypeScript (type checking) and esbuild (bundling)
npm run build      # src/*.ts -> dist/main.js (minified) + dist/main.js.map
npm run serve      # http://localhost:5173/
```

`localhost:5173`, `https://wolf3d59.github.io` and
`https://fireflyk64.github.io` are on the lobby
server's origin allowlist, so co-op works from any of them. Any other origin can
still play solo and use the editor.

## Hosting on GitHub Pages

The deployed site is `index.html`, `dist/main.js`, `dist/main.js.map` and
`src/`, with relative paths only, so it works from any subfolder such as
`https://wolf3d59.github.io/hoverspeed/`. The script is minified, and the
TypeScript sources are served next to it: the source map points at
`../src/*.ts`, so browser dev tools show and step through the original code.

## How it plays: words first, then a level

Every level has to be earned on the **word road** (`src/quiz.ts`), an endless
skyway taken very fast with an SAT-style sentence completion hanging over the
craft. Hold a direction and press fire to answer: **A** left turn-off, **B**
right turn-off, **C** up-ramp, **D** down-ramp, **E** (no direction) boost
straight on. The piece of road for the answer appears ahead and the craft takes
it. A wrong answer brings a red craft up from behind for one shot, and the right
word fills the blank either way. There is no clock, and nothing else on screen:
no result cards and no explanations. The last answer leads straight into the
level, and the end of the level straight back to the words.

- **How many questions:** twelve, and one more for every miss (so twelve right
  answers). If the answers look like guessing, about three more wrong than
  right, the run ends early. The numbers are at the top of `src/quiz.ts`.
- **What you earn:** a perfect run is an even chance of a **city** level, and
  every miss halves that chance; otherwise it is a **classic** level. A run that
  looks like guessing earns one flag two seconds straight ahead with one robot.
- **Misses cost health.** One miss and the level starts one hit down (a shield
  in the arenas, 15 hull in the city); two or three misses, two hits down; four
  or more, three. Supply tiles and recharges can win it back.
- **One life.** Clear the level and that kind moves on (classic counts up; the
  city grows from a few blocks and two goals to the full sector). Get destroyed
  and the same level is waiting next time. Either way it is back to the words.
- **The questions** (`src/words.ts`) were written for this game in the style of
  SAT sentence completions, on words the test favours; they are not copied from
  any test. Missed ones come back. To add your own, drop a text file on the
  menu, one question per line:
  `sentence with ___ | right word = meaning | wrong | wrong | wrong | wrong`
  (the meaning and the last two wrong answers are optional).
- **A question bank of your own:** drop a PDF export from a question bank on
  the menu (or use "Load questions") and its questions are read from it, in
  the browser, with pdf.js. Nothing is uploaded; they are kept in this browser's
  storage (IndexedDB), so each device needs the file once. While a bank is
  loaded it is what gets asked: two in three are vocabulary ("Words in
  Context"), the rest drawn at random from the other kinds (those that need a
  graph, table or underlined passage are left out). Choices keep their printed
  order (four of them: left, right, up, down), and after a miss the bank's own
  explanation stays up until fire is released and pressed again. The layout
  expected is described at the top of `src/bank.ts`.
- Co-op and the level editor go through the words too.
- **The editor is earned.** Each right answer in a run that was not guesswork
  is one credit. The editor button is grey until a whole run has been driven
  and whenever there are no credits. Adding enemies is free, and so is deleting
  buildings, walls, health and flags; adding or moving anything else costs 1;
  a new flag costs 10, removing an enemy costs 10, and so does generating or
  importing a whole level. A level can never have fewer enemies than the
  misses in the last run: the editor will not remove them, and any that are
  missing are added when the level is played. A level may have at most 15
  flags after a clean run and one fewer for each miss: the editor will not add
  more, and extra ones are left out when the level is played.

## Controls

| | Keyboard | Touch |
|---|---|---|
| Word road | hold an arrow (or none) + Space, or click an answer | tap an answer, or hold the stick (or let go) + FIRE |
| Thrust / turn | W S A D or arrows | left thumb stick |
| Strafe | Q / E | arrow rocker above FIRE |
| Fire | Space | FIRE button |
| Jump, hyperspace (classic) | J or Shift, H | JUMP, HYPER |
| Top-down / chase view | Tab | TOP button |
| Wireframe / solid | V | WIRE button |
| Mute, menu | M, Esc | buttons |

A **game controller** works throughout (standard layout, a 4% dead zone, no
curve): left stick or D-pad drives and points at answers, A or the right trigger
fires, B jumps, X or Y is hyperspace, the right stick or bumpers strafe, Start
is the menu. A on the menu starts a run, so the whole loop can be played from
the controller.

## Music

No audio files: `src/music.ts` writes a new score from a random seed every
couple of minutes (key, mode, tempo, chords, bass line, arpeggio, melody, drum
pattern, voices and the order the sections bring them in), so nothing comes
round twice (except that the first stretch of road and the first level of a
visit play the hand-written scores the game used to have). On the word road, driven by night, the scores are calm: pads, soft
bass, plucked arpeggios, a bell melody, sometimes a quiet half-time beat. In the
levels they are techno: four on the floor or broken beats, acid lines, stabs and
leads, pushed harder as goals are found and enemies close in.

## City levels

- **Goals** are gold gems under a beam of light you can spot over the
  rooftops; each one must be touched once by any player. The diamonds under the
  timer fill in as they are found.
- **Time of day** (`src/sky.ts`): ten sunset sections, three of night, then
  dawn, noon and dusk, and round again. The sky changes all the time at 40
  seconds per section, and every new level jumps to the next section.
  Wireframe has the same sky without the sun and moon.
- **Loadout:** before you launch, split six points between ammo (16–52
  rounds), speed and armor (70–170 hull).
- **Ammo is limited** and does not regenerate.
- **Green squares** are supply tiles: touching one absorbs it for +10 ammo
  and +25 hull. Each can be used once, by one player, so the team shares a
  limited supply (14 per generated sector). A tile is left alone if you are
  already full.
- **Red craft** camp near their posts, mostly in the open plazas. When they
  see you, get shot at, or you pass close by, they hunt you through the
  maze by the shortest route, and give up when the trail goes cold. One hit
  derezzes them. **Elites** are black with glowing green outlines, take two
  hits, shoot faster and lead their shots. All of them come back later.
- Getting hit warps and blurs the whole screen. Lose all hull and you derez
  and the level is over.
- When the last goal is found every craft derezzes and the time is recorded.

## Classic mode

A slower,
more deliberate game in small open arenas, with the pace of an
early-90s tank arena. The rules are in `src/classic.ts`, the layouts in
`src/arenas.ts`.

- **Craft** go straight to full speed with no drift, turn slowly and cannot
  strafe. Choose Balanced, Speedy, Strong, or Custom (15 points between speed,
  shields and ammo). One hit costs one shield; a shield grows back every
  half minute.
- **Jump** over shots, rails, acid and pushers, but not over solids.
  **Hyperspace** drops you somewhere random and empties the energy cell;
  it is only sure to be safe on a full charge.
- **Recharges:** six squares, each worth 10 rounds and a shield. A used one
  reappears somewhere else.
- **Floor:** cyan gates are linked, orange pushers throw you the way they
  point, green acid eats shields, brown mud slows you.
- **Robots** always come for you, fire more often the closer they are, and
  return a limited number of times. Orange ones are faster, tougher and aim
  ahead. Numbers, armor and speed grow with the level.
- **Two looks:** the solid view has its own showier set of shapes, with a second
  accent colour, floating crystals and a mirrored floor (dropped on slow devices);
  wireframe keeps the plain ones.
- 18 arenas repeat for as long as you last; the horizon and the solids change
  colour every three levels.

## The city

Each sector is a vast abstract city in a Tron-era art-deco style: dark
stepped towers edged in neon, bands of light, nothing fussy. It is laid out
as a maze generated from the seed, so the same seed is the same sector for
everyone:

- most blocks are solid towers, so you travel by avenue;
- some streets are built over (dead ends), some run through lit tunnels or
  under gateways, some blocks are split by an alley;
- some blocks are forests of slim needle towers to weave through, and a few
  are neon-walled mazes with a goal inside;
- open plazas around a beacon or ziggurat are where the enemies camp.

Goals always show on the radar (pinned to its rim when far away), so the
challenge is finding a way through. Every goal, pad and enemy post is
guaranteed reachable.

The **level editor** starts from any seed and lets you move, rotate, resize,
add and delete buildings, goals, health pads, enemy posts and the start
point, then play the result. Edited levels are saved in the browser and can
be exported/imported as JSON. In co-op the first player in the room supplies
the level; it is sent to everyone who joins.

## How co-op works

Same trust-based recipe as the lobbylink example games:

- each client simulates its own craft and decides when *it* was hit;
- the lowest-numbered player in the room simulates the enemies and owns the
  clock, and the next one takes over if they leave;
- shots, goal pickups and derezzes travel on the reliable channel, positions
  on the best-effort channel 15 times a second.

## Source map

| File | What |
|---|---|
| `src/main.ts` | menus, HUD, room flow, frame loop |
| `src/quiz.ts`, `src/words.ts`, `src/bank.ts` | the word road, the questions asked on it, and reading a question bank from a PDF |
| `src/game.ts` | simulation, enemies, network messages |
| `src/renderer.ts` | WebGL: sky, hidden-line wireframe, bloom, hit distortion |
| `src/mesh.ts` | the hovercraft and every building shape |
| `src/level.ts` | level format, seeded generator, collisions |
| `src/classic.ts`, `src/arenas.ts` | classic mode: rules, colours, arena layouts |
| `src/music.ts`, `src/audio.ts` | the soundtrack that writes itself, and sound effects (no audio files) |
| `src/fx.ts` | derez shards, sparks, shock rings |
| `src/editor.ts` | level editor |
| `src/net.ts`, `src/lobbylink.ts` | lobby wrapper and the vendored lobbylink client (BSD, see `LICENSE.lobbylink`) |

# Hoverspeed

A low-poly co-op hovercraft game. Find every goal marker in the sector, dodge
(or derez) the red patrol craft, and beat the clock — alone or with friends
who type the same room code.

Entirely client side: plain HTML + TypeScript compiled to ES modules, WebGL 1
for rendering, no runtime dependencies. The only server involved is the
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

## Controls

| | Keyboard | Touch |
|---|---|---|
| Thrust / turn | W S A D or arrows | left thumb stick |
| Strafe | Q / E | arrow rocker above FIRE |
| Fire | Space | FIRE button |
| Jump, hyperspace (classic) | J or Shift, H | JUMP, HYPER |
| Top-down / chase view | Tab | TOP button |
| Wireframe / solid | V | WIRE button |
| Mute, menu | M, Esc | buttons |

There are two modes: **Hyperspeed** (the default), the fast one in the city, and
**Classic**. Get to Classic from the top of the menu, or through the portal: each
generated sector has one, two turning hoops under a violet beam and a hollow violet
diamond on the radar. Stay in it for a second and the whole room goes to the
classic level you had got to. "Back to the city" (pause menu, or after a level)
returns you to the portal with the sector as you left it. It is optional.

## Hyperspeed mode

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
  and respawn at the start a few seconds later — the clock keeps running.
- When the last goal is found every craft derezzes and the time is recorded.

## Classic mode

(`?mode=classic&seed=LEVEL` links straight to a level.) A slower,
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

## Hyperspeed levels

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
| `src/game.ts` | simulation, enemies, network messages |
| `src/renderer.ts` | WebGL: sky, hidden-line wireframe, bloom, hit distortion |
| `src/mesh.ts` | the hovercraft and every building shape |
| `src/level.ts` | level format, seeded generator, collisions |
| `src/classic.ts`, `src/arenas.ts` | classic mode: rules, colours, arena layouts |
| `src/music.ts`, `src/audio.ts` | the self-playing techno soundtrack, and sound effects (no audio files) |
| `src/fx.ts` | derez shards, sparks, shock rings |
| `src/editor.ts` | level editor |
| `src/net.ts`, `src/lobbylink.ts` | lobby wrapper and the vendored lobbylink client (BSD, see `LICENSE.lobbylink`) |

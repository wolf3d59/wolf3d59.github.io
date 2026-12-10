# wolf3d59.github.io

The site at https://wolf3d59.github.io/ : a front page and the games it links to.

- `platformer/` is the playable build of PlatformerEditor. It is assembled by
  `mod/web/deploy.sh` in https://github.com/wolf3d59/platformereditor (branch
  `web-build`), where its source is; nothing in that folder is edited by hand.
  It runs on [Boxedwine](https://github.com/danoon2/Boxedwine) (GPL v2); the
  changes made to it are in that repository under `mod/web/boxedwine`.
- `doomcoop/` is Wolfenstein 3-D, DOOM, Terminal Velocity and Raptor played
  together in the browser: DOSBox with a co-op layer, built for the web. The
  four games' shareware archives are in `doomcoop/demos`, exactly as their
  publishers released them. `doomcoop/site.js` is this site's settings (which
  games are on, the game a visit starts with, its lobby, its heading); the rest
  of the folder is the built page and is not edited by hand.

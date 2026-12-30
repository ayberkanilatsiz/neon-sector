<h1 align="center">Neon Sector</h1>

<p align="center"><b>Leave the border. Close the line. Take the sector.</b><br>
A fast territory-capture arcade game for one to four pilots, in the browser.</p>

<h3 align="center"><a href="https://neonsector.monkeysteam.com">▶ Play now in your browser</a></h3>

<p align="center"><b>English</b> · <a href="README.tr.md">Türkçe</a></p>

<p align="center">
<a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-ffb13b"></a>
<img alt="Built with three.js" src="https://img.shields.io/badge/three.js-WebGPU%20%2B%20WebGL%202-2f7ff0">
<img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-7.1-3178c6">
<img alt="Players: 1 to 4" src="https://img.shields.io/badge/players-1–4-e83cff">
<a href="#contributing"><img alt="PRs welcome" src="https://img.shields.io/badge/PRs-welcome-3fb950"></a>
</p>

![Title screen: the Interceptor over its hangar pad, with a match running below](docs/hero.jpg)

Your ship is safe on the border and exposed everywhere else. Fly out, draw a line of plasma through hostile space and bring it home: whatever you cut off from the guardian is yours.
If something touches the line first, a spark races along it towards you. Close the loop before it arrives.

Neon Sector is a tribute to the rules of *Volfied* (1989). Its universe, ships, guardians, sound and code are original.

**Built entirely with AI.** The code, 3D models, shaders, sound effects and music were made by AI under a human's direction.

## Highlights

- **Small cuts are safe, big cuts pay.** You decide how far to go every time you leave the border.
- **Five sectors, five guardians.** A space station, a nebula, an asteroid field, a solar storm and a black hole, each with its own boss and attacks.
- **Three difficulties.** Easy has one guardian per sector, Medium two and Hard three. Cut one off from the others and it is destroyed on the spot.
- **Online co-op and versus.** Two to four pilots, a four-letter room code or an invite link, no accounts.
- **Fair netcode.** The server runs the match at 60 Hz and trusts only inputs. Your own ship answers at once, and a dropped connection keeps its seat for 12 seconds.
- **WebGPU at full stretch.** Up to 250,000 particles on the GPU, bloom, soft shadows and a living hex field. Browsers without WebGPU get WebGL 2.
- **Nothing downloaded but code and one font.** Models, textures, effects and music are all generated when the game starts.
- **Keyboard, gamepad and touch.**

<table>
<tr>
<td width="74%"><img src="docs/hud.jpg" alt="Orbital Station: half the sector captured while the Sentinel fires at an open line"></td>
<td width="26%"><img src="docs/phone.jpg" alt="The Solar Storm sector in the phone layout, with touch controls"></td>
</tr>
</table>

## Quick start

You need [Node.js](https://nodejs.org) 20 or newer.

```sh
npm install
npm run dev
```

Open <http://localhost:3000>. The first launch takes a few seconds longer while the browser builds the shaders.

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the server and the game, with live reload for the game |
| `npm run build` | Checks types, then builds the site and the server into `dist/` |
| `npm start` | Runs the built game |
| `npm test` | Rules, networking and adaptive-quality tests |

Set `PORT` to use another port, and add `?webgl` to the address to force WebGL 2.

**Playing with friends.** One computer runs the server and the others open the `http://192.168.…` address it prints. Browsers allow WebGPU only on `localhost` and over HTTPS, so guests on a plain address get the WebGL 2 version of the same game. Put the server behind HTTPS to give everyone WebGPU.

## How to play

| | Keyboard | Gamepad | Touch |
| --- | --- | --- | --- |
| Move | Arrows or `WASD` | Stick or D-pad | Left thumb |
| Cut | Hold `Space`, `Shift`, `J` or `Enter` | `A`, `RB` or `RT` | **CUT** |
| Pause | `Esc` or `P` | Start | Pause icon |
| Statistics | `F3` | | |

- Hold **cut** to leave the border, and close the line on solid ground to capture.
- The border protects you only while your shield lasts: 55 seconds. Out on a line, any hit costs a ship.
- Seal minions inside a capture to destroy them, and canisters to collect them.
- Take 75–80 % of the sector to destroy whatever still guards it and move on.

**Co-op** shares the territory. A pilot who runs out of ships returns with one in the next sector.
**Versus** lasts three minutes, or until 88 % is taken. The most territory wins. Enclosing a rival destroys them, and touching their open line sets it alight.

### Difficulty

Choose it on the title screen. Online, the host sets it in the lobby and everyone sees it.

| | Guardians | Attacking at once | Also |
| --- | :---: | :---: | --- |
| **Easy** | 1 | 1 | |
| **Medium** | 2 | 1 | 6 % faster, reinforcements arrive sooner |
| **Hard** | 3 | 2 | 14 % faster, one more minion, reinforcements sooner still |

- The extra guardians are smaller and, after the first sector, ones you have already met. The rest wait while others attack.
- Ground no guardian can reach is yours. If your line runs between guardians, the larger part stays hostile, and any guardian in the smaller part is destroyed for 10,000 points.
- Best score and unlocked sectors are kept separately for each difficulty.

![The Asteroid Field on Hard: the Abyss, the Colossus and the Sentinel pushed to one side while the ship draws a line](docs/hard.jpg)

### Canisters

| Canister | Effect |
| --- | --- |
| Overdrive | More speed for 12 seconds |
| Shield | Refills the shield |
| Stasis | Freezes guardians, minions and their shots for 5 seconds |
| Lance | Your ship fires for 10 seconds |
| Nova | Destroys minions and incoming shots |
| Extra Ship | One more ship |

### The pilots

All four handle the same, so pick the one you like.

| <img src="docs/pilots/interceptor.jpg" alt="" width="200"> | <img src="docs/pilots/phantom.jpg" alt="" width="200"> | <img src="docs/pilots/viper.jpg" alt="" width="200"> | <img src="docs/pilots/titan.jpg" alt="" width="200"> |
| :---: | :---: | :---: | :---: |
| **Interceptor** | **Phantom** | **Viper** | **Titan** |

### The guardians

| | Guardian | Sector | What to watch for |
| :---: | --- | --- | --- |
| <img src="docs/guardians/sentinel.jpg" alt="" width="150"> | **The Sentinel** | Orbital Station | Aimed bolts, then a sweeping laser |
| <img src="docs/guardians/abyss.jpg" alt="" width="150"> | **The Abyss** | Nebula | Tentacles that lash out when you come close, and rings of orbs |
| <img src="docs/guardians/colossus.jpg" alt="" width="150"> | **The Colossus** | Asteroid Field | Shoulder cannons, and a charge at anyone who has left the border |
| <img src="docs/guardians/serpent.jpg" alt="" width="150"> | **The Serpent** | Solar Storm | Fire breath, and a long body that burns every line it crosses |
| <img src="docs/guardians/overlord.jpg" alt="" width="150"> | **The Overlord** | Black Hole | Three forms, drones and an expanding ring |

![The Nebula sector: a third of the ground captured, with the Abyss guarding the rest](docs/nebula.jpg)

## The simulation

All the rules live in [`shared`](shared) and know nothing about rendering. The browser, the server and the tests run the same code.

**The field.** A sector is a grid of 168 × 96 cells, and the 15,604 inside its outer ring can be captured. Ships move from cell to cell and turn only at cell centres, so a line is exact at any frame rate. Guardians, minions and shots move freely across the grid.

**A step.** The world advances in fixed steps, 60 a second. Each one moves the ships first, then guardians, minions, shots, sparks and canisters. Between steps the picture is interpolated, so a 120 Hz screen stays smooth without changing the match.

**Closing a line.** The game floods the open ground from every guardian still alive. Ground no flood reaches is captured. If the floods end up in separate areas, the largest stays hostile and the guardians in the others are destroyed. Hostile ground is therefore always one connected area.

**Risk and reward.** A ship flies at 27 cells a second and a spark at 45. One that starts 20 cells behind you catches up after 30 more, so what matters is where your line was touched and how close home is. Points grow faster than the area: a 1 % cut is worth 120, a 10 % cut 3,000. Captures refill the shield too.

**Guardians.** They speed up and shrink as their ground disappears. On Medium and Hard they take turns to attack.

**Same seed, same match.** Every random choice comes from one seeded generator, and the simulation has its own sine, cosine and arctangent, because browsers may round theirs differently. The tests fly 35 line-ups of mode, difficulty and sector twice, for up to 90 seconds each, and both runs must end in exactly the same state.

**Online.** The server runs the match and sends 30 snapshots a second, about 180 to 330 bytes each. The territory map, around 2 KB, is added only when it changes. Your own ship is predicted with the server's movement code and corrected by replaying the inputs it has not confirmed yet. Other ships are shown a few steps in the past, and hostiles are moved ahead to the moment your input arrives, so what you dodge on screen is what the server checks.

### Measuring difficulty

The autopilot that plays behind the title screen also stands in for a player. It plans rectangular cuts, looks up to two and a half seconds ahead and turns back when something will cross its line. This is how often it cleared each sector with three ships, over 48 matches per cell and 720 in total:

| Sector | Easy | Medium | Hard |
| --- | :---: | :---: | :---: |
| 1. Orbital Station | 94 % | 83 % | 63 % |
| 2. Nebula | 100 % | 81 % | 71 % |
| 3. Asteroid Field | 98 % | 98 % | 63 % |
| 4. Solar Storm | 85 % | 63 % | 40 % |
| 5. Black Hole | 56 % | 40 % | 17 % |

These numbers compare sectors and difficulties with each other. They do not predict how a person will do.
One step takes under 20 microseconds on an Apple M3 Max, autopilot included, and three guardians cost about the same as one.

## Under the hood

| Path | Contents |
| --- | --- |
| `shared` | Rules, guardians, autopilot and the binary network format |
| `server` | Express, Socket.IO, rooms and authoritative matches |
| `client/src/gfx` | three.js scene, generated models, TSL shaders, compute particles, post-processing |
| `client/src/game` | Local and online sessions, prediction and interpolation |
| `client/src/ui` | Menus, HUD, touch controls and the `F3` panel |
| `client/src/audio` | Synthesised effects and music |
| `tests` | Simulation, networking and adaptive quality |

Good places to start tinkering: speeds and timers in [`shared/constants.ts`](shared/constants.ts), sectors in [`shared/levels.ts`](shared/levels.ts), difficulty in [`shared/difficulty.ts`](shared/difficulty.ts), guardian attacks in [`shared/bosses.ts`](shared/bosses.ts).

- Particles are never sent over the network. Each player's own machine makes them.
- Guardians share one pool of lights and draw their repeated parts in single calls, so three of them run about as fast as one.
- Captured ground is drawn from the simulation's own grid, so what you see is what counts.
- **Auto** quality lowers the resolution first and the preset only after that.
- Safari never shows a canvas that was painted before its WebGPU context opened. That is why [`engine.ts`](client/src/gfx/engine.ts) adds the canvas to the page itself.

## Status

Playable from start to finish: five sectors on three difficulties, solo or in co-op, plus versus. There are no accounts, matchmaking or saved online scores.
It has been tested in Chrome and in Safari's engine on a Mac, with two players online. Firefox, real phones, gamepads and full four-player matches still need testing. Medium and Hard were balanced with the autopilot, not yet with many human players. Reports are welcome.

## Contributing

Pull requests of every kind are welcome: bug fixes, balance, a new guardian, a new sector, translations.

1. Fork the repository and create a branch.
2. Make your change, then run `npm test` and `npm run build`.
3. Open a pull request and say what changed. A screenshot helps if it shows in the game.

If you add textures, sounds or fonts, use only openly licensed ones (CC0, public domain, OFL or MIT) and list them in [CREDITS.md](CREDITS.md). Please add nothing taken from *Volfied* itself.

## License

The code and original content are released under the [MIT License](LICENSE). Third-party packages and the font keep their own open licences, listed in [CREDITS.md](CREDITS.md).

Neon Sector is an independent, non-commercial fan project. It is not affiliated with or endorsed by the rights holders of *Volfied*.

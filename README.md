<h1 align="center">Neon Sector</h1>

<p align="center"><b>Leave the border. Close the line. Take the sector.</b><br>
A fast territory-capture arcade game for one to four pilots, in the browser.</p>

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
| `npm run dev` | Game and server with live reload |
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
- Take 75–80 % of the sector to destroy its guardian and move on.

**Co-op** shares the territory. A pilot who runs out of ships returns with one in the next sector.
**Versus** lasts three minutes, or until 88 % is taken. The most territory wins. Enclosing a rival destroys them, and touching their open line sets it alight.

| Canister | Effect |
| --- | --- |
| Overdrive | More speed for 12 seconds |
| Shield | Refills the shield |
| Stasis | Freezes the guardian, its minions and their shots for 5 seconds |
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

## Under the hood

The simulation is deterministic, runs at a fixed 60 steps a second and knows nothing about rendering. The server, the client and the tests all use the same one.

| Path | Contents |
| --- | --- |
| `shared` | Rules, guardians, autopilot and the binary network format |
| `server` | Express, Socket.IO, rooms and authoritative matches |
| `client/src/gfx` | three.js scene, generated models, TSL shaders, compute particles, post-processing |
| `client/src/game` | Local and online sessions, prediction and interpolation |
| `client/src/ui` | Menus, HUD, touch controls and the `F3` panel |
| `client/src/audio` | Synthesised effects and music |
| `tests` | Simulation, networking and adaptive quality |

Good places to start tinkering: speeds and timers in [`shared/constants.ts`](shared/constants.ts), sectors in [`shared/levels.ts`](shared/levels.ts), guardian attacks in [`shared/bosses.ts`](shared/bosses.ts).

- Snapshots go out 30 times a second. Particles stay on each player's own machine.
- Captured ground is drawn from the simulation's own grid, so what you see is what counts.
- **Auto** quality lowers the resolution first and the preset only after that.
- Safari never shows a canvas that was painted before its WebGPU context opened. That is why [`engine.ts`](client/src/gfx/engine.ts) adds the canvas to the page itself.

## Status

Playable from start to finish: five sectors solo or in co-op, plus versus. There are no accounts, matchmaking or saved online scores.
It has been tested in Chrome and in Safari's engine on a Mac, with two players online. Firefox, real phones, gamepads and full four-player matches still need testing, so reports are welcome.

## Contributing

Pull requests of every kind are welcome: bug fixes, balance, a new guardian, a new sector, translations.

1. Fork the repository and create a branch.
2. Make your change, then run `npm test` and `npm run build`.
3. Open a pull request and say what changed. A screenshot helps if it shows in the game.

If you add textures, sounds or fonts, use only openly licensed ones (CC0, public domain, OFL or MIT) and list them in [CREDITS.md](CREDITS.md). Please add nothing taken from *Volfied* itself.

## License

The code and original content are released under the [MIT License](LICENSE). Third-party packages and the font keep their own open licences, listed in [CREDITS.md](CREDITS.md).

Neon Sector is an independent, non-commercial fan project. It is not affiliated with or endorsed by the rights holders of *Volfied*.

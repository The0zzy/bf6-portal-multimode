# BF6 Portal Multi-Mode Loader

This module handles **round-start mode voting** and mode bootstrapping for Battlefield Portal experiences.

At round start it:
1. scans spatial objects by ID,
2. keeps only registered mode IDs that exist in the current spatial,
3. deploys players and shows a vote UI,
4. resolves the winner (random fallback for no votes / ties),
5. frees loader resources (UI + event subscriptions),
6. starts the selected mode initializer **without awaiting it**.

## Installation

```bash
npm install
```

## API

Exported from `src/index.ts`:

- `initializeMultiModeLoader()` (called automatically in `src/index.ts`)
- `registerGameMode(modeId: number, modeName: mod.Message, initializer: () => void | Promise<void>)`
- `unregisterGameMode(modeId: number)`
- `disposeMultiModeLoader()`

## How mode detection works

- The loader only considers IDs that were registered via `registerGameMode`.
- For each registered ID, it checks `mod.GetSpatialObject(modeId)`.
- If the object is valid, that mode is offered in voting.

This lets one map/spatial support multiple modes by placing multiple marker objects with those IDs.

The vote always contains a **Next map** option. Choosing it ends the round as a draw (`mod.EndGameMode(mod.GetTeam(0))`), so the server loads the next map. It is never used as the random fallback.

## Usage for game mode developers

1. Keep each game mode in its own module (e.g. `src/Payload/Payload.ts`, `src/Frontlines/Frontlines.ts`).
2. Export a single `init()` entrypoint per mode module.
3. In `src/index.ts`, register each mode ID with its mode name as `mod.Message` and initializer.
4. Place **AreaTrigger** marker objects with matching IDs in the spatial files for maps where that mode should be available.
5. Keep each mode's `strings.json` in its module folder (e.g. `src/Payload/strings.json`). The bundler merges all `strings.json` files of the build, so top-level keys must be unique.

## Debugging

`DEBUG_REPORTS` in `src/multimode-loader.ts` sends step markers to the host with `mod.SendErrorReport`. On an exception, the loader logs it, calls `mod.SendPortalLogToAdmin()` and reports the last step:

| Step | Meaning                                                     |
| ---- | ----------------------------------------------------------- |
| 1    | round started (value: registered modes)                     |
| 2    | markers checked (value: supported modes)                    |
| 3-8  | disabling objectives UI and sectors, HQs, capture points, MCOMs, vehicle spawners, emplacement spawners |
| 9    | enabling deploy                                             |
| 10   | vote panels                                                 |
| 11   | vote started                                                |
| 12   | selected mode initializer started                           |
| 13   | next map selected (draw)                                    |

## Current mode registration

```ts
import { registerGameMode } from './index.ts';
import { Payload } from './Payload/Payload.ts';
import { Frontlines } from './Frontlines/Frontlines.ts';

registerGameMode(10001, mod.Message(mod.stringkeys.multimode.modeNames.payload), () => {
    Payload.init();
});

registerGameMode(10002, mod.Message(mod.stringkeys.multimode.modeNames.frontlines), () => {
    Frontlines.init();
});
```

Included setup:
- `10001` = Payload
- `10002` = Frontlines
- `spatials/siege_of_cairo-abbasid.json` contains:
  - AreaTrigger marker objects `GAME_MODES/Payload/ModeMarker` and `GAME_MODES/Frontlines/ModeMarker`
  - full Abbasid elements from both modes under `GAME_MODES/Payload/...` and `GAME_MODES/Frontlines/...`

The loader then auto-selects between modes that are both:
- registered in code, and
- present as marker IDs in the active spatial.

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
- The loader collects the IDs of all AreaTriggers in the map with `mod.GetAllAreaTriggers()`.
- If the object is valid, that mode is offered in voting.

This lets one map/spatial support multiple modes by placing multiple marker objects with those IDs.

The vote always contains a **Next map** option. Choosing it ends the round as a draw (`mod.EndGameMode(mod.GetTeam(0))`), so the server loads the next map. It is never used as the random fallback.

Each option shows its live vote count. Before the selected mode starts, all players are undeployed.

The vote deploys players to two team HQs that the map must contain inside the play area: `HQ_PlayerSpawner` with ObjId `10010` for team 1 and ObjId `10011` for team 2. The loader enables them for the vote and disables them again before the mode starts.

## Usage for game mode developers

1. Keep each game mode in its own module (e.g. `src/Payload/Payload.ts`, `src/Frontlines/Frontlines.ts`).
2. Export a single `init()` entrypoint per mode module.
3. In `src/index.ts`, register each mode ID with its mode name as `mod.Message` and initializer.
4. Place **AreaTrigger** marker objects with matching IDs in the spatial files for maps where that mode should be available.
5. Keep each mode's `strings.json` in its module folder (e.g. `src/Payload/strings.json`). The bundler merges all `strings.json` files of the build, so top-level keys must be unique.

## Debugging

`DEBUG_REPORTS` in `src/multimode-loader.ts` enables step reports. Each step is written to the console and sent with `mod.SendErrorReport`. An exception is written to the console, reported in-game, and the console log is sent to the host with `mod.SendPortalLogToAdmin()`, so the host log contains the step trail before the failure.

| Step | Value                      | Meaning                             |
| ---- | -------------------------- | ----------------------------------- |
| 1    | registered modes           | round started                       |
| 2    | supported modes            | markers detected (0 = loader stops) |
| 3    | -                          | map gameplay objects disabled       |
| 4    | vote options               | vote started                        |
| 5    | winning ID (-1 = next map) | vote resolved                       |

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
  - the `GAME_MODES/Payload/ModeMarker` and `GAME_MODES/Frontlines/ModeMarker` AreaTrigger objects with IDs `10001` and `10002`
  - full Abbasid elements from both modes under `GAME_MODES/Payload/...` and `GAME_MODES/Frontlines/...`

The loader then auto-selects between modes that are both:
- registered in code, and
- present as marker IDs in the active spatial.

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
- `registerGameMode(modeId: number, initializer: () => void | Promise<void>)`
- `unregisterGameMode(modeId: number)`
- `disposeMultiModeLoader()`
- `ModeIds` constants (Payload=1, TDM=2, ..., Breakthrough=11)

## How mode detection works

- The loader only considers IDs that were registered via `registerGameMode`.
- For each registered ID, it checks `mod.GetSpatialObject(modeId)`.
- If the object is valid, that mode is offered in voting.

This lets one map/spatial support multiple modes by placing multiple marker objects with those IDs.

## Usage for game mode developers

1. Keep each game mode in its own module (e.g. `src/Payload/Payload.ts`, `src/Frontlines/Frontlines.ts`).
2. Export a single `init()` entrypoint per mode module.
3. In `src/index.ts`, register each mode ID with its initializer.
4. Place marker objects with matching IDs in the spatial files for maps where that mode should be available.

## Example registration (Payload + Frontlines)

This is the wiring pattern; **do not copy as implementation details for those modes**:

```ts
import { ModeIds, registerGameMode } from './index.ts';
// import { Payload } from './Payload/Payload.ts';
// import { Frontlines } from './Frontlines/Frontlines.ts';

registerGameMode(ModeIds.Payload, () => {
    // Payload.init();
});

registerGameMode(ModeIds.Frontlines, () => {
    // Frontlines.init();
});
```

The loader then auto-selects between modes that are both:
- registered in code, and
- present as marker IDs in the active spatial.

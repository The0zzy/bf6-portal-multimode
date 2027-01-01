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

Mode packages are installed from GitHub Packages. `.npmrc` maps the `@the0zzy` scope to `https://npm.pkg.github.com`. Authenticate with a personal access token that has the `read:packages` scope in your user-level `~/.npmrc`:

```ini
//npm.pkg.github.com/:_authToken=<YOUR_TOKEN>
```

## Build

`npm run build` bundles `src/index.ts` and all mode packages into `dist/bundle.ts` and `dist/bundle.strings.json`. Upload both to the Portal website manually.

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

## Mode packages

| Mode       | Mode ID | Package                        |
| ---------- | ------- | ------------------------------ |
| Payload    | 10001   | `@the0zzy/bf6-mode-payload`    |
| Frontlines | 10002   | `@the0zzy/bf6-mode-frontlines` |

Packages contain TypeScript sources only (`index.ts`, `src/**`) plus their `strings.json` files, which the bundler merges automatically. Publishing is manual: bump `version` in the package's `package.json`, then run its `Publish package` workflow on `main`.

## Usage for game mode developers

1. Put each mode in its own package. Its root `index.ts` exports a namespace or class with an `init()` function.
2. Do not run side effects on import (no event subscriptions at module level). The loader calls `init()` after the vote, once its own resources are freed.
3. Add the package to `devDependencies` and register it in `src/index.ts` with its mode ID and a `mod.Message` name from `strings.json`.
4. Place **AreaTrigger** marker objects with the mode ID in the spatial files for every map that supports the mode.
5. Keep `strings.json` keys unique across all packages and `src/strings.json`; the bundler fails on duplicate top-level keys.

## Current mode registration

```ts
import { Frontlines } from '@the0zzy/bf6-mode-frontlines';
import { Payload } from '@the0zzy/bf6-mode-payload';
import { registerGameMode } from './multimode-loader.ts';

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

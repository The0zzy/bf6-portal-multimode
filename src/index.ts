import { Frontlines } from '@the0zzy/bf6-mode-frontlines';
import { initializeMultiModeLoader, registerGameMode } from './multimode-loader.ts';
import { Payload } from '@the0zzy/bf6-mode-payload';
export { registerGameMode, unregisterGameMode, disposeMultiModeLoader } from './multimode-loader.ts';

registerGameMode(10001, mod.Message(mod.stringkeys.multimode.modeNames.payload), () => {
    Payload.init();
});

registerGameMode(10002, mod.Message(mod.stringkeys.multimode.modeNames.frontlines), () => {
    Frontlines.init();
});

initializeMultiModeLoader();

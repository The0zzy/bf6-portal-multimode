import { Frontlines } from './Frontlines/Frontlines.ts';
import { initializeMultiModeLoader, registerGameMode } from './multimode-loader.ts';
import { Payload } from './Payload/Payload.ts';
export { registerGameMode, unregisterGameMode, disposeMultiModeLoader } from './multimode-loader.ts';

registerGameMode(10001, mod.Message(mod.stringkeys.multimode.modeNames.payload), () => {
    Payload.init();
});

registerGameMode(10002, mod.Message(mod.stringkeys.multimode.modeNames.frontlines), () => {
    Frontlines.init();
});

initializeMultiModeLoader();

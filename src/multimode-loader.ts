import { Events } from 'bf6-portal-utils/events';
import { UI } from 'bf6-portal-utils/ui';
import { UIContainer } from 'bf6-portal-utils/ui/components/container';
import { UIText } from 'bf6-portal-utils/ui/components/text';
import { UITextButton } from 'bf6-portal-utils/ui/components/text-button';

const VOTE_DURATION_SECONDS = 12;
const DEBUG_REPORTS = true;
// Reserved vote option: a draw makes the server load the next map.
const NEXT_MAP_VOTE_ID = -1;

let currentDebugStep = 0;

const registeredModes = new Map<number, { name: mod.Message; initializer: () => Promise<void> | void }>();
const playerVotes = new Map<number, number>();
const votePanels = new Map<number, { container: UIContainer; buttons: Map<number, UITextButton> }>();
const unsubscribers: Array<() => void> = [];

let initialized = false;
let voteToken = 0;
let voteOpen = false;
let activeSupportedModes: number[] = [];
let activeVoteOptions: number[] = [];

export function registerGameMode(modeId: number, modeName: mod.Message, initializer: () => Promise<void> | void): void {
    registeredModes.set(modeId, {
        name: modeName,
        initializer,
    });
}

export function unregisterGameMode(modeId: number): void {
    registeredModes.delete(modeId);
}

export function initializeMultiModeLoader(): void {
    if (initialized) {
        return;
    }

    initialized = true;

    unsubscribers.push(
        Events.OnGameModeStarted.subscribe(() => {
            void startVoteRound();
        })
    );

    unsubscribers.push(
        Events.OnPlayerJoinGame.subscribe(
            guard((player: mod.Player) => {
                if (!voteOpen || !mod.IsPlayerValid(player)) {
                    return;
                }

                mod.DeployPlayer(player);
                showVotePanel(player);
            })
        )
    );

    unsubscribers.push(
        Events.OnPlayerLeaveGame.subscribe((playerId: number) => {
            playerVotes.delete(playerId);

            const panel = votePanels.get(playerId);
            if (!panel) {
                return;
            }

            panel.container.delete();
            votePanels.delete(playerId);
        })
    );
}

export function disposeMultiModeLoader(): void {
    teardown();
}

async function startVoteRound(): Promise<void> {
    try {
        await runVoteRound();
    } catch (error) {
        reportFailure(error);
    }
}

async function runVoteRound(): Promise<void> {
    const roundToken = ++voteToken;
    markStep(1, registeredModes.size);

    closeVotePanels();
    playerVotes.clear();
    activeSupportedModes = detectSupportedModes();
    markStep(2, activeSupportedModes.length);

    if (activeSupportedModes.length === 0) {
        broadcast(mod.Message(mod.stringkeys.multimode.notifications.noSupportedModes));
        voteOpen = false;
        return;
    }

    disableAllMapGameplayObjects();

    activeVoteOptions = [...activeSupportedModes, NEXT_MAP_VOTE_ID];
    markStep(9);
    voteOpen = true;
    mod.EnableAllPlayerDeploy(true);
    mod.DeployAllPlayers();

    markStep(10);
    for (const player of validPlayers()) {
        showVotePanel(player);
    }

    markStep(11);
    broadcast(mod.Message(mod.stringkeys.multimode.notifications.voteStarted, VOTE_DURATION_SECONDS));

    await mod.Wait(VOTE_DURATION_SECONDS);

    if (roundToken !== voteToken || !voteOpen) {
        return;
    }

    voteOpen = false;
    const winnerId = selectWinningMode(activeVoteOptions);

    if (winnerId === NEXT_MAP_VOTE_ID) {
        broadcast(mod.Message(mod.stringkeys.multimode.notifications.nextMapSelected));
        markStep(13);
        teardown();
        mod.EndGameMode(mod.GetTeam(0));
        return;
    }

    const winner = registeredModes.get(winnerId);

    if (!winner) {
        broadcast(mod.Message(mod.stringkeys.multimode.notifications.modeNotRegistered, winnerId));
        return;
    }

    broadcast(mod.Message(mod.stringkeys.multimode.notifications.modeSelected));
    broadcast(winner.name);

    markStep(12, winnerId);
    teardown();
    void runInitializer(winner.initializer);
}

function showVotePanel(player: mod.Player): void {
    const playerId = mod.GetObjId(player);
    const existing = votePanels.get(playerId);
    if (existing) {
        existing.container.delete();
        votePanels.delete(playerId);
    }

    const panelWidth = 440;
    const buttonHeight = 42;
    const buttonSpacing = 10;

    const container = new UIContainer({
        receiver: player,
        visible: true,
        uiInputModeWhenVisible: true,
        anchor: UI.Anchor.Center,
        size: {
            width: panelWidth,
            height: 118 + activeVoteOptions.length * (buttonHeight + buttonSpacing),
        },
        position: {
            x: 0,
            y: 0,
        },
        bgFill: UI.BgFill.Solid,
        bgColor: UI.COLORS.BF_GREY_1,
        bgAlpha: 0.9,
    });

    new UIText({
        parent: container,
        anchor: UI.Anchor.TopCenter,
        position: {
            x: 0,
            y: 14,
        },
        size: {
            width: panelWidth - 16,
            height: 34,
        },
        textAnchor: UI.Anchor.TopCenter,
        textSize: 24,
        textColor: UI.COLORS.WHITE,
        label: mod.Message(mod.stringkeys.multimode.vote.title),
    });

    const buttons = new Map<number, UITextButton>();

    activeVoteOptions.forEach((modeId: number, index: number) => {
        const label = optionLabel(modeId);
        if (!label) {
            return;
        }

        const button = new UITextButton({
            parent: container,
            anchor: UI.Anchor.TopCenter,
            position: {
                x: 0,
                y: 58 + index * (buttonHeight + buttonSpacing),
            },
            size: {
                width: panelWidth - 22,
                height: buttonHeight,
            },
            bgColor: UI.COLORS.GREY_25,
            baseColor: UI.COLORS.BLACK,
            pressedColor: UI.COLORS.BF_BLUE_DARK,
            textColor: UI.COLORS.WHITE,
            label,
            textSize: 24,
            onClickUp: (clickedPlayer: mod.Player) => {
                onVote(clickedPlayer, modeId);
            },
        });

        buttons.set(modeId, button);
    });

    votePanels.set(playerId, { container, buttons });
    refreshVoteHighlight(playerId);
}

function onVote(player: mod.Player, modeId: number): void {
    if (!voteOpen || !mod.IsPlayerValid(player)) {
        return;
    }

    const playerId = mod.GetObjId(player);
    playerVotes.set(playerId, modeId);
    refreshVoteHighlight(playerId);

    mod.DisplayHighlightedWorldLogMessage(mod.Message(mod.stringkeys.multimode.notifications.voteRegistered), player);
    const label = optionLabel(modeId);
    if (label) {
        mod.DisplayHighlightedWorldLogMessage(label, player);
    }
}

function refreshVoteHighlight(playerId: number): void {
    const panel = votePanels.get(playerId);
    if (!panel) {
        return;
    }

    const selectedMode = playerVotes.get(playerId);

    panel.buttons.forEach((button: UITextButton, modeId: number) => {
        if (modeId === selectedMode) {
            button.baseColor = UI.COLORS.BF_BLUE_BRIGHT;
            button.bgColor = UI.COLORS.BF_BLUE_DARK;
            return;
        }

        button.baseColor = UI.COLORS.BLACK;
        button.bgColor = UI.COLORS.GREY_25;
    });
}

function closeVotePanels(): void {
    votePanels.forEach((panel: { container: UIContainer }) => {
        panel.container.delete();
    });

    votePanels.clear();
}

function selectWinningMode(modes: number[]): number {
    const counts = new Map<number, number>();

    modes.forEach((modeId: number) => {
        counts.set(modeId, 0);
    });

    playerVotes.forEach((modeId: number) => {
        counts.set(modeId, (counts.get(modeId) ?? 0) + 1);
    });

    let highest = 0;
    const leaders: number[] = [];

    counts.forEach((count: number, modeId: number) => {
        if (count > highest) {
            highest = count;
            leaders.length = 0;
            leaders.push(modeId);
            return;
        }

        if (count === highest) {
            leaders.push(modeId);
        }
    });

    if (highest === 0) {
        const randomMode = randomModeId(modes.filter((modeId: number) => modeId !== NEXT_MAP_VOTE_ID));
        broadcast(mod.Message(mod.stringkeys.multimode.notifications.randomSelection, randomMode));
        return randomMode;
    }

    if (leaders.length === 1) {
        return leaders[0];
    }

    const tieBreakMode = randomModeId(leaders);
    broadcast(mod.Message(mod.stringkeys.multimode.notifications.tieBreakSelection, tieBreakMode));
    return tieBreakMode;
}

function randomModeId(modes: number[]): number {
    return modes[Math.floor(Math.random() * modes.length)];
}

function optionLabel(optionId: number): mod.Message | undefined {
    if (optionId === NEXT_MAP_VOTE_ID) {
        return mod.Message(mod.stringkeys.multimode.vote.nextMap);
    }

    return registeredModes.get(optionId)?.name;
}

function detectSupportedModes(): number[] {
    const modeIds = Array.from(registeredModes.keys()).sort((a: number, b: number) => a - b);
    const supported: number[] = [];

    for (const modeId of modeIds) {
        const found = hasModeMarker(modeId);
        reportMarker(modeId, found);
        if (found) {
            supported.push(modeId);
        }
    }

    return supported;
}

function hasModeMarker(modeId: number): boolean {
    const areaTrigger = mod.GetAreaTrigger(modeId);
    if (mod.IsValid(areaTrigger)) {
        return true;
    }

    // Backward compatibility: legacy setups used SpawnPoint/SpatialObject markers.
    return mod.IsValid(mod.GetSpatialObject(modeId));
}

function disableAllMapGameplayObjects(): void {
    markStep(3);
    mod.SetAllObjectivesUIEnabled(false);

    const allSectors = mod.GetAllSectors();
    for (let i = 0; i < mod.CountOf(allSectors); i++) {
        const sector = mod.ValueInArray(allSectors, i) as mod.Sector;
        mod.EnableGameModeObjective(sector, false);
    }

    markStep(4);
    const allHqs = mod.GetAllHQs();
    for (let i = 0; i < mod.CountOf(allHqs); i++) {
        const hq = mod.ValueInArray(allHqs, i) as mod.HQ;
        mod.EnableHQ(hq, false);
        mod.EnableGameModeObjective(hq, false);
    }

    markStep(5);
    const allCapturePoints = mod.GetAllCapturePoints();
    for (let i = 0; i < mod.CountOf(allCapturePoints); i++) {
        const capturePoint = mod.ValueInArray(allCapturePoints, i) as mod.CapturePoint;
        mod.EnableGameModeObjective(capturePoint, false);
        mod.EnableCapturePointDeploying(capturePoint, false);
    }

    markStep(6);
    const allMcoms = mod.GetAllMCOMs();
    for (let i = 0; i < mod.CountOf(allMcoms); i++) {
        const mcom = mod.ValueInArray(allMcoms, i) as mod.MCOM;
        mod.EnableGameModeObjective(mcom, false);
    }

    markStep(7);
    const allVehicleSpawners = mod.GetAllVehicleSpawners();
    for (let i = 0; i < mod.CountOf(allVehicleSpawners); i++) {
        const vehicleSpawner = mod.ValueInArray(allVehicleSpawners, i) as mod.VehicleSpawner;
        mod.SetVehicleSpawnerAutoSpawn(vehicleSpawner, false);
    }

    markStep(8);
    const allEmplacementSpawners = mod.GetAllEmplacementSpawners();
    for (let i = 0; i < mod.CountOf(allEmplacementSpawners); i++) {
        const emplacementSpawner = mod.ValueInArray(allEmplacementSpawners, i) as mod.EmplacementSpawner;
        mod.SetEmplacementSpawnerAutoSpawn(emplacementSpawner, false);
    }
}

function teardown(): void {
    voteOpen = false;
    voteToken++;
    closeVotePanels();
    playerVotes.clear();
    activeSupportedModes = [];
    activeVoteOptions = [];

    while (unsubscribers.length > 0) {
        unsubscribers.pop()?.();
    }

    initialized = false;
}

function validPlayers(): mod.Player[] {
    const players: mod.Player[] = [];
    const allPlayers = mod.AllPlayers();

    for (let i = 0; i < mod.CountOf(allPlayers); i++) {
        const player = mod.ValueInArray(allPlayers, i) as mod.Player;
        if (mod.IsPlayerValid(player)) {
            players.push(player);
        }
    }

    return players;
}

function broadcast(message: mod.Message): void {
    for (const player of validPlayers()) {
        mod.DisplayHighlightedWorldLogMessage(message, player);
    }
}

function markStep(step: number, value = 0): void {
    currentDebugStep = step;

    if (DEBUG_REPORTS) {
        mod.SendErrorReport(mod.Message(mod.stringkeys.multimode.debug.step, step, value));
    }
}

function reportMarker(modeId: number, found: boolean): void {
    if (DEBUG_REPORTS) {
        mod.SendErrorReport(mod.Message(mod.stringkeys.multimode.debug.marker, modeId, found ? 1 : 0));
    }
}

function reportFailure(error: unknown): void {
    console.log(error);
    mod.SendPortalLogToAdmin();
    mod.SendErrorReport(mod.Message(mod.stringkeys.multimode.debug.failure, currentDebugStep));
}

function guard<T extends unknown[]>(action: (...args: T) => void): (...args: T) => void {
    return (...args: T) => {
        try {
            action(...args);
        } catch (error) {
            reportFailure(error);
        }
    };
}

async function runInitializer(initializer: () => Promise<void> | void): Promise<void> {
    try {
        await initializer();
    } catch (error) {
        reportFailure(error);
    }
}

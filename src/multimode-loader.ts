import { Events } from 'bf6-portal-utils/events';
import { UI } from 'bf6-portal-utils/ui';
import { UIContainer } from 'bf6-portal-utils/ui/components/container';
import { UIText } from 'bf6-portal-utils/ui/components/text';
import { UITextButton } from 'bf6-portal-utils/ui/components/text-button';

const VOTE_DURATION_SECONDS = 12;
const DEBUG_REPORTS = true;
// Reserved vote option: a draw makes the server load the next map.
const NEXT_MAP_VOTE_ID = -1;
// Team HQs placed inside the play area; players deploy here during the vote.
const VOTE_HQS = [
    { objId: 10010, team: 1 },
    { objId: 10011, team: 2 },
];

const registeredModes = new Map<number, { name: mod.Message; initializer: () => Promise<void> | void }>();
const playerVotes = new Map<number, number>();
const votePanels = new Map<
    number,
    { container: UIContainer; title: UIText; buttons: Map<number, UITextButton>; counts: Map<number, UIText> }
>();
const unsubscribers: Array<() => void> = [];

let initialized = false;
let voteToken = 0;
let voteOpen = false;
let voteSecondsRemaining = 0;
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
        Events.OnPlayerJoinGame.subscribe((player: mod.Player) => {
            try {
                if (!voteOpen || !mod.IsPlayerValid(player)) {
                    return;
                }

                mod.DeployPlayer(player);
                showVotePanel(player);
            } catch (error) {
                reportError(error);
            }
        })
    );

    unsubscribers.push(
        Events.OnPlayerLeaveGame.subscribe((playerId: number) => {
            playerVotes.delete(playerId);
            updateVoteCounts();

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
        const roundToken = ++voteToken;
        debugStep(1, registeredModes.size);

        closeVotePanels();
        playerVotes.clear();

        const supportedModes = detectSupportedModes();
        debugStep(2, supportedModes.length);

        if (supportedModes.length === 0) {
            broadcast(mod.Message(mod.stringkeys.multimode.notifications.noSupportedModes));
            voteOpen = false;
            return;
        }

        disableAllMapGameplayObjects();
        setVoteHqsEnabled(true);
        debugStep(3);

        activeVoteOptions = [...supportedModes, NEXT_MAP_VOTE_ID];
        voteSecondsRemaining = VOTE_DURATION_SECONDS;
        voteOpen = true;
        mod.EnableAllPlayerDeploy(true);
        mod.DeployAllPlayers();

        for (const player of validPlayers()) {
            showVotePanel(player);
        }
        debugStep(4, activeVoteOptions.length);

        broadcast(mod.Message(mod.stringkeys.multimode.notifications.voteStarted, VOTE_DURATION_SECONDS));

        while (voteSecondsRemaining > 0) {
            await mod.Wait(1);

            if (roundToken !== voteToken || !voteOpen) {
                return;
            }

            voteSecondsRemaining--;
            updateVoteTitles();
        }

        voteOpen = false;
        const winnerId = selectWinningMode(activeVoteOptions);
        debugStep(5, winnerId);

        if (winnerId === NEXT_MAP_VOTE_ID) {
            broadcast(mod.Message(mod.stringkeys.multimode.notifications.nextMapSelected));
            teardown();
            mod.EndGameMode(mod.GetTeam(0));
            return;
        }

        const winner = registeredModes.get(winnerId);
        if (!winner) {
            broadcast(mod.Message(mod.stringkeys.multimode.notifications.modeNotRegistered, winnerId));
            teardown();
            return;
        }

        broadcast(mod.Message(mod.stringkeys.multimode.notifications.modeSelected));
        broadcast(winner.name);

        mod.UndeployAllPlayers();
        teardown();
        // Not awaited: the selected mode owns the game from here on.
        void Promise.resolve()
            .then(() => winner.initializer())
            .catch(reportError);
    } catch (error) {
        reportError(error);
    }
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

    const title = new UIText({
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
        label: mod.Message(mod.stringkeys.multimode.vote.title, voteSecondsRemaining),
    });

    const buttons = new Map<number, UITextButton>();
    const counts = new Map<number, UIText>();
    const voteCounts = countVotes(activeVoteOptions);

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

        counts.set(
            modeId,
            new UIText({
                parent: container,
                anchor: UI.Anchor.TopRight,
                position: {
                    x: -12,
                    y: 58 + index * (buttonHeight + buttonSpacing) + 10,
                },
                size: {
                    width: 120,
                    height: 22,
                },
                textAnchor: UI.Anchor.CenterRight,
                textSize: 20,
                textColor: UI.COLORS.WHITE,
                label: mod.Message(mod.stringkeys.multimode.vote.count, voteCounts.get(modeId) ?? 0),
            })
        );
    });

    votePanels.set(playerId, { container, title, buttons, counts });
    refreshVoteHighlight(playerId);
}

function onVote(player: mod.Player, modeId: number): void {
    if (!voteOpen || !mod.IsPlayerValid(player)) {
        return;
    }

    const playerId = mod.GetObjId(player);
    playerVotes.set(playerId, modeId);
    refreshVoteHighlight(playerId);
    updateVoteCounts();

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

function updateVoteTitles(): void {
    const label = mod.Message(mod.stringkeys.multimode.vote.title, voteSecondsRemaining);
    votePanels.forEach((panel: { title: UIText }) => {
        panel.title.label = label;
    });
}

function countVotes(options: number[]): Map<number, number> {
    const counts = new Map<number, number>();
    options.forEach((optionId: number) => counts.set(optionId, 0));
    playerVotes.forEach((optionId: number) => counts.set(optionId, (counts.get(optionId) ?? 0) + 1));
    return counts;
}

function updateVoteCounts(): void {
    const voteCounts = countVotes(activeVoteOptions);
    votePanels.forEach((panel: { counts: Map<number, UIText> }) => {
        panel.counts.forEach((text: UIText, optionId: number) => {
            text.label = mod.Message(mod.stringkeys.multimode.vote.count, voteCounts.get(optionId) ?? 0);
        });
    });
}

function setVoteHqsEnabled(enable: boolean): void {
    for (const voteHq of VOTE_HQS) {
        const hq = mod.GetHQ(voteHq.objId);
        mod.SetHQTeam(hq, mod.GetTeam(voteHq.team));
        mod.EnableHQ(hq, enable);
    }
}

function closeVotePanels(): void {
    votePanels.forEach((panel: { container: UIContainer }) => {
        panel.container.delete();
    });

    votePanels.clear();
}

function selectWinningMode(modes: number[]): number {
    const counts = countVotes(modes);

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
    const markerIds = new Set<number>();
    const areaTriggers = mod.GetAllAreaTriggers();
    for (let i = 0; i < mod.CountOf(areaTriggers); i++) {
        markerIds.add(mod.GetObjId(mod.ValueInArray(areaTriggers, i) as mod.AreaTrigger));
    }

    return Array.from(registeredModes.keys())
        .filter((modeId: number) => markerIds.has(modeId))
        .sort((a: number, b: number) => a - b);
}

function disableAllMapGameplayObjects(): void {
    mod.SetAllObjectivesUIEnabled(false);

    const allSectors = mod.GetAllSectors();
    for (let i = 0; i < mod.CountOf(allSectors); i++) {
        const sector = mod.ValueInArray(allSectors, i) as mod.Sector;
        mod.EnableGameModeObjective(sector, false);
    }

    const allHqs = mod.GetAllHQs();
    for (let i = 0; i < mod.CountOf(allHqs); i++) {
        const hq = mod.ValueInArray(allHqs, i) as mod.HQ;
        mod.EnableHQ(hq, false);
        mod.EnableGameModeObjective(hq, false);
    }

    const allCapturePoints = mod.GetAllCapturePoints();
    for (let i = 0; i < mod.CountOf(allCapturePoints); i++) {
        const capturePoint = mod.ValueInArray(allCapturePoints, i) as mod.CapturePoint;
        mod.EnableGameModeObjective(capturePoint, false);
        mod.EnableCapturePointDeploying(capturePoint, false);
    }

    const allMcoms = mod.GetAllMCOMs();
    for (let i = 0; i < mod.CountOf(allMcoms); i++) {
        const mcom = mod.ValueInArray(allMcoms, i) as mod.MCOM;
        mod.EnableGameModeObjective(mcom, false);
    }

    const allVehicleSpawners = mod.GetAllVehicleSpawners();
    for (let i = 0; i < mod.CountOf(allVehicleSpawners); i++) {
        const vehicleSpawner = mod.ValueInArray(allVehicleSpawners, i) as mod.VehicleSpawner;
        mod.SetVehicleSpawnerAutoSpawn(vehicleSpawner, false);
    }

    const allEmplacementSpawners = mod.GetAllEmplacementSpawners();
    for (let i = 0; i < mod.CountOf(allEmplacementSpawners); i++) {
        const emplacementSpawner = mod.ValueInArray(allEmplacementSpawners, i) as mod.EmplacementSpawner;
        mod.SetEmplacementSpawnerAutoSpawn(emplacementSpawner, false);
    }
}

function teardown(): void {
    voteOpen = false;
    voteToken++;
    setVoteHqsEnabled(false);
    closeVotePanels();
    playerVotes.clear();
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

function debugStep(step: number, value = 0): void {
    if (!DEBUG_REPORTS) {
        return;
    }

    console.log(`Multimode step ${step}: ${value}`);
    mod.SendErrorReport(mod.Message(mod.stringkeys.multimode.debug.step, step, value));
}

function reportError(error: unknown): void {
    console.log(error);
    mod.SendErrorReport(mod.Message(mod.stringkeys.multimode.debug.failure));
    mod.SendPortalLogToAdmin();
}

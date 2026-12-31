import { Events } from 'bf6-portal-utils/events';
import { UI } from 'bf6-portal-utils/ui';
import { UIContainer } from 'bf6-portal-utils/ui/components/container';
import { UIText } from 'bf6-portal-utils/ui/components/text';
import { UITextButton } from 'bf6-portal-utils/ui/components/text-button';

export type ModeId = number;
export type ModeInitializer = () => Promise<void> | void;

export const ModeIds = {
    Payload: 1,
    TDM: 2,
    Conquest: 3,
    Domination: 4,
    VIPDeathmatch: 5,
    LoadoutDeathmatch: 6,
    TeamGunMaster: 7,
    Chainlink: 8,
    Frontlines: 9,
    Rush: 10,
    Breakthrough: 11,
} as const;

type RegisteredMode = {
    initializer: ModeInitializer;
};

type PlayerVotePanel = {
    container: UIContainer;
    buttons: Map<ModeId, UITextButton>;
};

const VOTE_DURATION_SECONDS = 12;

const registeredModes = new Map<ModeId, RegisteredMode>();
const playerVotes = new Map<number, ModeId>();
const votePanels = new Map<number, PlayerVotePanel>();
const subscriptions: Array<() => void> = [];

let hasBeenInitialized = false;
let currentVoteToken = 0;
let voteOpen = false;
let activeSupportedModes: ModeId[] = [];

export function registerGameMode(modeId: ModeId, initializer: ModeInitializer): void {
    registeredModes.set(modeId, { initializer });
}

export function unregisterGameMode(modeId: ModeId): void {
    registeredModes.delete(modeId);
}

export function initializeMultiModeLoader(): void {
    if (hasBeenInitialized) {
        return;
    }

    hasBeenInitialized = true;

    subscriptions.push(
        Events.OnGameModeStarted.subscribe(() => {
            void startRoundVote();
        })
    );

    subscriptions.push(
        Events.OnPlayerJoinGame.subscribe((player: mod.Player) => {
            if (!voteOpen || !mod.IsPlayerValid(player)) {
                return;
            }

            mod.DeployPlayer(player);
            showVotePanel(player);
        })
    );

    subscriptions.push(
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
    teardownLoaderRuntime();
}

async function startRoundVote(): Promise<void> {
    const voteToken = ++currentVoteToken;

    closeAllVotePanels();
    playerVotes.clear();
    activeSupportedModes = detectSupportedModesBySpatialObjectId();

    if (activeSupportedModes.length === 0) {
        broadcastMessage(mod.Message(mod.stringkeys.multimode.notifications.noSupportedModes));
        voteOpen = false;
        return;
    }

    voteOpen = true;
    mod.EnableAllPlayerDeploy(true);
    mod.DeployAllPlayers();

    const players = getValidPlayers();
    for (const player of players) {
        showVotePanel(player);
    }

    broadcastMessage(mod.Message(mod.stringkeys.multimode.notifications.voteStarted, VOTE_DURATION_SECONDS));

    await mod.Wait(VOTE_DURATION_SECONDS);

    if (voteToken !== currentVoteToken || !voteOpen) {
        return;
    }

    voteOpen = false;
    const selectedMode = selectWinningMode(activeSupportedModes);
    const selectedModeEntry = registeredModes.get(selectedMode);

    if (!selectedModeEntry) {
        broadcastMessage(mod.Message(mod.stringkeys.multimode.notifications.modeNotRegistered, selectedMode));
        return;
    }

    broadcastMessage(mod.Message(mod.stringkeys.multimode.notifications.modeSelectedId, selectedMode));
    broadcastMessage(mod.Message(mod.stringkeys.multimode.notifications.modeSelectedName));
    broadcastMessage(modeLabel(selectedMode));

    teardownLoaderRuntime();
    void selectedModeEntry.initializer();
}

function showVotePanel(player: mod.Player): void {
    const playerId = mod.GetObjId(player);
    const existingPanel = votePanels.get(playerId);
    if (existingPanel) {
        existingPanel.container.delete();
        votePanels.delete(playerId);
    }

    const buttonHeight = 42;
    const buttonSpacing = 10;
    const panelWidth = 440;
    const panelHeight = 118 + activeSupportedModes.length * (buttonHeight + buttonSpacing);

    const container = new UIContainer({
        receiver: player,
        visible: true,
        uiInputModeWhenVisible: true,
        anchor: UI.Anchor.Center,
        size: {
            width: panelWidth,
            height: panelHeight,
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

    const buttons = new Map<ModeId, UITextButton>();

    activeSupportedModes.forEach((modeId: ModeId, index: number) => {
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
            label: modeLabel(modeId),
            textSize: 24,
            onClickUp: (clickedPlayer: mod.Player) => {
                handleVote(clickedPlayer, modeId);
            },
        });

        buttons.set(modeId, button);
    });

    votePanels.set(playerId, {
        container,
        buttons,
    });

    refreshVoteHighlights(playerId);
}

function handleVote(player: mod.Player, modeId: ModeId): void {
    if (!voteOpen || !mod.IsPlayerValid(player)) {
        return;
    }

    const playerId = mod.GetObjId(player);
    playerVotes.set(playerId, modeId);
    refreshVoteHighlights(playerId);

    mod.DisplayHighlightedWorldLogMessage(mod.Message(mod.stringkeys.multimode.notifications.voteRegistered, modeId), player);
}

function refreshVoteHighlights(playerId: number): void {
    const votePanel = votePanels.get(playerId);
    if (!votePanel) {
        return;
    }

    const selectedMode = playerVotes.get(playerId);

    votePanel.buttons.forEach((button: UITextButton, modeId: ModeId) => {
        if (modeId === selectedMode) {
            button.baseColor = UI.COLORS.BF_BLUE_BRIGHT;
            button.bgColor = UI.COLORS.BF_BLUE_DARK;
            return;
        }

        button.baseColor = UI.COLORS.BLACK;
        button.bgColor = UI.COLORS.GREY_25;
    });
}

function closeAllVotePanels(): void {
    votePanels.forEach((panel: PlayerVotePanel) => {
        panel.container.delete();
    });

    votePanels.clear();
}

function selectWinningMode(modes: ModeId[]): ModeId {
    const voteCounts = new Map<ModeId, number>();

    modes.forEach((modeId: ModeId) => {
        voteCounts.set(modeId, 0);
    });

    playerVotes.forEach((modeId: ModeId) => {
        const currentCount = voteCounts.get(modeId);
        if (currentCount == null) {
            return;
        }

        voteCounts.set(modeId, currentCount + 1);
    });

    let highestVoteCount = 0;
    let topModes: ModeId[] = [];

    voteCounts.forEach((count: number, modeId: ModeId) => {
        if (count > highestVoteCount) {
            highestVoteCount = count;
            topModes = [modeId];
            return;
        }

        if (count === highestVoteCount) {
            topModes.push(modeId);
        }
    });

    if (highestVoteCount === 0) {
        const randomMode = randomFromModes(modes);
        broadcastMessage(mod.Message(mod.stringkeys.multimode.notifications.randomSelection, randomMode));
        return randomMode;
    }

    if (topModes.length === 1) {
        return topModes[0];
    }

    const tieBreakMode = randomFromModes(topModes);
    broadcastMessage(mod.Message(mod.stringkeys.multimode.notifications.tieBreakSelection, tieBreakMode));
    return tieBreakMode;
}

function randomFromModes(modes: ModeId[]): ModeId {
    const randomIndex = Math.floor(Math.random() * modes.length);
    return modes[randomIndex];
}

function detectSupportedModesBySpatialObjectId(): ModeId[] {
    const supportedModes: ModeId[] = [];
    const registeredModeIds = Array.from(registeredModes.keys()).sort((a: number, b: number) => a - b);

    registeredModeIds.forEach((modeId: ModeId) => {
        const marker = mod.GetSpatialObject(modeId);
        if (!mod.IsValid(marker)) {
            return;
        }

        supportedModes.push(modeId);
    });

    return supportedModes;
}

function teardownLoaderRuntime(): void {
    voteOpen = false;
    currentVoteToken++;
    closeAllVotePanels();
    playerVotes.clear();
    activeSupportedModes = [];

    while (subscriptions.length > 0) {
        const unsubscribe = subscriptions.pop();
        unsubscribe?.();
    }

    hasBeenInitialized = false;
}

function getValidPlayers(): mod.Player[] {
    const players: mod.Player[] = [];
    const allPlayers = mod.AllPlayers();
    const playerCount = mod.CountOf(allPlayers);

    for (let i = 0; i < playerCount; i++) {
        const player = mod.ValueInArray(allPlayers, i) as mod.Player;
        if (!mod.IsPlayerValid(player)) {
            continue;
        }

        players.push(player);
    }

    return players;
}

function modeLabel(modeId: ModeId): mod.Message {
    switch (modeId) {
        case ModeIds.Payload:
            return mod.Message(mod.stringkeys.multimode.modes.payload);
        case ModeIds.TDM:
            return mod.Message(mod.stringkeys.multimode.modes.tdm);
        case ModeIds.Conquest:
            return mod.Message(mod.stringkeys.multimode.modes.conquest);
        case ModeIds.Domination:
            return mod.Message(mod.stringkeys.multimode.modes.domination);
        case ModeIds.VIPDeathmatch:
            return mod.Message(mod.stringkeys.multimode.modes.vipDeathmatch);
        case ModeIds.LoadoutDeathmatch:
            return mod.Message(mod.stringkeys.multimode.modes.loadoutDeathmatch);
        case ModeIds.TeamGunMaster:
            return mod.Message(mod.stringkeys.multimode.modes.teamGunMaster);
        case ModeIds.Chainlink:
            return mod.Message(mod.stringkeys.multimode.modes.chainlink);
        case ModeIds.Frontlines:
            return mod.Message(mod.stringkeys.multimode.modes.frontlines);
        case ModeIds.Rush:
            return mod.Message(mod.stringkeys.multimode.modes.rush);
        case ModeIds.Breakthrough:
            return mod.Message(mod.stringkeys.multimode.modes.breakthrough);
        default:
            return mod.Message(mod.stringkeys.multimode.modes.modeId, modeId);
    }
}

function broadcastMessage(message: mod.Message): void {
    const players = getValidPlayers();
    for (const player of players) {
        mod.DisplayHighlightedWorldLogMessage(message, player);
    }
}

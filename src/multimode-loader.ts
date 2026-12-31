import { Events } from 'bf6-portal-utils/events';
import { UI } from 'bf6-portal-utils/ui';
import { UIContainer } from 'bf6-portal-utils/ui/components/container';
import { UIText } from 'bf6-portal-utils/ui/components/text';
import { UITextButton } from 'bf6-portal-utils/ui/components/text-button';

export type ModeId = number;
export type ModeName = string | mod.Message;
export type ModeInitializer = () => Promise<void> | void;

type RegisteredMode = {
    name: ModeName;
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
const unsubscribers: Array<() => void> = [];

let initialized = false;
let voteToken = 0;
let voteOpen = false;
let activeSupportedModes: ModeId[] = [];

export function registerGameMode(modeId: ModeId, modeName: ModeName, initializer: ModeInitializer): void {
    registeredModes.set(modeId, {
        name: modeName,
        initializer,
    });
}

export function unregisterGameMode(modeId: ModeId): void {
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
            if (!voteOpen || !mod.IsPlayerValid(player)) {
                return;
            }

            mod.DeployPlayer(player);
            showVotePanel(player);
        })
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
    const roundToken = ++voteToken;

    closeVotePanels();
    playerVotes.clear();
    activeSupportedModes = detectSupportedModes();

    if (activeSupportedModes.length === 0) {
        broadcast(mod.Message(mod.stringkeys.multimode.notifications.noSupportedModes));
        voteOpen = false;
        return;
    }

    voteOpen = true;
    mod.EnableAllPlayerDeploy(true);
    mod.DeployAllPlayers();

    for (const player of validPlayers()) {
        showVotePanel(player);
    }

    broadcast(mod.Message(mod.stringkeys.multimode.notifications.voteStarted, VOTE_DURATION_SECONDS));

    await mod.Wait(VOTE_DURATION_SECONDS);

    if (roundToken !== voteToken || !voteOpen) {
        return;
    }

    voteOpen = false;
    const winnerId = selectWinningMode(activeSupportedModes);
    const winner = registeredModes.get(winnerId);

    if (!winner) {
        broadcast(mod.Message(mod.stringkeys.multimode.notifications.modeNotRegistered, winnerId));
        return;
    }

    broadcast(mod.Message(mod.stringkeys.multimode.notifications.modeSelected));
    broadcast(modeMessage(winnerId));

    teardown();
    void winner.initializer();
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
            height: 118 + activeSupportedModes.length * (buttonHeight + buttonSpacing),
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
            label: modeMessage(modeId),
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

function onVote(player: mod.Player, modeId: ModeId): void {
    if (!voteOpen || !mod.IsPlayerValid(player)) {
        return;
    }

    const playerId = mod.GetObjId(player);
    playerVotes.set(playerId, modeId);
    refreshVoteHighlight(playerId);

    mod.DisplayHighlightedWorldLogMessage(mod.Message(mod.stringkeys.multimode.notifications.voteRegistered), player);
    mod.DisplayHighlightedWorldLogMessage(modeMessage(modeId), player);
}

function refreshVoteHighlight(playerId: number): void {
    const panel = votePanels.get(playerId);
    if (!panel) {
        return;
    }

    const selectedMode = playerVotes.get(playerId);

    panel.buttons.forEach((button: UITextButton, modeId: ModeId) => {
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
    votePanels.forEach((panel: PlayerVotePanel) => {
        panel.container.delete();
    });

    votePanels.clear();
}

function selectWinningMode(modes: ModeId[]): ModeId {
    const counts = new Map<ModeId, number>();

    modes.forEach((modeId: ModeId) => {
        counts.set(modeId, 0);
    });

    playerVotes.forEach((modeId: ModeId) => {
        counts.set(modeId, (counts.get(modeId) ?? 0) + 1);
    });

    let highest = 0;
    const leaders: ModeId[] = [];

    counts.forEach((count: number, modeId: ModeId) => {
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
        const randomMode = randomModeId(modes);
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

function randomModeId(modes: ModeId[]): ModeId {
    return modes[Math.floor(Math.random() * modes.length)];
}

function detectSupportedModes(): ModeId[] {
    const modeIds = Array.from(registeredModes.keys()).sort((a: number, b: number) => a - b);
    const supported: ModeId[] = [];

    for (const modeId of modeIds) {
        if (mod.IsValid(mod.GetSpatialObject(modeId))) {
            supported.push(modeId);
        }
    }

    return supported;
}

function teardown(): void {
    voteOpen = false;
    voteToken++;
    closeVotePanels();
    playerVotes.clear();
    activeSupportedModes = [];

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

function modeMessage(modeId: ModeId): mod.Message {
    const mode = registeredModes.get(modeId);
    if (!mode) {
        return mod.Message(modeId);
    }

    return typeof mode.name === 'string' ? mod.Message(mode.name) : mode.name;
}

function broadcast(message: mod.Message): void {
    for (const player of validPlayers()) {
        mod.DisplayHighlightedWorldLogMessage(message, player);
    }
}

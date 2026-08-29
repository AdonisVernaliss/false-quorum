import type {
  GameCommand,
  GameEventPayload,
  GameState,
  PlayerId,
  RandomState,
} from "@false-quorum/engine";

import type { MafiaAbilityId, MafiaFactionId, MafiaPhaseId, MafiaRoleId } from "./constants.js";

export interface MafiaPlayerState {
  readonly playerId: PlayerId;
  readonly seat: number;
  readonly roleId: MafiaRoleId;
  readonly factionId: MafiaFactionId;
  readonly abilityId: MafiaAbilityId | null;
  readonly alive: boolean;
  readonly roleAcknowledged: boolean;
  readonly lastProtectedPlayerId: PlayerId | null;
}

export interface NightAction {
  readonly actorId: PlayerId;
  readonly targetId: PlayerId;
}

export interface InvestigationRecord {
  readonly round: number;
  readonly targetId: PlayerId;
  readonly result: "MAFIA" | "NOT_MAFIA";
}

export interface MafiaGameState extends GameState {
  readonly status: "active" | "ended";
  readonly phase: MafiaPhaseId;
  readonly round: number;
  readonly randomState: RandomState;
  readonly players: readonly MafiaPlayerState[];
  readonly nightActions: Readonly<{
    kill: NightAction | null;
    protect: NightAction | null;
    investigate: NightAction | null;
  }>;
  readonly investigations: Readonly<Record<PlayerId, readonly InvestigationRecord[]>>;
  readonly votes: Readonly<Record<PlayerId, PlayerId>>;
  readonly winner: MafiaFactionId | null;
}

export interface MafiaCommand extends GameCommand {
  readonly type: "ACKNOWLEDGE_ROLE" | "USE_ABILITY" | "SKIP_ACTION" | "CAST_VOTE" | "EXPIRE_PHASE";
}

export interface MafiaEvent extends GameEventPayload {
  readonly type: string;
}

export interface PublicPlayer {
  readonly playerId: PlayerId;
  readonly seat: number;
  readonly alive: boolean;
}

export interface PlayerProjection {
  readonly gameId: string;
  readonly revision: number;
  readonly status: MafiaGameState["status"];
  readonly phase: MafiaPhaseId;
  readonly round: number;
  readonly self: PublicPlayer;
  readonly players: readonly PublicPlayer[];
  readonly privateRole: Readonly<{
    roleId: MafiaRoleId;
    factionId: MafiaFactionId;
    abilityId: MafiaAbilityId | null;
  }> | null;
  readonly investigations: readonly InvestigationRecord[];
  readonly result: Readonly<{
    winner: MafiaFactionId;
    roles: readonly Readonly<{ playerId: PlayerId; roleId: MafiaRoleId }>[];
  }> | null;
}

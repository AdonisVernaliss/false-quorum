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
  readonly nightSkips: readonly PlayerId[];
  readonly investigations: Readonly<Record<PlayerId, readonly InvestigationRecord[]>>;
  readonly votes: Readonly<Record<PlayerId, PlayerId>>;
  readonly winner: MafiaFactionId | null;
}

export type MafiaCommand =
  | (GameCommand & { readonly type: "ACKNOWLEDGE_ROLE" })
  | (GameCommand & {
      readonly type: "USE_ABILITY";
      readonly abilityId: MafiaAbilityId;
      readonly targetId: PlayerId;
    })
  | (GameCommand & { readonly type: "SKIP_ACTION" })
  | (GameCommand & { readonly type: "CAST_VOTE"; readonly targetId: PlayerId })
  | (GameCommand & { readonly type: "EXPIRE_PHASE" });

export type MafiaEvent =
  | (GameEventPayload & { readonly type: "RoleAcknowledged"; readonly playerId: PlayerId })
  | (GameEventPayload & {
      readonly type: "PhaseChanged";
      readonly phase: MafiaPhaseId;
      readonly round: number;
    })
  | (GameEventPayload & {
      readonly type: "NightActionSubmitted";
      readonly abilityId: MafiaAbilityId;
      readonly actorId: PlayerId;
      readonly targetId: PlayerId;
    })
  | (GameEventPayload & {
      readonly type: "NightActionSkipped";
      readonly abilityId: MafiaAbilityId;
      readonly actorId: PlayerId;
    })
  | (GameEventPayload & {
      readonly type: "InvestigationResolved";
      readonly investigatorId: PlayerId;
      readonly targetId: PlayerId;
      readonly result: InvestigationRecord["result"];
    })
  | (GameEventPayload & {
      readonly type: "PlayerDied";
      readonly playerId: PlayerId;
      readonly cause: "night" | "vote";
    })
  | (GameEventPayload & {
      readonly type: "VoteCast";
      readonly voterId: PlayerId;
      readonly targetId: PlayerId;
    })
  | (GameEventPayload & {
      readonly type: "GameEnded";
      readonly winner: MafiaFactionId;
    });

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

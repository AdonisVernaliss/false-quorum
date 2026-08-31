import type {
  GameCommand,
  GameEventPayload,
  GameState,
  PlayerId,
  RandomState,
} from "@false-quorum/engine";

import type {
  MafiaAbilityId,
  MafiaFactionId,
  MafiaMode,
  MafiaPhaseId,
  MafiaRoleId,
  MafiaWinnerId,
} from "./constants.js";

export interface MafiaPlayerState {
  readonly playerId: PlayerId;
  readonly seat: number;
  readonly roleId: MafiaRoleId;
  readonly factionId: MafiaFactionId;
  readonly alive: boolean;
  readonly roleAcknowledged: boolean;
  readonly usedAbilities: Readonly<Partial<Record<MafiaAbilityId, number>>>;
  readonly lastTargets: Readonly<Partial<Record<MafiaAbilityId, PlayerId>>>;
}

export interface NightAction {
  readonly abilityId: MafiaAbilityId;
  readonly actorId: PlayerId;
  readonly targetId: PlayerId;
}

export interface PrivateResultRecord {
  readonly round: number;
  readonly abilityId: "investigate" | "find-commissioner";
  readonly targetId: PlayerId;
  readonly result: "THREAT" | "NOT_THREAT" | "COMMISSIONER" | "NOT_COMMISSIONER";
}

export interface MafiaPublicEvent {
  readonly revision: number;
  readonly round: number;
  readonly kind: "phase-start" | "night-result" | "vote-result" | "game-ended";
  readonly phase?: MafiaPhaseId;
  readonly playerIds?: readonly PlayerId[];
  readonly outcome?: "eliminated" | "protected" | "tie" | "no-votes";
  readonly winner?: MafiaWinnerId;
}

export interface MafiaGameState extends GameState {
  readonly rulesetId: "mafia";
  readonly rulesetVersion: "2.0.0";
  readonly mode: MafiaMode;
  readonly status: "active" | "ended";
  readonly phase: MafiaPhaseId;
  readonly round: number;
  readonly randomState: RandomState;
  readonly players: readonly MafiaPlayerState[];
  readonly nightActions: readonly NightAction[];
  readonly nightSkips: readonly PlayerId[];
  readonly privateResults: Readonly<Record<PlayerId, readonly PrivateResultRecord[]>>;
  readonly lawyerShields: readonly PlayerId[];
  readonly votes: Readonly<Record<PlayerId, PlayerId>>;
  readonly publicEvents: readonly MafiaPublicEvent[];
  readonly winner: MafiaWinnerId | null;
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
  | (GameEventPayload & { readonly type: "NightActionSkipped"; readonly actorId: PlayerId })
  | (GameEventPayload & {
      readonly type: "PrivateResultResolved";
      readonly abilityId: PrivateResultRecord["abilityId"];
      readonly actorId: PlayerId;
      readonly targetId: PlayerId;
      readonly result: PrivateResultRecord["result"];
    })
  | (GameEventPayload & {
      readonly type: "LawyerShieldApplied";
      readonly targetId: PlayerId;
    })
  | (GameEventPayload & {
      readonly type: "LawyerShieldConsumed";
      readonly targetId: PlayerId;
    })
  | (GameEventPayload & {
      readonly type: "PlayerDied";
      readonly playerId: PlayerId;
      readonly cause: "night" | "vote";
    })
  | (GameEventPayload & {
      readonly type: "NightResolved";
      readonly round: number;
      readonly diedPlayerIds: readonly PlayerId[];
    })
  | (GameEventPayload & {
      readonly type: "VoteCast";
      readonly voterId: PlayerId;
      readonly targetId: PlayerId;
    })
  | (GameEventPayload & {
      readonly type: "VoteResolved";
      readonly round: number;
      readonly outcome: "eliminated" | "protected" | "tie" | "no-votes";
      readonly targetId?: PlayerId;
    })
  | (GameEventPayload & { readonly type: "GameEnded"; readonly winner: MafiaWinnerId });

export interface PublicPlayer {
  readonly playerId: PlayerId;
  readonly seat: number;
  readonly alive: boolean;
}

export interface PlayerProjection {
  readonly gameId: string;
  readonly revision: number;
  readonly mode: MafiaMode;
  readonly status: MafiaGameState["status"];
  readonly phase: MafiaPhaseId;
  readonly round: number;
  readonly self: PublicPlayer;
  readonly players: readonly PublicPlayer[];
  readonly privateRole: Readonly<{
    roleId: MafiaRoleId;
    factionId: MafiaFactionId;
    abilityIds: readonly MafiaAbilityId[];
    allyIds: readonly PlayerId[];
  }> | null;
  readonly privateResults: readonly PrivateResultRecord[];
  readonly nightActionStatus: "pending" | "submitted" | "skipped" | "not-required" | null;
  readonly votes: Readonly<Record<PlayerId, PlayerId>>;
  readonly publicEvents: readonly MafiaPublicEvent[];
  readonly result: Readonly<{
    winner: MafiaWinnerId;
    roles: readonly Readonly<{ playerId: PlayerId; roleId: MafiaRoleId }>[];
  }> | null;
}

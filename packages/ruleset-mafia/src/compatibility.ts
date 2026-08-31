import type { SequencedEvent } from "@false-quorum/engine";

import { MAFIA_RULESET_ID, MAFIA_RULESET_VERSION, PHASE_IDS, roleFaction } from "./constants.js";
import type { MafiaEvent, MafiaGameState, PrivateResultRecord } from "./types.js";

const LEGACY_RULESET_ID = "classic-mafia";
const LEGACY_RULESET_VERSION = "1.0.0";
const LEGACY_ROLE_IDS = ["civilian", "mafia", "doctor", "commissioner"] as const;
const LEGACY_ABILITY_IDS = ["kill", "protect", "investigate"] as const;

type JsonRecord = Record<string, unknown>;
type LegacyAbilityId = (typeof LEGACY_ABILITY_IDS)[number];

function asRecord(value: unknown, label: string): JsonRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Invalid ${label}`);
  }
  return value as JsonRecord;
}

function asArray(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error(`Invalid ${label}`);
  return value;
}

function asString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`Invalid ${label}`);
  return value;
}

function asBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new Error(`Invalid ${label}`);
  return value;
}

function asInteger(value: unknown, label: string, minimum = 0): number {
  if (!Number.isInteger(value) || (value as number) < minimum) throw new Error(`Invalid ${label}`);
  return value as number;
}

function oneOf<const Value extends string>(
  value: unknown,
  allowed: readonly Value[],
  label: string,
): Value {
  if (typeof value !== "string" || !allowed.includes(value as Value)) {
    throw new Error(`Invalid ${label}`);
  }
  return value as Value;
}

function legacyAction(
  value: unknown,
  abilityId: LegacyAbilityId,
): MafiaGameState["nightActions"][number] | null {
  if (value === null) return null;
  const action = asRecord(value, `legacy ${abilityId} action`);
  return {
    abilityId,
    actorId: asString(action.actorId, `legacy ${abilityId} actor`),
    targetId: asString(action.targetId, `legacy ${abilityId} target`),
  };
}

function restoreLegacyPrivateResults(value: unknown): MafiaGameState["privateResults"] {
  const investigations = asRecord(value, "legacy investigations");
  const restored: Record<string, readonly PrivateResultRecord[]> = {};

  for (const [playerId, records] of Object.entries(investigations)) {
    restored[playerId] = asArray(records, "legacy investigation records").map((entry) => {
      const record = asRecord(entry, "legacy investigation");
      const result = oneOf(record.result, ["MAFIA", "NOT_MAFIA"] as const, "legacy result");
      return {
        round: asInteger(record.round, "legacy investigation round", 1),
        abilityId: "investigate",
        targetId: asString(record.targetId, "legacy investigation target"),
        result: result === "MAFIA" ? "THREAT" : "NOT_THREAT",
      };
    });
  }
  return restored;
}

function restoreLegacyState(snapshot: JsonRecord): MafiaGameState {
  const phase = oneOf(snapshot.phase, PHASE_IDS, "legacy phase");
  const status = oneOf(snapshot.status, ["active", "ended"] as const, "legacy status");
  const winner =
    snapshot.winner === null
      ? null
      : oneOf(snapshot.winner, ["town", "mafia"] as const, "legacy winner");
  if ((phase === "ended" || status === "ended") && winner === null) {
    throw new Error("Invalid legacy winner");
  }

  const actions = asRecord(snapshot.nightActions, "legacy night actions");
  const nightActions = LEGACY_ABILITY_IDS.map((abilityId) =>
    legacyAction(actions[abilityId], abilityId),
  ).filter((action): action is NonNullable<ReturnType<typeof legacyAction>> => action !== null);
  const submittedByActor = new Map(
    nightActions.map((action) => [action.actorId, action.abilityId] as const),
  );

  const players = asArray(snapshot.players, "legacy players").map((entry) => {
    const player = asRecord(entry, "legacy player");
    const roleId = oneOf(player.roleId, LEGACY_ROLE_IDS, "legacy role");
    const playerId = asString(player.playerId, "legacy player ID");
    const submittedAbility = submittedByActor.get(playerId);
    const lastProtectedPlayerId =
      player.lastProtectedPlayerId === null
        ? null
        : asString(player.lastProtectedPlayerId, "legacy protected player");
    return {
      playerId,
      seat: asInteger(player.seat, "legacy seat"),
      roleId,
      factionId: roleFaction[roleId],
      alive: asBoolean(player.alive, "legacy alive flag"),
      roleAcknowledged: asBoolean(player.roleAcknowledged, "legacy role acknowledgement"),
      usedAbilities: submittedAbility === undefined ? {} : ({ [submittedAbility]: 1 } as const),
      lastTargets:
        roleId === "doctor" && lastProtectedPlayerId !== null
          ? ({ protect: lastProtectedPlayerId } as const)
          : {},
    };
  });

  const randomState = asRecord(snapshot.randomState, "legacy random state");
  const votes = asRecord(snapshot.votes, "legacy votes");
  const restoredVotes: Record<string, string> = {};
  for (const [voterId, targetId] of Object.entries(votes)) {
    restoredVotes[voterId] = asString(targetId, "legacy vote target");
  }

  const revision = asInteger(snapshot.revision, "legacy revision");
  const round = asInteger(snapshot.round, "legacy round", 1);
  return {
    gameId: asString(snapshot.gameId, "legacy game ID"),
    rulesetId: MAFIA_RULESET_ID,
    rulesetVersion: MAFIA_RULESET_VERSION,
    revision,
    mode: "classic",
    status,
    phase,
    round,
    randomState: {
      algorithm: oneOf(randomState.algorithm, ["mulberry32"] as const, "legacy RNG algorithm"),
      value: asInteger(randomState.value, "legacy RNG value"),
    },
    players,
    nightActions,
    nightSkips: asArray(snapshot.nightSkips, "legacy night skips").map((playerId) =>
      asString(playerId, "legacy skipped player"),
    ),
    privateResults: restoreLegacyPrivateResults(snapshot.investigations),
    lawyerShields: [],
    votes: restoredVotes,
    publicEvents:
      status === "ended" && winner !== null
        ? [{ revision, round, kind: "game-ended", winner }]
        : [{ revision, round, kind: "phase-start", phase }],
    winner,
  };
}

export function restoreMafiaState(snapshot: unknown): MafiaGameState {
  const state = asRecord(snapshot, "Mafia snapshot");
  if (state.rulesetId === MAFIA_RULESET_ID && state.rulesetVersion === MAFIA_RULESET_VERSION) {
    return state as unknown as MafiaGameState;
  }
  if (state.rulesetId === LEGACY_RULESET_ID && state.rulesetVersion === LEGACY_RULESET_VERSION) {
    return restoreLegacyState(state);
  }
  throw new Error("Unsupported Mafia snapshot version");
}

export function restoreMafiaEvent(event: unknown): SequencedEvent<MafiaEvent> {
  const stored = asRecord(event, "Mafia event");
  const revision = asInteger(stored.revision, "event revision", 1);
  if (stored.type === "InvestigationResolved") {
    const result = oneOf(stored.result, ["MAFIA", "NOT_MAFIA"] as const, "legacy result");
    return {
      revision,
      type: "PrivateResultResolved",
      abilityId: "investigate",
      actorId: asString(stored.investigatorId, "legacy investigator"),
      targetId: asString(stored.targetId, "legacy investigation target"),
      result: result === "MAFIA" ? "THREAT" : "NOT_THREAT",
    };
  }
  if (stored.type === "NightActionSkipped") {
    return {
      revision,
      type: "NightActionSkipped",
      actorId: asString(stored.actorId, "skipped player"),
    };
  }
  return stored as unknown as SequencedEvent<MafiaEvent>;
}

export function restoreMafiaEvents(events: unknown): readonly SequencedEvent<MafiaEvent>[] {
  return asArray(events, "Mafia events").map(restoreMafiaEvent);
}

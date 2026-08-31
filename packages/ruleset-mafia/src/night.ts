import type { ActorContext, Decision, PlayerId } from "@false-quorum/engine";

import { isAttackAbility, roleAbilities, type MafiaAbilityId } from "./constants.js";
import type {
  MafiaCommand,
  MafiaEvent,
  MafiaGameState,
  MafiaPlayerState,
  NightAction,
} from "./types.js";
import { determineWinner } from "./win-conditions.js";

function reject(code: string): Decision<MafiaEvent> {
  return { accepted: false, code };
}

function mafiaKillerId(state: MafiaGameState): PlayerId | null {
  const livingMafia = state.players
    .filter((player) => player.alive && player.factionId === "mafia")
    .sort((left, right) => {
      const priority = (roleId: MafiaPlayerState["roleId"]): number =>
        roleId === "mafia" ? 0 : roleId === "don" ? 1 : 2;
      return priority(left.roleId) - priority(right.roleId) || left.seat - right.seat;
    });
  return livingMafia[0]?.playerId ?? null;
}

export function abilityIdsForPlayer(
  state: MafiaGameState,
  playerId: PlayerId,
): readonly MafiaAbilityId[] {
  const player = state.players.find((candidate) => candidate.playerId === playerId);
  if (player === undefined || !player.alive) return [];

  const abilities = roleAbilities[player.roleId].filter((abilityId) => {
    if (abilityId === "commissioner-shot" || abilityId === "defend") {
      return (player.usedAbilities[abilityId] ?? 0) < 1;
    }
    return true;
  });
  return player.playerId === mafiaKillerId(state) ? [...abilities, "kill"] : abilities;
}

function hasSubmitted(state: MafiaGameState, actorId: PlayerId): boolean {
  return (
    state.nightActions.some((action) => action.actorId === actorId) ||
    state.nightSkips.includes(actorId)
  );
}

function activeAbilityPlayers(state: MafiaGameState): readonly MafiaPlayerState[] {
  return state.players.filter(
    (player) => player.alive && abilityIdsForPlayer(state, player.playerId).length > 0,
  );
}

function pendingActions(
  state: MafiaGameState,
  pendingEvents: readonly MafiaEvent[],
): readonly NightAction[] {
  return [
    ...state.nightActions,
    ...pendingEvents.flatMap<NightAction>((event) =>
      event.type === "NightActionSubmitted"
        ? [{ abilityId: event.abilityId, actorId: event.actorId, targetId: event.targetId }]
        : [],
    ),
  ];
}

function allActionsAccountedFor(
  state: MafiaGameState,
  pendingEvents: readonly MafiaEvent[],
): boolean {
  const accounted = new Set<PlayerId>(state.nightSkips);
  for (const action of state.nightActions) accounted.add(action.actorId);
  for (const event of pendingEvents) {
    if (event.type === "NightActionSubmitted" || event.type === "NightActionSkipped") {
      accounted.add(event.actorId);
    }
  }
  return activeAbilityPlayers(state).every((player) => accounted.has(player.playerId));
}

function firstAttackIndex(actions: readonly NightAction[], targetId: PlayerId): number {
  return actions.findIndex(
    (action) => isAttackAbility(action.abilityId) && action.targetId === targetId,
  );
}

function resolutionEvents(
  state: MafiaGameState,
  pendingEvents: readonly MafiaEvent[],
): MafiaEvent[] {
  const actions = pendingActions(state, pendingEvents);
  const blockedActorIds = new Set(
    actions.filter((action) => action.abilityId === "roleblock").map((action) => action.targetId),
  );
  const effective = actions.filter(
    (action) => action.abilityId === "roleblock" || !blockedActorIds.has(action.actorId),
  );
  const events: MafiaEvent[] = [];

  for (const action of effective) {
    if (action.abilityId === "defend" && !state.lawyerShields.includes(action.targetId)) {
      events.push({ type: "LawyerShieldApplied", targetId: action.targetId });
    }
  }

  const remainingAttacks = effective.filter((action) => isAttackAbility(action.abilityId));
  for (const protection of effective.filter((action) => action.abilityId === "protect")) {
    const index = firstAttackIndex(remainingAttacks, protection.targetId);
    if (index >= 0) remainingAttacks.splice(index, 1);
  }

  const bodyguardDeaths = new Set<PlayerId>();
  for (const guard of effective.filter((action) => action.abilityId === "guard")) {
    const index = firstAttackIndex(remainingAttacks, guard.targetId);
    if (index >= 0) {
      remainingAttacks.splice(index, 1);
      bodyguardDeaths.add(guard.actorId);
    }
  }

  const diedPlayerIds = new Set<PlayerId>(bodyguardDeaths);
  for (const attack of remainingAttacks) diedPlayerIds.add(attack.targetId);
  const orderedDeaths = state.players
    .filter((player) => diedPlayerIds.has(player.playerId))
    .map((player) => player.playerId);
  events.push(
    ...orderedDeaths.map<MafiaEvent>((playerId) => ({
      type: "PlayerDied",
      playerId,
      cause: "night",
    })),
  );

  for (const action of effective) {
    if (action.abilityId !== "investigate" && action.abilityId !== "find-commissioner") continue;
    const target = state.players.find((player) => player.playerId === action.targetId);
    if (target === undefined) throw new Error("Private result target invariant failed");
    events.push({
      type: "PrivateResultResolved",
      abilityId: action.abilityId,
      actorId: action.actorId,
      targetId: action.targetId,
      result:
        action.abilityId === "investigate"
          ? target.factionId === "mafia" || target.factionId === "maniac"
            ? "THREAT"
            : "NOT_THREAT"
          : target.roleId === "commissioner"
            ? "COMMISSIONER"
            : "NOT_COMMISSIONER",
    });
  }

  events.push({ type: "NightResolved", round: state.round, diedPlayerIds: orderedDeaths });
  const winner = determineWinner(state.players, orderedDeaths);
  events.push(
    winner === null
      ? { type: "PhaseChanged", phase: "discussion", round: state.round }
      : { type: "GameEnded", winner },
  );
  return events;
}

export function validateAbilityTarget(
  state: MafiaGameState,
  actorId: PlayerId,
  abilityId: MafiaAbilityId,
  targetId: PlayerId,
): string | null {
  const actor = state.players.find((player) => player.playerId === actorId);
  const target = state.players.find((player) => player.playerId === targetId);
  if (actor === undefined || target === undefined || !target.alive) return "TARGET_NOT_ALLOWED";

  if (
    (isAttackAbility(abilityId) ||
      abilityId === "investigate" ||
      abilityId === "find-commissioner" ||
      abilityId === "roleblock" ||
      abilityId === "guard") &&
    targetId === actorId
  ) {
    return "TARGET_NOT_ALLOWED";
  }
  if (abilityId === "kill" && target.factionId === "mafia") {
    return "TARGET_NOT_ALLOWED";
  }
  if (
    (abilityId === "protect" || abilityId === "roleblock") &&
    actor.lastTargets[abilityId] === targetId
  ) {
    return abilityId === "protect" ? "CONSECUTIVE_PROTECTION" : "CONSECUTIVE_ROLEBLOCK";
  }
  return null;
}

function decideUseAbility(
  state: MafiaGameState,
  actor: ActorContext,
  command: Extract<MafiaCommand, { type: "USE_ABILITY" }>,
): Decision<MafiaEvent> {
  if (actor.kind !== "player") return reject("PLAYER_REQUIRED");
  const player = state.players.find((candidate) => candidate.playerId === actor.playerId);
  if (player === undefined) return reject("PLAYER_NOT_FOUND");
  if (!player.alive) return reject("PLAYER_DEAD");
  if (!abilityIdsForPlayer(state, player.playerId).includes(command.abilityId)) {
    return reject("ABILITY_NOT_OWNED");
  }
  if (hasSubmitted(state, player.playerId)) return reject("ACTION_ALREADY_SUBMITTED");

  const targetError = validateAbilityTarget(
    state,
    player.playerId,
    command.abilityId,
    command.targetId,
  );
  if (targetError !== null) return reject(targetError);

  const submitted: MafiaEvent = {
    type: "NightActionSubmitted",
    abilityId: command.abilityId,
    actorId: player.playerId,
    targetId: command.targetId,
  };
  return {
    accepted: true,
    events: allActionsAccountedFor(state, [submitted])
      ? [submitted, ...resolutionEvents(state, [submitted])]
      : [submitted],
  };
}

function decideSkip(state: MafiaGameState, actor: ActorContext): Decision<MafiaEvent> {
  if (actor.kind !== "player") return reject("PLAYER_REQUIRED");
  const player = state.players.find((candidate) => candidate.playerId === actor.playerId);
  if (player === undefined) return reject("PLAYER_NOT_FOUND");
  if (!player.alive) return reject("PLAYER_DEAD");
  if (abilityIdsForPlayer(state, player.playerId).length === 0) return reject("ABILITY_NOT_OWNED");
  if (hasSubmitted(state, player.playerId)) return reject("ACTION_ALREADY_SUBMITTED");

  const skipped: MafiaEvent = { type: "NightActionSkipped", actorId: player.playerId };
  return {
    accepted: true,
    events: allActionsAccountedFor(state, [skipped])
      ? [skipped, ...resolutionEvents(state, [skipped])]
      : [skipped],
  };
}

function decideExpiry(state: MafiaGameState, actor: ActorContext): Decision<MafiaEvent> {
  if (actor.kind !== "system") return reject("SYSTEM_REQUIRED");
  const skips: MafiaEvent[] = activeAbilityPlayers(state)
    .filter((player) => !hasSubmitted(state, player.playerId))
    .map((player) => ({ type: "NightActionSkipped", actorId: player.playerId }));
  return { accepted: true, events: [...skips, ...resolutionEvents(state, skips)] };
}

export function decideNightCommand(
  state: MafiaGameState,
  actor: ActorContext,
  command: MafiaCommand,
): Decision<MafiaEvent> {
  switch (command.type) {
    case "USE_ABILITY":
      return decideUseAbility(state, actor, command);
    case "SKIP_ACTION":
      return decideSkip(state, actor);
    case "EXPIRE_PHASE":
      return decideExpiry(state, actor);
    case "ACKNOWLEDGE_ROLE":
    case "CAST_VOTE":
      return reject("COMMAND_NOT_AVAILABLE");
  }
}

import type { ActorContext, Decision } from "@false-quorum/engine";

import type { MafiaAbilityId } from "./constants.js";
import type { MafiaCommand, MafiaEvent, MafiaGameState, NightAction } from "./types.js";

type NightActionKey = keyof MafiaGameState["nightActions"];

const abilityKey: Readonly<Record<MafiaAbilityId, NightActionKey>> = {
  investigate: "investigate",
  kill: "kill",
  protect: "protect",
};

function reject(code: string): Decision<MafiaEvent> {
  return { accepted: false, code };
}

function hasSubmitted(state: MafiaGameState, actorId: string, abilityId: MafiaAbilityId): boolean {
  return (
    state.nightActions[abilityKey[abilityId]]?.actorId === actorId ||
    state.nightSkips.includes(actorId)
  );
}

function activeAbilityPlayers(state: MafiaGameState) {
  return state.players.filter(
    (player): player is typeof player & { abilityId: MafiaAbilityId } =>
      player.alive && player.abilityId !== null,
  );
}

function mergedActions(
  state: MafiaGameState,
  pendingEvents: readonly MafiaEvent[],
): MafiaGameState["nightActions"] {
  const actions = { ...state.nightActions };
  for (const event of pendingEvents) {
    if (event.type === "NightActionSubmitted") {
      actions[abilityKey[event.abilityId]] = {
        actorId: event.actorId,
        targetId: event.targetId,
      };
    }
  }
  return actions;
}

function allActionsAccountedFor(
  state: MafiaGameState,
  pendingEvents: readonly MafiaEvent[],
): boolean {
  const accounted = new Set(state.nightSkips);
  for (const action of Object.values(state.nightActions)) {
    if (action !== null) accounted.add(action.actorId);
  }
  for (const event of pendingEvents) {
    if (event.type === "NightActionSubmitted" || event.type === "NightActionSkipped") {
      accounted.add(event.actorId);
    }
  }

  return activeAbilityPlayers(state).every((player) => accounted.has(player.playerId));
}

function winnerAfterNight(state: MafiaGameState, killedPlayerId: string | null) {
  const living = state.players.filter(
    (player) => player.alive && player.playerId !== killedPlayerId,
  );
  const mafiaCount = living.filter((player) => player.factionId === "mafia").length;
  const townCount = living.length - mafiaCount;

  if (mafiaCount === 0) return "town" as const;
  if (mafiaCount >= townCount) return "mafia" as const;
  return null;
}

function resolutionEvents(
  state: MafiaGameState,
  pendingEvents: readonly MafiaEvent[],
): MafiaEvent[] {
  const actions = mergedActions(state, pendingEvents);
  const events: MafiaEvent[] = [];

  if (actions.investigate !== null) {
    const target = state.players.find(
      (player) => player.playerId === actions.investigate?.targetId,
    );
    if (target === undefined) throw new Error("Investigation target invariant failed");
    events.push({
      type: "InvestigationResolved",
      investigatorId: actions.investigate.actorId,
      targetId: target.playerId,
      result: target.factionId === "mafia" ? "MAFIA" : "NOT_MAFIA",
    });
  }

  const killedPlayerId =
    actions.kill !== null && actions.kill.targetId !== actions.protect?.targetId
      ? actions.kill.targetId
      : null;
  if (killedPlayerId !== null) {
    events.push({ type: "PlayerDied", playerId: killedPlayerId, cause: "night" });
  }

  const winner = winnerAfterNight(state, killedPlayerId);
  events.push(
    winner === null
      ? { type: "PhaseChanged", phase: "discussion", round: state.round }
      : { type: "GameEnded", winner },
  );
  return events;
}

function validateTarget(
  state: MafiaGameState,
  actorId: string,
  abilityId: MafiaAbilityId,
  targetId: string,
): string | null {
  const target = state.players.find((player) => player.playerId === targetId);
  if (target === undefined || !target.alive) return "TARGET_NOT_ALLOWED";
  if ((abilityId === "kill" || abilityId === "investigate") && targetId === actorId) {
    return "TARGET_NOT_ALLOWED";
  }

  const actor = state.players.find((player) => player.playerId === actorId);
  if (
    abilityId === "protect" &&
    actor?.lastProtectedPlayerId !== null &&
    actor?.lastProtectedPlayerId === targetId
  ) {
    return "CONSECUTIVE_PROTECTION";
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
  if (player.abilityId !== command.abilityId) return reject("ABILITY_NOT_OWNED");
  if (hasSubmitted(state, player.playerId, command.abilityId)) {
    return reject("ACTION_ALREADY_SUBMITTED");
  }

  const targetError = validateTarget(state, player.playerId, command.abilityId, command.targetId);
  if (targetError !== null) return reject(targetError);

  const submitted: MafiaEvent = {
    type: "NightActionSubmitted",
    abilityId: command.abilityId,
    actorId: player.playerId,
    targetId: command.targetId,
  };
  const pendingEvents = [submitted];
  return {
    accepted: true,
    events: allActionsAccountedFor(state, pendingEvents)
      ? [...pendingEvents, ...resolutionEvents(state, pendingEvents)]
      : pendingEvents,
  };
}

function decideSkip(state: MafiaGameState, actor: ActorContext): Decision<MafiaEvent> {
  if (actor.kind !== "player") return reject("PLAYER_REQUIRED");
  const player = state.players.find((candidate) => candidate.playerId === actor.playerId);
  if (player === undefined) return reject("PLAYER_NOT_FOUND");
  if (!player.alive) return reject("PLAYER_DEAD");
  if (player.abilityId === null) return reject("ABILITY_NOT_OWNED");
  if (hasSubmitted(state, player.playerId, player.abilityId)) {
    return reject("ACTION_ALREADY_SUBMITTED");
  }

  const skipped: MafiaEvent = {
    type: "NightActionSkipped",
    abilityId: player.abilityId,
    actorId: player.playerId,
  };
  const pendingEvents = [skipped];
  return {
    accepted: true,
    events: allActionsAccountedFor(state, pendingEvents)
      ? [...pendingEvents, ...resolutionEvents(state, pendingEvents)]
      : pendingEvents,
  };
}

function decideExpiry(state: MafiaGameState, actor: ActorContext): Decision<MafiaEvent> {
  if (actor.kind !== "system") return reject("SYSTEM_REQUIRED");

  const skips: MafiaEvent[] = activeAbilityPlayers(state)
    .filter((player) => !hasSubmitted(state, player.playerId, player.abilityId))
    .map((player) => ({
      type: "NightActionSkipped",
      abilityId: player.abilityId,
      actorId: player.playerId,
    }));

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

export function nightActionForAbility(
  actions: MafiaGameState["nightActions"],
  abilityId: MafiaAbilityId,
): NightAction | null {
  return actions[abilityKey[abilityId]];
}

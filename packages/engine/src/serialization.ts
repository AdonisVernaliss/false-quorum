import type {
  GameCommand,
  GameEventPayload,
  GameState,
  RulesetEngine,
  SequencedEvent,
} from "./engine.js";

export interface SnapshotExpectation {
  readonly rulesetId: string;
  readonly rulesetVersion: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isGameState(value: unknown): value is GameState {
  if (!isRecord(value)) return false;
  return (
    typeof value.gameId === "string" &&
    value.gameId.length > 0 &&
    typeof value.rulesetId === "string" &&
    value.rulesetId.length > 0 &&
    typeof value.rulesetVersion === "string" &&
    value.rulesetVersion.length > 0 &&
    Number.isInteger(value.revision) &&
    (value.revision as number) >= 0
  );
}

export function serializeSnapshot<State extends GameState>(state: State): string {
  if (!isGameState(state)) throw new Error("Snapshot must contain a valid game state");

  try {
    return JSON.stringify(state);
  } catch {
    throw new Error("Snapshot must be JSON serializable");
  }
}

export function restoreSnapshot<State extends GameState>(
  serialized: string,
  expectation?: SnapshotExpectation,
): State {
  let value: unknown;
  try {
    value = JSON.parse(serialized) as unknown;
  } catch {
    throw new Error("Snapshot must be valid JSON");
  }

  if (!isGameState(value)) throw new Error("Snapshot must contain a valid game state");
  if (
    expectation !== undefined &&
    (value.rulesetId !== expectation.rulesetId ||
      value.rulesetVersion !== expectation.rulesetVersion)
  ) {
    throw new Error("Snapshot does not match the expected ruleset");
  }

  return value as State;
}

export function replayEvents<
  State extends GameState,
  Command extends GameCommand,
  Event extends GameEventPayload,
  Projection,
>(
  engine: RulesetEngine<State, Command, Event, Projection>,
  initial: State,
  events: readonly SequencedEvent<Event>[],
): State {
  return engine.replay(initial, events);
}

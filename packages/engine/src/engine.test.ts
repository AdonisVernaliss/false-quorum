import { describe, expect, test } from "vitest";

import {
  createEngine,
  type ActorContext,
  type GameCommand,
  type GameEventPayload,
  type GameState,
  type RulesetDefinition,
} from "./engine.js";

interface CounterState extends GameState {
  readonly value: number;
}

interface IncrementCommand extends GameCommand {
  readonly type: "increment";
  readonly amount: number;
}

interface IncrementedEvent extends GameEventPayload {
  readonly type: "incremented";
  readonly amount: number;
}

interface CounterProjection {
  readonly revision: number;
  readonly value: number;
}

const ruleset: RulesetDefinition<
  CounterState,
  IncrementCommand,
  IncrementedEvent,
  CounterProjection
> = {
  id: "counter",
  version: "1.0.0",
  decide(_state, _actor, command) {
    if (!Number.isInteger(command.amount) || command.amount <= 0) {
      return { accepted: false, code: "INVALID_AMOUNT" };
    }

    return {
      accepted: true,
      events: Array.from({ length: command.amount }, () => ({
        type: "incremented" as const,
        amount: 1,
      })),
    };
  },
  evolve(state, event) {
    return {
      ...state,
      revision: event.revision,
      value: state.value + event.amount,
    };
  },
  project(state) {
    return { revision: state.revision, value: state.value };
  },
  getAllowedCommands() {
    return [{ type: "increment", amount: 1 }];
  },
};

const initialState: CounterState = {
  gameId: "game-1",
  rulesetId: "counter",
  rulesetVersion: "1.0.0",
  revision: 0,
  value: 0,
};

const actor: ActorContext = { kind: "player", playerId: "player-1" };

describe("createEngine", () => {
  const engine = createEngine(ruleset);

  test("sequences and evolves every event emitted by an accepted command", () => {
    const result = engine.applyCommand(initialState, actor, { type: "increment", amount: 2 });

    expect(result).toMatchObject({ accepted: true });
    if (!result.accepted) throw new Error("Expected an accepted command");

    expect(result.events.map((event) => event.revision)).toEqual([1, 2]);
    expect(result.state).toEqual({ ...initialState, revision: 2, value: 2 });
    expect(initialState).toEqual({ ...initialState, revision: 0, value: 0 });
  });

  test("returns the original state reference for a rejected command", () => {
    const result = engine.applyCommand(initialState, actor, { type: "increment", amount: 0 });

    expect(result).toEqual({
      accepted: false,
      code: "INVALID_AMOUNT",
      events: [],
      state: initialState,
    });
    expect(result.state).toBe(initialState);
  });

  test("replays sequenced events and delegates player-safe reads to the ruleset", () => {
    const applied = engine.applyCommand(initialState, actor, { type: "increment", amount: 2 });
    if (!applied.accepted) throw new Error("Expected an accepted command");

    expect(engine.replay(initialState, applied.events)).toEqual(applied.state);
    expect(engine.projectForPlayer(applied.state, "player-1")).toEqual({ revision: 2, value: 2 });
    expect(engine.getAllowedCommands(applied.state, "player-1")).toEqual([
      { type: "increment", amount: 1 },
    ]);
  });
});

import { describe, expect, test } from "vitest";

import { createEngine, type RulesetDefinition, type SequencedEvent } from "./engine.js";
import { replayEvents, restoreSnapshot, serializeSnapshot } from "./serialization.js";

interface State {
  readonly gameId: string;
  readonly rulesetId: string;
  readonly rulesetVersion: string;
  readonly revision: number;
  readonly value: number;
}

interface Command {
  readonly type: "increment";
}

interface Event {
  readonly type: "incremented";
}

const ruleset: RulesetDefinition<State, Command, Event, { readonly value: number }> = {
  id: "counter",
  version: "1.0.0",
  decide() {
    return { accepted: true, events: [{ type: "incremented" }] };
  },
  evolve(state, event) {
    return { ...state, revision: event.revision, value: state.value + 1 };
  },
  project(state) {
    return { value: state.value };
  },
  getAllowedCommands() {
    return [{ type: "increment" }];
  },
};

const initial: State = {
  gameId: "game-1",
  rulesetId: "counter",
  rulesetVersion: "1.0.0",
  revision: 0,
  value: 0,
};

describe("snapshot serialization", () => {
  test("round-trips JSON state without changing it", () => {
    const serialized = serializeSnapshot(initial);
    const restored = restoreSnapshot<State>(serialized, {
      rulesetId: "counter",
      rulesetVersion: "1.0.0",
    });

    expect(restored).toEqual(initial);
    expect(restored).not.toBe(initial);
  });

  test("rejects malformed or mismatched snapshots", () => {
    expect(() => restoreSnapshot("not-json")).toThrow("valid JSON");
    expect(() => restoreSnapshot("{}")).toThrow("game state");
    expect(() =>
      restoreSnapshot<State>(serializeSnapshot(initial), {
        rulesetId: "other",
        rulesetVersion: "1.0.0",
      }),
    ).toThrow("ruleset");
  });

  test("replays ordered events to the same state", () => {
    const engine = createEngine(ruleset);
    const events: readonly SequencedEvent<Event>[] = [
      { type: "incremented", revision: 1 },
      { type: "incremented", revision: 2 },
    ];

    expect(replayEvents(engine, initial, events)).toEqual({ ...initial, revision: 2, value: 2 });
  });
});

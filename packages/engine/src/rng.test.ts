import { describe, expect, test } from "vitest";

import { createSeededRandom } from "./rng.js";

describe("createSeededRandom", () => {
  test("replays the same integer sequence and shuffle for the same seed", () => {
    const first = createSeededRandom("case-17");
    const second = createSeededRandom("case-17");

    const firstSequence = [first.nextInt(100), first.nextInt(100), first.nextInt(100)];
    const secondSequence = [second.nextInt(100), second.nextInt(100), second.nextInt(100)];

    expect(firstSequence).toEqual(secondSequence);
    expect(first.shuffle(["a", "b", "c", "d", "e"])).toEqual(
      second.shuffle(["a", "b", "c", "d", "e"]),
    );
  });

  test("does not collapse different seeds to the same sequence", () => {
    const first = createSeededRandom("case-17");
    const second = createSeededRandom("case-18");

    expect([first.nextInt(1_000), first.nextInt(1_000), first.nextInt(1_000)]).not.toEqual([
      second.nextInt(1_000),
      second.nextInt(1_000),
      second.nextInt(1_000),
    ]);
  });

  test("restores the next value from a serializable state", () => {
    const original = createSeededRandom("case-17");
    original.nextInt(10);
    const saved = original.state();
    const expectedNext = original.nextInt(10_000);

    const restored = createSeededRandom(saved);

    expect(restored.nextInt(10_000)).toBe(expectedNext);
  });

  test("rejects an invalid integer bound", () => {
    const random = createSeededRandom("case-17");

    expect(() => random.nextInt(0)).toThrow("positive integer");
    expect(() => random.nextInt(1.5)).toThrow("positive integer");
  });
});

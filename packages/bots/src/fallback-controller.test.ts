import { describe, expect, test } from "vitest";

import { createFallbackBot } from "./fallback-controller.js";

type Command =
  | { readonly type: "ACKNOWLEDGE_ROLE" }
  | { readonly type: "USE_ABILITY"; readonly targetId: string }
  | { readonly type: "CAST_VOTE"; readonly targetId: string }
  | { readonly type: "SKIP_ACTION" };

describe("createFallbackBot", () => {
  test("returns only one of the supplied legal commands without reading hidden state", async () => {
    const projection = new Proxy(
      {},
      {
        get() {
          throw new Error("The fallback controller must not inspect projection internals");
        },
      },
    );
    const allowedCommands: readonly Command[] = [
      { type: "USE_ABILITY", targetId: "p2" },
      { type: "USE_ABILITY", targetId: "p3" },
      { type: "SKIP_ACTION" },
    ];

    const proposal = await createFallbackBot<Command>("bot-17").proposeTurn({
      projection,
      allowedCommands,
    });

    expect(allowedCommands).toContainEqual(proposal.command);
    expect(proposal.message).toBeNull();
  });

  test("is deterministic for the same seed and legal-command sequence", async () => {
    const first = createFallbackBot<Command>("bot-17");
    const second = createFallbackBot<Command>("bot-17");
    const input = {
      projection: { revision: 4 },
      allowedCommands: [
        { type: "CAST_VOTE", targetId: "p2" },
        { type: "CAST_VOTE", targetId: "p3" },
      ] as const,
    };

    expect(await first.proposeTurn(input)).toEqual(await second.proposeTurn(input));
    expect(await first.proposeTurn(input)).toEqual(await second.proposeTurn(input));
  });

  test("prefers an acknowledgement and safely handles no legal command", async () => {
    const controller = createFallbackBot<Command>("bot-17");
    const acknowledged = await controller.proposeTurn({
      projection: {},
      allowedCommands: [{ type: "SKIP_ACTION" }, { type: "ACKNOWLEDGE_ROLE" }],
    });
    const idle = await controller.proposeTurn({ projection: {}, allowedCommands: [] });

    expect(acknowledged.command).toEqual({ type: "ACKNOWLEDGE_ROLE" });
    expect(idle).toEqual({ command: null, message: null });
  });
});

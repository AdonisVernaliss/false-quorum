export type GameId = string;
export type PlayerId = string;

export type ActorContext =
  { readonly kind: "player"; readonly playerId: PlayerId } | { readonly kind: "system" };

export interface GameState {
  readonly gameId: GameId;
  readonly rulesetId: string;
  readonly rulesetVersion: string;
  readonly revision: number;
}

export interface GameCommand {
  readonly type: string;
}

export interface GameEventPayload {
  readonly type: string;
}

export type SequencedEvent<Event extends GameEventPayload> = Event & {
  readonly revision: number;
};

export type Decision<Event extends GameEventPayload> =
  | { readonly accepted: true; readonly events: readonly Event[] }
  | { readonly accepted: false; readonly code: string };

export interface RulesetDefinition<
  State extends GameState,
  Command extends GameCommand,
  Event extends GameEventPayload,
  Projection,
> {
  readonly id: string;
  readonly version: string;
  decide(state: State, actor: ActorContext, command: Command): Decision<Event>;
  evolve(state: State, event: SequencedEvent<Event>): State;
  project(state: State, playerId: PlayerId): Projection;
  getAllowedCommands(state: State, playerId: PlayerId): readonly Command[];
}

export type EngineResult<State extends GameState, Event extends GameEventPayload> =
  | {
      readonly accepted: true;
      readonly events: readonly SequencedEvent<Event>[];
      readonly state: State;
    }
  | {
      readonly accepted: false;
      readonly code: string;
      readonly events: readonly [];
      readonly state: State;
    };

export interface RulesetEngine<
  State extends GameState,
  Command extends GameCommand,
  Event extends GameEventPayload,
  Projection,
> {
  applyCommand(state: State, actor: ActorContext, command: Command): EngineResult<State, Event>;
  replay(state: State, events: readonly SequencedEvent<Event>[]): State;
  projectForPlayer(state: State, playerId: PlayerId): Projection;
  getAllowedCommands(state: State, playerId: PlayerId): readonly Command[];
}

function assertStateMatchesRuleset<State extends GameState>(
  state: State,
  rulesetId: string,
  rulesetVersion: string,
): void {
  if (state.rulesetId !== rulesetId || state.rulesetVersion !== rulesetVersion) {
    throw new Error("Game state does not match the selected ruleset");
  }
}

export function createEngine<
  State extends GameState,
  Command extends GameCommand,
  Event extends GameEventPayload,
  Projection,
>(
  ruleset: RulesetDefinition<State, Command, Event, Projection>,
): RulesetEngine<State, Command, Event, Projection> {
  const replay = (state: State, events: readonly SequencedEvent<Event>[]): State => {
    assertStateMatchesRuleset(state, ruleset.id, ruleset.version);

    return events.reduce((currentState, event) => {
      if (event.revision !== currentState.revision + 1) {
        throw new Error("Game events must have contiguous revisions");
      }

      return ruleset.evolve(currentState, event);
    }, state);
  };

  return {
    applyCommand(state, actor, command) {
      assertStateMatchesRuleset(state, ruleset.id, ruleset.version);
      const decision = ruleset.decide(state, actor, command);

      if (!decision.accepted) {
        return { accepted: false, code: decision.code, events: [], state };
      }

      if (decision.events.length === 0) {
        throw new Error("An accepted command must emit at least one event");
      }

      const events = decision.events.map((event, index) =>
        Object.freeze({ ...event, revision: state.revision + index + 1 }),
      ) as SequencedEvent<Event>[];

      return { accepted: true, events, state: replay(state, events) };
    },
    replay,
    projectForPlayer(state, playerId) {
      assertStateMatchesRuleset(state, ruleset.id, ruleset.version);
      return ruleset.project(state, playerId);
    },
    getAllowedCommands(state, playerId) {
      assertStateMatchesRuleset(state, ruleset.id, ruleset.version);
      return ruleset.getAllowedCommands(state, playerId);
    },
  };
}

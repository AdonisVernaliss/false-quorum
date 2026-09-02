import type { MafiaPhaseId } from "@false-quorum/ruleset-mafia";

const PHASE_DURATION_MS: Readonly<Record<Exclude<MafiaPhaseId, "ended">, number>> = {
  "role-reveal": 30_000,
  night: 45_000,
  discussion: 120_000,
  voting: 45_000,
};

export interface TimerSchedulerDependencies {
  readonly now?: () => number;
  readonly setTimer?: (callback: () => void, delay: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
  readonly onExpire: (input: {
    readonly gameId: string;
    readonly revision: number;
  }) => Promise<void>;
}

interface ScheduledTimer {
  readonly generation: symbol;
  readonly handle: unknown;
  readonly deadline: string;
  readonly durationMs: number;
  readonly revision: number;
}

export class TimerScheduler {
  private readonly timers = new Map<string, ScheduledTimer>();
  private readonly expiring = new Map<string, symbol>();
  private readonly now: () => number;
  private readonly setTimer: (callback: () => void, delay: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private readonly dependencies: TimerSchedulerDependencies) {
    this.now = dependencies.now ?? Date.now;
    this.setTimer = dependencies.setTimer ?? ((callback, delay) => setTimeout(callback, delay));
    this.clearTimer =
      dependencies.clearTimer ?? ((handle) => clearTimeout(handle as NodeJS.Timeout));
  }

  schedule(gameId: string, phase: MafiaPhaseId, revision: number): string | null {
    return this.scheduleFor(
      gameId,
      phase,
      revision,
      phase === "ended" ? null : PHASE_DURATION_MS[phase],
    );
  }

  pause(gameId: string): number | null {
    const current = this.timers.get(gameId);
    if (current === undefined) {
      this.cancel(gameId);
      return null;
    }
    const remainingMs = Math.max(0, new Date(current.deadline).getTime() - this.now());
    this.cancel(gameId);
    return remainingMs;
  }

  resume(
    gameId: string,
    phase: MafiaPhaseId,
    revision: number,
    remainingMs: number | null,
  ): string | null {
    const delay = phase === "ended" ? null : (remainingMs ?? PHASE_DURATION_MS[phase]);
    return this.scheduleFor(gameId, phase, revision, delay);
  }

  private scheduleFor(
    gameId: string,
    phase: MafiaPhaseId,
    revision: number,
    delay: number | null,
    retryAttempt = 0,
  ): string | null {
    this.cancel(gameId);
    if (phase === "ended" || delay === null) return null;
    const deadline = new Date(this.now() + delay).toISOString();
    const generation = Symbol(gameId);
    const handle = this.setTimer(() => {
      const current = this.timers.get(gameId);
      if (current?.generation !== generation) return;
      this.timers.delete(gameId);
      this.expiring.set(gameId, generation);
      void Promise.resolve()
        .then(() => this.dependencies.onExpire({ gameId, revision: current.revision }))
        .catch(() => {
          console.warn("Phase timer failed; an active timer will retry automatically.");
          if (this.expiring.get(gameId) === generation) {
            this.scheduleFor(
              gameId,
              phase,
              current.revision,
              Math.min(30_000, 1_000 * 2 ** retryAttempt),
              retryAttempt + 1,
            );
          }
        })
        .finally(() => {
          if (this.expiring.get(gameId) === generation) this.expiring.delete(gameId);
        });
    }, delay);
    this.timers.set(gameId, { generation, handle, deadline, durationMs: delay, revision });
    return deadline;
  }

  getDeadline(gameId: string): string | null {
    return this.timers.get(gameId)?.deadline ?? null;
  }

  getDurationSeconds(gameId: string): number | null {
    const durationMs = this.timers.get(gameId)?.durationMs;
    return durationMs === undefined ? null : durationMs / 1_000;
  }

  updateRevision(gameId: string, revision: number): void {
    const current = this.timers.get(gameId);
    if (current !== undefined) this.timers.set(gameId, { ...current, revision });
  }

  cancel(gameId: string): void {
    this.expiring.delete(gameId);
    const current = this.timers.get(gameId);
    if (current === undefined) return;
    this.clearTimer(current.handle);
    this.timers.delete(gameId);
  }

  cancelAll(): void {
    this.expiring.clear();
    for (const gameId of this.timers.keys()) this.cancel(gameId);
  }
}

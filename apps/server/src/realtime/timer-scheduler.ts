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
    this.cancel(gameId);
    if (phase === "ended") return null;

    const delay = PHASE_DURATION_MS[phase];
    const deadline = new Date(this.now() + delay).toISOString();
    const generation = Symbol(gameId);
    const handle = this.setTimer(() => {
      const current = this.timers.get(gameId);
      if (current?.generation !== generation) return;
      this.timers.delete(gameId);
      void this.dependencies.onExpire({ gameId, revision: current.revision });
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
    const current = this.timers.get(gameId);
    if (current === undefined) return;
    this.clearTimer(current.handle);
    this.timers.delete(gameId);
  }

  cancelAll(): void {
    for (const gameId of this.timers.keys()) this.cancel(gameId);
  }
}

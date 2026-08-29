export class GameQueue {
  private readonly tails = new Map<string, Promise<void>>();

  async run<Result>(gameId: string, task: () => Promise<Result>): Promise<Result> {
    const previous = this.tails.get(gameId) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => current);
    this.tails.set(gameId, tail);

    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.tails.get(gameId) === tail) this.tails.delete(gameId);
    }
  }
}

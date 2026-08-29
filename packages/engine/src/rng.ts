const ALGORITHM = "mulberry32";
const STEP = 0x6d2b79f5;

export interface RandomState {
  readonly algorithm: typeof ALGORITHM;
  readonly value: number;
}

export interface RandomSource {
  nextFloat(): number;
  nextInt(maxExclusive: number): number;
  shuffle<T>(values: readonly T[]): T[];
  state(): RandomState;
}

function hashSeed(seed: string): number {
  let hash = 1779033703 ^ seed.length;

  for (let index = 0; index < seed.length; index += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(index), 3432918353);
    hash = (hash << 13) | (hash >>> 19);
  }

  hash = Math.imul(hash ^ (hash >>> 16), 2246822507);
  hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
  return (hash ^ (hash >>> 16)) >>> 0;
}

function validateState(state: RandomState): void {
  if (
    state.algorithm !== ALGORITHM ||
    !Number.isInteger(state.value) ||
    state.value < 0 ||
    state.value > 0xffffffff
  ) {
    throw new Error("Invalid random state");
  }
}

export function createSeededRandom(seedOrState: string | RandomState): RandomSource {
  if (typeof seedOrState !== "string") {
    validateState(seedOrState);
  }

  let value = typeof seedOrState === "string" ? hashSeed(seedOrState) : seedOrState.value;

  const nextFloat = (): number => {
    value = (value + STEP) >>> 0;
    let result = value;
    result = Math.imul(result ^ (result >>> 15), result | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };

  return {
    nextFloat,
    nextInt(maxExclusive) {
      if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
        throw new Error("Random integer bound must be a positive integer");
      }

      return Math.floor(nextFloat() * maxExclusive);
    },
    shuffle<T>(values: readonly T[]): T[] {
      const shuffled = [...values];

      for (let index = shuffled.length - 1; index > 0; index -= 1) {
        const other = Math.floor(nextFloat() * (index + 1));
        [shuffled[index], shuffled[other]] = [shuffled[other] as T, shuffled[index] as T];
      }

      return shuffled;
    },
    state() {
      return { algorithm: ALGORITHM, value };
    },
  };
}

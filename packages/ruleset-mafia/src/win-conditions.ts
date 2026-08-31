import type { MafiaWinnerId } from "./constants.js";
import type { MafiaPlayerState } from "./types.js";

export function determineWinner(
  players: readonly MafiaPlayerState[],
  eliminatedPlayerIds: string | readonly string[] | null = null,
): MafiaWinnerId | null {
  const eliminated = new Set(
    eliminatedPlayerIds === null
      ? []
      : typeof eliminatedPlayerIds === "string"
        ? [eliminatedPlayerIds]
        : eliminatedPlayerIds,
  );
  const living = players.filter((player) => player.alive && !eliminated.has(player.playerId));
  if (living.length === 0) return "draw";

  const mafiaCount = living.filter((player) => player.factionId === "mafia").length;
  const maniacCount = living.filter((player) => player.factionId === "maniac").length;
  const townCount = living.filter((player) => player.factionId === "town").length;

  if (maniacCount > 0) {
    return maniacCount === living.length ? "maniac" : null;
  }
  if (mafiaCount === 0) return "town";
  if (mafiaCount >= townCount) return "mafia";
  return null;
}

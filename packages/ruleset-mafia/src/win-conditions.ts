import type { MafiaFactionId } from "./constants.js";
import type { MafiaPlayerState } from "./types.js";

export function determineWinner(
  players: readonly MafiaPlayerState[],
  eliminatedPlayerId: string | null = null,
): MafiaFactionId | null {
  const living = players.filter((player) => player.alive && player.playerId !== eliminatedPlayerId);
  const mafiaCount = living.filter((player) => player.factionId === "mafia").length;
  const townCount = living.length - mafiaCount;

  if (mafiaCount === 0) return "town";
  if (mafiaCount >= townCount) return "mafia";
  return null;
}

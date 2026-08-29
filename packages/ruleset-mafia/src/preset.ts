import type { MafiaRoleId } from "./constants.js";

export interface MafiaPreset {
  readonly id: string;
  readonly seatCount: number;
  readonly roles: readonly MafiaRoleId[];
}

const classicSixRoles = [
  "mafia",
  "doctor",
  "commissioner",
  "civilian",
  "civilian",
  "civilian",
] as const satisfies readonly MafiaRoleId[];

export const classicSixPreset: MafiaPreset = Object.freeze({
  id: "classic-six",
  seatCount: 6,
  roles: Object.freeze(classicSixRoles),
});

import type { MafiaMode, MafiaRoleId } from "./constants.js";

export interface MafiaPreset {
  readonly id: string;
  readonly mode: MafiaMode;
  readonly seatCount: number;
  readonly roles: readonly MafiaRoleId[];
}

export const MIN_CLASSIC_SEATS = 6;
export const MIN_EXTENDED_SEATS = 8;
export const MAX_MAFIA_SEATS = 12;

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
  mode: "classic",
  seatCount: 6,
  roles: Object.freeze(classicSixRoles),
});

export function classicPresetForSeatCount(seatCount: number): MafiaPreset {
  if (
    !Number.isInteger(seatCount) ||
    seatCount < MIN_CLASSIC_SEATS ||
    seatCount > MAX_MAFIA_SEATS
  ) {
    throw new Error(`Classic mode requires ${MIN_CLASSIC_SEATS} to ${MAX_MAFIA_SEATS} players`);
  }
  if (seatCount === classicSixPreset.seatCount) return classicSixPreset;

  const mafiaCount = seatCount >= 11 ? 3 : seatCount >= 8 ? 2 : 1;
  const roles: MafiaRoleId[] = [
    ...Array.from({ length: mafiaCount }, () => "mafia" as const),
    "doctor",
    "commissioner",
    ...Array.from({ length: seatCount - mafiaCount - 2 }, () => "civilian" as const),
  ];
  return Object.freeze({
    id: `classic-${seatCount}`,
    mode: "classic",
    seatCount,
    roles: Object.freeze(roles),
  });
}

const extendedRoles: Readonly<Record<number, readonly MafiaRoleId[]>> = {
  8: ["don", "mafia", "doctor", "commissioner", "escort", "civilian", "civilian", "civilian"],
  9: [
    "don",
    "mafia",
    "doctor",
    "commissioner",
    "escort",
    "maniac",
    "civilian",
    "civilian",
    "civilian",
  ],
  10: [
    "don",
    "mafia",
    "doctor",
    "commissioner",
    "escort",
    "maniac",
    "bodyguard",
    "civilian",
    "civilian",
    "civilian",
  ],
  11: [
    "don",
    "mafia",
    "mafia",
    "doctor",
    "commissioner",
    "escort",
    "maniac",
    "bodyguard",
    "civilian",
    "civilian",
    "civilian",
  ],
  12: [
    "don",
    "mafia",
    "lawyer",
    "doctor",
    "commissioner",
    "escort",
    "maniac",
    "bodyguard",
    "civilian",
    "civilian",
    "civilian",
    "civilian",
  ],
};

export function extendedPresetForSeatCount(seatCount: number): MafiaPreset {
  if (
    !Number.isInteger(seatCount) ||
    seatCount < MIN_EXTENDED_SEATS ||
    seatCount > MAX_MAFIA_SEATS
  ) {
    throw new Error(`Extended mode requires ${MIN_EXTENDED_SEATS} to ${MAX_MAFIA_SEATS} players`);
  }
  const roles = extendedRoles[seatCount];
  if (roles === undefined) throw new Error("Extended preset invariant failed");
  return Object.freeze({
    id: `extended-${seatCount}`,
    mode: "extended",
    seatCount,
    roles: Object.freeze([...roles]),
  });
}

export function presetForMode(mode: MafiaMode, seatCount: number): MafiaPreset {
  return mode === "classic"
    ? classicPresetForSeatCount(seatCount)
    : extendedPresetForSeatCount(seatCount);
}

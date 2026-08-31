export const MAFIA_RULESET_ID = "mafia";
export const MAFIA_RULESET_VERSION = "2.0.0";

export const MAFIA_MODES = ["classic", "extended"] as const;
export type MafiaMode = (typeof MAFIA_MODES)[number];

export const ROLE_IDS = [
  "civilian",
  "mafia",
  "doctor",
  "commissioner",
  "don",
  "escort",
  "maniac",
  "bodyguard",
  "lawyer",
] as const;
export type MafiaRoleId = (typeof ROLE_IDS)[number];

export const FACTION_IDS = ["town", "mafia", "maniac"] as const;
export type MafiaFactionId = (typeof FACTION_IDS)[number];
export type MafiaWinnerId = MafiaFactionId | "draw";

export const ABILITY_IDS = [
  "kill",
  "protect",
  "investigate",
  "commissioner-shot",
  "roleblock",
  "serial-kill",
  "find-commissioner",
  "guard",
  "defend",
] as const;
export type MafiaAbilityId = (typeof ABILITY_IDS)[number];

export const PHASE_IDS = ["role-reveal", "night", "discussion", "voting", "ended"] as const;
export type MafiaPhaseId = (typeof PHASE_IDS)[number];

export const roleFaction: Readonly<Record<MafiaRoleId, MafiaFactionId>> = {
  bodyguard: "town",
  civilian: "town",
  commissioner: "town",
  doctor: "town",
  don: "mafia",
  escort: "town",
  lawyer: "mafia",
  mafia: "mafia",
  maniac: "maniac",
};

export const roleAbilities: Readonly<Record<MafiaRoleId, readonly MafiaAbilityId[]>> = {
  bodyguard: ["guard"],
  civilian: [],
  commissioner: ["investigate", "commissioner-shot"],
  doctor: ["protect"],
  don: ["find-commissioner"],
  escort: ["roleblock"],
  lawyer: ["defend"],
  mafia: [],
  maniac: ["serial-kill"],
};

export function isAttackAbility(abilityId: MafiaAbilityId): boolean {
  return abilityId === "kill" || abilityId === "commissioner-shot" || abilityId === "serial-kill";
}

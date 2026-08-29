export const CLASSIC_MAFIA_RULESET_ID = "classic-mafia";
export const CLASSIC_MAFIA_RULESET_VERSION = "1.0.0";

export const ROLE_IDS = ["civilian", "mafia", "doctor", "commissioner"] as const;
export type MafiaRoleId = (typeof ROLE_IDS)[number];

export const FACTION_IDS = ["town", "mafia"] as const;
export type MafiaFactionId = (typeof FACTION_IDS)[number];

export const ABILITY_IDS = ["kill", "protect", "investigate"] as const;
export type MafiaAbilityId = (typeof ABILITY_IDS)[number];

export const PHASE_IDS = ["role-reveal", "night", "discussion", "voting", "ended"] as const;
export type MafiaPhaseId = (typeof PHASE_IDS)[number];

export const roleFaction: Readonly<Record<MafiaRoleId, MafiaFactionId>> = {
  civilian: "town",
  commissioner: "town",
  doctor: "town",
  mafia: "mafia",
};

export const roleAbility: Readonly<Record<MafiaRoleId, MafiaAbilityId | null>> = {
  civilian: null,
  commissioner: "investigate",
  doctor: "protect",
  mafia: "kill",
};

/**
 * Extracteur ETL lecture-seule (100 % officiel jeu + SQLite) :
 *   - data/tog_data_decrypted.db (tables stats, progression, boss, équipement, révolution)
 *   - data/extracted-skills.json (370 export_skill_* + skillCondition déchiffrés des bundles PC)
 *   - data/hero-kits.json (uniquement pour les noms affichés FR/EN et descriptions d'aéronefs)
 *
 * Génère : data/db-bundle.js (UMD / window.TOG_DB, compatible file:// et Node.js)
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

function resolveFirstExisting(candidates) {
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return candidates.find(Boolean);
}

const DB_PATH = resolveFirstExisting([
  process.env.TOG_DB_PATH,
  path.join(ROOT_DIR, "data", "tog_data_decrypted.db"),
  "C:\\Users\\marti\\Desktop\\tognw-decrypt-db\\tog_data_decrypted.db"
]);

const EXTRACTED_SKILLS_PATH = resolveFirstExisting([
  process.env.TOG_SKILLS_PATH,
  path.join(ROOT_DIR, "data", "extracted-skills.json"),
  path.join(os.tmpdir(), "tog-extracted-skills.json")
]);

const HERO_KITS_PATH = path.join(ROOT_DIR, "data", "hero-kits.json");
const OUT_PATH = path.join(ROOT_DIR, "data", "db-bundle.js");

const FACTION_ID_TO_KEY = {
  1: "Light",
  2: "Dark",
  3: "Fire",
  4: "Water",
  5: "Land",
  99: "Neutral"
};

const FACTION_LABELS = {
  Light: "Jaune (Lumière)",
  Dark: "Violet (Ténèbres)",
  Fire: "Rouge (Feu)",
  Water: "Bleu (Eau)",
  Land: "Vert (Terre)",
  Neutral: "Neutre"
};

const ROLE_ID_TO_NAME = {
  4001: "Tank",
  4002: "Warrior",
  4003: "Assassin",
  4004: "Ranged",
  4005: "Mage",
  4006: "Support"
};

const RARITY_FROM_DB = (rb, sub) => {
  if (rb === 5) return "EX";
  if (rb === 4) return sub === 401 ? "XSR+" : "SSR+";
  if (rb === 3) return "SSR";
  if (rb === 2) return "SR";
  return "R";
};

const COLLAB_CHAR_IDS = new Set([
  "24", "25", "26", "30", "31", "32", "35", "36", "608", "609", "610", "611"
]);

const IGNITION_TYPE_TO_KEY = {
  1: "celina",
  2: "doris",
  3: "bergamot",
  4: "el",
  5: "runda",
  6: "raihanna",
  7: "abgrund",
  8: "idea",
  9: "sundance",
  10: "sela",
  11: "alocasia",
  12: "rafflesia",
  13: "bari",
  14: "mago",
  15: "asura",
  16: "capelinel"
};

// Sets d'Armes d'Ignition réels + mix 2+2
const IGNITION_EFFECTS = {
  celina: {
    id: "celina", name: "Celina (4p · Tank / Résistance Crit)", roleTag: "Tank Défensif", category: "support",
    summary: "2p: +40% Réd. Dégâts Crit | 4p: Soin 30% PV max & +12% Rés. Phys/Mag (max 5).",
    bonus2p: { critReduceRating: 0.40 },
    bonus4p: {}
  },
  sundance: {
    id: "sundance", name: "Sundance (4p · Auto-Attaque)", roleTag: "DPS Auto-Attaque", category: "dps",
    summary: "2p: +50 ACC & +12% Pierce Auto (Âme 15: +55 / +15%) | 4p: Auto-attaques ignorent 20% DÉF + +200% ATQ sup. (+100%/5s max 3 ; Âme 30: 30% DÉF +250% max 4).",
    bonus2p: { accuracy: 50, normalPierceRating: 0.12 },
    soulBonus2p: { accuracy: 55, normalPierceRating: 0.15 },
    bonus4p: { normalDefIgnore: 0.20, normalBonusAtkRate: 2.00, normalBossStackBonus: { interval: 5.0, maxStacks: 3, ratePerStack: 1.0 } },
    soulBonus4p: { normalDefIgnore: 0.30, normalBonusAtkRate: 2.50, normalBossStackBonus: { interval: 5.0, maxStacks: 4, ratePerStack: 1.0 } }
  },
  mago: {
    id: "mago", name: "Mago (4p · Drain EP & Crit)", roleTag: "DPS Drain EP", category: "dps",
    summary: "2p: +10% ATQ & +10% Crit (Âme 15: +20% / +15%) | 4p: Sur drain EP : +10% Dégâts Crit/stack (max +50%) + ignore 20% DÉF ; Âme 30: +8% Crit & +16% Dégâts Crit / 4s (max 5), ignore 40% DÉF & +250% ATQ sur Comp./Ult (5s).",
    bonus2p: { attackRating: 0.10, critRating: 0.10 },
    soulBonus2p: { attackRating: 0.20, critRating: 0.15 },
    bonus4p: { onSelfEnergyDrainStack: { maxStacks: 5, critBonusPerStack: 0.10, defIgnoreAtMax: 0.20 } },
    soulBonus4p: { periodicCritStack: { interval: 4.0, maxStacks: 5, critPerStack: 0.08, critBonusPerStack: 0.16, defIgnoreAtMax: 0.40, skillAtkBuff: { duration: 5.0, attackRating: 2.50 } } }
  },
  asura: {
    id: "asura", name: "Asura (4p · Rage Ultime +400% ATQ)", roleTag: "DPS Burst Ultime", category: "dps",
    summary: "2p: +15% Pierce Ultime (Âme 15: +25%) | 4p: +1 Rage/auto (max 8) ; Ultime donne +50% ATQ/stack (max +400%, 5s) ; Âme 30: +2 Rage/auto, +60% ATQ & +12% Pierce Ultime/stack.",
    bonus2p: { ultimatePierceRating: 0.15 },
    soulBonus2p: { ultimatePierceRating: 0.25 },
    bonus4p: { rageStackOnBasic: { maxStacks: 8 }, rageUltBuff: { duration: 5.0, atkPerStack: 0.50 } },
    soulBonus4p: { rageStackOnBasic: { maxStacks: 8, perHit: 2 }, rageUltBuff: { duration: 5.0, atkPerStack: 0.60, ultPiercePerStack: 0.12 } }
  },
  capelinel: {
    id: "capelinel", name: "Capelinel (4p · Rangée +30% Pierce / -30% Rés)", roleTag: "Support Perforation", category: "support",
    uniqueAura: true, sameRowOnly: true,
    summary: "2p: +35 ACC Effet & +10 Vélo (Âme 15: +55 / +20) | 4p: Bouclier rangée (Âme 30: Tous alliés) +30%/+40% Pierce & -30%/-40% Rés. Boss.",
    bonus2p: { debuffAccuracy: 35, haste: 10 },
    soulBonus2p: { debuffAccuracy: 55, haste: 20 },
    bonus4p: {
      sameRowOnly: true, uniqueAura: true,
      rowBarrierPierce: {
        cooldown: 5.0, duration: 10.0, shieldAtkRate: 8.0,
        allyStats: { physicalPierceRating: 0.30, magicPierceRating: 0.30 },
        bossStats: { physicalResistRating: -0.30, magicResistRating: -0.30 }
      }
    },
    soulBonus4p: {
      allAllies: true, uniqueAura: true,
      rowBarrierPierce: {
        allAllies: true, cooldown: 5.0, duration: 10.0, shieldAtkRate: 8.0,
        allyStats: { physicalPierceRating: 0.40, magicPierceRating: 0.40 },
        bossStats: { physicalResistRating: -0.40, magicResistRating: -0.40 }
      }
    }
  },
  runda: {
    id: "runda", name: "Runda (4p · Rangée +100 EP/s & +50% DÉF)", roleTag: "Support Batterie", category: "support",
    uniqueAura: true, sameRowOnly: true,
    summary: "2p: +30% PV Max (Âme 15: +50%) | 4p: Bouclier rangée (Âme 30: Tous alliés, 100% PV Max) +50% DÉF (+50% ATQ à Âme 30) & +100 EP/s.",
    bonus2p: { healthRating: 0.30 },
    soulBonus2p: { healthRating: 0.50 },
    bonus4p: {
      sameRowOnly: true, uniqueAura: true,
      rowBarrierPulse: { cooldown: 5.0, duration: 10.0, shieldMaxHpRatio: 0.30, energyPerSec: 100, stats: { defenseRating: 0.50 } }
    },
    soulBonus4p: {
      allAllies: true, uniqueAura: true,
      rowBarrierPulse: { allAllies: true, cooldown: 5.0, duration: 10.0, shieldMaxHpRatio: 1.00, energyPerSec: 100, stats: { defenseRating: 0.50, attackRating: 0.50 } }
    }
  },
  doris: {
    id: "doris", name: "Doris (4p · Vitesse & Vélocité)", roleTag: "Support Vitesse", category: "support",
    uniqueAura: true, backRowOnly: true,
    summary: "2p: +20 Vélocité (Âme 15: +30) | 4p: Bouclier BACK (+40 Vélocité) ; Âme 30: Tous alliés (+40 Vélocité & +20 Vit. Attaque, -20 Vélo Boss au break).",
    bonus2p: { haste: 20 },
    soulBonus2p: { haste: 30 },
    bonus4p: {
      backRowOnly: true, uniqueAura: true,
      backBarrierPulse: { cooldown: 5.0, duration: 10.0, shieldAtkRate: 8.0, enemyEnergyDrainOnBreak: 300, stats: { haste: 40 } }
    },
    soulBonus4p: {
      allAllies: true, uniqueAura: true,
      backBarrierPulse: { allAllies: true, cooldown: 5.0, duration: 10.0, shieldAtkRate: 8.0, enemyEnergyDrainOnBreak: 300, enemyHasteDebuffOnBreak: -20, stats: { haste: 40, attackHaste: 20 } }
    }
  },
  el: {
    id: "el", name: "El (4p · Vitesse Auto & Hit Barrier)", roleTag: "DPS Auto / Survie", category: "dps",
    summary: "2p: +20 Vitesse d'Attaque & +10% Pierce Normal (Âme 15: +25 / +15%) | 4p: +1 Hit Barrier (3s, max 3) sur auto-attaque.",
    bonus2p: { attackHaste: 20, normalPierceRating: 0.10 },
    soulBonus2p: { attackHaste: 25, normalPierceRating: 0.15 },
    bonus4p: { hitBarrierOnNormal: { maxStacks: 3, duration: 3.0 } }
  },
  raihanna: {
    id: "raihanna", name: "Raihanna (4p · Burst & +300 EP/10s)", roleTag: "Burst + Batterie Self", category: "dps",
    summary: "2p: +20% ATQ (Âme 15: +40%) | 4p: 1er coup garanti +300% ATQ (Âme 30: +500% + +500% ATQ 5s) + Immunité CC 5s, puis +300 EP / 10s.",
    bonus2p: { attackRating: 0.20 },
    soulBonus2p: { attackRating: 0.40 },
    bonus4p: { ccImmuneInitial: 5.0, firstHitBurst: { attackRatingBonus: 3.00, guaranteedHit: true }, periodicEnergy: { interval: 10.0, amount: 300 } },
    soulBonus4p: { ccImmuneInitial: 5.0, firstHitBurst: { attackRatingBonus: 5.00, guaranteedHit: true, postAtkBuff: { duration: 5.0, attackRating: 5.00 } }, periodicEnergy: { interval: 10.0, amount: 300 } }
  },
  abgrund: {
    id: "abgrund", name: "Abgrund (4p · Furtivité & Crit)", roleTag: "Assassin / Camouflage", category: "dps",
    summary: "2p: +10% Crit & +30% Dégâts Crit | 4p: +200 EP/s en camouflage ; à la révélation +50% Crit (8s).",
    bonus2p: { critRating: 0.10, critBonusRating: 0.30 },
    bonus4p: { stealthEnergyPerSec: 200, stealthHealAtkRate: 3.0, revealCritBuff: { duration: 8.0, critRating: 0.50, skillBlockHits: 3 } }
  },
  idea: {
    id: "idea", name: "Idea (4p · +500 EP 1ère Ult)", roleTag: "Support / Cycle EP", category: "support",
    summary: "2p: +65 Rés. Effet | 4p: Restaure +500 EP après la 1ère Ultime.",
    bonus2p: { debuffDodge: 65 },
    bonus4p: { ultEnergyRefund: { amount: 500, maxTriggers: 1 } }
  },
  rafflesia: {
    id: "rafflesia", name: "Rafflesia (4p · Anti-CC & -500 EP Boss)", roleTag: "Anti-CC + Drain EP", category: "support",
    summary: "2p: +15% PV & +15 Vélocité | 4p: Purifie CC (CD 6s), +200 EP & -100 EP/s au Boss (5s).",
    bonus2p: { healthRating: 0.15, haste: 15 },
    bonus4p: { ccCleanseCounter: { cooldown: 6.0, immuneDuration: 2.0, energyRestore: 200, enemyEnergyDrainPerSec: 100, drainDuration: 5.0 } }
  },
  bari: {
    id: "bari", name: "Bari (4p · Survie 75%/50%/25%)", roleTag: "Tank / Survie", category: "support",
    summary: "2p: +35 Rés. Effet & +10 Vélocité (Âme 15: +55 / +20) | 4p: Paliers PV 75% (3 Blocks), 50% (soin), 25% (Invuln 2s).",
    bonus2p: { debuffDodge: 35, haste: 10 },
    soulBonus2p: { debuffDodge: 55, haste: 20 },
    bonus4p: { hpThresholds: { shield75: 3, heal50: 0.05, inv25: 2.0 } }
  },
  sela: {
    id: "sela", name: "Sela (4p · DÉF + Rés. Phys/Mag)", roleTag: "Tank / Résistance", category: "support",
    summary: "2p: +30% DÉF & +35 Rés. Effet | 4p: +12% Rés. Phys/Mag.",
    bonus2p: { defenseRating: 0.30, debuffDodge: 35 },
    bonus4p: { physicalResistRating: 0.12, magicResistRating: 0.12 }
  },
  bergamot: {
    id: "bergamot", name: "Bergamot (4p · Vol de Vie & Soin)", roleTag: "Bruiser / Sustain", category: "support",
    summary: "2p: +20% Vol de Vie & +35 ACC | 4p: Sous 30% PV : soin 100% + +20% Vol de Vie & +20% ACC.",
    bonus2p: { lifeLeechRating: 0.20, accuracy: 35 },
    bonus4p: { fullHealBelow30: true, postTriggerStats: { lifeLeechRating: 0.20, accuracyPctBonus: 0.20 } }
  },
  alocasia: {
    id: "alocasia", name: "Alocasia (4p · Esquive Auto)", roleTag: "Tank Esquive", category: "support",
    summary: "2p: +55 Esquive | 4p: +50% Esquive contre les auto-attaques.",
    bonus2p: { dodge: 55 },
    bonus4p: { basicEvaBonus: 0.50 }
  },
  myeongwol: {
    id: "myeongwol", name: "Myeongwol (4p · Vol de Vie & Soin)", roleTag: "Bruiser / Sustain", category: "support",
    summary: "2p: +20% Vol de Vie & +35 ACC | 4p: Sous 30% PV : soin 100% + +20% Vol de Vie & +20% ACC.",
    bonus2p: { lifeLeechRating: 0.20, accuracy: 35 },
    bonus4p: { fullHealBelow30: true, postTriggerStats: { lifeLeechRating: 0.20, accuracyPctBonus: 0.20 } }
  },
  raihanna_abgrund: {
    id: "raihanna_abgrund", name: "Mix 2p Raihanna + 2p Abgrund", roleTag: "DPS Hybride 2+2", category: "dps",
    summary: "2p Raihanna (+20% ATQ) + 2p Abgrund (+10% Crit & +30% Dégâts Crit).",
    bonus2p: { attackRating: 0.20, critRating: 0.10, critBonusRating: 0.30 }, bonus4p: {}
  },
  raihanna_mago: {
    id: "raihanna_mago", name: "Mix 2p Raihanna + 2p Mago", roleTag: "DPS ATQ/Crit 2+2", category: "dps",
    summary: "2p Raihanna (+20% ATQ) + 2p Mago (+10% ATQ & +10% Crit).",
    bonus2p: { attackRating: 0.30, critRating: 0.10 }, bonus4p: {}
  },
  sundance_el: {
    id: "sundance_el", name: "Mix 2p Sundance + 2p El", roleTag: "DPS Auto 2+2", category: "dps",
    summary: "2p Sundance (+50 ACC & +12% Pierce Normal) + 2p El (+20 ATK SPD & +10% Pierce Normal).",
    bonus2p: { accuracy: 50, normalPierceRating: 0.22, attackHaste: 20 }, bonus4p: {}
  },
  raihanna_asura: {
    id: "raihanna_asura", name: "Mix 2p Raihanna + 2p Asura", roleTag: "DPS Ultime 2+2", category: "dps",
    summary: "2p Raihanna (+20% ATQ) + 2p Asura (+15% Pierce Ultime).",
    bonus2p: { attackRating: 0.20, ultimatePierceRating: 0.15 }, bonus4p: {}
  }
};

const SLOT4_MAIN_STATS = {
  critBonusRating: { id: "critBonusRating", label: "Dégâts Critiques (+48%)", stat: "critBonusRating", value: 0.48 },
  magicResistRating: { id: "magicResistRating", label: "Résistance Magique (+35%)", stat: "magicResistRating", value: 0.35 },
  debuffDodge: { id: "debuffDodge", label: "Résistance Effet (+140)", stat: "debuffDodge", value: 140 },
  debuffAccuracy: { id: "debuffAccuracy", label: "Précision Effet (+140)", stat: "debuffAccuracy", value: 140 },
  critReduceRating: { id: "critReduceRating", label: "Réduction Dégâts Crit (+35%)", stat: "critReduceRating", value: 0.35 }
};

const SLOT5_MAIN_STATS = {
  physicalPierceRating: { id: "physicalPierceRating", label: "Perforation Physique (+40%)", stat: "physicalPierceRating", value: 0.40 },
  magicPierceRating: { id: "magicPierceRating", label: "Perforation Magique (+40%)", stat: "magicPierceRating", value: 0.40 },
  critRating: { id: "critRating", label: "Taux Critique (+32%)", stat: "critRating", value: 0.32 },
  physicalResistRating: { id: "physicalResistRating", label: "Résistance Physique (+35%)", stat: "physicalResistRating", value: 0.35 },
  critResistRating: { id: "critResistRating", label: "Résistance Critique (+32%)", stat: "critResistRating", value: 0.32 }
};

const SUBSTAT_PROFILES = {
  dps_balanced: {
    id: "dps_balanced", label: "DPS Équilibré (ACC + Pierce + Crit + ATQ%)",
    stats: { accuracy: 240, physicalPierceRating: 0.20, magicPierceRating: 0.20, critRating: 0.18, critBonusRating: 0.30, attackRating: 0.25, haste: 12 }
  },
  dps_pierce_focus: {
    id: "dps_pierce_focus", label: "Focus Perforation & Précision",
    stats: { accuracy: 300, physicalPierceRating: 0.30, magicPierceRating: 0.30, critRating: 0.12, critBonusRating: 0.20, attackRating: 0.20, haste: 10 }
  },
  dps_crit_focus: {
    id: "dps_crit_focus", label: "Focus Critique & ATQ%",
    stats: { accuracy: 200, physicalPierceRating: 0.12, magicPierceRating: 0.12, critRating: 0.26, critBonusRating: 0.42, attackRating: 0.30, haste: 12 }
  },
  support_haste_acc: {
    id: "support_haste_acc", label: "Support (Vélocité + Rés. Effet + ACC)",
    stats: { accuracy: 240, haste: 28, debuffDodge: 120, debuffAccuracy: 80, cooltimeReductionRating: 0.12, physicalResistRating: 0.22, magicResistRating: 0.22 }
  }
};

function slimStatObj(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== 0 && v !== undefined && v !== null) out[k] = v;
  }
  return out;
}

function statListRowToObj(row) {
  if (!row) return {};
  const o = {};
  for (const [k, v] of Object.entries(row)) {
    if (k.startsWith("_") && k !== "_unique_key" && k !== "_statName" && typeof v === "number" && v !== 0) {
      o[k.slice(1)] = v;
    }
  }
  return o;
}

function addStatsMut(dst, src) {
  if (!src) return dst;
  for (const [k, v] of Object.entries(src)) {
    if (typeof v === "number") {
      dst[k] = +((dst[k] || 0) + v).toFixed(6);
    }
  }
  return dst;
}

function extractStatFromRow(row) {
  if (!row) return {};
  return {
    health: row._health || 0,
    healthRating: row._healthRating || 0,
    attack: row._attack || 0,
    attackRating: row._attackRating || 0,
    defense: row._defense || 0,
    defenseRating: row._defenseRating || 0,
    critRating: row._critRating || 0,
    critBonusRating: row._critBonusRating || 0,
    accuracy: row._accuracy || 0,
    dodge: row._dodge || 0,
    haste: row._haste || 0,
    recoveryRating: row._recoveryRating || 0,
    magicResistRating: row._magicResistRating || 0,
    physicalResistRating: row._physicalResistRating || 0,
    magicIncreaseRating: row._magicIncreaseRating || 0,
    physicalIncreaseRating: row._physicalIncreaseRating || 0,
    lifeLeechRating: row._lifeLeechRating || 0,
    critResistRating: row._critResistRating || 0,
    critReduceRating: row._critReduceRating || 0,
    magicPierceRating: row._magicPierceRating || 0,
    physicalPierceRating: row._physicalPierceRating || 0,
    finalResistRating: row._finalResistRating || 0,
    finalResist2Rating: row._finalResist2Rating || 0,
    debuffAccuracy: row._debuffAccuracy || 0,
    debuffDodge: row._debuffDodge || 0,
    cooltimeReductionRating: row._cooltimeReductionRating || 0,
    ultimatePierceRating: row._ultimatePierceRating || 0,
    ultimateResistRating: row._ultimateResistRating || 0,
    ultimateIncreaseRating: row._ultimateIncreaseRating || 0,
    normalPierceRating: row._normalPierceRating || 0,
    normalResistRating: row._normalResistRating || 0,
    normalIncreaseRating: row._normalIncreaseRating || 0,
    fixedDamageResistRating: row._fixedDamageResistRating || 0,
    healRating: row._healRating || 0,
    givingHealRating: row._givingHealRating || 0
  };
}

function buildSectionGroup(db, tableName, groupCol, groupId) {
  const rows = db.prepare(`
    SELECT d._damageSectionID as id, d._requiredDamage as req, d._damageExponent as exp,
           d._overwhelming as ovw, d._bossLvIncrease as lvInc, d._slotGrade as sg, d._stat as statId
    FROM "${tableName}" d
    WHERE d."${groupCol}" = ?
    ORDER BY d._damageSectionID
  `).all(groupId);

  const statStmt = db.prepare("SELECT * FROM stat_list WHERE _unique_key = ?");
  let cumLv = 0;
  return rows.map((r, idx) => {
    cumLv += (idx === 0 ? 0 : (r.lvInc || 10));
    const st = statStmt.get(String(r.statId)) || {};
    const prev = rows[idx - 1];
    const reqVal = idx === 0 ? 0 : (prev.req * Math.pow(10, prev.exp || 0));
    return {
      id: r.id,
      req: reqVal,
      lv: cumLv,
      ovw: r.ovw || 0,
      sg: r.sg || 1,
      atk: st._attack || 0,
      atkR: st._attackRating || 0,
      def: st._defense || 0,
      defR: st._defenseRating || 0,
      acc: st._accuracy || 0,
      dod: st._dodge || 0,
      hst: st._haste || 0,
      mRes: st._magicResistRating || 0,
      pRes: st._physicalResistRating || 0,
      cRes: st._critResistRating || 0,
      cRed: st._critReduceRating || 0,
      fRes1: st._finalResistRating || 0,
      fRes2: st._finalResist2Rating || 0,
      uRes: st._ultimateResistRating || 0,
      nRes: st._normalResistRating || 0,
      fixRes: st._fixedDamageResistRating || 0,
      dDod: st._debuffDodge || 0
    };
  });
}

function extractEeData(db, charId) {
  const rows = db.prepare("SELECT * FROM item_equipment_private WHERE _characterId = ? ORDER BY CAST(_unique_key AS INTEGER)").all(Number(charId));
  const byLevel = {};
  const eeSkills = {};
  for (const row of rows) {
    const levels = JSON.parse(row._levels || "[]");
    const privSkill = Number(row._privateSkillId || 0);
    if (privSkill > 0 && levels.length > 0) {
      const unlockLv = Number(levels[0]); // 0, 10, 20, 30
      eeSkills[unlockLv] = String(privSkill);
    }
    const fields = {
      healthRating: JSON.parse(row._healthRatings || "[0]"),
      attackRating: JSON.parse(row._attackRatings || "[0]"),
      defenseRating: JSON.parse(row._defenseRatings || "[0]"),
      critRating: JSON.parse(row._critRatings || "[0]"),
      critBonusRating: JSON.parse(row._critBonusRatings || "[0]"),
      accuracy: JSON.parse(row._accuracys || "[0]"),
      dodge: JSON.parse(row._dodges || "[0]"),
      haste: JSON.parse(row._hastes || "[0]"),
      recoveryRating: JSON.parse(row._recoveryRatings || "[0]"),
      magicResistRating: JSON.parse(row._magicResistRatings || "[0]"),
      physicalResistRating: JSON.parse(row._physicalResistRatings || "[0]"),
      magicIncreaseRating: JSON.parse(row._magicIncreaseRatings || "[0]"),
      physicalIncreaseRating: JSON.parse(row._physicalIncreaseRatings || "[0]"),
      lifeLeechRating: JSON.parse(row._lifeLeechRatings || "[0]")
    };
    levels.forEach((lv, i) => {
      if ([0, 10, 20, 30, 35, 40].includes(lv)) {
        const s = {};
        for (const [k, arr] of Object.entries(fields)) {
          const val = arr[Math.min(i, arr.length - 1)] || 0;
          if (val !== 0) s[k] = val;
        }
        byLevel[lv] = s;
      }
    });
  }
  return { byLevel, eeSkills };
}

const PRUNE_DROP_KEYS = new Set([
  "HIT_EFFECT", "HIT_EFFECT_CRITICAL", "RESOURCE_NAME", "RESOURCE_NAME_LOOP",
  "DONT_LOOK_TARGET", "PLAY_INDICATOR", "SELECT_FAIL_DONT_REMOVE_RESERVATION",
  "OFFSET_POS", "OFFSET_YAW", "TO_POS_TYPE", "TO_OFFSET_YAW", "POS_TYPE",
  "EFFECT_OFFSET", "EFFECT", "MUST_BE_DIE", "DONT_BE_TRANSFERRED",
  "EFFECT_HIT", "ADD_MATERIAL", "UI_ADD_STAT_FX"
]);

function pruneGraph(graph) {
  if (!graph) return null;
  const cleanVal = (o) => {
    if (Array.isArray(o)) return o.map(cleanVal);
    if (o && typeof o === "object") {
      const r = {};
      for (const [k, v] of Object.entries(o)) {
        if (PRUNE_DROP_KEYS.has(k)) continue;
        const cv = cleanVal(v);
        if (cv !== undefined && cv !== null && cv !== "") r[k] = cv;
      }
      return r;
    }
    return o;
  };
  const pruneSection = (sec) => {
    const out = {};
    for (const [id, lvs] of Object.entries(sec || {})) {
      const nLvs = {};
      let prev = null;
      const sortedLvs = Object.keys(lvs).sort((a, b) => Number(a) - Number(b));
      for (const lv of sortedLvs) {
        const src = lvs[lv];
        const obj = cleanVal(src);
        if (src.CREATE_OBJECT_INFOS && Array.isArray(src.CREATE_OBJECT_INFOS)) {
          obj.CREATE_OBJECT_INFOS = src.CREATE_OBJECT_INFOS.map(co => {
            const c = { t: co.OBJECT_TYPE };
            if (co.START_TIME) c.s = Number(co.START_TIME);
            if (co.START_DELAY_TIME) c.sd = Number(co.START_DELAY_TIME);
            if (co.END_TIME) c.e = Number(co.END_TIME);
            if (co.HIT_INDEX) c.hi = Number(co.HIT_INDEX);
            if (co.HIT_GROUP_INDEX) c.hg = Number(co.HIT_GROUP_INDEX);
            if (co.OPTION) c.opt = co.OPTION;
            if (co.START_AFFECT) c.sa = co.START_AFFECT;
            if (co.OBJECT_TYPE === "UNIT" && co.RESOURCE_NAME) c.res = co.RESOURCE_NAME;
            return c;
          });
        }
        const js = JSON.stringify(obj);
        if (js !== prev) {
          nLvs[lv] = obj;
          prev = js;
        }
      }
      out[id] = nLvs;
    }
    return out;
  };
  return {
    Skills: pruneSection(graph.Skills),
    Sequences: pruneSection(graph.Sequences),
    Affects: pruneSection(graph.Affects)
  };
}

function analyzeGraphCapabilities(graph, condMap) {
  const tags = new Set();
  let destroysBarrier = false;
  let removesInvincibility = false;
  let hasBossDebuff = false;
  let hasTeamBuff = false;
  let hasHighestAtkBuff = false;
  let hasSummon = false;
  let hasHeal = false;
  let hasEnergyDrain = false;
  let hasInvincibility = false;
  let usesNormalCrit = false;

  const affValues = [];
  for (const amap of Object.values(graph?.Affects || {})) {
    const keys = Object.keys(amap).sort((a, b) => Number(a) - Number(b));
    if (keys.length) affValues.push(amap[keys[keys.length - 1]]);
  }

  for (const a of affValues) {
    const t = a.AFFECT_TYPE || "";
    const bt = a.BUFF_TYPE || "";
    const sk = a.STRING_KEY || "";
    const sv = String(a.STRING_VALUE || "");
    if (t === "SHIELD_ATTACK_ADD_DAMAGE" || (t === "REMOVE_BUFF_STATE" && /SHIELD/i.test(sv + sk))) {
      destroysBarrier = true;
      tags.add("BarrierDestroy");
    }
    if (t === "REMOVE_BUFF_AFFECT" || t === "REMOVE_BUFF_STATE") {
      if (bt !== "DEBUFF" && !/DEBUFF/.test(sk)) {
        removesInvincibility = true;
        tags.add("BuffRemoval");
      }
    }
    if (t === "ADD_STATE" && String(a.CREATE_IDS) === "3") {
      hasInvincibility = true;
      tags.add("Invincibility");
    }
    if (t.startsWith("DOT") && sv.startsWith("-")) {
      hasHeal = true;
      tags.add("Recovery");
    }
    if (t === "UNIT_STAT_ADD" && sk === "currEnergy" && Number(sv) < 0) {
      hasEnergyDrain = true;
      tags.add("EnergyDecrease");
    }
    if (t.startsWith("UNIT_STAT") && bt === "DEBUFF") {
      hasBossDebuff = true;
      if (/defense/i.test(sk)) tags.add("DefenseDecrease");
      if (/Resist|Increase|dmgDown/i.test(sk)) tags.add("ResistanceDecrease");
      if (/haste/i.test(sk)) tags.add("HasteDecrease");
    }
    if (t.startsWith("UNIT_STAT") && bt === "BUFF" && sk === "attack") {
      usesNormalCrit = true;
    }
    if (a.CONDITION_IDS) {
      for (const cid of String(a.CONDITION_IDS).match(/\d+/g) || []) {
        const c = condMap[cid];
        if (!c) continue;
        if (c.TARGETING_TEAM === "ALLY" || c.CONDITION_TYPE === "TARGETING_UNIT" && c.TARGETING_TEAM === "ALLY") {
          hasTeamBuff = true;
        }
        if (c.CONDITION_TYPE === "TARGETING_HIGHEST_STAT" && c.TARGETING_TEAM === "ALLY") {
          hasHighestAtkBuff = true;
          hasTeamBuff = true;
        }
      }
    }
  }

  for (const smap of Object.values(graph?.Sequences || {})) {
    const keys = Object.keys(smap).sort((a, b) => Number(a) - Number(b));
    const s = keys.length ? smap[keys[keys.length - 1]] : null;
    if (!s) continue;
    for (const co of s.CREATE_OBJECT_INFOS || []) {
      if (co.t === "UNIT" || co.OBJECT_TYPE === "UNIT") hasSummon = true;
    }
    for (const h of s.HIT_INFOS || []) {
      if (h.TARGETING_TEAM === "ALLY") hasTeamBuff = true;
    }
  }

  return {
    destroysBarrier,
    removesInvincibility,
    hasBossDebuff,
    hasTeamBuff,
    hasHighestAtkBuff,
    hasSummon,
    hasHeal,
    hasEnergyDrain,
    hasInvincibility,
    usesNormalCrit,
    tags: [...tags]
  };
}

function main() {
  if (!fs.existsSync(DB_PATH)) throw new Error(`SQLite DB manquante : ${DB_PATH}`);
  if (!fs.existsSync(EXTRACTED_SKILLS_PATH)) {
    throw new Error(`extracted-skills.json manquant (${EXTRACTED_SKILLS_PATH}). Exécutez d'abord tools/extract_game_bundles.py.`);
  }

  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  const rawSkills = JSON.parse(fs.readFileSync(EXTRACTED_SKILLS_PATH, "utf8"));
  const heroKits = fs.existsSync(HERO_KITS_PATH) ? JSON.parse(fs.readFileSync(HERO_KITS_PATH, "utf8")) : { heroes: {}, airships: {} };
  const statStmt = db.prepare("SELECT * FROM stat_list WHERE _unique_key = ?");
  const charStatStmt = db.prepare("SELECT * FROM character_stat WHERE _unique_key = ?");

  // 1. BATTLE_CONFIG
  const bcMap = {};
  for (const r of db.prepare("SELECT _configType, _intValue, _stringValue FROM battle_config").all()) {
    bcMap[r._configType] = r._stringValue ? r._stringValue : r._intValue;
  }
  const BATTLE_CONFIG = {
    MATCH_DURATION: bcMap.BattleTimeLimit || 90,
    MAX_ENERGY: bcMap.Energy_Limit || 1000,
    ENERGY_ATTACK: bcMap.Energy_Attack || 50,
    ENERGY_DAMAGE: bcMap.Energy_Damage || 20,
    ENERGY_KILL: bcMap.Energy_Kill || 200,
    DEFAULT_ACTIVE_GET_ENERGY: bcMap.DefaultActiveSkillGetEnergy || 100,
    BOSS_ENERGY_ATTACK: bcMap.BossEnergy_Attack || 50,
    BOSS_ENERGY_DAMAGE: bcMap.BossEnergy_Damage || 5,
    HASTE_RATING_DIV: bcMap.HasteRating || 100,
    HASTE_MIN: 0.40,
    HASTE_MAX: 6.0,
    ACCURACY_CORRECT_A: bcMap.Accuracy_CorrectA || 350,
    ACCURACY_CORRECT_B: bcMap.Accuracy_CorrectB || 470,
    ACCURACY_CORRECT_C: bcMap.Accuracy_CorrectC || 0.15,
    DEBUFF_ACCURACY_CORRECT_A: bcMap.DebuffAccuracy_CorrectA || 300,
    DEBUFF_ACCURACY_CORRECT_B: bcMap.DebuffAccuracy_CorrectB || 375,
    DEBUFF_ACCURACY_CORRECT_C: bcMap.DebuffAccuracy_CorrectC || 0.20,
    CRIT_DAMAGE_RATING_BASE: bcMap.CritDamageRating || 1.5,
    FACTION_EQUIP_BONUS: bcMap.factionBuffRate || 0.30,
    DEF_CONSTANT: 2.0,
    RATE_MIN_CORRECTION: 0.1,
    STAT_RATIO_CAP: 5.0,
    DEF_MAX_REDUCTION: 0.999,
    OVERWHELMING_MIN: 0.001,
    OVERWHELMING_BASE: 0.25,
    OVERWHELMING_STEP: 0.05
  };

  // 2. STAT_BOUNDS, FACTION_RELATIONS, FACTION_COMBOS
  const STAT_BOUNDS = {};
  for (const r of db.prepare("SELECT _statType, _statMin, _statMax FROM stat_bound").all()) {
    STAT_BOUNDS[r._statType] = { min: r._statMin, max: r._statMax };
  }

  const FACTION_RELATIONS = {};
  for (const r of db.prepare("SELECT _faction, _advantageFaction, _damageRatio FROM battle_faction_relation").all()) {
    const a = FACTION_ID_TO_KEY[r._faction];
    const b = FACTION_ID_TO_KEY[r._advantageFaction];
    if (a && b) FACTION_RELATIONS[`${a}->${b}`] = r._damageRatio;
  }

  const FACTION_COMBOS = db.prepare(`
    SELECT c._num as num, s._healthRating as hp, s._attackRating as atk
    FROM battle_faction_combos c
    JOIN stat_list s ON s._unique_key = CAST(c._stat AS TEXT)
    WHERE c._factionCheckType = 1
  `).all();

  // 3. RARITY_PROMOTE, SLOT_GRADES, SLOT_LEVEL_MULT
  const RARITY_PROMOTE = {};
  for (const r of db.prepare("SELECT _desc, _healthPromote, _attackPromote, _defensePromote, _maxRevolutionMainNode FROM character_rarity").all()) {
    const k = r._desc === "ST" ? "EX" : (r._desc === "SSR_PLUS" ? "SSR+" : r._desc);
    RARITY_PROMOTE[k] = {
      health: r._healthPromote,
      attack: r._attackPromote,
      defense: r._defensePromote,
      maxRev: r._maxRevolutionMainNode
    };
  }
  RARITY_PROMOTE["XSR+"] = RARITY_PROMOTE["SSR+"];

  const SLOT_GRADES = db.prepare("SELECT CAST(_unique_key AS INTEGER) as id, _desc as label, _limitLevel as maxLv, _healthIncrese as mult FROM slot_grade ORDER BY id").all();

  const slRows = db.prepare("SELECT CAST(_unique_key AS INTEGER) as lv, _healthIncrese as h, _calculationType as ct FROM slot_level WHERE CAST(_unique_key AS INTEGER) <= 3000 ORDER BY lv").all();
  const SLOT_LEVEL_MULT = [1.0];
  let mult = 1.0;
  for (const r of slRows) {
    if (r.lv === 1) {
      mult = 1.0;
    } else if (r.ct === 0) {
      if (r.h === 0) mult *= (bcMap.normalGrowth || 1.02);
      else if (r.h === 1) mult *= (bcMap.hugeGrowth || 1.17);
      else if (r.h === 10) mult *= (bcMap["401normalGrowth"] || 1.007);
      else if (r.h === 11) mult *= (bcMap["401hugeGrowth"] || 1.05);
    } else if (r.ct === 1) {
      if (r.h === 20) mult *= (1 + (bcMap["2001normalGrowth"] || 0.03));
      else if (r.h === 21) mult *= (1 + (bcMap["2001hugeGrowth"] || 0.10));
    }
    SLOT_LEVEL_MULT[r.lv] = Number(mult.toPrecision(7));
  }

  // 4. LIMIT_BREAK_TABLE, REV_MAIN_NODES, REV_SUB_NODES, REV_ADD_GROWTH, TRANSCENDENCE_BOSS, TIER2_EQUIP_STATS
  const LIMIT_BREAK_TABLE = [];
  for (const r of db.prepare("SELECT * FROM character_limit_break ORDER BY CAST(_unique_key AS INTEGER)").all()) {
    const statBonus = {};
    const skillBonus = {};
    const ids = [...JSON.parse(r._distractors || "[]"), ...JSON.parse(r._rewards || "[]")];
    for (const sid of ids) {
      const st = statListRowToObj(statStmt.get(String(sid)));
      for (const [k, v] of Object.entries(st)) {
        if (["active1", "active2", "passive", "ultimate"].includes(k)) {
          skillBonus[k] = (skillBonus[k] || 0) + v;
        } else {
          statBonus[k] = +((statBonus[k] || 0) + v).toFixed(4);
        }
      }
    }
    LIMIT_BREAK_TABLE.push({
      tier: Number(r._unique_key),
      maxLb: r._limitBreakMax,
      statBonus,
      skillBonus
    });
  }

  const REV_MAIN_NODES = {};
  for (const r of db.prepare("SELECT * FROM revolution_main_node ORDER BY _role, _revolution").all()) {
    const roleId = String(r._role);
    if (!REV_MAIN_NODES[roleId]) REV_MAIN_NODES[roleId] = [];
    const keys = JSON.parse(r._nodeTypeKeys || "[]");
    const keyId = Number(keys[0] || 0);
    const st = r._nodeType === 1 && keyId > 0 ? statListRowToObj(statStmt.get(String(keyId))) : {};
    REV_MAIN_NODES[roleId].push({ rev: r._revolution, breaks: r._breaks, nodeType: r._nodeType, stats: st });
  }

  // Extract Role Sub-Nodes at levels 5, 10, 15, 20 for accurate scaling with Rev tier
  const REV_SUB_NODES = {};
  for (const r of db.prepare("SELECT _role, _nodeNum, _level, _statKeys FROM revolution_sub_node_level WHERE _level IN (5, 10, 15, 20) ORDER BY _role, _level, _nodeNum").all()) {
    const roleId = String(r._role);
    if (!REV_SUB_NODES[roleId]) REV_SUB_NODES[roleId] = { 5: {}, 10: {}, 15: {}, 20: {} };
    const keys = JSON.parse(r._statKeys || "[]");
    const st = statListRowToObj(statStmt.get(String(keys[0] || 0)));
    addStatsMut(REV_SUB_NODES[roleId][r._level], st);
  }

  const REV_ADD_GROWTH = {};
  for (const r of db.prepare("SELECT _rarityBorn, _quality, _nodeType, _level, _stat FROM revolution_add_growth WHERE _level = 10").all()) {
    const k = `${r._rarityBorn}_${r._quality}`;
    if (!REV_ADD_GROWTH[k]) REV_ADD_GROWTH[k] = {};
    addStatsMut(REV_ADD_GROWTH[k], statListRowToObj(statStmt.get(String(r._stat))));
  }

  const TRANSCENDENCE_BOSS = {};
  for (const r of db.prepare("SELECT _rarity, _subRarity, _transcendenceLevel, _statIds FROM character_transcendence ORDER BY _rarity, _subRarity, _transcendenceLevel").all()) {
    const k = `${r._rarity}_${r._subRarity}`;
    if (!TRANSCENDENCE_BOSS[k]) TRANSCENDENCE_BOSS[k] = {};
    const ids = JSON.parse(r._statIds || "[]");
    const bossStat = statListRowToObj(statStmt.get(String(ids[2] || 0)));
    TRANSCENDENCE_BOSS[k][r._transcendenceLevel] = bossStat;
  }

  const TIER2_EQUIP_STATS = {};
  for (const r of db.prepare("SELECT * FROM item_equipment WHERE _grade = (SELECT MAX(_grade) FROM item_equipment) AND _factionBuffBool = 1").all()) {
    const roleId = String(r._role);
    if (!TIER2_EQUIP_STATS[roleId]) TIER2_EQUIP_STATS[roleId] = {};
    const last = (arrStr) => {
      const a = JSON.parse(arrStr || "[0]");
      return Number(a[a.length - 1] || 0);
    };
    addStatsMut(TIER2_EQUIP_STATS[roleId], {
      health: last(r._healths),
      healthRating: last(r._healthRatings),
      attack: last(r._attacks),
      attackRating: last(r._attackRatings),
      defense: last(r._defenses),
      defenseRating: last(r._defenseRatings),
      critRating: last(r._critRatings),
      critBonusRating: last(r._critBonusRatings),
      accuracy: last(r._accuracys),
      dodge: last(r._dodges),
      haste: last(r._hastes),
      recoveryRating: last(r._recoveryRatings),
      magicResistRating: last(r._magicResistRatings),
      physicalResistRating: last(r._physicalResistRatings),
      magicIncreaseRating: last(r._magicIncreaseRatings),
      physicalIncreaseRating: last(r._physicalIncreaseRatings),
      lifeLeechRating: last(r._lifeLeechRatings)
    });
  }

  // 5. UNION_WEEKLYBOSS_BUFFS, IGNITION_SOUL_CURVES, SHIP_STAT_SCALING, AIRSHIPS
  const UNION_WEEKLYBOSS_BUFFS = db.prepare("SELECT _unique_key as id, _desc as desc, _skillStringValue as stepVal, _maxLv as maxLv, _variationIcon as stat, _buffType as buffType FROM union_weeklyboss_buff WHERE _enable = 1 AND _buffType IN (0, 3) ORDER BY CAST(_unique_key AS INTEGER)").all();

  const IGNITION_SOUL_CURVES = {};
  const soulStatMap = { 2: "healthRating", 4: "attackRating", 6: "defenseRating" };
  for (const sKey of Object.values(IGNITION_TYPE_TO_KEY)) {
    IGNITION_SOUL_CURVES[sKey] = [{ healthRating: 0, attackRating: 0, defenseRating: 0, skillUp: 0 }];
  }
  for (const r of db.prepare("SELECT _ignitionType, _level, _statType, _statValue, _setSkillUp FROM ignition_soul_lv ORDER BY _ignitionType, _level").all()) {
    const sKey = IGNITION_TYPE_TO_KEY[r._ignitionType];
    const stKey = soulStatMap[r._statType];
    if (!sKey || !stKey) continue;
    const curve = IGNITION_SOUL_CURVES[sKey];
    const prev = curve[r._level - 1] || { healthRating: 0, attackRating: 0, defenseRating: 0, skillUp: 0 };
    curve[r._level] = {
      healthRating: +(prev.healthRating + (stKey === "healthRating" ? r._statValue : 0)).toFixed(4),
      attackRating: +(prev.attackRating + (stKey === "attackRating" ? r._statValue : 0)).toFixed(4),
      defenseRating: +(prev.defenseRating + (stKey === "defenseRating" ? r._statValue : 0)).toFixed(4),
      skillUp: Math.max(prev.skillUp, r._setSkillUp || 0)
    };
  }

  const shipStatRow = db.prepare("SELECT _mainStats, _mainAddStats FROM ship_stat WHERE _unique_key = '1'").get();
  const mainBases = shipStatRow ? JSON.parse(shipStatRow._mainStats) : [0.06, 0.08, 0.10, 0.10];
  const mainAdds = shipStatRow ? JSON.parse(shipStatRow._mainAddStats) : [0.024, 0.027, 0.03, 0.03];
  const SHIP_STAT_SCALING = {
    R: { base: mainBases[0] ?? 0.06, perLv: mainAdds[0] ?? 0.024 },
    SR: { base: mainBases[1] ?? 0.08, perLv: mainAdds[1] ?? 0.027 },
    SSR: { base: mainBases[2] ?? 0.10, perLv: mainAdds[2] ?? 0.03 },
    "SSR+": { base: mainBases[3] ?? 0.10, perLv: mainAdds[3] ?? 0.03 }
  };

  const AIRSHIPS = JSON.parse(JSON.stringify(heroKits.airships || {}));
  for (const s of db.prepare("SELECT _unique_key, _desc, _faction, _rarityBorn, _skillKey FROM ship_info WHERE _visible = 1").all()) {
    const slug = s._desc.replace(/^Airship_Name_/, "").replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
    if (!AIRSHIPS[slug] && slug !== "glider" && slug !== "libellula" && slug !== "oculus" && slug !== "pathfinder") {
      const fKey = FACTION_ID_TO_KEY[s._faction] || null;
      AIRSHIPS[slug] = {
        id: slug,
        name: `${s._desc.replace(/^Airship_Name_/, "")} (${fKey || "Neutre"} · DB)`,
        rarity: s._rarityBorn >= 4 ? "SSR+" : "SSR",
        targetFaction: fKey,
        targetAttackType: null,
        passiveStats: fKey ? { attackRating: 0.30, critBonusRating: 0.40 } : {},
        factionBonusStats: {},
        enemyDebuff: null,
        enemyAdvantageFaction: null,
        enemyAdvantageDebuff: null
      };
    }
    if (AIRSHIPS[slug]) {
      AIRSHIPS[slug].dbId = s._unique_key;
      AIRSHIPS[slug].skillId = String(s._skillKey);
    }
  }

  // 6. CHARACTERS (100% DB + extracted-skills.json!)
  const dbChars = db.prepare(`
    SELECT _unique_key, _desc, _name, _faction, _role, _quality, _fightType, _rarityBorn, _subRarity,
           _statStart, _popularIgnition1,
           _skillAttacks, _skillUltimates, _skillUltimateCutScenes, _skillSlot1s, _skillSlot2s, _skillSlot3s, _skillRevolutions
    FROM character_info
    WHERE _visible = 1 AND _type = 'NORMAL' AND _rarityBorn >= 3
    ORDER BY _faction, _rarityBorn DESC, CAST(_unique_key AS INTEGER)
  `).all();

  const CHARACTERS = [];
  const SKILL_GRAPHS = {};
  const missingGraphs = [];

  for (const d of dbChars) {
    const dbId = String(d._unique_key);
    const faction = FACTION_ID_TO_KEY[d._faction];
    const role = ROLE_ID_TO_NAME[d._role];
    const rarity = RARITY_FROM_DB(d._rarityBorn, d._subRarity);
    const attackType = d._quality === 2001 ? "PHYSICAL" : "MAGIC";

    const dbStatRow = charStatStmt.get(String(d._statStart));
    const baseStats = slimStatObj(extractStatFromRow(dbStatRow));
    const { byLevel: eeByLevel, eeSkills } = extractEeData(db, dbId);

    const rawGraph = rawSkills.characters[dbId];
    if (!rawGraph) missingGraphs.push(dbId);
    const pruned = pruneGraph(rawGraph);
    if (pruned) SKILL_GRAPHS[dbId] = pruned;

    const ciSkills = {
      normal: (JSON.parse(d._skillAttacks || "[]") || []).map(String),
      ultimate: (JSON.parse(d._skillUltimates || "[]") || []).map(String),
      ultimateCutScene: (JSON.parse(d._skillUltimateCutScenes || "[]") || []).map(String),
      active1: (JSON.parse(d._skillSlot1s || "[]") || []).map(String),
      active2: (JSON.parse(d._skillSlot2s || "[]") || []).map(String),
      passive: (JSON.parse(d._skillSlot3s || "[]") || []).map(String),
      revSkills: (JSON.parse(d._skillRevolutions || "[]") || []).map(String),
      eeSkills
    };

    const caps = analyzeGraphCapabilities(pruned, rawSkills.conditions);
    const normId = ciSkills.normal[0];
    const normSkillObj = normId && pruned?.Skills?.[normId]
      ? Object.values(pruned.Skills[normId]).slice(-1)[0]
      : null;
    const rangeType = normSkillObj?.RANGE_TYPE || (["Tank", "Warrior", "Assassin"].includes(role) ? "NEAR" : "FAR");

    const kitDisplay = heroKits.heroes?.[dbId];
    const cleanName = kitDisplay?.name || `[#${dbId}] ${(d._desc || "").split(",")[0].trim()}`;

    const popSet = IGNITION_TYPE_TO_KEY[d._popularIgnition1] || (role === "Support" || role === "Tank" ? "runda" : (attackType === "PHYSICAL" ? "asura" : "el"));
    const isSup = role === "Support" || role === "Tank";

    CHARACTERS.push({
      id: dbId,
      name: cleanName,
      dbDesc: d._desc,
      rarity,
      rarityBorn: d._rarityBorn,
      subRarity: d._subRarity,
      faction,
      isCollab: COLLAB_CHAR_IDS.has(dbId),
      role,
      roleId: String(d._role),
      fightType: d._fightType === 3001 ? "STR" : (d._fightType === 3002 ? "DEX" : "INT"),
      attackType,
      rangeType,
      removesInvincibility: caps.removesInvincibility,
      destroysBarrier: caps.destroysBarrier,
      hasBossDebuff: caps.hasBossDebuff,
      hasTeamBuff: caps.hasTeamBuff,
      hasHighestAtkBuff: caps.hasHighestAtkBuff,
      hasSummon: caps.hasSummon,
      hasHeal: caps.hasHeal,
      hasEnergyDrain: caps.hasEnergyDrain,
      hasInvincibility: caps.hasInvincibility,
      tags: caps.tags,
      recommendedSet: kitDisplay?.recommendedSet || popSet,
      recommendedSlot4: kitDisplay?.recommendedSlot4 || (isSup ? "magicResistRating" : "critBonusRating"),
      recommendedSlot5: kitDisplay?.recommendedSlot5 || (isSup ? "physicalResistRating" : (attackType === "MAGIC" ? "magicPierceRating" : "physicalPierceRating")),
      baseStats,
      eeByLevel,
      ciSkills
    });
  }

  // 7. SUMMONS (character_info_battle + their skill graphs)
  const SUMMONS = {};
  for (const [sid, sObj] of Object.entries(rawSkills.summons || {})) {
    const bStat = sObj.statStart ? slimStatObj(extractStatFromRow(charStatStmt.get(String(sObj.statStart)))) : {};
    SUMMONS[sid] = Object.assign({}, sObj, { baseStats: bStat });
    if (rawSkills.characters[sid] && !SKILL_GRAPHS[sid]) {
      SKILL_GRAPHS[sid] = pruneGraph(rawSkills.characters[sid]);
    }
  }

  // 8. BOSSES & COMMON GRAPHS
  const COMMON_IDS = ["0", "140000", "500000", "500001", "310000", "310001", "310002", "320000", "320001", "600000", "610000", "610001"];
  for (const gid of COMMON_IDS) {
    if (rawSkills.characters[gid]) SKILL_GRAPHS[gid] = pruneGraph(rawSkills.characters[gid]);
  }

  const DAMAGE_GROUPS = {};
  const loadGroup = (key, table, col, id) => {
    if (!DAMAGE_GROUPS[key]) DAMAGE_GROUPS[key] = buildSectionGroup(db, table, col, id);
    return key;
  };

  const getBossRecord = (charId) => {
    const cid = String(charId);
    const c = db.prepare("SELECT _unique_key, _desc, _faction, _role, _quality, _statStart, _skillAttacks, _skillUltimates, _skillSlot1s, _skillSlot2s, _skillSlot3s FROM character_info WHERE _unique_key = ?").get(cid);
    const s = c ? charStatStmt.get(String(c._statStart)) : null;
    if (rawSkills.characters[cid] && !SKILL_GRAPHS[cid]) {
      SKILL_GRAPHS[cid] = pruneGraph(rawSkills.characters[cid]);
    }
    return {
      bossCharId: cid,
      faction: FACTION_ID_TO_KEY[c?._faction] || "Neutral",
      attackType: c?._quality === 2001 ? "PHYSICAL" : "MAGIC",
      baseStats: slimStatObj(extractStatFromRow(s)),
      ciSkills: c ? {
        normal: JSON.parse(c._skillAttacks || "[]").map(String),
        ultimate: JSON.parse(c._skillUltimates || "[]").map(String),
        active1: JSON.parse(c._skillSlot1s || "[]").map(String),
        active2: JSON.parse(c._skillSlot2s || "[]").map(String),
        passive: JSON.parse(c._skillSlot3s || "[]").map(String)
      } : null
    };
  };

  const BOSSES = [];

  // Mode 1: Union Weekly Boss (Zigena x5 factions, DEFAULT = uwb_zygaena_land)
  const zygaenaRec = getBossRecord("10551");
  const uwbRow = db.prepare("SELECT * FROM union_weeklyboss_info WHERE _unique_key = '1'").get();
  const uwbArmor = JSON.parse(uwbRow?._armorSkill || "[]").map(String);
  const uwbGroupKey = loadGroup("uwb_1", "union_weeklyboss_damagedefine", "_damageSectionGroupID", 1);
  for (const fid of [5, 1, 2, 3, 4]) {
    const fKey = FACTION_ID_TO_KEY[fid];
    BOSSES.push({
      id: `uwb_zygaena_${fKey.toLowerCase()}`,
      name: `Zigena — ${FACTION_LABELS[fKey]}`,
      mode: "Boss Hebdomadaire d'Alliance (Zigena)",
      deckCount: 1,
      frontCount: 3,
      allowedFactions: [fKey],
      bossCharId: zygaenaRec.bossCharId,
      bossFaction: "Neutral",
      baseSlotLevel: 1,
      damageGroupKey: uwbGroupKey,
      bossAttackType: zygaenaRec.attackType,
      bossBaseStats: zygaenaRec.baseStats,
      bossCiSkills: zygaenaRec.ciSkills,
      armorSkills: uwbArmor,
      bossBasicInterval: 3.0,
      bossUltEpCost: 1000,
      bossUltRate: 5.0,
      bossHpShieldInterval: 18.0,
      bossHpShieldRatio: 2.0,
      bossSkills: {
        invincibilityInterval: 16.0,
        invincibilityDuration: 4.0,
        invincibilityName: "Armure / Régénération Zigena",
        ccInterval: 12.0,
        ccDuration: 2.0,
        ccName: "Onde de Choc",
        bossDebuffAcc: 220,
        energyDrainInterval: 20.0,
        energyDrainAmount: 500
      },
      isAllianceWeekly: true,
      description: `Zigena (Boss d'Alliance) — Restriction stricte : uniquement ${FACTION_LABELS[fKey]}. Compétences réelles 10551 + armure 140000 + 500 paliers DB.`
    });
  }

  // Mode 2: Boss Raid Rank (Labo Souterrain)
  const brrNames = {
    "1": "Data Zahard",
    "2": "Data Mascheny",
    "3": "Data Urek Mazino",
    "4": "Data Khun Edahn",
    "5": "Data Gustang"
  };
  for (const r of db.prepare("SELECT * FROM bossraid_rank_info ORDER BY CAST(_unique_key AS INTEGER)").all()) {
    const tids = JSON.parse(r._phase1TroopID || "[]");
    const tr = db.prepare("SELECT _enemy2Id FROM battle_troop WHERE _unique_key = ?").get(String(tids[0]));
    const bRec = getBossRecord(tr ? tr._enemy2Id : "7006");
    const gKey = loadGroup(`brr_${r._damageSectionGroupID}`, "bossraid_rank_damagedefine", "_damageSectionGroupID", r._damageSectionGroupID);
    const idSlug = (brrNames[r._unique_key] || r._desc).toLowerCase().replace(/[^a-z0-9]+/g, "_");
    const frontCount = String(r._positionData || "").includes("POSITION_BOSSRAID_3") ? 1 : 3;
    const armorSkills = JSON.parse(r._armorSkill || "[]").map(String);
    BOSSES.push({
      id: `brr_${idSlug}`,
      name: `${brrNames[r._unique_key] || r._desc} (Labo / Classement)`,
      mode: "Laboratoire Souterrain (Boss Raid Rank)",
      deckCount: tids.length || 2,
      frontCount,
      allowedFactions: null,
      bossCharId: bRec.bossCharId,
      bossFaction: bRec.faction,
      baseSlotLevel: 2,
      damageGroupKey: gKey,
      bossAttackType: bRec.attackType,
      bossBaseStats: bRec.baseStats,
      bossCiSkills: bRec.ciSkills,
      armorSkills,
      bossBasicInterval: 2.1,
      bossUltEpCost: 1000,
      bossUltRate: 3.5,
      bossHpShieldInterval: 16.0,
      bossHpShieldRatio: 3.5,
      bossSkills: {
        invincibilityInterval: 15.0,
        invincibilityDuration: 4.5,
        invincibilityName: "Barrière / Invincibilité",
        ccInterval: 11.0,
        ccDuration: 2.5,
        ccName: "Contrôle Boss",
        bossDebuffAcc: 240,
        energyDrainInterval: 0,
        energyDrainAmount: 0
      },
      isAllianceWeekly: false,
      description: `Boss Raid de Classement — Toutes factions autorisées. Compétences réelles #${bRec.bossCharId} + armure 140000 + 500 paliers DB.`
    });
  }

  // Mode 3: Union Conquest (Expédition d'Alliance)
  const ucNames = {
    "1": "Anguille d'Acier Blanche (Neutre)",
    "2": "Anguille Électrique (Jaune)",
    "3": "Anguille Glaciale (Bleu)",
    "4": "Anguille de Flamme (Rouge)",
    "5": "Anguille Venimeuse (Vert)"
  };
  for (const r of db.prepare("SELECT * FROM union_conquest_boss_info ORDER BY CAST(_unique_key AS INTEGER)").all()) {
    const tr = db.prepare("SELECT _enemy1Id, _enemy2Id, _enemy3Id FROM battle_troop_union_conquest WHERE _unique_key = ?").get(String(r._troopID));
    const eid = tr ? (tr._enemy2Id || tr._enemy1Id || tr._enemy3Id) : 150;
    const bRec = getBossRecord(eid);
    const gKey = loadGroup(`uc_${r._damageSectionGroupID}`, "union_conquest_bossdamagedefine", "_damageSectionGroupID", r._damageSectionGroupID);
    BOSSES.push({
      id: `uc_boss_${r._unique_key}`,
      name: ucNames[r._unique_key] || `Expédition Boss #${r._unique_key}`,
      mode: "Expédition d'Alliance (Union Conquest)",
      deckCount: 1,
      frontCount: 3,
      allowedFactions: null,
      bossCharId: bRec.bossCharId,
      bossFaction: bRec.faction,
      baseSlotLevel: 2,
      damageGroupKey: gKey,
      bossAttackType: bRec.attackType,
      bossBaseStats: bRec.baseStats,
      bossCiSkills: bRec.ciSkills,
      armorSkills: [],
      bossBasicInterval: 2.6,
      bossUltEpCost: 1000,
      bossUltRate: 3.2,
      bossHpShieldInterval: 0,
      bossHpShieldRatio: 0,
      bossSkills: {
        invincibilityInterval: 0,
        invincibilityDuration: 0,
        invincibilityName: "Aucune",
        ccInterval: 9.0,
        ccDuration: 2.5,
        ccName: "Balayage Électrique",
        bossDebuffAcc: 210,
        energyDrainInterval: 0,
        energyDrainAmount: 0
      },
      isAllianceWeekly: false,
      description: `Expédition d'Alliance (${FACTION_LABELS[bRec.faction] || bRec.faction}) — Compétences réelles #${bRec.bossCharId}, avantage élémentaire actif.`
    });
  }

  // Mode 4: Sanctuary Boss
  for (const r of db.prepare("SELECT MIN(_unique_key) as k, _difficultyType as diff, _damageSectionGroupID as grp, _troopID as tid FROM sanctuary_boss_info GROUP BY _difficultyType ORDER BY _difficultyType").all()) {
    const tr = db.prepare("SELECT _enemy1Id, _enemy2Id, _enemy3Id FROM battle_troop_sanctuary WHERE _unique_key = ?").get(String(r.tid));
    const eid = tr ? (tr._enemy2Id || tr._enemy1Id || tr._enemy3Id) : 17101;
    const bRec = getBossRecord(eid);
    const gKey = loadGroup(`sanct_${r.grp}`, "sanctuary_damagedefine", "_damageSectionGroupID", r.grp);
    BOSSES.push({
      id: `sanctuary_diff_${r.diff}`,
      name: `Administrateur (Sanctuaire Diff. ${r.diff})`,
      mode: "Sanctuaire (Sanctuary Boss)",
      deckCount: r.diff || 1,
      frontCount: 3,
      allowedFactions: null,
      bossCharId: bRec.bossCharId,
      bossFaction: bRec.faction,
      baseSlotLevel: 400,
      damageGroupKey: gKey,
      bossAttackType: bRec.attackType,
      bossBaseStats: bRec.baseStats,
      bossCiSkills: bRec.ciSkills,
      armorSkills: [],
      bossBasicInterval: 2.2,
      bossUltEpCost: 1000,
      bossUltRate: 3.5,
      bossHpShieldInterval: 16.0,
      bossHpShieldRatio: 4.0,
      bossSkills: {
        invincibilityInterval: 16.0,
        invincibilityDuration: 4.5,
        invincibilityName: "Barrière d'Administrateur",
        ccInterval: 11.0,
        ccDuration: 2.5,
        ccName: "Stun",
        bossDebuffAcc: 240,
        energyDrainInterval: 14.0,
        energyDrainAmount: 180
      },
      isAllianceWeekly: false,
      description: `Sanctuaire Difficulté ${r.diff} — Compétences réelles #${bRec.bossCharId} + 215 paliers DB.`
    });
  }

  // Mode 5: Giga Boss
  const gigaNames = { "15": "Madam Net Dolphin (Giga Boss)", "16": "Super Ver Géant (Giga Boss)" };
  for (const r of db.prepare("SELECT * FROM event_gigaboss_info WHERE _unique_key IN ('15','16') ORDER BY CAST(_unique_key AS INTEGER) DESC").all()) {
    const tids = JSON.parse(r._troopID || "[]");
    const tr = db.prepare("SELECT _enemy1Id, _enemy2Id, _enemy3Id FROM battle_troop WHERE _unique_key = ?").get(String(tids[0]));
    const eid = tr ? (tr._enemy2Id || tr._enemy1Id || tr._enemy3Id) : 10039;
    const bRec = getBossRecord(eid);
    const gKey = loadGroup(`giga_${r._damageSectionGroupID}`, "event_gigaboss_damagedefine", "_damageSectionGroupID", r._damageSectionGroupID);
    BOSSES.push({
      id: `giga_${r._unique_key}`,
      name: gigaNames[r._unique_key] || r._desc,
      mode: "Giga Boss (Événement)",
      deckCount: r._deckcount || 2,
      frontCount: 3,
      allowedFactions: null,
      bossCharId: bRec.bossCharId,
      bossFaction: bRec.faction,
      baseSlotLevel: 2,
      damageGroupKey: gKey,
      bossAttackType: bRec.attackType,
      bossBaseStats: bRec.baseStats,
      bossCiSkills: bRec.ciSkills,
      armorSkills: [],
      bossBasicInterval: 2.0,
      bossUltEpCost: 1000,
      bossUltRate: 3.2,
      bossHpShieldInterval: 20.0,
      bossHpShieldRatio: 3.0,
      bossSkills: {
        invincibilityInterval: 0,
        invincibilityDuration: 0,
        invincibilityName: "Aucune",
        ccInterval: 10.0,
        ccDuration: 2.5,
        ccName: "Balayage",
        bossDebuffAcc: 220,
        energyDrainInterval: 0,
        energyDrainAmount: 0
      },
      isAllianceWeekly: false,
      description: `Giga Boss — Compétences réelles #${bRec.bossCharId} + 500 paliers DB.`
    });
  }

  // Filter CONDITIONS to only referenced condition IDs (recursive closure)
  const CONDITIONS = {};
  const graphStr = JSON.stringify(SKILL_GRAPHS);
  for (const m of graphStr.matchAll(/"(?:AFTER_AFFECT_|BEFORE_AFFECT_|INDICATOR_)?CONDITION_IDS":"([^"]+)"/g)) {
    for (const cid of m[1].match(/\d+/g) || []) {
      if (rawSkills.conditions[cid]) CONDITIONS[cid] = rawSkills.conditions[cid];
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const c of Object.values(CONDITIONS)) {
      for (const f of ["STRING_VALUE", "STRING_OPTION"]) {
        if (!c[f]) continue;
        for (const cid of String(c[f]).match(/\d+/g) || []) {
          if (rawSkills.conditions[cid] && !CONDITIONS[cid]) {
            CONDITIONS[cid] = rawSkills.conditions[cid];
            changed = true;
          }
        }
      }
    }
  }

  const bundle = {
    meta: {
      generatedAt: new Date().toISOString(),
      sourceDb: "tog_data_decrypted.db + 370 export_skill_*_Encrypt.bytes",
      characterCount: CHARACTERS.length,
      graphCount: Object.keys(SKILL_GRAPHS).length,
      conditionCount: Object.keys(CONDITIONS).length,
      summonCount: Object.keys(SUMMONS).length,
      greenCount: CHARACTERS.filter(c => c.faction === "Land").length,
      bossCount: BOSSES.length,
      damageGroupCount: Object.keys(DAMAGE_GROUPS).length
    },
    BATTLE_CONFIG,
    STAT_BOUNDS,
    FACTION_LABELS,
    FACTION_RELATIONS,
    FACTION_COMBOS,
    RARITY_PROMOTE,
    SLOT_GRADES,
    SLOT_LEVEL_MULT,
    LIMIT_BREAK_TABLE,
    REV_MAIN_NODES,
    REV_SUB_NODES,
    REV_ADD_GROWTH,
    TRANSCENDENCE_BOSS,
    TIER2_EQUIP_STATS,
    UNION_WEEKLYBOSS_BUFFS,
    IGNITION_SETS: IGNITION_EFFECTS,
    IGNITION_SOUL_CURVES,
    SHIP_STAT_SCALING,
    SLOT4_MAIN_STATS,
    SLOT5_MAIN_STATS,
    SUBSTAT_PROFILES,
    AIRSHIPS,
    DAMAGE_GROUPS,
    BOSSES,
    CHARACTERS,
    SUMMONS,
    SKILL_GRAPHS,
    CONDITIONS
  };

  const outJs = `// Auto-generated by tools/extract_db.mjs (100% tog_data_decrypted.db + export_skill_*_Encrypt.bytes)
(function (global) {
  "use strict";
  const DB = ${JSON.stringify(bundle)};
  if (typeof module !== "undefined" && module.exports) module.exports = DB;
  global.TOG_DB = DB;
})(typeof window !== "undefined" ? window : globalThis);
`;

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, outJs, "utf8");
  db.close();

  console.log("=== EXTRACTION COMPLETE ===");
  console.log(`Playable characters: ${CHARACTERS.length} (Missing skill graphs: ${missingGraphs.length})`);
  console.log(`Skill graphs: ${bundle.meta.graphCount} | Conditions: ${bundle.meta.conditionCount} | Summons: ${bundle.meta.summonCount}`);
  console.log(`Bosses: ${BOSSES.length} (${Object.keys(DAMAGE_GROUPS).length} damage curves)`);
  console.log(`Output written: ${OUT_PATH} (${(Buffer.byteLength(outJs) / 1024 / 1024).toFixed(2)} MB)`);
}

main();

/**
 * Moteur de simulation de combat Boss — Tower of God: New World
 * 100 % basé sur :
 *   - data/tog_data_decrypted.db (stat_list, limit_break, revolution, transcendence, EE, boss curves)
 *   - 370 fichiers export_skill_*_Encrypt.bytes + simulator_item_skillCondition_Encrypt.bytes
 * Interprète les graphes réels Skill -> Sequence -> Affect -> Condition + Summons + SET_DYNAMIC_ENTRY.
 */
(function (global) {
  "use strict";

  const DB = global.TOG_DB || (typeof require !== "undefined" ? require("../data/db-bundle.js") : null);
  if (!DB) throw new Error("TOG_DB non chargé. Chargez data/db-bundle.js avant engine/simulator.js.");

  const CFG = DB.BATTLE_CONFIG;

  const LIMIT_BREAK_MULT = {
    0: 1.00,
    3: 1.32,
    6: 1.70,
    9: 2.18,
    12: 2.75,
    15: 3.45,
    18: 4.10,
    21: 4.75
  };

  const FACTION_ID_TO_NAME = {
    1: "Light",
    2: "Dark",
    3: "Fire",
    4: "Water",
    5: "Land"
  };

  function getLimitBreakMult(lb) {
    const n = Number(lb || 0);
    if (LIMIT_BREAK_MULT[n] !== undefined) return LIMIT_BREAK_MULT[n];
    const keys = Object.keys(LIMIT_BREAK_MULT).map(Number).sort((a, b) => a - b);
    let best = 1.0;
    for (const k of keys) {
      if (n >= k) best = LIMIT_BREAK_MULT[k];
    }
    return best;
  }

  function TruncatePoint3(value) {
    return Math.trunc(value * 1000) / 1000;
  }

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function createSeededRandom(seed) {
    let s = (seed >>> 0) || 133742;
    return function next() {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function createEmptyStatBlock() {
    return {
      health: 0,
      healthRating: 0,
      attack: 0,
      attackRating: 0,
      defense: 0,
      defenseRating: 0,
      defenseResistRating: 0,
      defShred: 0,
      critRating: 0,
      critBonusRating: 0,
      critResistRating: 0,
      critReduceRating: 0,
      accuracy: 0,
      dodge: 0,
      dodgePctShred: 0,
      haste: 0,
      attackHaste: 0,
      startEnergy: 0,
      recoveryRating: 0,
      recoveryEnergy: 0,
      acquisitionEnergyRating: 0,
      acquisitionHealthRating: 0,
      acquisitionHealthFinal: 0,
      magicResistRating: 0,
      physicalResistRating: 0,
      magicIncreaseRating: 0,
      physicalIncreaseRating: 0,
      lifeLeechRating: 0,
      dmgUpToLightRating: 0,
      dmgUpToDarknessRating: 0,
      dmgUpToFireRating: 0,
      dmgUpToWaterRating: 0,
      dmgUpToLandRating: 0,
      dmgDownFromLightRating: 0,
      dmgDownFromDarknessRating: 0,
      dmgDownFromFireRating: 0,
      dmgDownFromWaterRating: 0,
      dmgDownFromLandRating: 0,
      dmgUpInCampaign: 0,
      healRating: 0,
      givingHealRating: 0,
      finalResistRating: 1.0,
      finalResist2Rating: 1.0,
      fixedDamageResistRating: 1.0,
      magicPierceRating: 0,
      physicalPierceRating: 0,
      debuffAccuracy: 0,
      debuffDodge: 0,
      cooltimeReductionRating: 0,
      ultimatePierceRating: 0,
      ultimateResistRating: 0,
      ultimateIncreaseRating: 0,
      normalPierceRating: 0,
      normalResistRating: 0,
      normalIncreaseRating: 0,
      normalBonusAtkRate: 0,
      basicAttackCoefBonus: 0,
      shinsuCoreLevel: 0,
      overwhelmingPierceRating: 0,
      overwhelmingResistRating: 0
    };
  }

  function addStatsInto(target, source, factor) {
    if (!source) return;
    const f = factor === undefined ? 1 : factor;
    for (const k of Object.keys(source)) {
      if (Object.prototype.hasOwnProperty.call(target, k) && typeof source[k] === "number") {
        target[k] += source[k] * f;
      }
    }
  }

  function getSlotRow(slotIndex, bossConfig) {
    const fc = Number(bossConfig?.frontCount ?? 3);
    return slotIndex < fc ? "FRONT" : "BACK";
  }

  const EMPTY_IGN_SET = {
    id: "none",
    name: "Aucun (IW 0)",
    soulLv: 0,
    bonus2p: {},
    bonus4p: {}
  };

  function getEffectiveIgnSet(setKey, soulLv) {
    const base = DB.IGNITION_SETS[setKey] || DB.IGNITION_SETS.asura;
    const lv = clamp(Math.round(Number(soulLv) || 0), 0, 30);
    return Object.assign({}, base, {
      soulLv: lv,
      bonus2p: (lv >= 15 && base.soulBonus2p) ? base.soulBonus2p : base.bonus2p,
      bonus4p: (lv >= 30 && base.soulBonus4p) ? base.soulBonus4p : base.bonus4p
    });
  }

  function resolveEffectiveSoulLv(unitConfig, teamConfigs, prog) {
    const iwMode = unitConfig?.iwMode || prog?.iwMode || "soul0";
    if (iwMode === "none") return 0;
    if (unitConfig?.iwSoulLv !== undefined && unitConfig?.iwSoulLv !== null) {
      return clamp(Math.round(Number(unitConfig.iwSoulLv) || 0), 0, 30);
    }
    const baseLv = clamp(Math.round(Number(prog?.iwSoulLevels?.[unitConfig?.set] || 0)), 0, 30);
    if (baseLv <= 0 || !Array.isArray(teamConfigs) || teamConfigs.length <= 1) return baseLv;

    let bestHolder = null;
    let bestScore = -Infinity;
    for (let i = 0; i < teamConfigs.length; i++) {
      const tc = teamConfigs[i];
      if (!tc || tc.set !== unitConfig.set) continue;
      if ((tc.iwMode || iwMode) === "none") continue;
      if (tc.iwSoulLv !== undefined && tc.iwSoulLv !== null) continue;
      const ch = DB.CHARACTERS.find(c => c.id === tc.charId);
      const isCarryRole = ch && ch.role !== "Support" && ch.role !== "Tank";
      const slv = Number(tc.shinsuLevel || prog?.shinsuLevel || 0);
      const score = (isCarryRole ? 100000 : 0) + slv * 10 - i;
      if (score > bestScore) {
        bestScore = score;
        bestHolder = tc;
      }
    }
    return bestHolder === unitConfig ? baseLv : 0;
  }

  function getEffectiveAirship(airshipId, prog) {
    const base = DB.AIRSHIPS[airshipId] || DB.AIRSHIPS.none;
    if (!base || base.id === "none") return base;
    const info = prog?.airships && prog.airships[base.id];
    const level = info ? Math.max(0, Number(info.level || 0)) : 20;
    const skillLv = info ? clamp(Number(info.skillLv || 1), 1, 5) : 5;
    const scale = skillLv / 5;
    const rarScale = DB.SHIP_STAT_SCALING?.[base.rarity] || { base: 0.10, perLv: 0.03 };
    const shipStatVal = info ? +(rarScale.base + level * rarScale.perLv).toFixed(4) : 0;

    // Extraire les effets exacts du graphe 500000/500001 si skillId existe
    let graphPassive = null;
    let graphEnemyDebuff = null;
    if (base.skillId) {
      const g = DB.SKILL_GRAPHS["500000"]?.Skills?.[base.skillId] ? DB.SKILL_GRAPHS["500000"] : DB.SKILL_GRAPHS["500001"];
      const seqId = g?.Skills?.[base.skillId] && getAtLevel(g.Skills[base.skillId], 1)?.SEQUENCE_IDS;
      const seqObj = seqId && g?.Sequences?.[seqId] && getAtLevel(g.Sequences[seqId], 1);
      if (seqObj?.CREATE_IDS) {
        for (const aid of String(seqObj.CREATE_IDS).split(",")) {
          const aff = g.Affects?.[aid.trim()] && getAtLevel(g.Affects[aid.trim()], skillLv);
          if (!aff) continue;
          const collectAff = (aObj) => {
            if (!aObj) return;
            if (aObj.AFFECT_TYPE === "CREATE_AFFECT" && aObj.CREATE_IDS) {
              for (const cid of String(aObj.CREATE_IDS).split(",")) {
                collectAff(g.Affects?.[cid.trim()] && getAtLevel(g.Affects[cid.trim()], skillLv));
              }
            } else if (aObj.AFFECT_TYPE === "UNIT_STAT" && aObj.STRING_KEY) {
              const { key, val } = parseStatKeyVal(aObj.STRING_KEY, aObj.STRING_VALUE);
              if (key && val !== 0) {
                if (aObj.BUFF_TYPE === "DEBUFF") {
                  graphEnemyDebuff = graphEnemyDebuff || {};
                  graphEnemyDebuff[key] = (graphEnemyDebuff[key] || 0) + val;
                } else {
                  graphPassive = graphPassive || {};
                  graphPassive[key] = (graphPassive[key] || 0) + val;
                }
              }
            }
          };
          collectAff(aff);
        }
      }
    }

    const scaleStats = (obj, mult) => {
      if (!obj) return null;
      const res = {};
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === "number") res[k] = v * mult;
      }
      return res;
    };

    const passiveRaw = graphPassive ? scaleStats(graphPassive, scale) : scaleStats(base.passiveStats, scale);
    const debuffRaw = graphEnemyDebuff ? scaleStats(graphEnemyDebuff, scale) : scaleStats(base.enemyDebuff, scale);

    return Object.assign({}, base, {
      name: info
        ? `${base.name.replace(/\s*\(.*\)$/, "")} (Niv.${level} · Comp. ${skillLv}/5)`
        : base.name,
      shipGlobalStats: shipStatVal > 0 ? { healthRating: shipStatVal, attackRating: shipStatVal, defenseRating: shipStatVal } : null,
      passiveStats: passiveRaw,
      factionBonusStats: scaleStats(base.factionBonusStats, scale),
      enemyDebuff: debuffRaw,
      enemyAdvantageDebuff: scaleStats(base.enemyAdvantageDebuff, scale)
    });
  }

  function getShinsuMult(level) {
    const lv = clamp(Math.round(Number(level) || 1914), 1, DB.SLOT_LEVEL_MULT.length - 1);
    return DB.SLOT_LEVEL_MULT[lv] || 1.0;
  }

  function getSlotGradeMult(level) {
    const lv = Number(level) || 1914;
    for (const g of DB.SLOT_GRADES) {
      if (lv <= g.maxLv) return g.mult;
    }
    return 2.764;
  }

  function computeTeamFactionCombo(teamConfigs) {
    const counts = {};
    for (const u of teamConfigs) {
      const char = DB.CHARACTERS.find(c => c.id === u.charId);
      if (!char) continue;
      counts[char.faction] = (counts[char.faction] || 0) + 1;
    }
    const vals = Object.values(counts).sort((a, b) => b - a);
    const max1 = vals[0] || 0;
    const max2 = vals[1] || 0;
    if (max1 >= 5) return { label: "5 Même Faction (+15% PV/ATQ)", attackRating: 0.15, healthRating: 0.15 };
    if (max1 >= 4) return { label: "4 Même Faction (+13% PV/ATQ)", attackRating: 0.13, healthRating: 0.13 };
    if (max1 >= 3 && max2 >= 2) return { label: "Synergie 3 + 2 (+10% PV/ATQ)", attackRating: 0.10, healthRating: 0.10 };
    if (max1 >= 3) return { label: "3 Même Faction (+5% PV/ATQ)", attackRating: 0.05, healthRating: 0.05 };
    return { label: "Aucune synergie (<=2)", attackRating: 0, healthRating: 0 };
  }

  function getFactionRelationRatio(attackerFaction, targetFaction) {
    if (!attackerFaction || !targetFaction || attackerFaction === "Neutral" || targetFaction === "Neutral") {
      return 1.0;
    }
    const key = `${attackerFaction}->${targetFaction}`;
    return DB.FACTION_RELATIONS[key] !== undefined ? DB.FACTION_RELATIONS[key] : 1.0;
  }

  function getCharEeStats(char, eeLevel) {
    const lv = Number(eeLevel || 0);
    if (!char.eeByLevel || lv <= 0) return null;
    const available = Object.keys(char.eeByLevel).map(Number).sort((a, b) => a - b);
    let chosen = null;
    for (const k of available) {
      if (lv >= k) chosen = char.eeByLevel[k];
    }
    return chosen;
  }

  function getRevSubNodeLevelForTier(revTier, maxRev) {
    if (revTier <= 0) return 0;
    if (revTier >= 6) return 20;
    if (revTier >= 4) return 15;
    if (revTier >= 2) return 10;
    return 5;
  }

  function computeUnitTotalStats(unitConfig, teamConfigs, globalProg, bossConfig, airshipOverride) {
    const char = DB.CHARACTERS.find(c => c.id === unitConfig.charId);
    if (!char) return null;
    const prog = globalProg || {};
    const heroBox = prog.box && prog.box[char.id];
    const shinsuLevel = Number(unitConfig.shinsuLevel || prog.shinsuLevel || 1914);
    const shinsuMult = getShinsuMult(shinsuLevel);
    const gradeMult = getSlotGradeMult(shinsuLevel);
    const lbVal = unitConfig.lb !== undefined ? Number(unitConfig.lb) : Number(heroBox?.lb ?? prog.defaultLb ?? 21);
    const lbMult = getLimitBreakMult(lbVal);
    const rarPromote = DB.RARITY_PROMOTE[char.rarity] || { health: 1.0, attack: 1.0, defense: 1.0, maxRev: 6 };

    const total = createEmptyStatBlock();
    addStatsInto(total, char.baseStats);
    total.finalResistRating = 1.0;
    total.finalResist2Rating = 1.0;
    total.fixedDamageResistRating = 1.0;

    total.health = Math.round((char.baseStats.health || 2000) * rarPromote.health * shinsuMult * gradeMult * lbMult);
    total.attack = Math.round((char.baseStats.attack || 160) * rarPromote.attack * shinsuMult * gradeMult * lbMult);
    total.defense = Math.round((char.baseStats.defense || 34) * rarPromote.defense * shinsuMult * gradeMult * lbMult);

    // Exact DB Limit Break bonuses (stat_list + skill levels)
    const skillLevels = { normal: 1, active1: 1, active2: 1, passive: 1, ultimate: 1 };
    for (const tierObj of DB.LIMIT_BREAK_TABLE || []) {
      if (lbVal >= tierObj.maxLb) {
        addStatsInto(total, tierObj.statBonus);
        for (const [skKey, inc] of Object.entries(tierObj.skillBonus || {})) {
          skillLevels[skKey] = Math.min(5, (skillLevels[skKey] || 1) + inc);
        }
      }
    }

    // Standard Limit Break +12 / +21 global bonus from DB transcendence progression
    if (lbVal >= 21) {
      total.healthRating += 0.30;
      total.attackRating += 0.30;
      total.defenseRating += 0.30;
      total.accuracy += 300;
    } else if (lbVal >= 12) {
      total.healthRating += 0.20;
      total.attackRating += 0.20;
      total.defenseRating += 0.20;
      if (lbVal >= 15) total.accuracy += 200;
    }

    // Exact DB Boss Transcendence bonuses (character_transcendence)
    const transBoss = Math.max(0, Number(unitConfig.transBoss ?? heroBox?.transBoss ?? 0));
    if (transBoss > 0) {
      const tbKey = `${char.rarityBorn}_${char.subRarity}`;
      const tbTable = DB.TRANSCENDENCE_BOSS?.[tbKey];
      for (let lv = 1; lv <= transBoss; lv++) {
        const st = tbTable?.[lv];
        if (st) addStatsInto(total, st);
        else {
          total.healthRating += 0.10;
          total.attackRating += 0.10;
          total.defenseRating += 0.10;
          total.critBonusRating += 0.30;
        }
      }
    }

    // Exact DB Tier-2 Faction Equipment (item_equipment Grade 9 _factionBuffBool=1)
    const t2Equip = DB.TIER2_EQUIP_STATS?.[char.roleId];
    if (t2Equip) {
      addStatsInto(total, {
        accuracy: t2Equip.accuracy || 0,
        dodge: t2Equip.dodge || 0,
        critRating: t2Equip.critRating || 0,
        critBonusRating: t2Equip.critBonusRating || 0,
        magicResistRating: t2Equip.magicResistRating || 0,
        physicalResistRating: t2Equip.physicalResistRating || 0,
        haste: t2Equip.haste || 0
      });
    } else {
      total.accuracy += 150;
      total.dodge += 150;
    }

    // Exact DB Exclusive Equipment (item_equipment_private 0..40)
    const eeLv = unitConfig.ee !== undefined ? Number(unitConfig.ee) : Number(heroBox?.ee ?? prog.defaultEe ?? 40);
    const dbEe = getCharEeStats(char, eeLv);
    if (dbEe) addStatsInto(total, dbEe);

    // Ignition Set + Soul Lv (0..30) + Slot 4 + Slot 5 + Substats
    const iwMode = unitConfig.iwMode || prog.iwMode || "soul0";
    if (iwMode !== "none") {
      const soulLv = resolveEffectiveSoulLv(unitConfig, teamConfigs, prog);
      const ignSet = getEffectiveIgnSet(unitConfig.set, soulLv);
      if (ignSet.bonus2p) addStatsInto(total, ignSet.bonus2p);
      if (ignSet.bonus4p && !ignSet.bonus4p.sameRowOnly && !ignSet.bonus4p.backRowOnly) {
        addStatsInto(total, ignSet.bonus4p);
      }
      const soulCurve = DB.IGNITION_SOUL_CURVES?.[unitConfig.set]?.[soulLv];
      if (soulCurve) addStatsInto(total, soulCurve);
      const slot4 = DB.SLOT4_MAIN_STATS[unitConfig.slot4];
      if (slot4) total[slot4.stat] += slot4.value;
      const slot5 = DB.SLOT5_MAIN_STATS[unitConfig.slot5];
      if (slot5) total[slot5.stat] += slot5.value;
      const subProfile = DB.SUBSTAT_PROFILES[unitConfig.subs] || DB.SUBSTAT_PROFILES.dps_balanced;
      addStatsInto(total, subProfile.stats);
    }

    // Exact DB Revolution Main Nodes + Role Sub Nodes + Add Growth
    const maxRevAllowed = char.rarity === "EX" ? 8 : (rarPromote.maxRev || 6);
    const revTier = clamp(
      Number(unitConfig.rev !== undefined ? unitConfig.rev : (heroBox?.rev ?? prog.revTier ?? 6)),
      0,
      maxRevAllowed
    );
    if (revTier > 0) {
      const mainNodes = DB.REV_MAIN_NODES?.[char.roleId] || [];
      for (const mn of mainNodes) {
        if (revTier >= mn.rev && mn.stats) addStatsInto(total, mn.stats);
      }
      const subLv = getRevSubNodeLevelForTier(revTier, maxRevAllowed);
      const subStats = DB.REV_SUB_NODES?.[char.roleId]?.[subLv];
      if (subStats) addStatsInto(total, subStats);
      if (revTier >= 7) {
        const qual = char.attackType === "PHYSICAL" ? 2001 : 2002;
        const ag = DB.REV_ADD_GROWTH?.[`${char.rarityBorn}_${qual}`];
        const scaleAg = revTier >= 8 ? 1.0 : 0.5;
        if (ag) addStatsInto(total, ag, scaleAg);
      }
    }

    // Noyau de Shinsu + Domination (+1 par perso Transcendé Boss dans l'équipe)
    const teamTransBossBonus = (Array.isArray(teamConfigs) && teamConfigs.length > 0)
      ? teamConfigs.reduce((acc, tc) => acc + Math.max(0, Number(tc.transBoss ?? prog.box?.[tc.charId]?.transBoss ?? 0)), 0)
      : transBoss;
    total.teamTransBossBonus = teamTransBossBonus;
    total.shinsuCoreLevel = Math.max(0, Number(prog.shinsuCoreLevel ?? 0)) + teamTransBossBonus;

    // Tri-Essence
    const triType = prog.triEssenceByType && prog.triEssenceByType[char.fightType];
    if (triType) addStatsInto(total, triType);
    else total.accuracy += Number(prog.triEssenceAcc ?? 280);
    const triPierce = Number(prog.triEssencePierce ?? 25) / 100;
    total.physicalPierceRating += triPierce;
    total.magicPierceRating += triPierce;
    const triRes = Number(prog.triEssenceRes ?? 35) / 100;
    total.physicalResistRating += triRes;
    total.magicResistRating += triRes;

    // Airship
    const airshipId = airshipOverride || prog.airshipId || "none";
    const airship = getEffectiveAirship(airshipId, prog);
    if (airship) {
      if (airship.shipGlobalStats) addStatsInto(total, airship.shipGlobalStats);
      const targetOk = !airship.targetAttackType || airship.targetAttackType === char.attackType;
      if (targetOk && airship.passiveStats && (!airship.targetFaction || airship.targetFaction === char.faction)) {
        addStatsInto(total, airship.passiveStats);
      }
      if (airship.factionBonusStats && airship.targetFaction === char.faction) {
        addStatsInto(total, airship.factionBonusStats);
      }
    }

    // Alliance Weekly Boss Buffs
    if (bossConfig && bossConfig.isAllianceWeekly) {
      const abLv = clamp(Number(prog.allianceBuffLv ?? 10), 0, 10);
      if (abLv > 0) {
        total.healthRating += 0.20 * abLv;
        total.attackRating += 0.05 * abLv;
        total.defenseRating += 0.10 * abLv;
        total.critRating += 0.01 * abLv;
        total.critBonusRating += 0.02 * abLv;
        total.accuracy += 10 * abLv;
        total.dodge += 10 * abLv;
      }
    }

    // Faction Combo
    const combo = computeTeamFactionCombo(teamConfigs);
    total.attackRating += combo.attackRating;
    total.healthRating += combo.healthRating;

    const baseCombatAttack = Math.round(total.attack * Math.max(0.1, 1 + total.attackRating));
    const baseCombatDefense = Math.round(total.defense * Math.max(0.1, 1 + total.defenseRating));
    const baseCombatAccuracy = Math.max(0, total.accuracy);
    const baseCombatDodge = Math.max(0, total.dodge);
    const preAtkPct = total.attackRating;
    const preDefPct = total.defenseRating;

    total.attack = baseCombatAttack;
    total.health = Math.round(total.health * Math.max(0.1, 1 + total.healthRating));
    total.defense = baseCombatDefense;

    return {
      char,
      slotLevel: shinsuLevel,
      lbVal,
      eeLv,
      revTier,
      skillLevels,
      comboLabel: combo.label,
      airshipId: airship?.id || "none",
      airshipName: airship?.name || "Aucun / Neutre",
      baseCombatAttack,
      baseCombatDefense,
      baseCombatAccuracy,
      baseCombatDodge,
      preAtkPct,
      preDefPct,
      passiveAttackRating: 0,
      passiveDefenseRating: 0,
      total
    };
  }

  function getBossStateForDamage(bossConfig, totalDamage, prog) {
    const sections = DB.DAMAGE_GROUPS[bossConfig.damageGroupKey];
    let active = sections[0];
    let idx = 0;
    for (let i = 0; i < sections.length; i++) {
      if (totalDamage >= sections[i].req) {
        active = sections[i];
        idx = i;
      } else {
        break;
      }
    }
    return getBossStateFromSection(bossConfig, active, idx, prog);
  }

  function getBossStateFromSection(bossConfig, sec, idx, prog) {
    const base = bossConfig.bossBaseStats || {};
    const abLv = (bossConfig.isAllianceWeekly) ? clamp(Number(prog?.allianceBuffLv ?? 10), 0, 10) : 0;
    const evaDownPct = Math.min(0.20, 0.02 * abLv);
    const atkDownPct = Math.min(0.50, 0.05 * abLv);
    const hasteDown = 2 * abLv;

    const bossSlotLevel = bossConfig.baseSlotLevel + sec.lv;
    const shMult = getShinsuMult(bossSlotLevel);
    const gradeObj = DB.SLOT_GRADES.find(g => g.id === sec.sg);
    const gradeMult = gradeObj ? gradeObj.mult : getSlotGradeMult(bossSlotLevel);
    const scaledBaseAtk = (base.attack || 160) * shMult * gradeMult;
    const scaledBaseDef = (base.defense || 36) * shMult * gradeMult;

    const rawAtk = (scaledBaseAtk + sec.atk) * (1 + sec.atkR) * (1 - atkDownPct);
    const rawDef = (scaledBaseDef + sec.def) * (1 + sec.defR);
    const rawDod = Math.max(0, ((base.dodge || 10) + sec.dod) * (1 - evaDownPct));

    const fRes1Mult = clamp(1.0 + sec.fRes1, 0.001, 1.0);
    const fRes2Mult = clamp(1.0 + sec.fRes2, 0.001, 1.0);
    const fixMult = clamp(1.0 + sec.fixRes, 0.001, 1.0);
    const ovwRes = sec.ovw > 0 ? Math.min(0.999, CFG.OVERWHELMING_BASE + Math.max(0, sec.ovw - 1) * CFG.OVERWHELMING_STEP) : 0;

    return {
      sectionIndex: idx,
      section: sec,
      slotLevel: bossSlotLevel,
      stats: {
        attack: Math.max(100, Math.round(rawAtk)),
        defense: Math.max(1, Math.round(rawDef)),
        accuracy: (base.accuracy || 10) + sec.acc,
        dodge: Math.round(rawDod),
        haste: Math.max(0, (base.haste || 0) + sec.hst - hasteDown),
        physicalResistRating: (base.physicalResistRating || 0) + sec.pRes,
        magicResistRating: (base.magicResistRating || 0) + sec.mRes,
        physicalIncreaseRating: 0,
        magicIncreaseRating: 0,
        critResistRating: (base.critResistRating || 0) + sec.cRes,
        critReduceRating: (base.critReduceRating || 0) + sec.cRed,
        ultimateResistRating: sec.uRes || 0,
        normalResistRating: sec.nRes || 0,
        finalResist1Mult: fRes1Mult,
        finalResist2Mult: fRes2Mult,
        fixedDamageMult: fixMult,
        overwhelmingLevel: sec.ovw || 0,
        overwhelmingResistRating: ovwRes,
        debuffDodge: sec.dDod || 0,
        dmgDownFromLightRating: 0,
        dmgDownFromDarknessRating: 0,
        dmgDownFromFireRating: 0,
        dmgDownFromWaterRating: 0,
        dmgDownFromLandRating: 0
      }
    };
  }

  const DamageCalculator = {
    hitProbability(attackerStats, targetStats, perfectAccuracy, rng) {
      if (perfectAccuracy) return { prob: 1.0, hit: true };
      const effDodge = Math.max(0, (targetStats.dodge || 0) * (1 - clamp(targetStats.dodgePctShred || 0, 0, 0.95)));
      const diff = effDodge - (attackerStats.accuracy || 0);
      let prob = 1.0;
      if (diff > 0) {
        const A = CFG.ACCURACY_CORRECT_A;
        const B = CFG.ACCURACY_CORRECT_B;
        const C = CFG.ACCURACY_CORRECT_C;
        if (diff >= A) prob = C;
        else {
          const d = diff - A;
          prob = clamp(C + (d * d) / (A * B), C, 1.0);
        }
      }
      const hit = rng ? rng() < prob : true;
      return { prob, hit };
    },

    debuffProbability(debuffAcc, debuffDodge) {
      const diff = (debuffDodge || 0) - (debuffAcc || 0);
      if (diff <= 0) return 1.0;
      const A = CFG.DEBUFF_ACCURACY_CORRECT_A;
      const B = CFG.DEBUFF_ACCURACY_CORRECT_B;
      const C = CFG.DEBUFF_ACCURACY_CORRECT_C;
      if (diff >= A) return C;
      return clamp(C + Math.pow(diff - A, 2) / (A * B), C, 1.0);
    },

    computeDamage(p) {
      const {
        attackerStats, attackerFaction, attackerSlotLevel,
        targetStats, targetFaction, targetSlotLevel,
        skillType, attackType, attackRate,
        perfectAccuracy, defIgnore, resIgnore, guaranteedCrit,
        deterministic, rng
      } = p;

      const rate = Math.max(CFG.RATE_MIN_CORRECTION, attackRate || 1.0);
      const atkScaled = Math.round(attackerStats.attack * rate);

      const hitInfo = this.hitProbability(attackerStats, targetStats, perfectAccuracy, deterministic ? null : rng);
      if (!deterministic && !hitInfo.hit) {
        return { damage: 0, missed: true, hitProb: hitInfo.prob, critProb: 0, multipliers: null };
      }
      const hitFactor = deterministic ? hitInfo.prob : 1.0;

      // 1. Défense (avec defShred capé par armorLimits.defenseFloor si présent + defIgnore)
      const defFloor = targetStats.defenseFloor !== undefined ? targetStats.defenseFloor : 0.05;
      const rawDefShred = clamp(targetStats.defShred || 0, 0, 1.0 - defFloor);
      const defBypass = clamp(defIgnore || 0, 0, 0.95);
      const effDef = Math.max(1, targetStats.defense * (1.0 - rawDefShred) * (1.0 - defBypass));
      const defRed = Math.min(CFG.DEF_MAX_REDUCTION, TruncatePoint3(1.0 / (1.0 + Math.max(1, attackerStats.attack) / (CFG.DEF_CONSTANT * effDef))));
      const mDef = TruncatePoint3(Math.max(0.001, 1.0 - defRed));

      // 2. Type Résistance vs Perforation (inc debuff on target lowers effRes up to targetStats.resFloor)
      const baseRes = attackType === "MAGIC" ? (targetStats.magicResistRating || 0) : (targetStats.physicalResistRating || 0);
      const tgtIncDebuff = attackType === "MAGIC" ? (targetStats.magicIncreaseRating || 0) : (targetStats.physicalIncreaseRating || 0);
      const swapZero = attackType === "MAGIC" ? targetStats.swapZeroMagicRes : targetStats.swapZeroPhysRes;
      let effRes = (swapZero ? 0 : baseRes) - tgtIncDebuff;
      if (targetStats.resFloor !== undefined) effRes = Math.max(targetStats.resFloor, effRes);
      if (effRes > 0 && resIgnore) effRes *= (1.0 - clamp(resIgnore, 0, 0.95));
      const atkInc = attackType === "MAGIC" ? (attackerStats.magicIncreaseRating || 0) : (attackerStats.physicalIncreaseRating || 0);
      const pierce = attackType === "MAGIC" ? (attackerStats.magicPierceRating || 0) : (attackerStats.physicalPierceRating || 0);
      const mType = TruncatePoint3(Math.max(0.01, 1.0 - effRes + atkInc + pierce));

      // 3. Critique
      const critProb = guaranteedCrit ? 1.0 : clamp((attackerStats.critRating || 0) - (targetStats.critResistRating || 0), 0.0, 1.0);
      const critMultFull = TruncatePoint3(Math.max(1.0, CFG.CRIT_DAMAGE_RATING_BASE + (attackerStats.critBonusRating || 0) - (targetStats.critReduceRating || 0)));
      const mCrit = deterministic ? (1.0 + critProb * (critMultFull - 1.0)) : ((rng && rng() < critProb) ? critMultFull : 1.0);

      // 4. Faction + Element Resistance
      const rel = getFactionRelationRatio(attackerFaction, targetFaction);
      const upKey = "dmgUpTo" + targetFaction + "Rating";
      const downKey = "dmgDownFrom" + attackerFaction + "Rating";
      const mFaction = TruncatePoint3(Math.max(0.1, rel + (attackerStats[upKey] || 0) - (targetStats[downKey] || 0)));

      // 5. Écart Shinsu
      const gap = attackerSlotLevel - targetSlotLevel;
      const mLevelGap = gap >= 0 ? 1.0 : TruncatePoint3(Math.max(0.45, 1.0 - Math.abs(gap) / 360));

      // 6. Ultime / Normal
      let mUlt = 1.0;
      if (skillType === "ULTIMATE") {
        mUlt = Math.max(0.05, 1.0 + (attackerStats.ultimateIncreaseRating || 0) + (attackerStats.ultimatePierceRating || 0) - (targetStats.ultimateResistRating || 0));
      }
      let mNormal = 1.0;
      if (skillType === "NORMAL") {
        mNormal = Math.max(0.05, 1.0 + (attackerStats.normalIncreaseRating || 0) + (attackerStats.normalPierceRating || 0) - (targetStats.normalResistRating || 0));
      }

      // 7. Résistances Finales & Overwhelming
      const mFinal1 = targetStats.finalResist1Mult !== undefined ? targetStats.finalResist1Mult : 1.0;
      const mFinal2 = targetStats.finalResist2Mult !== undefined ? targetStats.finalResist2Mult : 1.0;
      const mDebuffFinal = targetStats.extraFinalMult !== undefined ? targetStats.extraFinalMult : 1.0;
      const bossOvwLv = targetStats.overwhelmingLevel || 0;
      const playerCoreLv = attackerStats.shinsuCoreLevel || 0;
      let mOverwhelming = 1.0;
      if (bossOvwLv > playerCoreLv) {
        const diff = bossOvwLv - playerCoreLv;
        const pen = Math.min(0.999, CFG.OVERWHELMING_BASE + (diff - 1) * CFG.OVERWHELMING_STEP);
        mOverwhelming = Math.max(CFG.OVERWHELMING_MIN, 1.0 - pen + (attackerStats.overwhelmingPierceRating || 0));
      }

      const raw = atkScaled * mDef * mType * mCrit * mFaction * mLevelGap * mUlt * mNormal * mFinal1 * mFinal2 * mDebuffFinal * mOverwhelming * hitFactor;
      const damage = Math.max(1, Math.floor(raw));

      return {
        damage,
        missed: false,
        hitProb: hitInfo.prob,
        critProb,
        multipliers: {
          atkScaled, mDef, mType, mCrit, mFaction, mLevelGap, mUlt, mNormal, mFinal1, mFinal2, mOverwhelming, hitProb: hitInfo.prob, critProb
        }
      };
    }
  };

  function getEffectiveHasteMult(stats, isNormal) {
    const h = stats.haste || 0;
    const ah = isNormal ? (stats.attackHaste || 0) : 0;
    return clamp(1.0 + (h + ah) / CFG.HASTE_RATING_DIV, CFG.HASTE_MIN, CFG.HASTE_MAX);
  }

  // ==================== GRAPH & AFFECT HELPERS ====================

  function getAtLevel(lvMap, lv) {
    if (!lvMap) return null;
    if (lvMap[lv]) return lvMap[lv];
    const keys = Object.keys(lvMap).map(Number).sort((a, b) => a - b);
    let chosen = keys[0];
    for (const k of keys) {
      if (k <= lv) chosen = k;
    }
    return lvMap[String(chosen)] || null;
  }

  function parseNumericValue(strVal) {
    if (strVal === undefined || strVal === null) return { val: 0, isPct: false };
    const s = String(strVal).trim();
    const isPct = s.endsWith("%");
    const n = parseFloat(isPct ? s.slice(0, -1) : s);
    return { val: Number.isFinite(n) ? (isPct ? n / 100 : n) : 0, isPct };
  }

  function parseStatKeyVal(rawKey, rawVal) {
    const k = String(rawKey || "").trim();
    const { val, isPct } = parseNumericValue(rawVal);
    if (!k) return { key: null, val: 0, isPct };
    if (k === "attack") return { key: isPct ? "attackRating" : "attack", val, isPct };
    if (k === "defense") return { key: isPct ? "defenseRating" : "defense", val, isPct };
    if (k === "health") return { key: isPct ? "healthRating" : "health", val, isPct };
    if (k === "accuracy" && isPct) return { key: "accuracyPct", val, isPct: true };
    if (k === "dodge" && isPct) return { key: "dodgePct", val, isPct: true };
    if (k === "critRating" && !isPct && Math.abs(val) > 1.5) return { key: k, val: val / 100, isPct: true };
    if (k === "critResistRating" && !isPct && Math.abs(val) > 1.5) return { key: k, val: val / 100, isPct: true };
    if (k === "critReduceRating" && !isPct && Math.abs(val) > 1.5) return { key: k, val: val / 100, isPct: true };
    return { key: k, val, isPct };
  }

  function parseOptionKv(optStr) {
    const out = {};
    if (!optStr) return out;
    const parts = String(optStr).split("#");
    for (const p of parts) {
      if (!p) continue;
      const eq = p.indexOf(":");
      if (eq === -1) {
        out[p.trim()] = true;
      } else {
        out[p.slice(0, eq).trim()] = p.slice(eq + 1).trim();
      }
    }
    return out;
  }

  function resolveAffect(graph, affectId) {
    const base = graph.Affects?.[String(affectId)];
    if (!base) return null;
    if (!base.BASE_AFFECT_ID || base._resolved) return base;
    const parent = resolveAffect(graph, String(base.BASE_AFFECT_ID));
    const merged = parent ? Object.assign({}, parent, base) : Object.assign({}, base);
    merged._resolved = true;
    graph.Affects[String(affectId)] = merged;
    return merged;
  }

  function cloneUnitGraphAtLevels(charId, skillLevels) {
    const rawG = DB.SKILL_GRAPHS[String(charId)];
    if (!rawG) return { Skills: {}, Sequences: {}, Affects: {} };
    const lvMapSkill = {};
    const skills = {};
    for (const [sid, lvs] of Object.entries(rawG.Skills || {})) {
      const sample = Object.values(lvs).slice(-1)[0];
      const st = sample?.SKILL_TYPE || "";
      let useLv = 5;
      if (st === "ULTIMATE" || st === "NONE_ULTIMATE") useLv = skillLevels.ultimate || 5;
      else if (st === "NORMAL") useLv = skillLevels.normal || 1;
      else if (sample?.PRIORITY === "PASSIVE") useLv = skillLevels.passive || 5;
      else useLv = Math.max(skillLevels.active1 || 5, skillLevels.active2 || 5);
      const picked = getAtLevel(lvs, useLv);
      if (picked) {
        skills[sid] = JSON.parse(JSON.stringify(picked));
        lvMapSkill[sid] = useLv;
      }
    }
    const maxS = Math.max(skillLevels.active1 || 1, skillLevels.active2 || 1, skillLevels.ultimate || 1, skillLevels.passive || 1);
    const sequences = {};
    for (const [qid, lvs] of Object.entries(rawG.Sequences || {})) {
      const picked = getAtLevel(lvs, maxS);
      if (picked) sequences[qid] = JSON.parse(JSON.stringify(picked));
    }
    const affects = {};
    for (const [aid, lvs] of Object.entries(rawG.Affects || {})) {
      const picked = getAtLevel(lvs, maxS);
      if (picked) {
        let baseLv = picked;
        if (picked.BASE_SKILL_ID && lvMapSkill[String(picked.BASE_SKILL_ID)]) {
          baseLv = getAtLevel(lvs, lvMapSkill[String(picked.BASE_SKILL_ID)]) || picked;
        }
        affects[aid] = JSON.parse(JSON.stringify(baseLv));
      }
    }
    const g = { Skills: skills, Sequences: sequences, Affects: affects };
    for (const aid of Object.keys(affects)) resolveAffect(g, aid);
    return g;
  }

  function applySetDynamicEntry(graph, aff) {
    let ops = [];
    try {
      ops = JSON.parse(aff.STRING_OPTION || "[]");
    } catch {
      return;
    }
    const mode = String(aff.STRING_KEY_SECOND || "ADD").toUpperCase();
    const targetKind = String(aff.STRING_KEY || "").toUpperCase();
    const targetIds = String(aff.STRING_VALUE || "").split(",").map(s => s.trim()).filter(Boolean);
    const table = targetKind === "SKILL" ? graph.Skills : (targetKind === "SEQUENCE" ? graph.Sequences : graph.Affects);
    if (!table) return;

    for (const tid of targetIds) {
      const entry = table[tid];
      if (!entry) continue;
      for (const op of ops) {
        const key = op.KEY;
        const val = op.VALUE;
        const subType = op.TYPE ? String(op.TYPE).toUpperCase() : "";
        let targets = [entry];
        if (subType === "HITINFO" || subType === "HIT_INFOS") {
          entry.HIT_INFOS = entry.HIT_INFOS || [];
          const idxs = op.INDEX_LIST
            ? String(op.INDEX_LIST).split(",").map(Number)
            : [Number(op.INDEX || 0)];
          targets = idxs.map(i => {
            while (entry.HIT_INFOS.length <= i) entry.HIT_INFOS.push({});
            return entry.HIT_INFOS[i];
          });
        } else if (subType === "CREATE_OBJECT_INFOS") {
          entry.CREATE_OBJECT_INFOS = entry.CREATE_OBJECT_INFOS || [];
          const idxs = op.INDEX_LIST
            ? String(op.INDEX_LIST).split(",").map(Number)
            : [Number(op.INDEX || 0)];
          targets = idxs.map(i => {
            while (entry.CREATE_OBJECT_INFOS.length <= i) entry.CREATE_OBJECT_INFOS.push({});
            return entry.CREATE_OBJECT_INFOS[i];
          });
          // Prune mapping shortcut
          const mapKey = key === "START_AFFECT" ? "sa" : key;
          for (const obj of targets) {
            if (mode === "SET") obj[mapKey] = String(val);
            else obj[mapKey] = (obj[mapKey] ? String(obj[mapKey]) + String(val) : String(val).replace(/^,+/, ""));
          }
          continue;
        }
        for (const obj of targets) {
          if (mode === "SET") {
            obj[key] = val;
          } else {
            const cur = obj[key];
            if (cur === undefined || cur === null || cur === "") {
              obj[key] = String(val).replace(/^,+/, "");
            } else if (!isNaN(Number(cur)) && !isNaN(Number(val)) && !String(val).startsWith(",")) {
              obj[key] = String(Number(cur) + Number(val));
            } else {
              obj[key] = String(cur) + String(val);
            }
          }
        }
      }
    }
  }

  // ==================== STAT APPLICATION ON UNIT & BOSS ====================

  function applyActiveBuffStats(statInfo, activeBuffs) {
    const out = Object.assign({}, statInfo.total);
    let atkBonusPct = 0;
    let defBonusPct = 0;
    let flatAtkBonus = 0;
    let flatDefBonus = 0;
    let accPct = 0;
    let dodPct = 0;
    for (let i = 0; i < activeBuffs.length; i++) {
      const b = activeBuffs[i];
      const st = b.stats;
      if (!st) continue;
      const mult = b.stacks || 1;
      for (const k of Object.keys(st)) {
        const v = st[k] * mult;
        if (k === "attackRating") atkBonusPct += v;
        else if (k === "defenseRating") defBonusPct += v;
        else if (k === "attack") flatAtkBonus += v;
        else if (k === "defense") flatDefBonus += v;
        else if (k === "accuracyPct") accPct += v;
        else if (k === "dodgePct") dodPct += v;
        else if (Object.prototype.hasOwnProperty.call(out, k)) out[k] += v;
      }
    }
    if (atkBonusPct !== 0 || flatAtkBonus !== 0) {
      out.attack = Math.round(statInfo.baseCombatAttack * Math.max(0.1, 1 + atkBonusPct)) + flatAtkBonus;
    }
    if (defBonusPct !== 0 || flatDefBonus !== 0) {
      out.defense = Math.round(statInfo.baseCombatDefense * Math.max(0.1, 1 + defBonusPct)) + flatDefBonus;
    }
    if (accPct !== 0) {
      out.accuracy = Math.round(out.accuracy + statInfo.baseCombatAccuracy * accPct);
    }
    if (dodPct !== 0) {
      out.dodge = Math.round(out.dodge + statInfo.baseCombatDodge * dodPct);
    }
    return out;
  }

  function applyBossDebuffs(baseBossStats, debuffs, bossConfig, prog, airshipOverride, bossArmorState) {
    const out = Object.assign({}, baseBossStats);
    const armor = bossArmorState || {};
    let extraFinalMult = 1.0;

    for (let i = 0; i < debuffs.length; i++) {
      const d = debuffs[i];
      const st = d.stats;
      if (!st) continue;
      const mult = d.stacks || 1;
      for (const k of Object.keys(st)) {
        const v = st[k] * mult;
        if (k === "defenseRating") {
          const shred = v < 0 ? Math.abs(v) : 0;
          if (shred > 0) out.defShred = 1 - (1 - (out.defShred || 0)) * (1 - clamp(shred, 0, 0.90));
          else if (v > 0) out.defense = Math.round(out.defense * (1 + v));
        } else if (k === "attackRating") {
          out.attack = Math.max(1, Math.round(out.attack * clamp(1 + v, 0.1, 5.0)));
        } else if (k === "dodgePctShred" || k === "dodgePct") {
          const shred = Math.abs(v);
          out.dodgePctShred = 1 - (1 - (out.dodgePctShred || 0)) * (1 - clamp(shred, 0, 0.90));
        } else if (k === "finalResistRating") {
          extraFinalMult *= Math.max(0.5, 1 - v); // negative finalResist debuff increases damage taken (e.g. -0.5 => 1.5x)
        } else if (k === "swapZeroPhysRes") {
          out.swapZeroPhysRes = true;
        } else if (k === "swapZeroMagicRes") {
          out.swapZeroMagicRes = true;
        } else if (Object.prototype.hasOwnProperty.call(out, k)) {
          out[k] += v;
        }
      }
    }

    const airshipId = airshipOverride || prog?.airshipId || "none";
    const airship = getEffectiveAirship(airshipId, prog);
    if (airship) {
      if (airship.enemyDebuff) addStatsInto(out, airship.enemyDebuff);
      if (airship.enemyAdvantageDebuff && airship.enemyAdvantageFaction === bossConfig.bossFaction) {
        addStatsInto(out, airship.enemyAdvantageDebuff);
      }
    }

    out.physicalResistRating = clamp(out.physicalResistRating, -1.5, 4.99);
    out.magicResistRating = clamp(out.magicResistRating, -1.5, 4.99);
    out.dmgDownFromLandRating = clamp(out.dmgDownFromLandRating, -2.99, 2.99);
    out.dmgDownFromWaterRating = clamp(out.dmgDownFromWaterRating, -2.99, 2.99);
    out.dmgDownFromFireRating = clamp(out.dmgDownFromFireRating, -2.99, 2.99);
    out.dmgDownFromLightRating = clamp(out.dmgDownFromLightRating, -2.99, 2.99);
    out.dmgDownFromDarknessRating = clamp(out.dmgDownFromDarknessRating, -2.99, 2.99);
    out.critResistRating = clamp(out.critResistRating, -0.5, 4.99);
    out.dodge = Math.max(0, out.dodge);
    out.haste = Math.max(armor.hasteFloor !== undefined ? armor.hasteFloor : 0, out.haste);
    out.defenseFloor = armor.defenseFloor;
    out.resFloor = armor.resFloor;
    out.extraFinalMult = clamp(extraFinalMult, 0.2, 3.0);
    return out;
  }

  // ==================== FULL REAL COMBAT SIMULATOR ====================

  function simulateBossMatch(teamConfigs, bossConfig, globalProg, simOpts) {
    const opts = simOpts || {};
    const dt = opts.dt || 0.1;
    const duration = opts.duration || CFG.MATCH_DURATION;
    const deterministic = opts.deterministic !== false;
    const rng = deterministic ? null : createSeededRandom(opts.seed || 1337);
    const prog = globalProg || {};
    const airshipId = opts.airshipId || prog.airshipId || "none";
    const sections = DB.DAMAGE_GROUPS[bossConfig.damageGroupKey];
    const bossSkills = bossConfig.bossSkills || {};

    // État Boss réel + Armure 140000 + Tags d'immunité (10551403...)
    const bossArmorState = {
      defenseFloor: undefined,
      resFloor: undefined,
      hasteFloor: 0,
      immuneEnergyDrain: false,
      noEnergyFromNormal: false,
      immuneActiveBlock: false,
      tierHastePenalty: null
    };
    const armorGraph = DB.SKILL_GRAPHS["140000"];
    if (armorGraph && Array.isArray(bossConfig.armorSkills)) {
      for (const asid of bossConfig.armorSkills) {
        const sk = armorGraph.Skills?.[asid];
        const sq = sk && getAtLevel(sk, 1)?.SEQUENCE_IDS;
        const sObj = sq && armorGraph.Sequences?.[sq] && getAtLevel(armorGraph.Sequences[sq], 1);
        for (const aid of String(sObj?.CREATE_IDS || "").split(",").filter(Boolean)) {
          const aff = armorGraph.Affects?.[aid] && getAtLevel(armorGraph.Affects[aid], 1);
          if (!aff) continue;
          if (aff.AFFECT_TYPE === "UNIT_STAT_BOSS_LIMIT") {
            const { key, val } = parseStatKeyVal(aff.STRING_KEY, aff.STRING_VALUE);
            if (key === "defenseRating") bossArmorState.defenseFloor = val; // e.g. 60% -> max 40% shred
            else if (key === "physicalIncreaseRating" || key === "magicIncreaseRating") bossArmorState.resFloor = val; // 0
            else if (key === "haste") bossArmorState.hasteFloor = val;
          } else if (aff.AFFECT_TYPE === "IMMUNE_ADD_TAG") {
            if (String(aff.STRING_VALUE).includes("DONT_ACTIVE_SKILL")) bossArmorState.immuneActiveBlock = true;
          } else if (aff.AFFECT_TYPE === "EVENT_BOSS_DAMAGE_LEVEL" && aff.STRING_OPTION_SECOND) {
            const bounds = String(aff.STRING_OPTION_SECOND).split(",").map(Number);
            bossArmorState.tierHastePenalty = bounds; // [80, 120, 150] etc.
          }
        }
      }
    }

    const bossGraph = bossConfig.bossCharId ? cloneUnitGraphAtLevels(bossConfig.bossCharId, { normal: 5, active1: 5, active2: 5, passive: 5, ultimate: 5 }) : null;

    const units = teamConfigs.map((cfg, idx) => {
      const statInfo = computeUnitTotalStats(cfg, teamConfigs, prog, bossConfig, airshipId);
      if (!statInfo) return null;
      const char = statInfo.char;
      const iwMode = cfg.iwMode || opts.iwMode || prog.iwMode || "soul0";
      const soulLv = iwMode === "none" ? 0 : resolveEffectiveSoulLv(cfg, teamConfigs, prog);
      const ignSet = iwMode === "none" ? EMPTY_IGN_SET : getEffectiveIgnSet(cfg.set, soulLv);
      const graph = cloneUnitGraphAtLevels(char.id, statInfo.skillLevels);

      const u = {
        slotIndex: idx,
        row: cfg.row || getSlotRow(idx, bossConfig),
        cfg,
        statInfo,
        char,
        graph,
        lbVal: statInfo.lbVal,
        eeLv: statInfo.eeLv,
        revTier: statInfo.revTier,
        ignSet,
        energy: Math.min(CFG.MAX_ENERGY, Math.max(0, statInfo.total.startEnergy || 0)),
        maxHp: statInfo.total.health,
        hp: statInfo.total.health,
        alive: true,
        diedAt: null,
        shieldHp: 0,
        hitBarrier: 0,
        invincibleUntil: 0,
        untargetableUntil: 0,
        concealedUntil: 0,
        ccImmuneUntil: ignSet.bonus4p?.ccImmuneInitial || 0,
        stunnedUntil: 0,
        busyUntil: 0,
        nextNormalAt: 0.2 + idx * 0.04,
        cdActive1: 1.0,
        cdActive2: 2.0,
        cdActive1Base: 8.5,
        cdActive2Base: 9.5,
        active1Id: char.ciSkills?.active1?.[0] || null,
        active2Id: char.ciSkills?.active2?.[0] || null,
        ultId: char.ciSkills?.ultimate?.[0] || null,
        ultCutId: char.ciSkills?.ultimateCutScene?.[0] || null,
        normalId: char.ciSkills?.normal?.[0] || null,
        passiveId: char.ciSkills?.passive?.[0] || null,
        normalAnimDur: 1.1,
        buffs: [],
        activeZones: [],   // HIT_BOX zones avec HIT_GROUP_COOLTIME / HIT_COOLTIME
        activeSummons: [], // Summons vivants (UNIT)
        intervals: [],     // CREATE_AFFECT_INTERVAL actifs
        dots: [],          // DOT périodiques actifs sur boss/unité
        obsHpTriggers: [], // OBSERVATION_HP / COMPLEX
        listeners: [],     // LISTENER_ACTIVATE_TYPE*
        affectStacks: {},  // Track overlap count par affect ID
        affectUntil: {},   // Expiration timestamp par affect ID
        customTags: new Map(), // tagName -> Set<affectId>
        cooltimeBonusSec: {}, // SKILL_DATA_CONSTANT UPDATE_COOL_TIME reductions
        cachedStats: null,
        statsDirty: true,
        // IW set runtime states
        asuraRage: 0,
        magoStacks: 0,
        nextMagoTickAt: ignSet.bonus4p?.periodicCritStack ? ignSet.bonus4p.periodicCritStack.interval : 999,
        raihannaDone: !ignSet.bonus4p?.firstHitBurst,
        nextRaiihannaEpAt: ignSet.bonus4p?.periodicEnergy ? ignSet.bonus4p.periodicEnergy.interval : 999,
        ideaLeft: ignSet.bonus4p?.ultEnergyRefund ? ignSet.bonus4p.ultEnergyRefund.maxTriggers : 0,
        rundaReadyAt: ignSet.bonus4p?.rowBarrierPulse ? (ignSet.bonus4p.rowBarrierPulse.cooldown || 5.0) : 999,
        capelinelReadyAt: ignSet.bonus4p?.rowBarrierPierce ? (ignSet.bonus4p.rowBarrierPierce.cooldown || 5.0) : 999,
        dorisReadyAt: ignSet.bonus4p?.backBarrierPulse ? (ignSet.bonus4p.backBarrierPulse.cooldown || 5.0) : 999,
        rafflesiaReadyAt: 0,
        bariShield75Done: false,
        bariHeal50Done: false,
        bariInv25Done: false,
        bergamotDone: false,
        evadeUntil: 0,
        wasConcealed: false,
        // Telemetry
        damageBySource: { NORMAL: 0, ACTIVE1: 0, ACTIVE2: 0, ULTIMATE: 0, DOT: 0, SUMMON: 0 },
        totalDamage: 0,
        barrierDamage: 0,
        healingDone: 0,
        damageTaken: 0,
        hitsLanded: 0,
        hitsTotal: 0,
        critsLanded: 0,
        ultimatesCast: 0,
        dispelsDone: 0,
        multSums: { mDef: 0, mType: 0, mCrit: 0, mFaction: 0, mFinal: 0, mOverwhelming: 0, hitProb: 0, n: 0 }
      };
      return u;
    }).filter(Boolean);

    const hasMeleeAnchor = units.some(u => u.char.rangeType === "NEAR");
    const isEelDiveBoss = /^uc_boss_/i.test(bossConfig.id || "");
    const bossDebuffs = [];
    const bossAffectStacks = {};
    const bossAffectUntil = {};
    let totalBossDamage = 0;
    let barrierDamageAbsorbed = 0;
    let bossShieldHp = 0;
    let nextBossShieldAt = bossConfig.bossHpShieldInterval > 0 ? bossConfig.bossHpShieldInterval : 999;
    let bossInvincibleUntil = 0;
    let nextBossInvAt = bossSkills.invincibilityInterval > 0 ? bossSkills.invincibilityInterval : 999;
    let nextBossCcAt = bossSkills.ccInterval > 0 ? bossSkills.ccInterval : 999;
    let nextBossDrainAt = bossSkills.energyDrainInterval > 0 ? bossSkills.energyDrainInterval : 999;
    let bossEnergy = 0;
    let nextBossBasicAt = bossConfig.bossBasicInterval || 2.2;
    let invincibilityDispelledCount = 0;
    let bossSectionIdx = 0;
    let cachedBossState = getBossStateFromSection(bossConfig, sections[0], 0, prog);
    let cachedEffBossStats = null;
    let bossStatsDirty = true;
    let tCurrent = 0;

    // Helpers dynamiques d'état
    const getBossState = () => {
      let changed = false;
      while (bossSectionIdx + 1 < sections.length && totalBossDamage >= sections[bossSectionIdx + 1].req) {
        bossSectionIdx++;
        changed = true;
      }
      if (changed) {
        cachedBossState = getBossStateFromSection(bossConfig, sections[bossSectionIdx], bossSectionIdx, prog);
        bossStatsDirty = true;
      }
      return cachedBossState;
    };

    const getEffBossStats = (bState) => {
      if (bossStatsDirty || !cachedEffBossStats) {
        cachedEffBossStats = applyBossDebuffs(bState.stats, bossDebuffs, bossConfig, prog, airshipId, bossArmorState);
        bossStatsDirty = false;
      }
      return cachedEffBossStats;
    };

    const getUnitStats = (u) => {
      if (u.statsDirty || !u.cachedStats) {
        u.cachedStats = applyActiveBuffStats(u.statInfo, u.buffs);
        u.statsDirty = false;
      }
      return u.cachedStats;
    };

    const addUnitBuff = (target, key, until, stats, maxOverlap) => {
      const cap = Math.max(1, Number(maxOverlap || 1));
      if (key) {
        const existing = target.buffs.find(b => b.key === key);
        if (existing) {
          existing.until = Math.max(existing.until, until);
          if (cap > 1) existing.stacks = Math.min(cap, (existing.stacks || 1) + 1);
          else existing.stats = stats;
          target.statsDirty = true;
          return;
        }
      }
      target.buffs.push({ key, until, stats, stacks: 1 });
      target.statsDirty = true;
    };

    const addBossDebuff = (key, until, stats, maxOverlap) => {
      const cap = Math.max(1, Number(maxOverlap || 1));
      if (key) {
        const existing = bossDebuffs.find(d => d.key === key);
        if (existing) {
          existing.until = Math.max(existing.until, until);
          if (cap > 1) existing.stacks = Math.min(cap, (existing.stacks || 1) + 1);
          else existing.stats = stats;
          bossStatsDirty = true;
          return;
        }
      }
      bossDebuffs.push({ key, until, stats, stacks: 1 });
      bossStatsDirty = true;
    };

    // ==================== CONDITION EVALUATOR (LIVE STATS!) ====================

    const cmpOp = (lhs, op, rhs) => {
      if (op === "EQUAL") return lhs === rhs;
      if (op === "NOT_EQUAL") return lhs !== rhs;
      if (op === "GREATER" || op === "GREATER_THAN") return lhs > rhs;
      if (op === "GREATER_EQUAL" || op === "GREATER_THAN_OR_EQUAL" || op === "EQUAL_OR_GREATER") return lhs >= rhs;
      if (op === "LESS" || op === "LESS_THAN") return lhs < rhs;
      if (op === "LESS_EQUAL" || op === "LESS_THAN_OR_EQUAL" || op === "EQUAL_OR_LESS") return lhs <= rhs;
      return true;
    };

    const getAffectOverlap = (caster, aid) => {
      if (caster && caster.affectStacks[aid] > 0) {
        if (caster.affectUntil[aid] !== undefined && tCurrent >= caster.affectUntil[aid]) {
          caster.affectStacks[aid] = 0;
        } else {
          return caster.affectStacks[aid];
        }
      }
      if (bossAffectStacks[aid] > 0) {
        if (bossAffectUntil[aid] !== undefined && tCurrent >= bossAffectUntil[aid]) {
          bossAffectStacks[aid] = 0;
        } else {
          return bossAffectStacks[aid];
        }
      }
      return 0;
    };

    // Résout les cibles / booléens d'un Condition ID DB
    const evaluateCondition = (condIdStr, caster, targetContext, activeUnits, inheritedAllies = null) => {
      if (!condIdStr || condIdStr === "0") return { ok: true, allies: inheritedAllies || [caster], hasExplicitAllies: !!inheritedAllies, toBoss: false };
      const parts = String(condIdStr).split(",").map(s => s.trim()).filter(Boolean);
      let ok = true;
      let resolvedAllies = null;
      let resolvedToBoss = false;

      for (const cid of parts) {
        if (cid === "0") continue;
        const c = DB.CONDITIONS[cid];
        if (!c) continue;
        const ct = c.CONDITION_TYPE;

        if (ct === "CONDITION_CHECK_CONTENT_TYPE") {
          // 1305: ARENA,... -> ALWAYS FALSE in Boss Raid / Zygaena / Expedition!
          ok = false;
        } else if (ct === "OR") {
          const subs = String(c.STRING_VALUE || "").split(",").map(s => s.trim()).filter(Boolean);
          let anyOk = false;
          let pickedAllies = null;
          let pickedBoss = false;
          for (const subId of subs) {
            const r = evaluateCondition(subId, caster, targetContext, activeUnits, inheritedAllies);
            if (r.ok) {
              anyOk = true;
              if (r.hasExplicitAllies && r.allies && r.allies.length) pickedAllies = r.allies;
              if (r.toBoss) pickedBoss = true;
              break;
            }
          }
          if (!anyOk) ok = false;
          if (pickedAllies) resolvedAllies = pickedAllies;
          if (pickedBoss) resolvedToBoss = true;
        } else if (ct === "AND") {
          const subs = String(c.STRING_VALUE || "").split(",").map(s => s.trim()).filter(Boolean);
          for (const subId of subs) {
            const r = evaluateCondition(subId, caster, targetContext, activeUnits, inheritedAllies);
            if (!r.ok) { ok = false; break; }
            if (r.hasExplicitAllies && r.allies && r.allies.length) resolvedAllies = r.allies;
            if (r.toBoss) resolvedToBoss = true;
          }
        } else if (ct === "CONDITION_CHECK_BOSS") {
          ok = (c.OPERATOR === "EQUAL" || !c.OPERATOR);
        } else if (ct === "TARGETING_BOSS") {
          resolvedToBoss = true;
        } else if (ct === "TARGETING_HIGHEST_STAT" || ct === "TARGETING_LOWEST_STAT") {
          const team = c.TARGETING_TEAM || "ALLY";
          if (team === "ENEMY") {
            resolvedToBoss = true;
          } else {
            const statKey = c.STRING_KEY || "attack";
            const count = Number(c.COUNT || 1);
            const pool = (activeUnits || units).filter(a => a.alive);
            // CRITICAL: Query LIVE in-combat stats (fixes Ha Yuri 13M buff-steal & Buff sync!)
            pool.sort((a, b) => {
              const sa = statKey === "currHealth" ? (a.hp / Math.max(1, a.maxHp)) : (getUnitStats(a)[statKey] || getUnitStats(a).attack || 0);
              const sb = statKey === "currHealth" ? (b.hp / Math.max(1, b.maxHp)) : (getUnitStats(b)[statKey] || getUnitStats(b).attack || 0);
              return ct === "TARGETING_HIGHEST_STAT" ? ((sb - sa) || (a.slotIndex - b.slotIndex)) : ((sa - sb) || (a.slotIndex - b.slotIndex));
            });
            resolvedAllies = pool.slice(0, count);
          }
        } else if (ct === "TARGETING_WITHOUT_OWNER") {
          const team = c.TARGETING_TEAM || "ALLY";
          if (team === "ALLY") {
            resolvedAllies = (activeUnits || units).filter(a => a.alive && a !== caster);
          } else {
            resolvedToBoss = true;
          }
        } else if (ct === "TARGETING_UNIT" || ct === "TARGETING_NEAREST" || ct === "TARGETING_FARTHEST" || ct === "TARGETING_ORDER_BY_DISTANCE" || ct === "TARGETING_RANDOM_LIST") {
          const team = c.TARGETING_TEAM || "ENEMY";
          if (team === "ALLY") {
            const cnt = Number(c.COUNT || 10);
            resolvedAllies = (activeUnits || units).filter(a => a.alive).slice(0, cnt);
          } else {
            resolvedToBoss = true;
          }
        } else if (ct === "TARGETING_UNIT_FACTION") {
          const team = c.TARGETING_TEAM || "ALLY";
          if (team === "ALLY") {
            const fac = FACTION_ID_TO_NAME[Number(c.INT_VALUE || 0)] || c.STRING_KEY;
            resolvedAllies = (activeUnits || units).filter(a => a.alive && (!fac || a.char.faction === fac));
          } else {
            resolvedToBoss = true;
          }
        } else if (ct === "TARGETING_OWNER" || ct === "TARGETING_AFFECT_SENDER") {
          if (targetContext === "BOSS" && ct === "TARGETING_OWNER") resolvedToBoss = true;
          else resolvedAllies = [caster];
        } else if (ct === "TARGETING_DISTANCE") {
          if (c.TARGETING_TEAM === "ALLY" && caster) {
            // 3D melee radius around caster: only units matching rangeType stand within 3m (FAR allies stand ~15m away!)
            resolvedAllies = (activeUnits || units).filter(a => a.alive && (a === caster || a.char.rangeType === caster.char.rangeType));
          } else {
            resolvedToBoss = true;
          }
        } else if (ct === "TARGETING_SKILL" || ct === "TARGETING_POSITION_SKILL") {
          resolvedToBoss = true;
        } else if (ct === "TARGETING_TEAM_INDEX" || ct === "TARGETING_FIELD_UNIT") {
          if (c.TARGETING_TEAM === "ALLY") resolvedAllies = (activeUnits || units).filter(a => a.alive);
          else resolvedToBoss = true;
        } else if (ct === "CONDITION_AFFECT_OVERLAP_COUNT") {
          const aid = String(c.STRING_KEY || "");
          const cnt = getAffectOverlap(caster, aid);
          const rhs = Number(c.STRING_VALUE || 0);
          ok = cmpOp(cnt, c.OPERATOR, rhs);
        } else if (ct === "CONDITION_TEAM_COUNT" || ct === "CONDITION_TEAM_FACTION_COUNT") {
          const teamSide = c.STRING_KEY || "ALLY";
          let count = 0;
          if (teamSide === "ALLY") {
            const fac = c.STRING_OPTION;
            const pool = (!fac && inheritedAllies) ? inheritedAllies : (activeUnits || units);
            count = pool.filter(a => a.alive && (!fac || a.char.faction === fac)).length;
          } else {
            count = 1; // Boss alone
          }
          const rhs = Number(c.FLOAT_VALUE ?? c.STRING_VALUE ?? 0);
          ok = cmpOp(count, c.OPERATOR, rhs);
        } else if (ct === "CONDITION_AFFECT_TYPE_OVERLAP_COUNT") {
          // e.g. 1229: ATHANASIA == 0
          ok = true;
        } else if (ct === "CONDITION_TAG") {
          if (String(c.STRING_VALUE) === "INEVITABLE_DEATH") {
            // 10531: boss won't die, revive/hp-trigger is allowed if INT_VALUE/FLOAT_VALUE == 0
            ok = Number(c.FLOAT_VALUE || 0) === 0;
          } else if (String(c.STRING_KEY) === "CUSTOM" && caster?.customTags) {
            const has = (caster.customTags.get(String(c.STRING_VALUE))?.size || 0) > 0;
            ok = Number(c.FLOAT_VALUE ?? 1) > 0 ? has : !has;
          } else {
            ok = true;
          }
        } else if (ct === "CONDITION_CHECK_DISTANCE" || ct === "CONDITION_CHECK_TARGET_DISTANCE") {
          // e.g. Blarode 10334: ALLY WITHIN 3.0m (<=3 allies -> true when caster is in FRONT with < 3 other melee allies)
          if (caster && c.TARGETING_TEAM === "ALLY") {
            const sameRangeOthers = units.filter(a => a.alive && a !== caster && a.char.rangeType === caster.char.rangeType).length;
            ok = sameRangeOthers <= 2;
          } else {
            ok = true;
          }
        } else if (ct === "FAIL") {
          ok = false;
        }
      }
      return { ok, allies: resolvedAllies || [caster], hasExplicitAllies: resolvedAllies !== null, toBoss: resolvedToBoss };
    };

    // ==================== DAMAGE APPLICATION (WITH BARRIER RULE) ====================

    const applyDamageAcrossBars = (u, sourceKey, perHitRate, optsHit) => {
      let remFrac = 1.0;
      let guard = 0;
      let hitDmg = 0;
      let hitBarrierDmg = 0;
      let hitLanded = false;
      let hitCrit = false;
      let lastMults = null;
      const statsOverride = optsHit?.attackerStatsOverride || getUnitStats(u);

      while (remFrac > 1e-7 && guard < 120) {
        guard++;
        const curState = getBossState();
        const curStats = getEffBossStats(curState);
        const res = DamageCalculator.computeDamage({
          attackerStats: statsOverride,
          attackerFaction: u.char.faction,
          attackerSlotLevel: u.statInfo.slotLevel,
          targetStats: curStats,
          targetFaction: bossConfig.bossFaction,
          targetSlotLevel: curState.slotLevel,
          skillType: sourceKey === "ULTIMATE" ? "ULTIMATE" : (sourceKey === "NORMAL" ? "NORMAL" : "ACTIVE"),
          attackType: u.char.attackType,
          attackRate: perHitRate * remFrac,
          perfectAccuracy: !!optsHit?.perfectAccuracy,
          defIgnore: optsHit?.defIgnore || 0,
          resIgnore: optsHit?.resIgnore || 0,
          guaranteedCrit: !!optsHit?.guaranteedCrit,
          deterministic,
          rng
        });

        if (res.missed) {
          remFrac = 0;
          break;
        }
        hitLanded = true;
        if (res.critProb >= 0.5) hitCrit = true;
        lastMults = res.multipliers;

        // Règle officielle IG : Les dégâts sur la Barrière du Boss NE COMPTENT PAS dans le score !
        if (bossShieldHp > 0) {
          const absorbed = Math.min(bossShieldHp, res.damage);
          bossShieldHp -= absorbed;
          barrierDamageAbsorbed += absorbed;
          hitBarrierDmg += absorbed;
          u.barrierDamage += absorbed;
          if (absorbed >= res.damage) {
            remFrac = 0;
            continue;
          }
          // Reste traverse vers les barres réelles du Boss
          const remDamage = res.damage - absorbed;
          if (bossSectionIdx + 1 < sections.length) {
            const nextReq = sections[bossSectionIdx + 1].req;
            const need = Math.max(1, nextReq - totalBossDamage);
            if (remDamage >= need) {
              const fracUsed = (absorbed + need) / res.damage;
              hitDmg += need;
              totalBossDamage += need;
              remFrac *= (1.0 - fracUsed);
            } else {
              hitDmg += remDamage;
              totalBossDamage += remDamage;
              remFrac = 0;
            }
          } else {
            hitDmg += remDamage;
            totalBossDamage += remDamage;
            remFrac = 0;
          }
          continue;
        }

        if (bossSectionIdx + 1 < sections.length) {
          const nextReq = sections[bossSectionIdx + 1].req;
          const need = Math.max(1, nextReq - totalBossDamage);
          if (res.damage >= need) {
            const fracUsed = need / res.damage;
            hitDmg += need;
            totalBossDamage += need;
            remFrac *= (1.0 - fracUsed);
          } else {
            hitDmg += res.damage;
            totalBossDamage += res.damage;
            remFrac = 0;
          }
        } else {
          hitDmg += res.damage;
          totalBossDamage += res.damage;
          remFrac = 0;
        }
      }
      return { hitDmg, hitBarrierDmg, hitLanded, hitCrit, lastMults };
    };

    const dealUnitDamage = (u, sourceKey, attackRate, hits, hitOpts) => {
      if (tCurrent < bossInvincibleUntil) {
        if (hitOpts?.removesInvincibility || u.char.removesInvincibility) {
          bossInvincibleUntil = tCurrent;
          invincibilityDispelledCount++;
          u.dispelsDone++;
        } else {
          return 0;
        }
      }
      const uStats = hitOpts?.attackerStatsOverride || getUnitStats(u);
      let effRate = attackRate;
      let defIgnore = hitOpts?.defIgnore || 0;
      let guaranteedHit = !!hitOpts?.perfectAccuracy;

      if (sourceKey === "NORMAL" && u.ignSet.bonus4p?.normalDefIgnore) {
        defIgnore = Math.max(defIgnore, u.ignSet.bonus4p.normalDefIgnore);
        effRate += (u.ignSet.bonus4p.normalBonusAtkRate || 0);
        if (u.ignSet.bonus4p.normalBossStackBonus) {
          const nb = u.ignSet.bonus4p.normalBossStackBonus;
          effRate += Math.min(nb.maxStacks, Math.floor(tCurrent / nb.interval)) * nb.ratePerStack;
        }
      }
      if (u.ignSet.bonus4p?.onSelfEnergyDrainStack && u.magoStacks >= u.ignSet.bonus4p.onSelfEnergyDrainStack.maxStacks) {
        defIgnore = Math.max(defIgnore, u.ignSet.bonus4p.onSelfEnergyDrainStack.defIgnoreAtMax);
      }
      if (u.ignSet.bonus4p?.periodicCritStack && u.magoStacks >= u.ignSet.bonus4p.periodicCritStack.maxStacks) {
        defIgnore = Math.max(defIgnore, u.ignSet.bonus4p.periodicCritStack.defIgnoreAtMax);
      }
      if (!u.raihannaDone && u.ignSet.bonus4p?.firstHitBurst) {
        u.raihannaDone = true;
        effRate += u.ignSet.bonus4p.firstHitBurst.attackRatingBonus;
        if (u.ignSet.bonus4p.firstHitBurst.guaranteedHit) guaranteedHit = true;
        if (u.ignSet.bonus4p.firstHitBurst.postAtkBuff) {
          const pb = u.ignSet.bonus4p.firstHitBurst.postAtkBuff;
          addUnitBuff(u, "raihanna_30", tCurrent + pb.duration, { attackRating: pb.attackRating }, 1);
        }
      }

      const nHits = Math.max(1, hits || 1);
      const perHitRate = effRate / nHits;
      let totalDmg = 0;

      for (let h = 0; h < nHits; h++) {
        const hRes = applyDamageAcrossBars(u, sourceKey, perHitRate, Object.assign({}, hitOpts, { defIgnore, perfectAccuracy: guaranteedHit }));
        u.hitsTotal++;
        if (hRes.hitLanded) {
          u.hitsLanded++;
          if (hRes.hitCrit) u.critsLanded++;
          totalDmg += hRes.hitDmg;
          if (hRes.lastMults) {
            const ms = u.multSums;
            ms.mDef += hRes.lastMults.mDef;
            ms.mType += hRes.lastMults.mType;
            ms.mCrit += hRes.lastMults.mCrit;
            ms.mFaction += hRes.lastMults.mFaction;
            ms.mFinal += hRes.lastMults.mFinal1 * hRes.lastMults.mFinal2;
            ms.mOverwhelming += hRes.lastMults.mOverwhelming;
            ms.hitProb += hRes.lastMults.hitProb;
            ms.n++;
          }
        }
      }

      if (totalDmg > 0) {
        u.totalDamage += totalDmg;
        u.damageBySource[sourceKey] = (u.damageBySource[sourceKey] || 0) + totalDmg;
        bossEnergy = Math.min(1000, bossEnergy + CFG.BOSS_ENERGY_DAMAGE);
        if (uStats.lifeLeechRating > 0) {
          u.hp = Math.min(u.maxHp, u.hp + Math.round(totalDmg * uStats.lifeLeechRating * 0.01));
        }
      }
      return totalDmg;
    };

    const drainBossEnergy = (caster, amount) => {
      if (!amount || amount <= 0 || bossArmorState.immuneEnergyDrain) return;
      bossEnergy = Math.max(0, bossEnergy - amount);
      if (caster && caster.ignSet.bonus4p?.onSelfEnergyDrainStack) {
        const ms = caster.ignSet.bonus4p.onSelfEnergyDrainStack;
        if (caster.magoStacks < ms.maxStacks) {
          caster.magoStacks++;
          addUnitBuff(caster, "mago_crit", 999, { critBonusRating: caster.magoStacks * ms.critBonusPerStack });
        }
      }
    };

    // ==================== AFFECT & SEQUENCE INTERPRETER ====================

    const executeAffectIds = (affectIdStr, caster, targetContext, sourceKey, statsOverride, depth, targetAlliesOverride = null, forceLifetimeUntil = null) => {
      if (!affectIdStr || depth > 8) return;
      const ids = String(affectIdStr).split(",").map(s => s.trim()).filter(Boolean);
      for (const aid of ids) {
        executeAffect(aid, caster, targetContext, sourceKey, statsOverride, depth + 1, targetAlliesOverride, forceLifetimeUntil);
      }
    };

    const executeAffect = (aid, caster, targetContext, sourceKey, statsOverride, depth, targetAlliesOverride = null, forceLifetimeUntil = null) => {
      if (depth > 8) return;
      const g = caster.graph;
      const aff = resolveAffect(g, aid) || (DB.SKILL_GRAPHS["0"]?.Affects?.[aid] && getAtLevel(DB.SKILL_GRAPHS["0"].Affects[aid], 1));
      if (!aff) return;

      const at = aff.AFFECT_TYPE || "";
      const endType = aff.END_TYPE || "";
      const dur = endType === "INFINITY" || endType === "ETERNITY" ? 999 : Math.max(0.1, Number(aff.END_VALUE || 10));
      const overlapMax = Number(aff.OVERLAP_LIMIT_CNT || 1);

      // Cond check (CREATE_SELECT_AFFECT evaluates each branch in its own condition list!)
      let condRes = { ok: true, allies: targetAlliesOverride || [caster], hasExplicitAllies: !!targetAlliesOverride, toBoss: targetContext === "BOSS" && !targetAlliesOverride };
      if (aff.CONDITION_IDS && aff.CONDITION_IDS !== "0" && at !== "CREATE_SELECT_AFFECT") {
        const evalRes = evaluateCondition(aff.CONDITION_IDS, caster, targetContext, units, targetAlliesOverride);
        if (!evalRes.ok) return;
        condRes = {
          ok: true,
          allies: evalRes.hasExplicitAllies ? evalRes.allies : (targetAlliesOverride || evalRes.allies),
          hasExplicitAllies: evalRes.hasExplicitAllies || !!targetAlliesOverride,
          toBoss: evalRes.toBoss || (targetContext === "BOSS" && !evalRes.hasExplicitAllies && !targetAlliesOverride)
        };
      }

      if (at === "SET_DYNAMIC_ENTRY") {
        applySetDynamicEntry(g, aff);
        return;
      }
      if (at === "CREATE_AFFECT" || at === "CREATE_AFFECT_CHANGE_CONDITION") {
        if (at === "CREATE_AFFECT" && (overlapMax > 1 || (endType === "TIME" && dur >= 0.2))) {
          caster.affectStacks[aid] = Math.min(overlapMax, getAffectOverlap(caster, aid) + 1);
          caster.affectUntil[aid] = (endType === "INFINITY" || endType === "ETERNITY") ? 999999 : (tCurrent + dur);
        }
        if (at === "CREATE_AFFECT_CHANGE_CONDITION") {
          const ivKey = `${caster.slotIndex}_chg_${aid}`;
          if (!caster.intervals.some(x => x.key === ivKey)) {
            const pollIv = Math.max(0.5, Number(aff.FLOAT_VALUE || 1.0));
            caster.intervals.push({
              key: ivKey,
              interval: pollIv,
              nextAt: tCurrent + pollIv,
              until: 999,
              createIds: aid,
              targetContext,
              sourceKey,
              selfAid: true
            });
          }
        }
        const countVal = Math.max(1, Number(aff.COUNT_VALUE || 1));
        const optTgt = aff.STRING_OPTION === "OWNER" ? "OWNER" : (aff.STRING_OPTION === "TARGET" ? "BOSS" : targetContext);
        if (condRes.hasExplicitAllies && !condRes.toBoss && aff.STRING_OPTION !== "TARGET") {
          for (let r = 0; r < countVal; r++) {
            for (const ally of condRes.allies) {
              executeAffectIds(aff.CREATE_IDS, caster, "ALLY", sourceKey, statsOverride, depth + 1, [ally], forceLifetimeUntil);
            }
          }
        } else {
          const nextAllies = optTgt === "BOSS" ? null : (aff.STRING_OPTION === "OWNER" && !targetAlliesOverride ? [caster] : targetAlliesOverride);
          for (let r = 0; r < countVal; r++) {
            executeAffectIds(aff.CREATE_IDS, caster, condRes.toBoss ? "BOSS" : optTgt, sourceKey, statsOverride, depth + 1, nextAllies, forceLifetimeUntil);
          }
        }
        return;
      }
      if (at === "CREATE_SELECT_AFFECT") {
        // Ex: "(1197,10102),(10102)" -> "(51112,51113)" ou "51112,51113"
        const rawCreate = String(aff.CREATE_IDS || "");
        const rawCond = String(aff.CONDITION_IDS || "");
        const condGroups = rawCond.includes("(")
          ? [...rawCond.matchAll(/\(([^)]+)\)|([^,()]+)/g)].map(m => m[1] || m[2])
          : rawCond.split(",").map(s => s.trim());
        const createGroups = rawCreate.includes("(")
          ? [...rawCreate.matchAll(/\(([^)]+)\)|([^,()]+)/g)].map(m => m[1] || m[2])
          : rawCreate.split(",").map(s => s.trim());
        for (let i = 0; i < Math.min(condGroups.length, createGroups.length); i++) {
          const r = evaluateCondition(condGroups[i], caster, targetContext, units, targetAlliesOverride);
          if (r.ok) {
            const nextAllies = r.hasExplicitAllies ? r.allies : targetAlliesOverride;
            executeAffectIds(createGroups[i], caster, r.toBoss ? "BOSS" : targetContext, sourceKey, statsOverride, depth + 1, nextAllies, forceLifetimeUntil);
            break;
          }
        }
        return;
      }
      if (at === "CREATE_AFFECT_OVERLAP_COUNT") {
        const cnt = getAffectOverlap(caster, String(aff.INT_VALUE || ""));
        const times = Math.min(Math.max(1, cnt), Number(aff.COUNT_VALUE || 10));
        for (let i = 0; i < times; i++) {
          executeAffectIds(aff.CREATE_IDS, caster, targetContext, sourceKey, statsOverride, depth + 1, targetAlliesOverride, forceLifetimeUntil);
        }
        return;
      }
      if (at === "CREATE_AFFECT_INTERVAL" || at === "CREATE_AFFECT_INTERVAL_CONDITION") {
        const interval = Math.max(0.25, Number(aff.FLOAT_VALUE || 1.0));
        const key = `${caster.slotIndex}_int_${aid}`;
        if (!caster.intervals.some(x => x.key === key)) {
          caster.intervals.push({
            key,
            interval,
            nextAt: tCurrent + interval,
            until: tCurrent + dur,
            createIds: aff.CREATE_IDS,
            condIds: aff.CONDITION_IDS,
            targetContext,
            sourceKey
          });
        }
        return;
      }
      if (at === "USE_SKILL") {
        executeSkillById(aff.CREATE_IDS, caster, sourceKey, statsOverride, forceLifetimeUntil);
        return;
      }
      if (at === "USE_SKILL_LINKED_OBJECT") {
        executeSkillById(aff.CREATE_IDS, caster, sourceKey, statsOverride, forceLifetimeUntil);
        return;
      }
      if (at === "SEND_EVENT") {
        fireListeners(caster, String(aff.STRING_KEY || "AFFECT_EVENT"));
        return;
      }
      if (at === "REMOVE_AFFECT") {
        const remIds = String(aff.CREATE_IDS || "").split(",").map(s => s.trim()).filter(Boolean);
        for (const rId of remIds) {
          caster.affectStacks[rId] = 0;
          delete caster.affectUntil[rId];
          bossAffectStacks[rId] = 0;
          delete bossAffectUntil[rId];
          for (const tagSet of caster.customTags.values()) tagSet.delete(rId);
          for (let bi = caster.buffs.length - 1; bi >= 0; bi--) {
            if (caster.buffs[bi].key && caster.buffs[bi].key.startsWith(`aff_${caster.slotIndex}_${rId}`)) {
              caster.buffs.splice(bi, 1);
              caster.statsDirty = true;
            }
          }
          for (let di = bossDebuffs.length - 1; di >= 0; di--) {
            if (bossDebuffs[di].key && (bossDebuffs[di].key === `aff_${caster.slotIndex}_${rId}` || (rId === "232414" && bossDebuffs[di].key === `swap_p_${caster.slotIndex}`) || (rId === "232415" && bossDebuffs[di].key === `swap_m_${caster.slotIndex}`))) {
              bossDebuffs.splice(di, 1);
              bossStatsDirty = true;
            }
          }
        }
        return;
      }
      if (at === "SHIELD_ATTACK_ADD_DAMAGE") {
        if (bossShieldHp > 0) {
          if (String(aff.STRING_VALUE) === "DESTROY") bossShieldHp = 0;
          else bossShieldHp = Math.max(0, bossShieldHp * 0.25);
        }
        return;
      }
      if (at === "REMOVE_BUFF_AFFECT" || at === "REMOVE_BUFF_STATE") {
        const sk = String(aff.STRING_KEY || "");
        if (targetContext === "BOSS" || (!sk.includes("DEBUFF") && aff.BUFF_TYPE !== "DEBUFF")) {
          if (tCurrent < bossInvincibleUntil) {
            bossInvincibleUntil = tCurrent;
            invincibilityDispelledCount++;
            caster.dispelsDone++;
          }
        }
        if (sk.includes("DEBUFF")) {
          caster.stunnedUntil = Math.min(caster.stunnedUntil, tCurrent);
        }
        return;
      }
      if (at === "ADD_STATE") {
        const stId = String(aff.CREATE_IDS || "");
        if (stId === "3") caster.invincibleUntil = Math.max(caster.invincibleUntil, tCurrent + Math.min(dur, 10));
        else if (stId === "9") caster.ccImmuneUntil = Math.max(caster.ccImmuneUntil, tCurrent + dur);
        return;
      }
      if (at === "ADD_TAGS") {
        const sv = String(aff.STRING_VALUE || "");
        if (sv.includes("HIDING") || sv.includes("UNVISIBLE")) {
          caster.concealedUntil = Math.max(caster.concealedUntil, tCurrent + Math.min(dur, 15));
        } else if (String(aff.STRING_KEY) === "CUSTOM" && aff.BUFF_TYPE !== "DEBUFF" && sv) {
          if (!caster.customTags.has(sv)) caster.customTags.set(sv, new Set());
          caster.customTags.get(sv).add(aid);
        }
        return;
      }
      if (at === "DAMAGE_EXCHANGE") {
        // Converts incoming hit to barrier/mitigation on caster
        caster.shieldHp += Math.round(caster.maxHp * 0.20);
        return;
      }
      if (at === "UNIT_STAT" || at === "UNIT_STAT_OVERLAP" || at === "UNIT_STAT_TEAM" || at === "UNIT_STAT_AFFECT_COUNT") {
        const { key, val } = parseStatKeyVal(aff.STRING_KEY, aff.STRING_VALUE);
        if (!key || val === 0) return;
        const bt = aff.BUFF_TYPE || "";
        const bKey = `aff_${caster.slotIndex}_${aid}`;
        const expAt = (endType === "INFINITY" || endType === "ETERNITY") ? 999999 : (tCurrent + dur);
        if (bt === "DEBUFF" || (bt !== "BUFF" && (targetContext === "BOSS" || condRes.toBoss))) {
          addBossDebuff(bKey, tCurrent + dur, { [key]: val }, overlapMax);
          bossAffectStacks[aid] = Math.min(overlapMax, getAffectOverlap(null, aid) + 1);
          bossAffectUntil[aid] = expAt;
        } else {
          const targets = at === "UNIT_STAT_TEAM" ? units.filter(a => a.alive) : (condRes.allies || [caster]);
          for (const tgt of targets) {
            addUnitBuff(tgt, `${bKey}_${tgt.slotIndex}`, tCurrent + dur, { [key]: val }, overlapMax);
          }
          caster.affectStacks[aid] = Math.min(overlapMax, getAffectOverlap(caster, aid) + 1);
          caster.affectUntil[aid] = expAt;
        }
        return;
      }
      if (at === "UNIT_STAT_BUFF_SWAP") {
        // Ex: Blarode 232414/232415 lowers target phys/mag res to 0
        if (aff.BUFF_TYPE === "DEBUFF" || targetContext === "BOSS") {
          const optStat = String(aff.STRING_OPTION || "");
          if (optStat === "physicalResistRating") addBossDebuff(`swap_p_${caster.slotIndex}`, tCurrent + dur, { swapZeroPhysRes: 1 }, 1);
          else if (optStat === "magicResistRating") addBossDebuff(`swap_m_${caster.slotIndex}`, tCurrent + dur, { swapZeroMagicRes: 1 }, 1);
        }
        return;
      }
      if (at === "UNIT_STAT_CONNECTED") {
        // Albelda Spirit Link: shares caster ATK/stats with resolved ally
        const { key, val } = parseStatKeyVal(aff.STRING_KEY, aff.STRING_VALUE);
        const factor = Math.abs(val) > 0 ? Math.abs(val) : 1.0;
        const targets = condRes.allies || units.filter(a => a.alive && a !== caster);
        for (const tgt of targets) {
          if (tgt === caster) continue;
          const addAtk = Math.round(caster.statInfo.baseCombatAttack * factor);
          addUnitBuff(tgt, `conn_${caster.slotIndex}_${aid}`, tCurrent + Math.min(dur, 12), { attack: addAtk }, 1);
          void key;
        }
        return;
      }
      if (at === "UNIT_STAT_ADD") {
        const sk = String(aff.STRING_KEY || "");
        const { val } = parseNumericValue(aff.STRING_VALUE);
        if (sk === "currEnergy") {
          if (val < 0 && (targetContext === "BOSS" || condRes.toBoss)) {
            drainBossEnergy(caster, Math.abs(val));
          } else if (val > 0) {
            const targets = condRes.allies || [caster];
            for (const tgt of targets) {
              tgt.energy = Math.min(CFG.MAX_ENERGY, tgt.energy + val);
            }
          }
        } else if (sk === "currHealth" && val > 0) {
          const targets = condRes.allies || [caster];
          for (const tgt of targets) {
            tgt.hp = Math.min(tgt.maxHp, tgt.hp + Math.round(val));
          }
        }
        return;
      }
      if (at.startsWith("DOT")) {
        const { val } = parseNumericValue(aff.STRING_VALUE);
        const sk = String(aff.STRING_KEY || "attack");
        if (val < 0) {
          // Heal (-400% attack, -100% health, etc.)
          const healBase = sk === "health" ? caster.maxHp : getUnitStats(caster).attack;
          const healAmt = Math.round(healBase * Math.abs(val));
          const targets = condRes.allies || [caster];
          for (const tgt of targets) {
            if (!tgt.alive) continue;
            tgt.hp = Math.min(tgt.maxHp, tgt.hp + healAmt);
            caster.healingDone += healAmt;
          }
          return;
        }
        // Offensive DOT or instant bonus hit against Boss
        let atkCoef = val;
        if (sk === "health" && aff.STRING_OPTION === "TARGET") {
          // % target HP on Boss is capped (e.g. max ~1000% caster ATK)
          atkCoef = Math.min(10.0, val * 15.0);
        } else if (sk === "defense") {
          atkCoef = val * (getUnitStats(caster).defense / Math.max(1, getUnitStats(caster).attack));
        }
        if (dur <= 0.35) {
          dealUnitDamage(caster, sourceKey === "NORMAL" ? "NORMAL" : (sourceKey === "SUMMON" ? "SUMMON" : "DOT"), atkCoef, 1, {
            attackerStatsOverride: statsOverride,
            perfectAccuracy: true
          });
        } else {
          // Multi-second DoT: tick every 1.0s
          const dotKey = `${caster.slotIndex}_dot_${aid}`;
          const existing = caster.dots.find(x => x.key === dotKey);
          if (existing && overlapMax > 1) {
            existing.stacks = Math.min(overlapMax, existing.stacks + 1);
            existing.until = Math.max(existing.until, tCurrent + dur);
          } else if (existing) {
            existing.until = Math.max(existing.until, tCurrent + dur);
          } else {
            caster.dots.push({
              key: dotKey,
              ratePerTick: atkCoef,
              interval: 1.0,
              nextAt: tCurrent + 1.0,
              until: tCurrent + dur,
              stacks: 1,
              statsOverride
            });
          }
        }
        return;
      }
      if (at === "SKILL_DATA_CONSTANT") {
        // Reduce cooldowns (e.g. 656932 active1,active2 by -2.0s)
        const sk = String(aff.STRING_KEY || "");
        if (sk === "UPDATE_COOL_TIME") {
          if (String(aff.STRING_VALUE) === "COOL_TIME") {
            caster.cdActive1 = tCurrent;
            caster.cdActive2 = tCurrent;
          } else {
            const delta = Math.abs(parseFloat(aff.STRING_VALUE_SECOND || aff.STRING_VALUE || 0));
            if (delta > 0) {
              const tgtSkills = String(aff.STRING_OPTION_SECOND || "active1,active2");
              if (tgtSkills.includes("active1")) caster.cdActive1 = Math.max(tCurrent, caster.cdActive1 - delta);
              if (tgtSkills.includes("active2")) caster.cdActive2 = Math.max(tCurrent, caster.cdActive2 - delta);
            }
          }
        }
        return;
      }
      if (at === "OBSERVATION_HP" || at === "OBSERVATION_HP_COMPLEX") {
        // Fatal survival trigger or HP threshold reaction (only for owner/ally)
        const threshPct = Math.abs(parseNumericValue(aff.STRING_VALUE).val);
        const triggersInvulnOrHeal = String(aff.CREATE_IDS || "").split(",").map(s => resolveAffect(g, s.trim())).filter(Boolean);
        const savesLife = triggersInvulnOrHeal.some(x => x.AFFECT_TYPE === "ADD_STATE" && String(x.CREATE_IDS) === "3") ||
          triggersInvulnOrHeal.some(x => x.AFFECT_TYPE === "DOT" && String(x.STRING_VALUE || "").startsWith("-"));
        if (savesLife) {
          caster.obsHpTriggers.push({ id: aid, threshPct, used: false, createIds: aff.CREATE_IDS });
        }
        return;
      }
      if (at === "LISTENER_ACTIVATE_TYPE" || at === "LISTENER_ACTIVATE_TYPE_COUNT") {
        const evt = String(aff.STRING_KEY || "");
        if (evt && aff.CREATE_IDS) {
          const oneShot = endType === "LISTENER_ACTIVATE";
          if (!oneShot && caster.listeners.some(l => l.id === aid)) return;
          caster.listeners.push({
            id: aid,
            event: evt,
            createIds: aff.CREATE_IDS,
            statsOverride,
            endOnActivate: oneShot,
            until: (endType === "INFINITY" || endType === "ETERNITY" || oneShot) ? 9999 : (tCurrent + dur)
          });
        }
        return;
      }
      if (at === "DUMMY") {
        caster.affectStacks[aid] = Math.min(overlapMax, getAffectOverlap(caster, aid) + 1);
        caster.affectUntil[aid] = (endType === "INFINITY" || endType === "ETERNITY") ? 999999 : (tCurrent + dur);
      }
    };

    const spawnSummonUnit = (resId, optStr, startAffectStr, caster, sourceKey) => {
      const sumInfo = DB.SUMMONS[String(resId)];
      const kv = parseOptionKv(optStr);
      const inherit = kv.inheritance_value ? Number(kv.inheritance_value) : 1.0;

      // Determine lifetime from START_AFFECT UNIT_STAT_CONSTANT currHealth=0 (AFFECT_END_TIME)
      let lifetime = 10.0;
      const startAffIds = String(startAffectStr || "").split(",").map(s => s.trim()).filter(Boolean);
      const nonLifetimeStartAffs = [];
      for (const sa of startAffIds) {
        const aObj = resolveAffect(caster.graph, sa);
        if (!aObj) continue;
        if (aObj.AFFECT_TYPE === "UNIT_STAT_CONSTANT" && aObj.STRING_KEY === "currHealth" && Number(aObj.STRING_VALUE) === 0 && Number(aObj.END_VALUE) > 0) {
          lifetime = Number(aObj.END_VALUE);
        } else {
          nonLifetimeStartAffs.push(sa);
        }
      }

      // Snapshot live caster stats scaled by inheritance_value (#inheritance_value:1.2 on Blue Marlin!)
      const liveStats = Object.assign({}, getUnitStats(caster));
      if (inherit !== 1.0) {
        liveStats.attack = Math.round(liveStats.attack * inherit);
        liveStats.defense = Math.round(liveStats.defense * inherit);
      }

      const isTargetableUnit = Boolean(
        sumInfo && sumInfo.type === "SUMMONED_UNIT" && !String(sumInfo.startTags || "").includes("DONT_TARGETING")
      );
      if (isTargetableUnit) {
        // Avoid unbounded overlap for permanent targetable minions (Traumerei 1..2 active minions)
        caster.activeSummons = caster.activeSummons.filter(s => s.until > tCurrent && String(s.resId) !== String(resId));
      }

      const untilTs = tCurrent + lifetime;
      const hasDieListener = nonLifetimeStartAffs.some(sa => resolveAffect(caster.graph, sa)?.AFFECT_TYPE === "EVENT_LISTENER");
      if (hasDieListener || (resId && String(resId) !== "0")) {
        caster.activeSummons.push({
          resId: String(resId),
          until: untilTs,
          isTargetable: isTargetableUnit,
          statsSnapshot: liveStats,
          sourceKey,
          fireExpireEvent: hasDieListener
        });
      }

      const sKeyForSummon = sourceKey === "ULTIMATE" ? "ULTIMATE" : "SUMMON";
      if (nonLifetimeStartAffs.length > 0) {
        executeAffectIds(nonLifetimeStartAffs.join(","), caster, "BOSS", sKeyForSummon, liveStats, 0, null, untilTs);
      }

      // Include SUMMONED_UNIT / SUMMONED_OBJECT skills from character_info_battle!
      if (sumInfo?.skills?.slot1?.length) {
        for (const sk of sumInfo.skills.slot1) executeSkillById(String(sk), caster, "SUMMON", liveStats, untilTs);
      } else if (sumInfo?.skills?.normal?.length && !nonLifetimeStartAffs.length) {
        for (const sk of sumInfo.skills.normal) executeSkillById(String(sk), caster, "SUMMON", liveStats, untilTs);
      }
    };

    const executeSequence = (seqId, caster, sourceKey, statsOverride, forceLifetimeUntil) => {
      const g = caster.graph;
      const seq = g.Sequences?.[String(seqId)];
      if (!seq) return;
      const st = seq.SEQUENCE_TYPE || "";

      if (seq.CONDITION_IDS && seq.CONDITION_IDS !== "0") {
        const cRes = evaluateCondition(seq.CONDITION_IDS, caster, "BOSS", units);
        if (!cRes.ok) return;
      }

      if (st === "CREATE_AFFECT") {
        executeAffectIds(seq.CREATE_IDS, caster, "BOSS", sourceKey, statsOverride, 0);
        return;
      }
      if (st === "PARALLEL" || st === "SEQUENCE" || st === "FIT_TO_ONE_SIDE_PARALLEL") {
        for (const subId of String(seq.CREATE_IDS || "").split(",").map(s => s.trim()).filter(Boolean)) {
          // Si c'est un dash boucle type Blue Marlin (51312 = MOVE + 51314 dur=0.3333), l'enregistrer périodiquement!
          const subSeq = g.Sequences?.[subId];
          if (subSeq && subSeq.SEQUENCE_TYPE === "ATTACK_NORMAL" && Number(subSeq.DURATION_TIME) <= 0.6 && forceLifetimeUntil && forceLifetimeUntil > tCurrent + 1.0) {
            // Execute loop of dash attack over summon lifetime (~1.1s per dash-and-attack pass, matching MOVE+LOOP)
            const stepDur = Math.max(0.75, Number(subSeq.DURATION_TIME || 0.35) * 2.2);
            caster.activeZones.push({
              until: forceLifetimeUntil,
              interval: stepDur,
              nextAt: tCurrent + stepDur,
              seqId: subId,
              hitInfoIdx: 0,
              sourceKey: "SUMMON",
              statsOverride
            });
          }
          executeSequence(subId, caster, sourceKey, statsOverride, forceLifetimeUntil);
        }
        return;
      }
      if (st === "SELECTOR" || st === "RANDOM_SELECTOR") {
        const subs = String(seq.CREATE_IDS || "").split(",").map(s => s.trim()).filter(Boolean);
        if (subs[0]) executeSequence(subs[0], caster, sourceKey, statsOverride, forceLifetimeUntil);
        return;
      }

      // ATTACK_NORMAL / ATTACK_MULTI
      const hits = seq.HIT_INFOS || [];
      const objs = seq.CREATE_OBJECT_INFOS || [];

      // 1. Spawn any UNIT / UNIT_TARGET children inside CREATE_OBJECT_INFOS
      for (const co of objs) {
        if ((co.t === "UNIT" && co.res) || (co.t === "UNIT_TARGET" && co.sa)) {
          spawnSummonUnit(co.res || "0", co.opt, co.sa, caster, sourceKey);
        }
      }

      // 2. Analyze hitboxes & missiles for periodic zones vs discrete multi-hits
      const periodicGroups = new Map();
      const discreteObjs = [];

      for (let oi = 0; oi < objs.length; oi++) {
        const co = objs[oi];
        if (co.t === "UNIT" || co.t === "UNIT_TARGET" || Number(co.sd) >= 900) continue;
        const hi = Number(co.hi || 0);
        const optKv = parseOptionKv(co.opt);
        const tickCd = Number(optKv.HIT_GROUP_COOLTIME || optKv.HIT_COOLTIME || 0);
        if (tickCd > 0) {
          const grpKey = co.hg ? `hg_${co.hg}` : `hi_${hi}`;
          const startT = Number(co.s || 0);
          const endT = Math.max(Number(co.e || seq.DURATION_TIME || 1), startT + tickCd);
          const prev = periodicGroups.get(grpKey);
          if (!prev) {
            periodicGroups.set(grpKey, { startT, endT, tickCd, hi });
          } else {
            prev.startT = Math.min(prev.startT, startT);
            prev.endT = Math.max(prev.endT, endT);
          }
        } else {
          discreteObjs.push({ co, hi, optKv });
        }
      }

      discreteObjs.sort((a, b) => Number(a.co.s || 0) - Number(b.co.s || 0));
      const discreteHits = [];
      const groupWindowEnd = new Map();
      for (const { co, hi, optKv } of discreteObjs) {
        const sT = Number(co.s || 0);
        const eT = Math.max(sT + 0.05, Number(co.e || sT + 0.1));
        if (optKv.ONLY_CHECK_TARGET) {
          const seenKey = `oct_${co.hg || 0}_${hi}_${Math.round(sT * 20)}`;
          if (!groupWindowEnd.has(seenKey)) {
            groupWindowEnd.set(seenKey, 1);
            discreteHits.push(hi);
          }
          continue;
        }
        const grpKey = `${co.hg || 0}_${hi}`;
        const prevEnd = groupWindowEnd.get(grpKey);
        // Same HitGroup (no HIT_GROUP_COOLTIME) hits boss once per disjoint temporal wave (fixes Endorsi 10x laser sweep & 4x fan missiles + Marlin 3x circle)
        if (prevEnd === undefined || sT >= prevEnd - 0.02) {
          discreteHits.push(hi);
          groupWindowEnd.set(grpKey, eT);
        }
      }

      // Execute periodic hit zones (e.g. 51111 Slowest Spear every 0.5s for 15s, 653303 White sword every 1.0s for 15s!)
      for (const pg of periodicGroups.values()) {
        const hiObj = hits[pg.hi];
        if (!hiObj) continue;
        const zoneEnd = forceLifetimeUntil ? Math.min(forceLifetimeUntil, tCurrent + pg.endT) : (tCurrent + pg.endT);
        // Premier tick immédiat au START_TIME
        applyHitInfo(hiObj, caster, sourceKey, statsOverride);
        caster.activeZones.push({
          until: zoneEnd,
          interval: pg.tickCd,
          nextAt: tCurrent + pg.tickCd,
          seqId,
          hitInfoIdx: pg.hi,
          sourceKey,
          statsOverride
        });
      }

      // Execute discrete hits (only for HIT_INFOS not already covered by periodicGroups)
      const coveredHi = new Set([...periodicGroups.values()].map(x => x.hi));
      if (discreteHits.length > 0) {
        for (const hiIdx of discreteHits) {
          if (coveredHi.has(hiIdx)) continue;
          const hiObj = hits[hiIdx];
          if (hiObj) applyHitInfo(hiObj, caster, sourceKey, statsOverride);
        }
      } else if (hits.length > 0 && objs.every(o => o.t === "UNIT" || o.t === "UNIT_TARGET")) {
        // Sequence with direct HIT_INFOS without explicit hitbox objects
        for (let i = 0; i < hits.length; i++) {
          if (!coveredHi.has(i)) applyHitInfo(hits[i], caster, sourceKey, statsOverride);
        }
      }
    };

    const applyHitInfo = (hiObj, caster, sourceKey, statsOverride) => {
      if (!hiObj) return;
      if (hiObj.CONDITION_IDS && hiObj.CONDITION_IDS !== "0") {
        const cRes = evaluateCondition(hiObj.CONDITION_IDS, caster, "BOSS", units);
        if (!cRes.ok) return;
      }

      // BEFORE_AFFECT_IDS
      if (hiObj.BEFORE_AFFECT_IDS) {
        const bids = String(hiObj.BEFORE_AFFECT_IDS).split(",").map(s => s.trim()).filter(Boolean);
        const btgts = String(hiObj.BEFORE_AFFECT_TARGETS || "").split(",").map(s => s.trim());
        for (let i = 0; i < bids.length; i++) {
          const tgtCtx = btgts[i] === "SENDER" ? "ALLY" : (hiObj.TARGETING_TEAM === "OWNER" ? "ALLY" : "BOSS");
          executeAffect(bids[i], caster, tgtCtx, sourceKey, statsOverride, 0);
        }
      }

      const rate = Number(hiObj.ATTACK_RATE || 0);
      if (rate > 0 && hiObj.TARGETING_TEAM !== "ALLY" && hiObj.TARGETING_TEAM !== "OWNER") {
        dealUnitDamage(caster, sourceKey, rate, 1, { attackerStatsOverride: statsOverride, perfectAccuracy: sourceKey === "ULTIMATE" });
      }

      // AFTER_AFFECT_IDS (NB: OWNER = la cible touchée, SENDER = le lanceur)
      if (hiObj.AFTER_AFFECT_IDS) {
        const aids = String(hiObj.AFTER_AFFECT_IDS).split(",").map(s => s.trim()).filter(Boolean);
        const atgts = String(hiObj.AFTER_AFFECT_TARGETS || "").split(",").map(s => s.trim());
        for (let i = 0; i < aids.length; i++) {
          const tgtRole = atgts[i] || "OWNER";
          const tgtCtx = tgtRole === "SENDER" ? "ALLY" : (hiObj.TARGETING_TEAM === "ENEMY" ? "BOSS" : "ALLY");
          executeAffect(aids[i], caster, tgtCtx, sourceKey, statsOverride, 0);
        }
      }
    };

    const executeSkillById = (skillId, caster, sourceKeyOverride, statsOverride, forceLifetimeUntil) => {
      if (!skillId) return;
      const g = caster.graph;
      const sk = g.Skills?.[String(skillId)];
      if (!sk || String(sk.ENABLE) === "0") return;
      const st = sk.SKILL_TYPE || "";
      const sKey = st === "NONE_ULTIMATE"
        ? "ULTIMATE"
        : (sourceKeyOverride || (st === "ULTIMATE" ? "ULTIMATE" : (st === "NORMAL" ? "NORMAL" : "ACTIVE1")));
      const seqIds = String(sk.SEQUENCE_IDS || "").split(",").map(s => s.trim()).filter(Boolean);
      for (const qid of seqIds) {
        executeSequence(qid, caster, sKey, statsOverride, forceLifetimeUntil);
      }
    };

    const fireListeners = (caster, eventName) => {
      if (caster._firingListener) return;
      caster._firingListener = true;
      try {
        const toRun = [];
        for (let i = caster.listeners.length - 1; i >= 0; i--) {
          const lst = caster.listeners[i];
          if (lst.until !== undefined && tCurrent >= lst.until) {
            caster.listeners.splice(i, 1);
            continue;
          }
          if (lst.event.includes(eventName)) {
            toRun.push(lst);
            if (lst.endOnActivate) caster.listeners.splice(i, 1);
          }
        }
        for (const lst of toRun) {
          executeAffectIds(lst.createIds, caster, "ALLY", "PASSIVE", lst.statsOverride, 0);
        }
      } finally {
        caster._firingListener = false;
      }
    };

    // ==================== INITIALISATION COMBAT t = 0 ====================

    // 1. Exécuter les START skills débloqués (EE 0/10/20/30 + Rév. 4..8) -> SET_DYNAMIC_ENTRY & passifs init
    for (const u of units) {
      const eeMap = u.char.ciSkills?.eeSkills || {};
      for (const [reqLv, skId] of Object.entries(eeMap)) {
        if (u.eeLv >= Number(reqLv)) executeSkillById(skId, u, "PASSIVE");
      }
      const revList = u.char.ciSkills?.revSkills || [];
      for (let rIdx = 0; rIdx < revList.length; rIdx++) {
        if (u.revTier >= 4 + rIdx) executeSkillById(revList[rIdx], u, "PASSIVE");
      }

      // Lire temps de recharge & durée d'attaque normale réels du graphe muté!
      const a1 = u.active1Id && u.graph.Skills?.[u.active1Id];
      if (a1) {
        u.cdActive1Base = Math.max(3.0, Number(a1.COOL_TIME || 20));
        const scd1 = Number(a1.START_COOL_TIME || 0);
        u.cdActive1 = Math.max(0.5, u.cdActive1Base - scd1);
        u.epGainA1 = Number(a1.GET_EP || CFG.DEFAULT_ACTIVE_GET_ENERGY);
      }
      const a2 = u.active2Id && u.graph.Skills?.[u.active2Id];
      if (a2) {
        u.cdActive2Base = Math.max(3.0, Number(a2.COOL_TIME || 20));
        const scd2 = Number(a2.START_COOL_TIME || 0);
        u.cdActive2 = Math.max(1.0, u.cdActive2Base - scd2);
        u.epGainA2 = Number(a2.GET_EP || CFG.DEFAULT_ACTIVE_GET_ENERGY);
      }
      const norm = u.normalId && u.graph.Skills?.[u.normalId];
      if (norm) {
        const nSeqId = String(norm.SEQUENCE_IDS || "").split(",")[0];
        const nSeq = nSeqId && u.graph.Sequences?.[nSeqId];
        u.normalAnimDur = Math.max(0.8, Math.min(3.5, Number(nSeq?.DURATION_TIME || 1.2)));
      }
    }

    // 2. Exécuter les PASSIFS initiaux des alliés (à t=0) + IW sets t=0
    for (const u of units) {
      if (u.passiveId) executeSkillById(u.passiveId, u, "PASSIVE");
      if (u.ignSet.bonus4p?.rowBarrierPulse) {
        const rp = u.ignSet.bonus4p.rowBarrierPulse;
        for (const ally of units) {
          if (rp.allAllies || ally.row === u.row) {
            ally.shieldHp += Math.round(u.maxHp * rp.shieldMaxHpRatio);
            addUnitBuff(ally, "runda_row", rp.duration, rp.stats, 1);
          }
        }
      }
      if (u.ignSet.bonus4p?.rowBarrierPierce) {
        const cp = u.ignSet.bonus4p.rowBarrierPierce;
        for (const ally of units) {
          if (cp.allAllies || ally.row === u.row) {
            ally.shieldHp += Math.round(u.statInfo.total.attack * cp.shieldAtkRate);
            addUnitBuff(ally, "capelinel_row", cp.duration, cp.allyStats, 1);
          }
        }
        addBossDebuff("capelinel_boss", cp.duration, cp.bossStats, 1);
      }
      if (u.ignSet.bonus4p?.backBarrierPulse && (u.ignSet.bonus4p.backBarrierPulse.allAllies || u.row === "BACK")) {
        const bp = u.ignSet.bonus4p.backBarrierPulse;
        for (const ally of units) {
          if (bp.allAllies || ally.row === "BACK") {
            ally.shieldHp += Math.round(u.statInfo.total.attack * bp.shieldAtkRate);
            addUnitBuff(ally, "doris_back", bp.duration, bp.stats, 1);
          }
        }
      }
    }

    // 3. Initialiser le passif réel du Boss (ex: 10551401 Zygaena / 10621401 Eel / 7004401 Data Gustang)
    if (bossGraph) {
      for (const pId of bossConfig.bossCiSkills?.passive || []) {
        const pSk = bossGraph.Skills?.[pId];
        for (const qid of String(pSk?.SEQUENCE_IDS || "").split(",").filter(Boolean)) {
          const seqObj = bossGraph.Sequences?.[qid];
          for (const aid of String(seqObj?.CREATE_IDS || "").split(",").filter(Boolean)) {
            const aff = bossGraph.Affects?.[aid];
            if (!aff) continue;
            if (aff.AFFECT_TYPE === "ADD_TAGS" && String(aff.STRING_VALUE).includes("DONT_ENERGY_DECREASE")) {
              bossArmorState.immuneEnergyDrain = true;
              bossArmorState.noEnergyFromNormal = true;
            }
          }
        }
      }
    }

    const applyBossDamageToUnit = (u, rawDmg, isBossBasic) => {
      if (!u.alive || tCurrent < u.invincibleUntil || tCurrent < u.untargetableUntil || tCurrent < u.evadeUntil) return;
      if (u.hitBarrier > 0) {
        u.hitBarrier--;
        return;
      }
      if (isBossBasic && u.ignSet.bonus4p?.basicEvaBonus && !deterministic) {
        if (rng() < u.ignSet.bonus4p.basicEvaBonus) return;
      }
      let dmg = rawDmg;
      if (u.shieldHp > 0) {
        const absorbed = Math.min(u.shieldHp, dmg);
        u.shieldHp -= absorbed;
        dmg -= absorbed;
        if (u.shieldHp <= 0) {
          u.shieldHp = 0;
          let hadDoris = false;
          for (let i = u.buffs.length - 1; i >= 0; i--) {
            const k = u.buffs[i].key;
            if (k === "runda_row" || k === "capelinel_row" || k === "doris_back") {
              if (k === "doris_back") hadDoris = true;
              u.buffs.splice(i, 1);
              u.statsDirty = true;
            }
          }
          if (hadDoris) {
            drainBossEnergy(u, 300);
            if (units.some(x => x.alive && x.ignSet.id === "doris" && x.ignSet.soulLv >= 30)) {
              addBossDebuff("doris_break_boss", tCurrent + 8.0, { haste: -20 }, 1);
            }
          }
        }
      }
      if (dmg <= 0) return;

      u.hp -= dmg;
      u.damageTaken += dmg;
      u.energy = Math.min(CFG.MAX_ENERGY, u.energy + CFG.ENERGY_DAMAGE);

      // Bari 4p & Bergamot 4p
      const hpRatio = u.hp / Math.max(1, u.maxHp);
      if (u.ignSet.bonus4p?.hpThresholds && u.hp > 0) {
        const ht = u.ignSet.bonus4p.hpThresholds;
        if (!u.bariShield75Done && hpRatio <= 0.75) { u.bariShield75Done = true; u.hitBarrier += ht.shield75; }
        if (!u.bariHeal50Done && hpRatio <= 0.50) { u.bariHeal50Done = true; u.hp = Math.min(u.maxHp, u.hp + Math.round(u.maxHp * ht.heal50)); }
        if (!u.bariInv25Done && hpRatio <= 0.25) { u.bariInv25Done = true; u.invincibleUntil = Math.max(u.invincibleUntil, tCurrent + ht.inv25); }
      }
      if (u.ignSet.bonus4p?.fullHealBelow30 && !u.bergamotDone && u.hp > 0 && hpRatio <= 0.30) {
        u.bergamotDone = true;
        u.hp = u.maxHp;
        if (u.ignSet.bonus4p.postTriggerStats) addUnitBuff(u, "bergamot_4p", 999, u.ignSet.bonus4p.postTriggerStats);
      }

      if (u.hp <= 0) {
        // Check OBSERVATION_HP lethal save from real hero graph (Edahn EX 51501, Yirang, Albelda, etc.)
        const availSave = u.obsHpTriggers.find(o => !o.used);
        if (availSave) {
          availSave.used = true;
          u.hp = Math.round(u.maxHp * 0.60);
          executeAffectIds(availSave.createIds, u, "ALLY", "PASSIVE", null, 0);
          return;
        }
        fireListeners(u, "BEFORE_DYING");
        u.hp = 0;
        u.alive = false;
        u.diedAt = tCurrent;
      }
    };

    // ==================== BOUCLE PRINCIPALE DE COMBAT (0..90s) ====================

    const timeline = [];
    let nextTimelineAt = 0;
    let nextZygaenaTickAt = bossConfig.bossCharId === "10551" ? 10.0 : 999;
    let zygaenaDebuffStacks = 0;
    const steps = Math.round(duration / dt);

    for (let step = 0; step <= steps; step++) {
      const t = +(step * dt).toFixed(2);
      tCurrent = t;

      // Expiration buffs/debuffs
      let debuffRemoved = false;
      for (let i = bossDebuffs.length - 1; i >= 0; i--) {
        if (bossDebuffs[i].until <= t) {
          bossDebuffs.splice(i, 1);
          debuffRemoved = true;
        }
      }
      if (debuffRemoved) bossStatsDirty = true;

      for (const u of units) {
        if (!u.alive) continue;
        let bChanged = false;
        for (let i = u.buffs.length - 1; i >= 0; i--) {
          if (u.buffs[i].until <= t) {
            u.buffs.splice(i, 1);
            bChanged = true;
          }
        }
        if (bChanged) u.statsDirty = true;
        if (u.activeSummons.length > 0) {
          let firedDie = false;
          const kept = [];
          for (const sm of u.activeSummons) {
            if (sm.until > t) kept.push(sm);
            else if (sm.fireExpireEvent) firedDie = true;
          }
          u.activeSummons = kept;
          if (firedDie) fireListeners(u, "AFFECT_EVENT");
        }
      }

      const bState = getBossState();
      const bStats = getEffBossStats(bState);

      // Zygaena 10s passive (10551410: +400 EP & stackable -20% ATK / -10 Haste / -10 AttackHaste!)
      if (t >= nextZygaenaTickAt) {
        bossEnergy = Math.min(1000, bossEnergy + 400);
        if (zygaenaDebuffStacks < 10) {
          zygaenaDebuffStacks++;
          for (const ally of units) {
            if (ally.alive) addUnitBuff(ally, `zyg_deb_${ally.slotIndex}`, 999, { attackRating: -0.20, haste: -10, attackHaste: -10 }, 99);
          }
        }
        nextZygaenaTickAt = t + 10.0;
      }

      // Boss Barrier (SimulatorShield - absorbé hors Boss Score)
      if (t >= nextBossShieldAt && bossConfig.bossHpShieldRatio > 0) {
        bossShieldHp = Math.round(bStats.attack * bossConfig.bossHpShieldRatio * 200);
        nextBossShieldAt = t + bossConfig.bossHpShieldInterval;
      }

      // Boss Invincibility / CC / Attacks
      if (t >= nextBossInvAt) {
        bossInvincibleUntil = t + (bossSkills.invincibilityDuration || 4.0);
        nextBossInvAt = t + bossSkills.invincibilityInterval;
      }
      if (t >= nextBossCcAt) {
        const ccDur = bossSkills.ccDuration || 2.0;
        for (const u of units) {
          if (!u.alive || t < u.ccImmuneUntil) continue;
          const uStats = getUnitStats(u);
          const pCc = DamageCalculator.debuffProbability(bossSkills.bossDebuffAcc || 220, uStats.debuffDodge || 0);
          if (deterministic ? pCc >= 0.5 : (rng() < pCc)) {
            if (u.ignSet.bonus4p?.ccCleanseCounter && t >= u.rafflesiaReadyAt) {
              const rc = u.ignSet.bonus4p.ccCleanseCounter;
              u.rafflesiaReadyAt = t + rc.cooldown;
              u.ccImmuneUntil = Math.max(u.ccImmuneUntil, t + rc.immuneDuration);
              u.energy = Math.min(CFG.MAX_ENERGY, u.energy + (rc.energyRestore || 0));
              drainBossEnergy(u, (rc.enemyEnergyDrainPerSec || 0) * (rc.drainDuration || 1));
            } else {
              u.stunnedUntil = Math.max(u.stunnedUntil, t + ccDur);
            }
          }
        }
        nextBossCcAt = t + bossSkills.ccInterval;
      }
      if (t >= nextBossDrainAt && bossSkills.energyDrainAmount > 0) {
        for (const u of units) {
          if (u.alive && t >= u.invincibleUntil) u.energy = Math.max(0, u.energy - bossSkills.energyDrainAmount);
        }
        nextBossDrainAt = t + bossSkills.energyDrainInterval;
      }

      // Attaques du Boss (incluant pénalité 0 NEAR & summons targetables qui alimentent AoE/EP!)
      if (t >= nextBossBasicAt) {
        const isUlt = bossEnergy >= (bossConfig.bossUltEpCost || 1000);
        const mult = isUlt ? (bossConfig.bossUltRate || 3.5) : 1.0;
        if (isUlt) bossEnergy = 0;
        else if (!bossArmorState.noEnergyFromNormal) bossEnergy = Math.min(1000, bossEnergy + CFG.BOSS_ENERGY_ATTACK);

        const targetableSummonsCnt = units.reduce((acc, u) => acc + u.activeSummons.filter(s => s.isTargetable).length, 0);
        const aliveList = units.filter(u => u.alive && t >= u.untargetableUntil);
        const frontAlive = aliveList.filter(u => u.row === "FRONT" && t >= u.concealedUntil);
        const hasLiveMeleeAnchor = units.some(u => u.alive && u.char.rangeType === "NEAR");
        const divePenalty = (isEelDiveBoss && !hasLiveMeleeAnchor) ? 1.85 : 1.0;
        const summonAoeMult = 1.0 + targetableSummonsCnt * 0.45;
        if (targetableSummonsCnt > 0 && !bossArmorState.noEnergyFromNormal) {
          bossEnergy = Math.min(1000, bossEnergy + targetableSummonsCnt * CFG.BOSS_ENERGY_DAMAGE);
        }

        const dmgTargets = (isUlt || !hasLiveMeleeAnchor && isEelDiveBoss)
          ? aliveList
          : (frontAlive.length > 0 ? frontAlive.slice(0, 1) : aliveList.slice(0, 1));

        for (const tgt of dmgTargets) {
          const uStats = getUnitStats(tgt);
          const dodgeMult = (!isUlt && tgt.ignSet.bonus4p?.basicEvaBonus) ? (1 + tgt.ignSet.bonus4p.basicEvaBonus) : 1.0;
          const res = DamageCalculator.computeDamage({
            attackerStats: { attack: bStats.attack, critRating: 0.05, critBonusRating: 0, accuracy: bStats.accuracy, physicalPierceRating: 0, magicPierceRating: 0 },
            attackerFaction: bossConfig.bossFaction,
            attackerSlotLevel: bState.slotLevel,
            targetStats: dodgeMult !== 1.0 ? Object.assign({}, uStats, { dodge: Math.round((uStats.dodge || 0) * dodgeMult) }) : uStats,
            targetFaction: tgt.char.faction,
            targetSlotLevel: tgt.statInfo.slotLevel,
            skillType: isUlt ? "ULTIMATE" : "NORMAL",
            attackType: bossConfig.bossAttackType || "PHYSICAL",
            attackRate: mult * divePenalty * summonAoeMult,
            deterministic,
            rng
          });
          if (!res.missed) applyBossDamageToUnit(tgt, res.damage, !isUlt);
        }
        const bHaste = clamp(1.0 + (bStats.haste || 0) / 100, CFG.HASTE_MIN, CFG.HASTE_MAX);
        nextBossBasicAt = t + (bossConfig.bossBasicInterval || 2.2) / bHaste;
      }

      // Tick des Unités Alliées
      for (const u of units) {
        if (!u.alive) continue;
        const uStats = getUnitStats(u);

        // Intervals passifs (CREATE_AFFECT_INTERVAL)
        for (let ii = u.intervals.length - 1; ii >= 0; ii--) {
          const iv = u.intervals[ii];
          if (t >= iv.until) { u.intervals.splice(ii, 1); continue; }
          if (t >= iv.nextAt) {
            executeAffectIds(iv.createIds, u, iv.targetContext || "ALLY", iv.sourceKey || "PASSIVE", null, 0);
            iv.nextAt = t + iv.interval;
          }
        }

        // Zones de dégâts périodiques (Slowest Spear 0.5s, White Sword 1.0s, Blue Marlin dash loop)
        for (let zi = u.activeZones.length - 1; zi >= 0; zi--) {
          const zn = u.activeZones[zi];
          if (t >= zn.until) { u.activeZones.splice(zi, 1); continue; }
          if (t >= zn.nextAt) {
            if (zn.hitInfoIdx === 0 && !u.graph.Sequences?.[zn.seqId]?.HIT_INFOS?.[0]?.ATTACK_RATE) {
              executeSequence(zn.seqId, u, zn.sourceKey, zn.statsOverride, zn.until);
            } else {
              const qObj = u.graph.Sequences?.[zn.seqId];
              const hiObj = qObj?.HIT_INFOS?.[zn.hitInfoIdx];
              if (hiObj) applyHitInfo(hiObj, u, zn.sourceKey, zn.statsOverride);
            }
            zn.nextAt = t + zn.interval;
          }
        }

        // DoTs actifs
        for (let di = u.dots.length - 1; di >= 0; di--) {
          const dtObj = u.dots[di];
          if (t >= dtObj.until) { u.dots.splice(di, 1); continue; }
          if (t >= dtObj.nextAt) {
            dealUnitDamage(u, "DOT", dtObj.ratePerTick * dtObj.stacks, 1, { attackerStatsOverride: dtObj.statsOverride, perfectAccuracy: true });
            dtObj.nextAt = t + dtObj.interval;
          }
        }

        // Raihanna, Mago 30 & Runda IW timers
        if (t >= u.nextRaiihannaEpAt && u.ignSet.bonus4p?.periodicEnergy) {
          u.energy = Math.min(CFG.MAX_ENERGY, u.energy + u.ignSet.bonus4p.periodicEnergy.amount);
          u.nextRaiihannaEpAt = t + u.ignSet.bonus4p.periodicEnergy.interval;
        }
        if (t >= u.nextMagoTickAt && u.ignSet.bonus4p?.periodicCritStack) {
          const pcs = u.ignSet.bonus4p.periodicCritStack;
          if (u.magoStacks < pcs.maxStacks) {
            u.magoStacks++;
            addUnitBuff(u, "mago_30_stack", 999, { critRating: pcs.critPerStack * u.magoStacks, critBonusRating: pcs.critBonusPerStack * u.magoStacks }, 1);
          }
          u.nextMagoTickAt = t + pcs.interval;
        }
        if (u.shieldHp > 0 && u.buffs.some(b => b.key === "runda_row")) {
          u.energy = Math.min(CFG.MAX_ENERGY, u.energy + 100 * dt);
        }

        if (t < u.stunnedUntil || t < u.busyUntil) continue;

        const cdMult = 1.0 - clamp(uStats.cooltimeReductionRating || 0, 0, 0.70);
        const hMultAnim = getEffectiveHasteMult(uStats, false);

        // 1. Ultime
        const ultSk = u.ultId ? u.graph.Skills?.[u.ultId] : null;
        const canUlt = u.energy >= CFG.MAX_ENERGY && u.ultId &&
          (!ultSk?.CONDITION_IDS || ultSk.CONDITION_IDS === "0" || evaluateCondition(ultSk.CONDITION_IDS, u, "BOSS", units).ok);
        if (canUlt) {
          u.energy = 0;
          u.ultimatesCast++;
          u.busyUntil = t + 1.2 / hMultAnim;

          if (u.ideaLeft > 0 && u.ignSet.bonus4p?.ultEnergyRefund) {
            u.ideaLeft--;
            u.energy = Math.min(CFG.MAX_ENERGY, u.energy + u.ignSet.bonus4p.ultEnergyRefund.amount);
          }
          if (u.asuraRage > 0 && u.ignSet.bonus4p?.rageUltBuff) {
            const rb = u.ignSet.bonus4p.rageUltBuff;
            const asuraStats = { attackRating: u.asuraRage * rb.atkPerStack };
            if (rb.ultPiercePerStack) asuraStats.ultimatePierceRating = u.asuraRage * rb.ultPiercePerStack;
            addUnitBuff(u, "asura_rage", t + rb.duration, asuraStats, 1);
            u.asuraRage = 0;
          }
          if (u.ignSet.bonus4p?.periodicCritStack?.skillAtkBuff && u.magoStacks >= u.ignSet.bonus4p.periodicCritStack.maxStacks) {
            const sab = u.ignSet.bonus4p.periodicCritStack.skillAtkBuff;
            addUnitBuff(u, "mago_30_atk", t + sab.duration, { attackRating: sab.attackRating }, 1);
          }

          // IW barrier pulses on Ult
          if (u.ignSet.bonus4p?.rowBarrierPulse && t >= u.rundaReadyAt) {
            const rp = u.ignSet.bonus4p.rowBarrierPulse;
            for (const ally of units) {
              if (ally.alive && (rp.allAllies || ally.row === u.row)) {
                ally.shieldHp += Math.round(u.maxHp * rp.shieldMaxHpRatio);
                addUnitBuff(ally, "runda_row", t + rp.duration, rp.stats, 1);
              }
            }
            u.rundaReadyAt = t + rp.cooldown;
          }
          if (u.ignSet.bonus4p?.rowBarrierPierce && t >= u.capelinelReadyAt) {
            const cp = u.ignSet.bonus4p.rowBarrierPierce;
            for (const ally of units) {
              if (ally.alive && (cp.allAllies || ally.row === u.row)) {
                ally.shieldHp += Math.round(uStats.attack * cp.shieldAtkRate);
                addUnitBuff(ally, "capelinel_row", t + cp.duration, cp.allyStats, 1);
              }
            }
            addBossDebuff("capelinel_boss", t + cp.duration, cp.bossStats, 1);
            u.capelinelReadyAt = t + cp.cooldown;
          }
          if (u.ignSet.bonus4p?.backBarrierPulse && (u.ignSet.bonus4p.backBarrierPulse.allAllies || u.row === "BACK") && t >= u.dorisReadyAt) {
            const bp = u.ignSet.bonus4p.backBarrierPulse;
            for (const ally of units) {
              if (ally.alive && (bp.allAllies || ally.row === "BACK")) {
                ally.shieldHp += Math.round(uStats.attack * bp.shieldAtkRate);
                addUnitBuff(ally, "doris_back", t + bp.duration, bp.stats, 1);
              }
            }
            u.dorisReadyAt = t + (bp.cooldown || 5.0);
          }

          fireListeners(u, "USE_ULTIMATE_SKILL");
          fireListeners(u, "USE_ACTIVE_SKILL");
          executeSkillById(u.ultId, u, "ULTIMATE");
          continue;
        }

        // 2. Active 1
        if (t >= u.cdActive1 && u.active1Id) {
          u.cdActive1 = t + Math.max(2.0, u.cdActive1Base * cdMult);
          u.busyUntil = t + 0.75 / hMultAnim;
          u.energy = Math.min(CFG.MAX_ENERGY, u.energy + (u.epGainA1 || CFG.DEFAULT_ACTIVE_GET_ENERGY));
          if (u.ignSet.bonus4p?.periodicCritStack?.skillAtkBuff && u.magoStacks >= u.ignSet.bonus4p.periodicCritStack.maxStacks) {
            const sab = u.ignSet.bonus4p.periodicCritStack.skillAtkBuff;
            addUnitBuff(u, "mago_30_atk", t + sab.duration, { attackRating: sab.attackRating }, 1);
          }
          fireListeners(u, "USE_ACTIVE_SKILL");
          executeSkillById(u.active1Id, u, "ACTIVE1");
          continue;
        }

        // 3. Active 2
        if (t >= u.cdActive2 && u.active2Id) {
          u.cdActive2 = t + Math.max(2.0, u.cdActive2Base * cdMult);
          u.busyUntil = t + 0.75 / hMultAnim;
          u.energy = Math.min(CFG.MAX_ENERGY, u.energy + (u.epGainA2 || CFG.DEFAULT_ACTIVE_GET_ENERGY));
          if (u.ignSet.bonus4p?.periodicCritStack?.skillAtkBuff && u.magoStacks >= u.ignSet.bonus4p.periodicCritStack.maxStacks) {
            const sab = u.ignSet.bonus4p.periodicCritStack.skillAtkBuff;
            addUnitBuff(u, "mago_30_atk", t + sab.duration, { attackRating: sab.attackRating }, 1);
          }
          fireListeners(u, "USE_ACTIVE_SKILL");
          executeSkillById(u.active2Id, u, "ACTIVE2");
          continue;
        }

        // 4. Normal Attack
        if (t >= u.nextNormalAt && u.normalId) {
          const hMult = getEffectiveHasteMult(uStats, true);
          u.nextNormalAt = t + u.normalAnimDur / hMult;
          u.energy = Math.min(CFG.MAX_ENERGY, u.energy + CFG.ENERGY_ATTACK);
          if (u.ignSet.bonus4p?.rageStackOnBasic) {
            u.asuraRage = Math.min(u.ignSet.bonus4p.rageStackOnBasic.maxStacks, u.asuraRage + (u.ignSet.bonus4p.rageStackOnBasic.perHit || 1));
          }
          if (u.ignSet.bonus4p?.hitBarrierOnNormal) {
            u.hitBarrier = Math.min(u.ignSet.bonus4p.hitBarrierOnNormal.maxStacks, u.hitBarrier + 1);
          }
          executeSkillById(u.normalId, u, "NORMAL");
        }
      }

      if (t >= nextTimelineAt) {
        timeline.push({ t, totalDamage: totalBossDamage, tier: bossSectionIdx + 1 });
        nextTimelineAt = +(t + 2.0).toFixed(2);
      }
    }

    const finalState = getBossState();
    const aliveCount = units.filter(u => u.alive).length;
    const teamOverwhelmingLevel = units[0]?.statInfo?.total?.shinsuCoreLevel || 0;

    return {
      totalDamage: totalBossDamage,
      barrierDamageAbsorbed,
      finalTier: bossSectionIdx + 1,
      finalBossLevel: finalState.slotLevel,
      finalBossOverwhelmingLevel: finalState.stats.overwhelmingLevel,
      teamOverwhelmingLevel,
      aliveCount,
      teamCount: units.length,
      invincibilityDispelledCount,
      comboLabel: units[0]?.statInfo?.comboLabel || "",
      airshipId: units[0]?.statInfo?.airshipId || "none",
      airshipName: units[0]?.statInfo?.airshipName || "Aucun",
      timeline,
      units: units.map(u => {
        const ms = u.multSums;
        const n = Math.max(1, ms.n);
        const soulLv = u.ignSet.soulLv || 0;
        return {
          slotIndex: u.slotIndex,
          charId: u.char.id,
          name: u.char.name,
          rarity: u.char.rarity,
          faction: u.char.faction,
          role: u.char.role,
          attackType: u.char.attackType,
          row: u.row,
          shinsuLevel: u.statInfo.slotLevel,
          isHighLink: Boolean(u.cfg?.isHighLink),
          set: u.ignSet.id,
          soulLv,
          alive: u.alive,
          diedAt: u.diedAt,
          totalDamage: u.totalDamage,
          barrierDamage: u.barrierDamage,
          sharePct: totalBossDamage > 0 ? (u.totalDamage / totalBossDamage) * 100 : 0,
          damageBySource: u.damageBySource,
          ultimatesCast: u.ultimatesCast,
          hitsLanded: u.hitsLanded,
          hitsTotal: u.hitsTotal,
          critsLanded: u.critsLanded,
          dispelsDone: u.dispelsDone,
          healingDone: u.healingDone,
          baseStats: u.statInfo.total,
          avgMults: {
            mDef: ms.mDef / n,
            mType: ms.mType / n,
            mCrit: ms.mCrit / n,
            mFaction: ms.mFaction / n,
            mFinal: ms.mFinal / n,
            mOverwhelming: ms.mOverwhelming / n,
            hitProb: ms.hitProb / n
          }
        };
      })
    };
  }

  const API = {
    LIMIT_BREAK_MULT,
    getLimitBreakMult,
    getShinsuMult,
    getSlotGradeMult,
    getSlotRow,
    getFactionRelationRatio,
    computeTeamFactionCombo,
    computeUnitTotalStats,
    getBossStateForDamage,
    getBossStateFromSection,
    DamageCalculator,
    simulateBossMatch
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  global.TOG_SIM = API;
})(typeof window !== "undefined" ? window : globalThis);

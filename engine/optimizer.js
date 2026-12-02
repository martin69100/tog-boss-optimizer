/**
 * Optimiseur d'Équipe Boss — Tower of God: New World
 * Supporte :
 *   - 1 Équipe (+ Vaisseau optimal) avec restriction stricte de faction (ex: Zigena Vert)
 *   - 2 Équipes disjointes (10 héros distincts + 2 vaisseaux distincts) pour Boss 2 decks (ex: Data Khun Edahn)
 */
(function (global) {
  "use strict";

  const DB = global.TOG_DB || (typeof require !== "undefined" ? require("../data/db-bundle.js") : null);
  const SIM = global.TOG_SIM || (typeof require !== "undefined" ? require("./simulator.js") : null);
  if (!DB || !SIM) throw new Error("TOG_DB et TOG_SIM requis avant engine/optimizer.js.");

  const RARITY_RANK = { EX: 5, "XSR+": 4, "SSR+": 4, SSR: 3, SR: 2, R: 1 };

  function makeUnitSpec(char, overrides, globalProg) {
    const isSup = char.role === "Support" || char.role === "Tank";
    const heroBox = globalProg?.box && globalProg.box[char.id];
    const boxStats = heroBox ? {
      lb: heroBox.lb,
      ee: heroBox.ee,
      rev: heroBox.rev,
      transBoss: heroBox.transBoss || 0
    } : {};
    return Object.assign({
      charId: char.id,
      row: char.rangeType === "NEAR" ? "FRONT" : "BACK",
      set: char.recommendedSet || (isSup ? "runda" : "asura"),
      slot4: char.recommendedSlot4 || (isSup ? "magicResistRating" : "critBonusRating"),
      slot5: char.recommendedSlot5 || (isSup ? "physicalResistRating" : (char.attackType === "MAGIC" ? "magicPierceRating" : "physicalPierceRating")),
      subs: isSup ? "support_haste_acc" : "dps_pierce_focus"
    }, boxStats, overrides || {});
  }

  function hasRowAuraDuplicate(team, slotIdx, setKey, bossConfig, globalProg) {
    const ign = DB.IGNITION_SETS[setKey];
    if (!ign || !ign.uniqueAura) return false;
    const row = SIM.getSlotRow(slotIdx, bossConfig);
    const soulLv = Number(globalProg?.iwSoulLevels?.[setKey] || 0);
    const isAllAllies = Boolean(soulLv >= 30 && ign.soulBonus4p?.allAllies);
    for (let i = 0; i < team.length; i++) {
      if (i === slotIdx) continue;
      if (!isAllAllies && ign.backRowOnly && row !== "BACK") return true;
      if (team[i].set === setKey && (isAllAllies || !ign.sameRowOnly || SIM.getSlotRow(i, bossConfig) === row)) return true;
    }
    return false;
  }

  function getCandidateSetsForChar(char, team, slotIdx, globalProg, bossConfig) {
    const row = SIM.getSlotRow(slotIdx, bossConfig);
    const isSup = char.role === "Support" || char.role === "Tank";
    const hasCc = Number(bossConfig?.bossSkills?.ccInterval || 0) > 0;
    const souls = globalProg?.iwSoulLevels || {};
    const dorisAll = Number(souls.doris || 0) >= 30;
    const soulLeveled = Object.entries(souls)
      .filter(([k, v]) => Number(v) >= 15 && (k !== "doris" || row === "BACK" || dorisAll))
      .sort((a, b) => Number(b[1]) - Number(a[1]))
      .map(([k]) => k);
    const base = [
      char.recommendedSet,
      ...soulLeveled,
      ...(hasCc && isSup ? ["rafflesia"] : []),
      "raihanna", "asura", "mago", "sundance", "el",
      "capelinel", "runda", ...((row === "BACK" || dorisAll) ? ["doris"] : []), "idea", "bari", "rafflesia"
    ];
    return [...new Set(base)].filter(s => DB.IGNITION_SETS[s] && !hasRowAuraDuplicate(team, slotIdx, s, bossConfig, globalProg)).slice(0, 14);
  }

  function getEligibleCharacters(bossConfig, options, globalProg) {
    const opts = options || {};
    const allowed = bossConfig.allowedFactions;
    const ownedSet = (opts.ownedIds && opts.ownedIds.length > 0) ? new Set(opts.ownedIds) : null;
    const excludeSet = (opts.excludeIds && (opts.excludeIds instanceof Set ? opts.excludeIds : new Set(opts.excludeIds))) || null;
    const box = opts.accountBox || globalProg?.box || null;
    const boxFactions = opts.boxFactionsLoaded || globalProg?.boxFactionsLoaded || null;
    const boxFactionSet = Array.isArray(boxFactions) && boxFactions.length > 0 ? new Set(boxFactions) : null;
    const minRarity = opts.includeLowRarity ? 1 : 3;

    return DB.CHARACTERS.filter(c => {
      if (allowed && !allowed.includes(c.faction)) return false;
      if (opts.excludeCollab && c.isCollab) return false;
      if (ownedSet && !ownedSet.has(c.id)) return false;
      if (box && (!boxFactionSet || boxFactionSet.has(c.faction))) {
        if (!box[c.id] || !box[c.id].owned) return false;
      }
      if (excludeSet && excludeSet.has(c.id)) return false;
      if ((RARITY_RANK[c.rarity] || 1) < minRarity) return false;
      return true;
    });
  }

  function teamSignature(team) {
    return team.map(u => u.charId).sort().join("|");
  }

  function collectSynergyBadges(simRes) {
    const badges = [];
    const chars = simRes.units.map(u => DB.CHARACTERS.find(c => c.id === u.charId)).filter(Boolean);
    const ids = new Set(chars.map(c => c.id));
    if (chars.some(c => c.removesInvincibility)) badges.push("Purge / Dispel");
    if (chars.some(c => c.destroysBarrier)) badges.push("Brise-Barrière");
    // Synergies Vertes
    if (ids.has("636")) badges.push("-80% Rés. Vert & +160% ATQ (Ju)");
    if (ids.has("24")) badges.push("-60% Rés. Vert (Rachel)");
    if (ids.has("26")) badges.push("-60% Rés. Vert (Shane)");
    if (ids.has("25")) badges.push("-60% Rés. Vert (Yeonhee)");
    if (ids.has("52") || ids.has("643")) badges.push("-80% DÉF Boss");
    if (ids.has("12")) badges.push("+80% Pierce Mag (Lero Ro)");
    if (ids.has("125")) badges.push("+80% ATQ Vert (Lozeal)");
    if (ids.has("605")) badges.push("+80% ATQ & -100 Hâte (Traumerei)");
    // Synergies Multi-Factions
    if (ids.has("631")) badges.push("Poisson Jade & -CritRes (Soo-oh)");
    if (ids.has("43")) badges.push("-60% DÉF & -NormRes (Hwaryun SSR+)");
    if (ids.has("625")) badges.push("+300% ATQ Copy & -RésMag (Khun Flamme)");
    if (ids.has("42")) badges.push("+720% ATQ & Pierce (Narae Trésor)");
    if (ids.has("649")) badges.push("-80% DÉF & +Pierce Phys (Nen Neya)");
    if (ids.has("403") || ids.has("3005")) badges.push("Purge / +EP / +Ult Pierce (Garam)");
    if (ids.has("421") || ids.has("656")) badges.push("Lien / Âmes +ATQ (Albelda)");
    if (ids.has("651")) badges.push("Opéra +400% ATQ & -80% DÉF (Repellista)");
    if (ids.has("641")) badges.push("Carry Auto Magique (Bam Léviathan)");
    if (ids.has("53")) badges.push("Carry Accéléré (Endorsi Rebelle)");
    if (ids.has("642")) badges.push("Invocations Dark (Luslec EX)");
    if (ids.has("618")) badges.push("Lame +100% Pierce Phys (Gustang EX)");
    if (ids.has("626")) badges.push("Carry Phys + -60% RésPhys (Urek EX)");
    if (ids.has("51")) badges.push("-100% ATQ/DÉF Boss (Khun Edahn EX)");
    if (ids.has("232")) badges.push("0% Rés. Phys/Mag Boss (Blarode)");
    if (ids.has("33") || ids.has("622") || ids.has("113")) badges.push("Sauvetage Fatal / Survie");
    if (simRes.airshipId && simRes.airshipId !== "none") badges.push(`Vaisseau : ${simRes.airshipName}`);
    if (badges.length === 0 && simRes.comboLabel) badges.push(simRes.comboLabel);
    return badges;
  }

  /**
   * Choisit le meilleur Vaisseau Suspendu pour une équipe donnée
   */
  function optimizeAirshipForTeam(team, bossConfig, globalProg, excludedAirships, dt) {
    const excl = excludedAirships instanceof Set ? excludedAirships : new Set(excludedAirships || []);
    const priorityOrder = [
      "vigilantia", "aquila_nova", "tempest_hawk", "carcharias", "ignis_ira",
      "azure_tempest", "lux_imperium", "gloamspire", "red_death",
      "albatross", "epervier"
    ];
    let candidates = priorityOrder.filter(id => DB.AIRSHIPS[id] && !excl.has(id));
    if (globalProg?.airships && Object.keys(globalProg.airships).length > 0) {
      const ownedCandidates = candidates.filter(id => globalProg.airships[id]?.owned === true);
      if (ownedCandidates.length > 0) candidates = ownedCandidates;
    }
    if (candidates.length === 0) {
      const fallback = Object.keys(DB.AIRSHIPS).find(id => id !== "none" && !excl.has(id)) || "none";
      candidates.push(fallback);
    }

    let best = null;
    for (const shipId of candidates) {
      const sim = SIM.simulateBossMatch(team, bossConfig, globalProg, {
        deterministic: true,
        dt: dt || 0.25,
        airshipId: shipId
      });
      if (!best || sim.totalDamage > best.sim.totalDamage) {
        best = {
          airshipId: shipId,
          airshipName: DB.AIRSHIPS[shipId].name,
          sim
        };
      }
    }
    return best;
  }

  /**
   * Détermine quels slots tirent le meilleur parti des liens Shinsu élevés (supporte 1 ou plusieurs High Links)
   */
  function optimizeHighLinkForTeam(team, bossConfig, globalProg, highLinkBonus, airshipId, dt) {
    const bonus = Number(highLinkBonus || 0);
    const baseLv = Number(globalProg?.shinsuLevel || 1914);
    const slotLevels = (Array.isArray(globalProg?.shinsuSlotLevels) && globalProg.shinsuSlotLevels.length === 5)
      ? [...globalProg.shinsuSlotLevels].map(Number).sort((a, b) => b - a)
      : [baseLv + bonus, baseLv, baseLv, baseLv, baseLv];
    const minLv = Math.min(...slotLevels);
    const elevated = slotLevels.filter(lv => lv > minLv);

    if (elevated.length === 0) {
      const cleanTeam = team.map(u => Object.assign({}, u, { shinsuLevel: minLv, isHighLink: false }));
      return {
        highLinkSlot: -1,
        highLinkLevel: minLv,
        highLinkHeroName: null,
        highLinkSummary: null,
        team: cleanTeam,
        sim: null
      };
    }

    let best = null;
    if (elevated.length >= 3) {
      // Affectation gloutonne rapide quand 3+ slots élevés (ex: 1620/1620/1611)
      const lvMap = new Array(team.length).fill(minLv);
      const taken = new Array(team.length).fill(false);
      let curSim = null;
      const hlDt = dt || 0.30;
      for (const lv of elevated) {
        let pickIdx = -1;
        let pickSim = null;
        for (let i = 0; i < team.length; i++) {
          if (taken[i]) continue;
          const testMap = lvMap.slice();
          testMap[i] = lv;
          const trial = team.map((u, idx) => Object.assign({}, u, {
            shinsuLevel: testMap[idx],
            isHighLink: testMap[idx] > minLv
          }));
          const sim = SIM.simulateBossMatch(trial, bossConfig, globalProg, {
            deterministic: true,
            dt: hlDt,
            airshipId
          });
          if (!pickSim || sim.totalDamage > pickSim.totalDamage) {
            pickSim = sim;
            pickIdx = i;
          }
        }
        if (pickIdx >= 0) {
          taken[pickIdx] = true;
          lvMap[pickIdx] = lv;
          curSim = pickSim;
        }
      }
      const trial = team.map((u, idx) => Object.assign({}, u, {
        shinsuLevel: lvMap[idx],
        isHighLink: lvMap[idx] > minLv
      }));
      const topIdx = lvMap.indexOf(Math.max(...lvMap));
      const hlChar = DB.CHARACTERS.find(c => c.id === trial[topIdx].charId);
      const hlParts = lvMap
        .map((lv, idx) => ({ lv, idx }))
        .filter(x => x.lv > minLv)
        .sort((a, b) => b.lv - a.lv)
        .map(x => {
          const c = DB.CHARACTERS.find(ch => ch.id === trial[x.idx].charId);
          return `${c ? c.name : trial[x.idx].charId} (${x.lv})`;
        });
      best = {
        highLinkSlot: topIdx,
        highLinkLevel: lvMap[topIdx],
        highLinkHeroName: hlChar ? hlChar.name : trial[topIdx].charId,
        highLinkSummary: hlParts.join(" · "),
        slotLevels: lvMap,
        team: trial,
        sim: curSim
      };
      return best;
    }

    // Générer toutes les affectations uniques des slots > minLv (<= 20 combinaisons si elevated.length <= 2)
    const assignments = [];
    const cur = new Array(team.length).fill(minLv);
    const used = new Array(team.length).fill(false);
    function gen(eIdx, prevIdx) {
      if (eIdx === elevated.length) {
        assignments.push(cur.slice());
        return;
      }
      const startI = (eIdx > 0 && elevated[eIdx] === elevated[eIdx - 1]) ? (prevIdx + 1) : 0;
      for (let i = startI; i < team.length; i++) {
        if (used[i]) continue;
        used[i] = true;
        cur[i] = elevated[eIdx];
        gen(eIdx + 1, i);
        cur[i] = minLv;
        used[i] = false;
      }
    }
    gen(0, -1);

    for (const lvMap of assignments) {
      const trial = team.map((u, idx) => Object.assign({}, u, {
        shinsuLevel: lvMap[idx],
        isHighLink: lvMap[idx] > minLv
      }));
      const sim = SIM.simulateBossMatch(trial, bossConfig, globalProg, {
        deterministic: true,
        dt: dt || 0.25,
        airshipId
      });
      if (!best || sim.totalDamage > best.sim.totalDamage) {
        const topIdx = lvMap.indexOf(Math.max(...lvMap));
        const hlChar = DB.CHARACTERS.find(c => c.id === trial[topIdx].charId);
        const hlParts = lvMap
          .map((lv, idx) => ({ lv, idx }))
          .filter(x => x.lv > minLv)
          .sort((a, b) => b.lv - a.lv)
          .map(x => {
            const c = DB.CHARACTERS.find(ch => ch.id === trial[x.idx].charId);
            return `${c ? c.name : trial[x.idx].charId} (${x.lv})`;
          });
        best = {
          highLinkSlot: topIdx,
          highLinkLevel: lvMap[topIdx],
          highLinkHeroName: hlChar ? hlChar.name : trial[topIdx].charId,
          highLinkSummary: hlParts.join(" · "),
          slotLevels: lvMap,
          team: trial,
          sim
        };
      }
    }
    return best;
  }

  /**
   * Recherche les meilleures équipes 5 héros de zéro pour un Boss donné
   */
  function findBestTeams(bossConfig, globalProg, options) {
    const t0 = Date.now();
    const opts = options || {};
    const topN = opts.topN || 10;
    const lockedSlots = opts.lockedSlots || {};
    const optimizeAirship = opts.optimizeAirship !== false;
    const highLinkBonus = Number(opts.highLinkBonus ?? globalProg?.highLinkBonus ?? 0);
    const slotArr = (Array.isArray(globalProg?.shinsuSlotLevels) && globalProg.shinsuSlotLevels.length === 5)
      ? globalProg.shinsuSlotLevels.map(Number)
      : null;
    const hasElevatedSlots = slotArr ? (Math.max(...slotArr) > Math.min(...slotArr)) : (highLinkBonus > 0);
    const isIwNone = globalProg?.iwMode === "none";
    const excludedAirships = opts.excludedAirships instanceof Set
      ? opts.excludedAirships
      : new Set(opts.excludedAirships || []);
    const eligible = getEligibleCharacters(bossConfig, opts, globalProg);

    if (eligible.length < 5) {
      return {
        elapsedMs: Date.now() - t0,
        bossId: bossConfig.id,
        eligibleCount: eligible.length,
        rankings: [],
        error: `Pas assez de héros éligibles (${eligible.length}/5).`
      };
    }

    // 1. Score individuel + test "Hyper-Carry buffé" (révèle Edahn EX, Yirang, Blarode, Ha Yuri 13M, Albelda...)
    const soloScores = eligible.map(ch => {
      const initRow = ch.rangeType === "NEAR" ? "FRONT" : "BACK";
      const dummyTeam = [makeUnitSpec(ch, { row: initRow }, globalProg)];
      const sim = SIM.simulateBossMatch(dummyTeam, bossConfig, globalProg, { deterministic: true, dt: 0.40 });
      const hasSupValue = (
        Boolean(
          ch.hasBossDebuff || ch.hasTeamBuff || ch.hasHighestAtkBuff ||
          ch.removesInvincibility || ch.destroysBarrier || ch.hasEnergyDrain ||
          ch.hasHeal || ch.hasSummon
        ) ||
        (ch.tags || []).some(t => /Decrease|Increase|Removal|Recovery|Invincibility/i.test(t)) ||
        ch.role === "Support"
      );
      return {
        char: ch,
        soloDamage: sim.totalDamage,
        bufferedDamage: sim.totalDamage,
        scoreKey: sim.totalDamage,
        hasSupValue,
        rarityScore: RARITY_RANK[ch.rarity] || 1
      };
    });

    // Choisir jusqu'à 2 buffers de référence disponibles dans eligible pour tester les hyper-carries sous buffs
    const prefBufOrder = ["656", "42", "652", "625", "43", "605", "631", "421"];
    const refBufChars = [];
    for (const pid of prefBufOrder) {
      const f = eligible.find(c => c.id === pid);
      if (f && !refBufChars.includes(f)) refBufChars.push(f);
      if (refBufChars.length >= 2) break;
    }
    if (refBufChars.length < 2) {
      for (const s of soloScores) {
        if ((s.char.hasHighestAtkBuff || s.char.hasTeamBuff || s.char.hasBossDebuff) && !refBufChars.includes(s.char)) {
          refBufChars.push(s.char);
          if (refBufChars.length >= 2) break;
        }
      }
    }

    const bufTestSet = new Set(soloScores.slice(0, 14).map(s => s.char.id));
    for (const s of soloScores) {
      const boxInfo = globalProg?.box?.[s.char.id];
      const effLb = boxInfo ? boxInfo.lb : Number(globalProg?.defaultLb ?? 21);
      if (s.rarityScore >= 5 || (boxInfo?.transBoss || 0) >= 1 || (effLb >= 18 && s.rarityScore >= 4)) {
        bufTestSet.add(s.char.id);
      }
    }
    for (const s of soloScores) {
      if (!bufTestSet.has(s.char.id) || refBufChars.length === 0) continue;
      const sups = refBufChars.filter(b => b.id !== s.char.id).slice(0, 2);
      if (sups.length === 0) continue;
      const testTeam = [
        makeUnitSpec(s.char, { row: s.char.rangeType === "NEAR" ? "FRONT" : "BACK" }, globalProg),
        ...sups.map(sup => makeUnitSpec(sup, { row: sup.rangeType === "NEAR" ? "FRONT" : "BACK" }, globalProg))
      ];
      const bSim = SIM.simulateBossMatch(testTeam, bossConfig, globalProg, { deterministic: true, dt: 0.45 });
      s.bufferedDamage = bSim.totalDamage;
      s.scoreKey = Math.max(s.soloDamage, bSim.totalDamage * 0.75);
    }

    soloScores.sort((a, b) => b.scoreKey - a.scoreKey);

    // Assurer un mix de Carries Physiques + Magiques + Avantage Élémentaire + top EX dans carryPool
    const physCarries = soloScores.filter(s => s.char.attackType === "PHYSICAL").slice(0, 2).map(s => s.char);
    const magCarries = soloScores.filter(s => s.char.attackType === "MAGIC").slice(0, 2).map(s => s.char);
    const advCarries = soloScores.filter(s => SIM.getFactionRelationRatio(s.char.faction, bossConfig.bossFaction) > 1.0).slice(0, 2).map(s => s.char);
    const exCarries = soloScores.filter(s => s.rarityScore >= 5).slice(0, 3).map(s => s.char);
    const topAllCarries = soloScores.slice(0, 4).map(s => s.char);
    const carryPool = [...new Map([...exCarries, ...topAllCarries, ...advCarries, ...physCarries, ...magCarries].map(c => [c.id, c])).values()].slice(0, 7);

    // Inclure EX, enablers clés, top supports/debuffers investis, top 18 scoreKey & top 6 élémentaires (borné à 50 sur gros pools multi-factions)
    const keySupportSsrIds = new Set(["636", "12", "125", "418", "262", "114", "10", "101", "232", "42", "43", "652", "656", "625", "421", "638", "631", "651", "403"]);
    const candidateIds = new Set();
    for (const s of soloScores.slice(0, 18)) candidateIds.add(s.char.id);
    for (const s of soloScores.filter(x => SIM.getFactionRelationRatio(x.char.faction, bossConfig.bossFaction) > 1.0).slice(0, 6)) candidateIds.add(s.char.id);
    for (const s of soloScores) {
      const boxInfo = globalProg?.box?.[s.char.id];
      const effLb = boxInfo ? boxInfo.lb : Number(globalProg?.defaultLb ?? 21);
      const isEx = s.rarityScore >= 5;
      const isBossTrans = (boxInfo?.transBoss || 0) >= 1;
      const isKeyUnit = keySupportSsrIds.has(s.char.id);
      if (isEx || isBossTrans || isKeyUnit) candidateIds.add(s.char.id);
    }
    const extraSups = soloScores
      .filter(s => !candidateIds.has(s.char.id) && s.hasSupValue)
      .sort((a, b) => {
        const ba = globalProg?.box?.[a.char.id];
        const bb = globalProg?.box?.[b.char.id];
        const invA = (ba?.transBoss || 0) * 100 + (ba?.lb ?? 21) * 2 + a.rarityScore * 3 + (a.char.hasBossDebuff || a.char.hasHighestAtkBuff ? 15 : 0);
        const invB = (bb?.transBoss || 0) * 100 + (bb?.lb ?? 21) * 2 + b.rarityScore * 3 + (b.char.hasBossDebuff || b.char.hasHighestAtkBuff ? 15 : 0);
        return (invB - invA) || (b.scoreKey - a.scoreKey);
      });
    for (const s of extraSups) {
      if (candidateIds.size >= 50 && eligible.length > 50) break;
      candidateIds.add(s.char.id);
    }
    const candidatePool = eligible.filter(c => candidateIds.has(c.id));

    if (opts.onProgress) opts.onProgress(15, `Pool sélectionné : ${candidatePool.length} héros éligibles`);

    const searchDt = candidatePool.length > 65 ? 0.55 : (candidatePool.length > 42 ? 0.40 : 0.30);
    const isShipAvailable = (shipId) => {
      if (!DB.AIRSHIPS[shipId]) return false;
      if (excludedAirships.has(shipId)) return false;
      if (globalProg?.airships && Object.keys(globalProg.airships).length > 0) {
        return globalProg.airships[shipId]?.owned === true;
      }
      return true;
    };

    const optimizeFromSeed = (seedTeam, seedCarryChar) => {
      let team = seedTeam.map(u => Object.assign({}, u));
      let seedShip = globalProg?.airshipId || "none";
      if (optimizeAirship && seedCarryChar) {
        const pref = seedCarryChar.attackType === "MAGIC" ? "aquila_nova" : "vigilantia";
        if (isShipAvailable(pref)) seedShip = pref;
      }
      let bestSim = SIM.simulateBossMatch(team, bossConfig, globalProg, { deterministic: true, dt: searchDt, airshipId: seedShip });

      for (let pass = 0; pass < 2; pass++) {
        let improved = false;
        const fc = Number(bossConfig?.frontCount ?? 3);
        const slotOrder = [0, 1, 2, 3, 4].sort((a, b) => (a >= fc ? 0 : 1) - (b >= fc ? 0 : 1));
        for (const slot of slotOrder) {
          if (lockedSlots[slot]) continue;
          const usedElsewhere = new Set(team.filter((_, i) => i !== slot).map(u => u.charId));
          const pool = candidatePool;

          for (const ch of pool) {
            if (usedElsewhere.has(ch.id)) continue;
            const sets = isIwNone ? ["none"] : getCandidateSetsForChar(ch, team, slot, globalProg, bossConfig);
            const sKey = isIwNone ? "none" : (sets[0] || "idea");
            const candidateUnit = makeUnitSpec(ch, {
              row: SIM.getSlotRow(slot, bossConfig),
              set: sKey
            }, globalProg);
            const trial = team.map((u, i) => (i === slot ? candidateUnit : u));
            const sim = SIM.simulateBossMatch(trial, bossConfig, globalProg, { deterministic: true, dt: searchDt, airshipId: seedShip });
            if (sim.totalDamage > bestSim.totalDamage * 1.0001) {
              bestSim = sim;
              team = trial;
              improved = true;
            }
          }

          if (!isIwNone) {
            const chosenChar = DB.CHARACTERS.find(c => c.id === team[slot].charId);
            if (chosenChar) {
              for (const sKey of getCandidateSetsForChar(chosenChar, team, slot, globalProg, bossConfig)) {
                if (sKey === team[slot].set) continue;
                const trial = team.map((u, i) => (i === slot ? Object.assign({}, u, { set: sKey }) : u));
                const sim = SIM.simulateBossMatch(trial, bossConfig, globalProg, { deterministic: true, dt: searchDt, airshipId: seedShip });
                if (sim.totalDamage > bestSim.totalDamage * 1.0001) {
                  bestSim = sim;
                  team = trial;
                  improved = true;
                }
              }
            }
          }
        }
        if (!improved && pass === 0) break;
      }

      // Affiner Slot 4 & Slot 5 du Carry principal
      if (!isIwNone) {
        const topUnitIdx = bestSim.units.reduce((best, u, idx, arr) => u.totalDamage > arr[best].totalDamage ? idx : best, 0);
        const topChar = DB.CHARACTERS.find(c => c.id === team[topUnitIdx].charId);
        if (topChar) {
          const s4Opts = ["critBonusRating", "debuffAccuracy", "magicResistRating"];
          const s5Opts = [topChar.attackType === "MAGIC" ? "magicPierceRating" : "physicalPierceRating", "critRating", "physicalResistRating"];
          for (const s4 of s4Opts) {
            for (const s5 of s5Opts) {
              const trial = team.map((u, i) => (i === topUnitIdx ? Object.assign({}, u, { slot4: s4, slot5: s5 }) : u));
              const sim = SIM.simulateBossMatch(trial, bossConfig, globalProg, { deterministic: true, dt: searchDt, airshipId: seedShip });
              if (sim.totalDamage > bestSim.totalDamage * 1.0001) {
                bestSim = sim;
                team = trial;
              }
            }
          }
        }
      }

      return { team, sim: bestSim };
    };

    const distinctBySig = new Map();
    const recordCandidate = (team, sim) => {
      const sig = teamSignature(team);
      const prev = distinctBySig.get(sig);
      if (!prev || sim.totalDamage > prev.sim.totalDamage) {
        distinctBySig.set(sig, { team, sim });
      }
    };

    const defaultBackSlot = Number(bossConfig?.frontCount ?? 3) < 5 ? Number(bossConfig?.frontCount ?? 3) : 3;
    const fillSeedWithCarry = (carryChar, secondChar, carrySlot) => {
      const used = new Set();
      const slots = [null, null, null, null, null];
      for (const [sIdx, cid] of Object.entries(lockedSlots)) {
        const ch = DB.CHARACTERS.find(c => c.id === cid);
        if (ch) {
          slots[Number(sIdx)] = makeUnitSpec(ch, { row: SIM.getSlotRow(Number(sIdx), bossConfig) }, globalProg);
          used.add(ch.id);
        }
      }
      const cIdx = carrySlot !== undefined ? carrySlot : defaultBackSlot;
      if (!slots[cIdx] && !used.has(carryChar.id)) {
        const cSets = isIwNone ? ["none"] : getCandidateSetsForChar(carryChar, slots.filter(Boolean), cIdx, globalProg, bossConfig);
        slots[cIdx] = makeUnitSpec(carryChar, { row: SIM.getSlotRow(cIdx, bossConfig), set: cSets[0] || carryChar.recommendedSet }, globalProg);
        used.add(carryChar.id);
      }
      if (secondChar && !used.has(secondChar.id)) {
        const sIdx = !slots[4] ? 4 : (!slots[defaultBackSlot] ? defaultBackSlot : slots.findIndex(x => !x));
        if (sIdx >= 0 && !slots[sIdx]) {
          const sSets = isIwNone ? ["none"] : getCandidateSetsForChar(secondChar, slots.filter(Boolean), sIdx, globalProg, bossConfig);
          slots[sIdx] = makeUnitSpec(secondChar, { row: SIM.getSlotRow(sIdx, bossConfig), set: sSets[0] || secondChar.recommendedSet }, globalProg);
          used.add(secondChar.id);
        }
      }
      const fillerOrder = candidatePool.filter(c => !used.has(c.id));
      for (let i = 0; i < 5; i++) {
        if (!slots[i]) {
          const pick = fillerOrder.shift() || eligible.find(c => !used.has(c.id));
          if (!pick) return null;
          used.add(pick.id);
          const sets = isIwNone ? ["none"] : getCandidateSetsForChar(pick, slots.filter(Boolean), i, globalProg, bossConfig);
          slots[i] = makeUnitSpec(pick, { row: SIM.getSlotRow(i, bossConfig), set: sets[0] || pick.recommendedSet }, globalProg);
        }
      }
      return slots;
    };

    const seeds = [];
    for (let i = 0; i < carryPool.length; i++) {
      const sBack = fillSeedWithCarry(carryPool[i], null, defaultBackSlot);
      if (sBack) seeds.push({ team: sBack, carry: carryPool[i] });
      if (i < Math.min(2, carryPool.length)) {
        const sFront = fillSeedWithCarry(carryPool[i], null, 0);
        if (sFront) seeds.push({ team: sFront, carry: carryPool[i] });
      }
    }
    if (carryPool.length >= 2) {
      const sDual1 = fillSeedWithCarry(carryPool[0], carryPool[1], defaultBackSlot);
      if (sDual1) seeds.push({ team: sDual1, carry: carryPool[0] });
    }

    for (let si = 0; si < seeds.length; si++) {
      const res = optimizeFromSeed(seeds[si].team, seeds[si].carry);
      recordCandidate(res.team, res.sim);
      if (opts.onProgress) {
        opts.onProgress(20 + Math.round(((si + 1) / seeds.length) * 50), `Seed ${si + 1}/${seeds.length} optimisé`);
      }
    }

    const bestBase = [...distinctBySig.values()].sort((a, b) => b.sim.totalDamage - a.sim.totalDamage)[0];
    if (bestBase) {
      for (let slot = 0; slot < 5; slot++) {
        if (lockedSlots[slot]) continue;
        const usedElsewhere = new Set(bestBase.team.filter((_, i) => i !== slot).map(u => u.charId));
        const baseSlotSet = bestBase.team[slot].set;
        for (const ch of candidatePool) {
          if (usedElsewhere.has(ch.id)) continue;
          const sets = isIwNone ? ["none"] : getCandidateSetsForChar(ch, bestBase.team, slot, globalProg, bossConfig);
          const setsToTry = isIwNone
            ? ["none"]
            : [...new Set([sets[0] || ch.recommendedSet, ...(baseSlotSet && sets.includes(baseSlotSet) ? [baseSlotSet] : [])])];
          for (const sKey of setsToTry) {
            const trial = bestBase.team.map((u, i) => (i === slot ? makeUnitSpec(ch, { row: SIM.getSlotRow(slot, bossConfig), set: sKey }, globalProg) : u));
            const sig = teamSignature(trial);
            const prev = distinctBySig.get(sig);
            if (!prev || setsToTry.length > 1) {
              const sim = SIM.simulateBossMatch(trial, bossConfig, globalProg, { deterministic: true, dt: 0.30 });
              recordCandidate(trial, sim);
            }
          }
        }
      }
    }

    // Passe 2-swap ciblée : tester les paires (Carry/Hybrid x Enabler/Support) pour détecter les synergies doubles (ex: Edahn EX + Albelda, Blarode + Albelda)
    const bestPre2Swap = [...distinctBySig.values()].sort((a, b) => b.sim.totalDamage - a.sim.totalDamage)[0];
    if (bestPre2Swap) {
      const swapCarries = carryPool.slice(0, 4);
      const swapEnablers = [...new Map(
        soloScores
          .filter(s => candidateIds.has(s.char.id) && (s.hasSupValue || s.rarityScore >= 4))
          .slice(0, 6)
          .map(s => [s.char.id, s.char])
      ).values()];
      for (let slotA = 0; slotA < 5; slotA++) {
        if (lockedSlots[slotA]) continue;
        for (let slotB = slotA + 1; slotB < 5; slotB++) {
          if (lockedSlots[slotB]) continue;
          const fixedOthers = new Set(bestPre2Swap.team.filter((_, i) => i !== slotA && i !== slotB).map(u => u.charId));
          for (const chA of swapCarries) {
            if (fixedOthers.has(chA.id)) continue;
            for (const chB of swapEnablers) {
              if (chB.id === chA.id || fixedOthers.has(chB.id)) continue;
              const trial = bestPre2Swap.team.map((u, i) => {
                if (i === slotA) return makeUnitSpec(chA, { row: SIM.getSlotRow(slotA, bossConfig) }, globalProg);
                if (i === slotB) return makeUnitSpec(chB, { row: SIM.getSlotRow(slotB, bossConfig) }, globalProg);
                return u;
              });
              const sig = teamSignature(trial);
              if (!distinctBySig.has(sig)) {
                const sim = SIM.simulateBossMatch(trial, bossConfig, globalProg, { deterministic: true, dt: 0.35 });
                recordCandidate(trial, sim);
              }
            }
          }
        }
      }
    }

    if (opts.onProgress) opts.onProgress(80, "Optimisation du Vaisseau & précision finale...");

    // Finalistes + sélection du meilleur Vaisseau + re-simulation exacte dt=0.1s
    const topCandidates = [...distinctBySig.values()]
      .sort((a, b) => b.sim.totalDamage - a.sim.totalDamage)
      .slice(0, Math.max(topN + 2, 10));

    const exactRankings = topCandidates.map(item => {
      let chosenAirshipId = globalProg?.airshipId || "none";
      let workingTeam = item.team.map(u => Object.assign({}, u));
      let hlMeta = { highLinkSlot: -1, highLinkLevel: Number(globalProg?.shinsuLevel || 1914), highLinkHeroName: null, highLinkSummary: null };

      const initialShipId = chosenAirshipId;
      if (hasElevatedSlots) {
        const hlFirst = optimizeHighLinkForTeam(workingTeam, bossConfig, globalProg, highLinkBonus, chosenAirshipId, 0.25);
        workingTeam = hlFirst.team;
        hlMeta = hlFirst;
      }

      if (optimizeAirship) {
        const bestShip = optimizeAirshipForTeam(workingTeam, bossConfig, globalProg, excludedAirships, 0.25);
        if (bestShip) chosenAirshipId = bestShip.airshipId;
        if (hasElevatedSlots && chosenAirshipId !== initialShipId) {
          const hlRefined = optimizeHighLinkForTeam(workingTeam, bossConfig, globalProg, highLinkBonus, chosenAirshipId, 0.25);
          workingTeam = hlRefined.team;
          hlMeta = hlRefined;
        }
      }

      const exactSim = SIM.simulateBossMatch(workingTeam, bossConfig, globalProg, {
        deterministic: true,
        dt: 0.1,
        airshipId: chosenAirshipId
      });
      return {
        team: workingTeam,
        airshipId: chosenAirshipId,
        airshipName: exactSim.airshipName || (DB.AIRSHIPS[chosenAirshipId] || DB.AIRSHIPS.none).name,
        highLinkSlot: hlMeta.highLinkSlot,
        highLinkLevel: hlMeta.highLinkLevel,
        highLinkHeroName: hlMeta.highLinkHeroName,
        highLinkSummary: hlMeta.highLinkSummary,
        sim: exactSim
      };
    });

    exactRankings.sort((a, b) => (b.sim.totalDamage - a.sim.totalDamage) || (b.sim.aliveCount - a.sim.aliveCount));

    const finalTop = exactRankings.slice(0, topN).map((entry, idx) => {
      let marginalImpacts = null;
      if (idx === 0 && !opts.skipMarginal) {
        marginalImpacts = entry.team.map((_, sIdx) => {
          const reduced = entry.team.filter((__, j) => j !== sIdx);
          const rSim = SIM.simulateBossMatch(reduced, bossConfig, globalProg, {
            deterministic: true,
            dt: 0.2,
            airshipId: entry.airshipId
          });
          const lossPct = entry.sim.totalDamage > 0 ? ((entry.sim.totalDamage - rSim.totalDamage) / entry.sim.totalDamage) * 100 : 0;
          return +lossPct.toFixed(1);
        });
      }
      return {
        rank: idx + 1,
        team: entry.team,
        airshipId: entry.airshipId,
        airshipName: entry.airshipName,
        highLinkSlot: entry.highLinkSlot,
        highLinkLevel: entry.highLinkLevel,
        highLinkHeroName: entry.highLinkHeroName,
        highLinkSummary: entry.highLinkSummary,
        sim: entry.sim,
        synergies: collectSynergyBadges(entry.sim),
        marginalImpacts
      };
    });

    if (opts.onProgress) opts.onProgress(100, "Optimisation terminée !");

    return {
      elapsedMs: Date.now() - t0,
      bossId: bossConfig.id,
      bossName: bossConfig.name,
      allowedFactions: bossConfig.allowedFactions,
      eligibleCount: eligible.length,
      evaluatedDistinctCount: distinctBySig.size,
      rankings: finalTop
    };
  }

  /**
   * Optimiseur 2 Équipes Disjointes (10 héros distincts + 2 Vaisseaux distincts)
   * Idéal pour Data Khun Edahn, Boss Raid Rank, Giga Boss, Sanctuaire Diff. 2+
   */
  function findBestMultiTeam(bossConfig, globalProg, options) {
    const t0 = Date.now();
    const opts = options || {};
    const optimizeAirship = opts.optimizeAirship !== false;

    if (opts.onProgress) opts.onProgress(5, "Recherche des meilleures Équipes #1...");
    const t1Res = findBestTeams(bossConfig, globalProg, {
      ...opts,
      topN: 8,
      optimizeAirship,
      skipMarginal: true,
      onProgress: opts.onProgress
        ? (pct, msg) => opts.onProgress(Math.round(pct * 0.45), `[Team 1] ${msg}`)
        : null
    });

    if (!t1Res.rankings || t1Res.rankings.length === 0) {
      return {
        elapsedMs: Date.now() - t0,
        bossId: bossConfig.id,
        bossName: bossConfig.name,
        deckCount: 2,
        pairs: [],
        error: t1Res.error || "Impossible de former Team 1."
      };
    }

    // Sélectionner jusqu'à 4 candidats Team 1 diversifiés (carry principal ou type différent)
    const diverseT1 = [];
    const seenCarry = new Set();
    for (const r of t1Res.rankings) {
      const mainCarry = [...r.sim.units].sort((a, b) => b.totalDamage - a.totalDamage)[0]?.charId;
      if (diverseT1.length === 0 || !seenCarry.has(mainCarry)) {
        diverseT1.push(r);
        seenCarry.add(mainCarry);
      }
      if (diverseT1.length >= 4) break;
    }
    if (diverseT1.length < 3) {
      for (const r of t1Res.rankings) {
        if (!diverseT1.includes(r)) diverseT1.push(r);
        if (diverseT1.length >= 3) break;
      }
    }

    const pairs = [];
    for (let i = 0; i < diverseT1.length; i++) {
      const c1 = diverseT1[i];
      const exclHeroes = new Set(c1.team.map(u => u.charId));
      const exclShips = new Set(c1.airshipId && c1.airshipId !== "none" ? [c1.airshipId] : []);
      const soulsCopy = Object.assign({}, globalProg?.iwSoulLevels || {});
      for (const u of (c1.sim?.units || [])) {
        if ((u.soulLv || 0) > 0 && u.set) soulsCopy[u.set] = 0;
      }
      const progForT2 = Object.assign({}, globalProg, { iwSoulLevels: soulsCopy });

      const t2Res = findBestTeams(bossConfig, progForT2, {
        ...opts,
        topN: 3,
        excludeIds: exclHeroes,
        excludedAirships: exclShips,
        optimizeAirship,
        skipMarginal: true,
        onProgress: opts.onProgress
          ? (pct, msg) => opts.onProgress(45 + Math.round(((i + pct / 100) / diverseT1.length) * 50), `[Team 2 · branche ${i + 1}/${diverseT1.length}] ${msg}`)
          : null
      });

      if (t2Res.rankings && t2Res.rankings[0]) {
        const c2 = t2Res.rankings[0];
        for (let k = 0; k < c1.team.length; k++) {
          if (c1.sim?.units?.[k]) c1.team[k].iwSoulLv = c1.sim.units[k].soulLv || 0;
        }
        for (let k = 0; k < c2.team.length; k++) {
          if (c2.sim?.units?.[k]) c2.team[k].iwSoulLv = c2.sim.units[k].soulLv || 0;
        }
        pairs.push({
          team1: c1,
          team2: c2,
          combinedDamage: c1.sim.totalDamage + c2.sim.totalDamage
        });
      }
    }

    pairs.sort((a, b) => b.combinedDamage - a.combinedDamage);

    // Calcul des impacts marginaux sur la paire #1
    if (pairs[0]) {
      for (const entry of [pairs[0].team1, pairs[0].team2]) {
        entry.marginalImpacts = entry.team.map((_, sIdx) => {
          const reduced = entry.team.filter((__, j) => j !== sIdx);
          const rSim = SIM.simulateBossMatch(reduced, bossConfig, globalProg, {
            deterministic: true,
            dt: 0.2,
            airshipId: entry.airshipId
          });
          const lossPct = entry.sim.totalDamage > 0 ? ((entry.sim.totalDamage - rSim.totalDamage) / entry.sim.totalDamage) * 100 : 0;
          return +lossPct.toFixed(1);
        });
      }
    }

    const rankedPairs = pairs.slice(0, opts.topPairs || 3).map((p, idx) => ({
      rank: idx + 1,
      combinedDamage: p.combinedDamage,
      team1: p.team1,
      team2: p.team2
    }));

    if (opts.onProgress) opts.onProgress(100, "Optimisation 2 Équipes terminée !");

    return {
      elapsedMs: Date.now() - t0,
      bossId: bossConfig.id,
      bossName: bossConfig.name,
      allowedFactions: bossConfig.allowedFactions,
      eligibleCount: t1Res.eligibleCount,
      deckCount: 2,
      pairs: rankedPairs
    };
  }

  const API = {
    makeUnitSpec,
    hasRowAuraDuplicate,
    getEligibleCharacters,
    optimizeAirshipForTeam,
    optimizeHighLinkForTeam,
    findBestTeams,
    findBestMultiTeam
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  global.TOG_OPT = API;
})(typeof window !== "undefined" ? window : globalThis);

/**
 * Suite de vérification des benchmarks In-Game (IG) et balayage 20 boss x 5 profils.
 * Usage : node tools/verify_ig_benchmarks.mjs
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const DB = require(path.join(ROOT, "data", "db-bundle.js"));
const SIM = require(path.join(ROOT, "engine", "simulator.js"));
const OPT = require(path.join(ROOT, "engine", "optimizer.js"));

function loadProfile(name) {
  const p = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "profiles", `${name}.json`), "utf8"));
  return {
    ...p,
    triEssenceAcc: 0,
    triEssencePierce: Number(p.triEssencePierce ?? 25),
    triEssenceRes: Number(p.triEssenceRes ?? 35),
    iwMode: "soul0"
  };
}

function makeFixedTeam(prof, bossConfig, specs) {
  return specs.map(([id, row], idx) => {
    const ch = DB.CHARACTERS.find(c => c.id === String(id));
    assert.ok(ch, `Hero id=${id} introuvable dans DB`);
    return OPT.makeUnitSpec(ch, {
      row: row || SIM.getSlotRow(idx, bossConfig),
      set: ch.recommendedSet || "Raihanna"
    }, prof);
  });
}

function fmt(n) {
  if (n >= 1e12) return `${(n / 1e12).toFixed(3)} T`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(3)} G`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)} M`;
  return String(Math.round(n));
}

const martin = loadProfile("martin");
const lune = loadProfile("lune");

console.log("1. Vérification Martin — uwb_zygaena_light (Zigena Jaune)...");
const bZygLight = DB.BOSSES.find(b => b.id === "uwb_zygaena_light");
const resZyg = OPT.findBestTeams(bZygLight, martin, { topN: 3, optimizeAirship: true });
const bestZyg = resZyg.rankings[0];
const oldWhiteTeam = makeFixedTeam(martin, bZygLight, [
  ["653", "FRONT"], ["652", "BACK"], ["43", "BACK"], ["630", "BACK"], ["8", "BACK"]
]);
const simOldWhite = SIM.simulateBossMatch(oldWhiteTeam, bZygLight, martin, { deterministic: true, dt: 0.1 });
const sortedUnitsZyg = [...bestZyg.sim.units].sort((a, b) => b.totalDamage - a.totalDamage);
console.log(`   #1 Opt: ${fmt(bestZyg.sim.totalDamage)} | Carry: ${sortedUnitsZyg[0].name} (${sortedUnitsZyg[0].sharePct.toFixed(1)}%)`);
console.log(`   Old White: ${fmt(simOldWhite.totalDamage)}`);
assert.ok(bestZyg.team.some(u => u.charId === "51"), "Edahn EX (51) doit être dans l'équipe #1 sur uwb_zygaena_light");
assert.equal(sortedUnitsZyg[0].charId, "51", "Edahn EX (51) doit être le carry #1 en dégâts");
assert.ok(bestZyg.sim.totalDamage > simOldWhite.totalDamage * 5, "L'équipe Edahn EX doit écraser l'ancienne équipe White");

console.log("2. Vérification Martin — uc_boss_2 (Hiérarchie exacte IG : Blarode > Ha Yuri 13M > Traumerei)...");
const bEel = DB.BOSSES.find(b => b.id === "uc_boss_2");
const simBlarode = SIM.simulateBossMatch(
  makeFixedTeam(martin, bEel, [["653", "FRONT"], ["638", "BACK"], ["232", "FRONT"], ["42", "BACK"], ["652", "FRONT"]]),
  bEel, martin, { deterministic: true, dt: 0.1 }
);
const simHaYuri = SIM.simulateBossMatch(
  makeFixedTeam(martin, bEel, [["653", "FRONT"], ["638", "BACK"], ["420", "FRONT"], ["42", "BACK"], ["652", "FRONT"]]),
  bEel, martin, { deterministic: true, dt: 0.1 }
);
const simTraum = SIM.simulateBossMatch(
  makeFixedTeam(martin, bEel, [["42", "FRONT"], ["638", "BACK"], ["605", "FRONT"], ["653", "BACK"], ["652", "FRONT"]]),
  bEel, martin, { deterministic: true, dt: 0.1 }
);
console.log(`   Blarode: ${fmt(simBlarode.totalDamage)} | Ha Yuri 13M: ${fmt(simHaYuri.totalDamage)} | Traumerei: ${fmt(simTraum.totalDamage)}`);
assert.ok(simBlarode.totalDamage > simHaYuri.totalDamage, "Blarode doit battre Ha Yuri 13M");
assert.ok(simHaYuri.totalDamage > simTraum.totalDamage, "Ha Yuri 13M doit battre Traumerei 5-FAR");

console.log("3. Vérification Martin brr_data_gustang & Lune uwb_zygaena_land...");
const bGustang = DB.BOSSES.find(b => b.id === "brr_data_gustang");
const resGustang = OPT.findBestTeams(bGustang, martin, { topN: 2, optimizeAirship: true });
assert.ok(resGustang.rankings[0].sim.totalDamage > 0, "brr_data_gustang doit produire un score > 0");
console.log(`   Martin Gustang #1: ${fmt(resGustang.rankings[0].sim.totalDamage)} (${resGustang.rankings[0].sim.units.map(u => u.name).join(", ")})`);

const bZygLand = DB.BOSSES.find(b => b.id === "uwb_zygaena_land");
const resLuneLand = OPT.findBestTeams(bZygLand, lune, { topN: 2, optimizeAirship: true });
const luneTopCarry = [...resLuneLand.rankings[0].sim.units].sort((a, b) => b.totalDamage - a.totalDamage)[0];
console.log(`   Lune Zygaena Land #1: ${fmt(resLuneLand.rankings[0].sim.totalDamage)} | Carry: ${luneTopCarry.name} (${luneTopCarry.charId})`);
assert.ok(resLuneLand.rankings[0].sim.totalDamage > 0, "Lune Zigena Vert doit produire un score > 0");
assert.ok(resLuneLand.rankings[0].team.some(u => u.charId === "52"), "Yirang Yeon (52) doit être présente dans Lune Zigena Vert #1");

console.log("4. Balayage complet : 20 boss x 5 profils (100 simulations)...");
const profileNames = ["martin", "lune", "karasu", "shew", "who"];
let sweepCount = 0;
for (const pName of profileNames) {
  const prof = loadProfile(pName);
  for (const boss of DB.BOSSES) {
    const eligible = DB.CHARACTERS.filter(c => {
      if (prof.excludeCollab && c.isCollab) return false;
      if (boss.allowedFactions && !boss.allowedFactions.includes(c.faction)) return false;
      const bInfo = prof.box?.[c.id];
      return bInfo ? bInfo.owned === true : true;
    });
    const picked = eligible.slice(0, 5);
    assert.ok(picked.length >= 1, `${pName}/${boss.id}: aucun héros éligible`);
    const team = picked.map((ch, idx) => OPT.makeUnitSpec(ch, { row: SIM.getSlotRow(idx, boss) }, prof));
    const sim = SIM.simulateBossMatch(team, boss, prof, { deterministic: true, dt: 0.2 });
    assert.ok(Number.isFinite(sim.totalDamage) && sim.totalDamage > 0, `${pName}/${boss.id}: totalDamage invalide (${sim.totalDamage})`);
    for (const u of sim.units) {
      assert.ok(Number.isFinite(u.totalDamage), `${pName}/${boss.id}/${u.charId}: NaN détecté`);
    }
    sweepCount++;
  }
}
console.log(`SUCCÈS COMPLET : 4 suites IG + ${sweepCount}/${DB.BOSSES.length * profileNames.length} simulations du balayage validées sans erreur ni NaN.`);

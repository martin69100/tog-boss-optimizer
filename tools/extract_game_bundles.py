#!/usr/bin/env python3
"""
Extracteur 100% officiel des bundles de combat Tower of God: New World.
Lit en lecture seule l'installation PC locale (bundles.zro + *.ab) via togtools
et déchiffre les tables JSON (DES-ECB, clé 'z*S$OPqn') sans modifier aucun fichier du jeu.

Sorties :
  - data/extracted-skills.json (graphes Skills / Sequences / Affects / Conditions compactés pour le combat)
"""

from __future__ import annotations

import ctypes
import json
import os
import pathlib
import re
import sqlite3
import struct
import sys
import time
from typing import Any

TOGTOOLS_ROOT = os.environ.get("TOGTOOLS_ROOT", r"C:\Users\marti\Desktop\tognw-decrypt-db")
if TOGTOOLS_ROOT not in sys.path:
    sys.path.insert(0, TOGTOOLS_ROOT)

import UnityPy  # type: ignore
from togtools.catalog import BundleCatalog  # type: ignore

GAME_ROOT = pathlib.Path(
    os.environ.get("TOG_GAME_ROOT", r"C:\Program Files\Netmarble\Netmarble Game\TowerOfGod")
)
BUNDLES_DIR = GAME_ROOT / "tog_Data" / "bundles"
REPO_ROOT = pathlib.Path(__file__).resolve().parents[1]
DB_PATH = REPO_ROOT / "data" / "tog_data_decrypted.db"
OUT_PATH = REPO_ROOT / "data" / "extracted-skills.json"

SKILL_KEY = b"z*S$OPqn"

# Champs purement visuels / audio / caméra à élaguer pour garder un bundle léger et rapide en navigateur
COSMETIC_KEYS = {
    "EFFECT_LOOP", "EFFECT_PARENT", "EFFECT_START", "EFFECT_END", "EFFECT_HIT",
    "EFFECT_TARGET", "EFFECT_DIE", "EFFECT_POS", "EFFECT_ROT", "EFFECT_SCALE",
    "SFX", "SFX_HIT", "SFX_START", "SFX_END", "ANI_NAME", "ANIM_NAME",
    "CAMERA_NAME", "CUTSCENE_NAME", "VOICE", "DAMAGE_FONT", "HIT_MATERIAL",
    "MOVECURVE", "OFFSETCURVE_X", "OFFSETCURVE_Y", "UI_POS", "INDICATOR_KEY",
    "INDICATOR_POS", "INDICATOR_ROT", "INDICATOR_SCALE", "INDICATOR_PARENT",
    "INDICATOR_FOCUS_TYPE", "INDICATOR_TARGET_TYPE", "INDICATOR_TYPE",
    "STRING_OPTION_SUPPLEMENT", "DESC", "COMMENT",
}

bcrypt = ctypes.WinDLL("bcrypt")
BCRYPT_BLOCK_PADDING = 0x00000001


def decrypt_des_ecb(data: bytes, key: bytes = SKILL_KEY) -> bytes:
    h_alg = ctypes.c_void_p()
    st = bcrypt.BCryptOpenAlgorithmProvider(ctypes.byref(h_alg), "DES", None, 0)
    if st != 0:
        raise RuntimeError(f"BCryptOpenAlgorithmProvider failed: {hex(st & 0xFFFFFFFF)}")
    try:
        mode = "ChainingModeECB".encode("utf-16-le") + b"\x00\x00"
        st = bcrypt.BCryptSetProperty(h_alg, "ChainingMode", mode, len(mode), 0)
        if st != 0:
            raise RuntimeError(f"BCryptSetProperty failed: {hex(st & 0xFFFFFFFF)}")
        h_key = ctypes.c_void_p()
        st = bcrypt.BCryptGenerateSymmetricKey(h_alg, ctypes.byref(h_key), None, 0, key, len(key), 0)
        if st != 0:
            raise RuntimeError(f"BCryptGenerateSymmetricKey failed: {hex(st & 0xFFFFFFFF)}")
        try:
            out_len = ctypes.c_ulong(len(data))
            out_buf = ctypes.create_string_buffer(len(data))
            st = bcrypt.BCryptDecrypt(
                h_key,
                data,
                len(data),
                None,
                None,
                0,
                out_buf,
                len(data),
                ctypes.byref(out_len),
                BCRYPT_BLOCK_PADDING,
            )
            if st != 0:
                raise RuntimeError(f"BCryptDecrypt failed: {hex(st & 0xFFFFFFFF)}")
            return out_buf.raw[: out_len.value]
        finally:
            bcrypt.BCryptDestroyKey(h_key)
    finally:
        bcrypt.BCryptCloseAlgorithmProvider(h_alg, 0)


def strip_json_comments_and_commas(text: str) -> str:
    out: list[str] = []
    in_str = False
    esc = False
    i = 0
    n = len(text)
    while i < n:
        c = text[i]
        if in_str:
            out.append(c)
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                in_str = False
            i += 1
        else:
            if c == '"':
                in_str = True
                out.append(c)
                i += 1
            elif c == "/" and i + 1 < n and text[i + 1] == "/":
                while i < n and text[i] not in "\r\n":
                    i += 1
            elif c == "/" and i + 1 < n and text[i + 1] == "*":
                i += 2
                while i + 1 < n and not (text[i] == "*" and text[i + 1] == "/"):
                    i += 1
                i += 2
            else:
                out.append(c)
                i += 1
    cleaned = "".join(out)
    cleaned = re.sub(r",(\s*[}\]])", r"\1", cleaned)
    return cleaned


def extract_textasset_raw_bytes(obj: Any) -> tuple[str, bytes]:
    raw_obj = obj.get_raw_data()
    nlen = struct.unpack_from("<I", raw_obj, 0)[0]
    name = raw_obj[4 : 4 + nlen].decode("utf-8", "ignore")
    noff = 4 + nlen + ((4 - (nlen % 4)) % 4)
    slen = struct.unpack_from("<I", raw_obj, noff)[0]
    return name, bytes(raw_obj[noff + 4 : noff + 4 + slen])


def compact_obj(obj: Any) -> Any:
    if isinstance(obj, list):
        return [compact_obj(x) for x in obj]
    if isinstance(obj, dict):
        out: dict[str, Any] = {}
        for k, v in obj.items():
            if k in COSMETIC_KEYS:
                continue
            if isinstance(v, dict) and v.get("CLIP_TYPE"):
                continue  # Unity timeline clip metadata
            if v == "" or v is None or v == []:
                continue
            cv = compact_obj(v)
            if cv != {} and cv != []:
                out[k] = cv
        return out
    return obj


def pick_highest_level_map(section: dict[str, Any]) -> dict[str, Any]:
    """Pour chaque entry (Skill/Sequence/Affect), conserve le niveau max + la carte complète si niveaux multiples diffèrent."""
    out: dict[str, Any] = {}
    for entry_id, lv_map in section.items():
        if not isinstance(lv_map, dict) or not lv_map:
            continue
        sorted_lvs = sorted(lv_map.keys(), key=lambda x: int(x) if str(x).isdigit() else 0)
        compacted_lvs = {}
        prev_json = None
        for lv in sorted_lvs:
            c = compact_obj(lv_map[lv])
            cj = json.dumps(c, sort_keys=True, ensure_ascii=False)
            if cj != prev_json:
                compacted_lvs[str(lv)] = c
                prev_json = cj
        out[str(entry_id)] = compacted_lvs
    return out


def main() -> int:
    t0 = time.time()
    if not BUNDLES_DIR.exists():
        raise FileNotFoundError(f"Bundles dir not found: {BUNDLES_DIR}")

    cat = BundleCatalog(BUNDLES_DIR)
    all_paths = sorted(
        set(
            m.decode("ascii")
            for m in re.findall(
                rb'Assets/Bundles/Character/Resources/[^"\x00-\x1f\[\]]*_Encrypt\.bytes',
                cat.data,
                re.IGNORECASE,
            )
        )
    )

    by_bundle: dict[str, list[str]] = {}
    for p in all_paths:
        res = cat.resolve(p)
        if res.bundle_file:
            by_bundle.setdefault(res.bundle_file, []).append(p)

    conditions: dict[str, Any] = {}
    characters: dict[str, Any] = {}

    decoded_files = 0
    for bfile, _plist in by_bundle.items():
        env = UnityPy.load(str(bfile))
        for obj in env.objects:
            if obj.type.name != "TextAsset":
                continue
            nm, enc = extract_textasset_raw_bytes(obj)
            if "_encrypt" not in nm.lower():
                continue
            plain = decrypt_des_ecb(enc).decode("utf-8-sig")
            parsed = json.loads(strip_json_comments_and_commas(plain))
            decoded_files += 1

            if "skillcondition" in nm.lower():
                for cid, cval in parsed.items():
                    if isinstance(cval, dict):
                        cval_clean = {k: v for k, v in cval.items() if k != "DESC" and v != ""}
                        conditions[str(cid)] = cval_clean
            elif isinstance(parsed, dict) and "Characters" in parsed:
                for cid, cobj in parsed["Characters"].items():
                    characters[str(cid)] = {
                        "Skills": pick_highest_level_map(cobj.get("Skills", {})),
                        "Sequences": pick_highest_level_map(cobj.get("Sequences", {})),
                        "Affects": pick_highest_level_map(cobj.get("Affects", {})),
                    }

    # Index character_info_battle (summons) et character_info skill mapping depuis tog_data_decrypted.db
    db = sqlite3.connect(str(DB_PATH))
    db.row_factory = sqlite3.Row
    summons: dict[str, Any] = {}
    for r in db.execute(
        "SELECT _unique_key, _index, _faction, _job, _quality, _fightType, _skillAttacks, _skillUltimates, _skillSlot1s, _skillSlot2s, _skillSlot3s, _skillRevolutions, _type, _statType, _statStart, _startTags FROM character_info_battle"
    ).fetchall():
        summons[str(r["_unique_key"])] = {
            "id": str(r["_unique_key"]),
            "faction": r["_faction"],
            "quality": r["_quality"],
            "fightType": r["_fightType"],
            "type": r["_type"],
            "statType": r["_statType"],
            "statStart": r["_statStart"],
            "startTags": r["_startTags"],
            "skills": {
                "normal": json.loads(r["_skillAttacks"] or "[]"),
                "ultimate": json.loads(r["_skillUltimates"] or "[]"),
                "slot1": json.loads(r["_skillSlot1s"] or "[]"),
                "slot2": json.loads(r["_skillSlot2s"] or "[]"),
                "slot3": json.loads(r["_skillSlot3s"] or "[]"),
                "revolution": json.loads(r["_skillRevolutions"] or "[]"),
            },
        }
    db.close()

    payload = {
        "meta": {
            "extractedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "decodedFiles": decoded_files,
            "characterGraphCount": len(characters),
            "conditionCount": len(conditions),
            "summonCount": len(summons),
        },
        "conditions": conditions,
        "summons": summons,
        "characters": characters,
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    raw_out = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    OUT_PATH.write_text(raw_out, encoding="utf-8")

    elapsed = time.time() - t0
    print(
        f"Extraction terminée en {elapsed:.2f}s : {decoded_files} fichiers, "
        f"{len(characters)} graphes, {len(conditions)} conditions, {len(summons)} summons -> "
        f"{OUT_PATH} ({len(raw_out) / 1024 / 1024:.2f} MB)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

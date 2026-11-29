#!/usr/bin/env python3
"""Build the Playbook's per-game play data from nflverse.

Downloads a season's play-by-play and FTN charting from nflverse, keeps
offensive scrimmage plays (runs, passes, sacks, scrambles), merges FTN
pre-snap charting, and writes compact JSON:

  data/plays/<season>/index.json        games + teams + build metadata
  data/plays/<season>/<game_id>.json    every scrimmage play in that game

Standard library only, so the GitHub Action needs no installs.

Usage:
  python3 scripts/build_plays.py --season 2026
  python3 scripts/build_plays.py --season 2026 --pbp pbp.csv --ftn ftn.csv
"""
import argparse
import csv
import gzip
import io
import json
import os
import sys
import urllib.request
from datetime import datetime, timezone

BASE = "https://github.com/nflverse/nflverse-data/releases/download"

PBP_REQUIRED = [
    "game_id", "play_id", "week", "game_date", "home_team", "away_team",
    "qtr", "time", "game_seconds_remaining", "down", "ydstogo", "yardline_100",
    "posteam", "defteam", "play_type", "sack", "qb_scramble", "two_point_attempt",
    "pass_location", "pass_length", "air_yards", "yards_after_catch",
    "run_location", "run_gap", "yards_gained", "complete_pass", "interception",
    "fumble_lost", "touchdown", "first_down", "epa", "shotgun", "no_huddle",
    "passer_player_name", "receiver_player_name", "rusher_player_name", "desc",
    "home_score", "away_score", "play_deleted",
]


def fetch_csv(url_csv):
    """Return CSV text, preferring the .gz build when nflverse publishes one."""
    for url in (url_csv + ".gz", url_csv):
        try:
            with urllib.request.urlopen(url, timeout=180) as resp:
                raw = resp.read()
        except Exception as exc:  # noqa: BLE001 - try the next variant
            print(f"  could not fetch {url}: {exc}", file=sys.stderr)
            continue
        if url.endswith(".gz"):
            raw = gzip.decompress(raw)
        return raw.decode("utf-8")
    raise SystemExit(f"Failed to download {url_csv} (and .gz variant)")


def read_rows(path_or_none, url):
    if path_or_none:
        with open(path_or_none, newline="", encoding="utf-8") as fh:
            text = fh.read()
    else:
        text = fetch_csv(url)
    return csv.DictReader(io.StringIO(text))


def num(v, cast=float):
    if v in ("", "NA", None):
        return None
    try:
        return cast(float(v)) if cast is int else cast(v)
    except ValueError:
        return None


def flag(v):
    return v in ("1", "1.0", "TRUE", "True", "true")


def count_0_11(v):
    """FTN headcounts; '0' means 'not charted' for these fields and junk
    values (seen: 52, 56, 63) are dropped rather than trusted."""
    n = num(v, int)
    if n is None or n < 1 or n > 11:
        return None
    return n


def blitzers(f):
    """0 blitzers is a real answer, but only on plays FTN actually charted."""
    if f.get("qb_location") not in ("S", "U", "P"):
        return None
    n = num(f.get("n_blitzers"), int)
    return n if n is not None and 0 <= n <= 11 else None


def play_kind(row):
    pt = row["play_type"]
    if pt not in ("pass", "run"):
        return None
    if flag(row["sack"]):
        return "sack"
    if flag(row["qb_scramble"]):
        return "scramble"
    return pt


def build(season, pbp_path, ftn_path, out_root):
    pbp = read_rows(pbp_path, f"{BASE}/pbp/play_by_play_{season}.csv")
    missing = [c for c in PBP_REQUIRED if c not in (pbp.fieldnames or [])]
    if missing:
        raise SystemExit(f"nflverse pbp schema changed; missing columns: {missing}")

    ftn = {}
    try:
        for row in read_rows(ftn_path, f"{BASE}/ftn_charting/ftn_charting_{season}.csv"):
            ftn[(row.get("nflverse_game_id"), row.get("nflverse_play_id"))] = row
    except SystemExit:
        print("  FTN charting unavailable; building without pre-snap charting", file=sys.stderr)

    games = {}
    kept = 0
    for row in pbp:
        if flag(row["play_deleted"]) or flag(row["two_point_attempt"]):
            continue
        kind = play_kind(row)
        if not kind or not row["posteam"]:
            continue
        gid = row["game_id"]
        g = games.setdefault(gid, {
            "id": gid, "week": num(row["week"], int), "date": row["game_date"],
            "home": row["home_team"], "away": row["away_team"],
            "homeScore": 0, "awayScore": 0, "plays": [],
        })
        # FINAL score, as published per game. (Do not rebuild it from play-level running
        # totals: those lag the last scoring play, and we only keep run/pass plays, so the
        # final FG/XP never shows up and games read wrong, even as ties.)
        hs, as_ = num(row["home_score"], int), num(row["away_score"], int)
        if hs is not None and as_ is not None:
            g["homeScore"], g["awayScore"] = hs, as_

        f = ftn.get((gid, row["play_id"]), {})
        qbl = f.get("qb_location") if f.get("qb_location") in ("S", "U", "P") else None
        if qbl is None and row["shotgun"] in ("0", "1"):
            qbl = "S" if row["shotgun"] == "1" else "U"
        hsh = f.get("starting_hash") if f.get("starting_hash") in ("L", "M", "R") else None

        p = {
            "id": num(row["play_id"], int),
            "q": num(row["qtr"], int),
            "t": row["time"],
            "gs": num(row["game_seconds_remaining"], int),
            "dn": num(row["down"], int),
            "tg": num(row["ydstogo"], int),
            "yl": num(row["yardline_100"], int),
            "off": row["posteam"],
            "def": row["defteam"],
            "ty": kind,
            "pl": (row["pass_location"] or "")[:1].upper() or None,
            "plen": (row["pass_length"] or "")[:1].upper() or None,
            "air": num(row["air_yards"], int),
            "yac": num(row["yards_after_catch"], int),
            "rl": (row["run_location"] or "")[:1].upper() or None,
            "rg": row["run_gap"] or None,
            "yds": num(row["yards_gained"], int) or 0,
            "epa": round(num(row["epa"]) or 0.0, 2),
            "c": flag(row["complete_pass"]),
            "int": flag(row["interception"]),
            "fl": flag(row["fumble_lost"]),
            "td": flag(row["touchdown"]),
            "fd": flag(row["first_down"]),
            "qb": row["passer_player_name"] or None,
            "rec": row["receiver_player_name"] or None,
            "ru": row["rusher_player_name"] or None,
            "desc": row["desc"],
            # FTN pre-snap / rush charting (None when not charted)
            "qbl": qbl,
            "hash": hsh,
            "bf": num(f.get("n_offense_backfield"), int) if f.get("qb_location") in ("S", "U", "P") else None,
            "box": count_0_11(f.get("n_defense_box")),
            "rsh": count_0_11(f.get("n_pass_rushers")),
            "blz": blitzers(f),
            "mo": flag(f.get("is_motion")) if f else None,
            "pa": flag(f.get("is_play_action")) if f else None,
            "scr": flag(f.get("is_screen_pass")) if f else None,
            "rpo": flag(f.get("is_rpo")) if f else None,
            "nh": flag(row["no_huddle"]),
        }
        # Drop only empty values. Note `0 in (False,)` is True in Python, so a
        # membership test would silently delete real zeros (0 yards, 0 EPA,
        # 0 air yards, an empty backfield) — compare by identity instead.
        g["plays"].append({k: v for k, v in p.items() if not (v is None or v is False or v == "")})
        kept += 1

    if kept == 0:
        raise SystemExit("No scrimmage plays found; refusing to write empty data")

    out_dir = os.path.join(out_root, str(season))
    os.makedirs(out_dir, exist_ok=True)
    index_games = []
    teams = set()
    for gid in sorted(games, key=lambda k: (games[k]["week"] or 0, k)):
        g = games[gid]
        g["plays"].sort(key=lambda p: (-(p.get("gs") or 0), p.get("id") or 0))
        with open(os.path.join(out_dir, f"{gid}.json"), "w", encoding="utf-8") as fh:
            json.dump(g, fh, separators=(",", ":"))
        teams.update([g["home"], g["away"]])
        index_games.append({k: g[k] for k in ("id", "week", "date", "home", "away", "homeScore", "awayScore")}
                           | {"n": len(g["plays"])})

    with open(os.path.join(out_dir, "index.json"), "w", encoding="utf-8") as fh:
        json.dump({
            "season": season,
            "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
            "source": "nflverse play-by-play + FTN charting",
            "teams": sorted(teams),
            "games": index_games,
            "plays": kept,
        }, fh, separators=(",", ":"))
    print(f"season {season}: {len(index_games)} games, {kept} plays, FTN rows {len(ftn)} -> {out_dir}")


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--season", type=int, required=True)
    ap.add_argument("--pbp", help="local play_by_play CSV (skips download)")
    ap.add_argument("--ftn", help="local ftn_charting CSV (skips download)")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "..", "data", "plays"))
    a = ap.parse_args()
    build(a.season, a.pbp, a.ftn, os.path.normpath(a.out))


if __name__ == "__main__":
    main()

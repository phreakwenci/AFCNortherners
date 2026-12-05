#!/usr/bin/env python3
"""Build the Playbook's per-game play data from nflverse.

Downloads a season's play-by-play and FTN charting from nflverse, keeps
offensive scrimmage plays (runs, passes, sacks, scrambles), merges FTN
pre-snap charting, and writes compact JSON:

  data/plays/<season>/index.json        games + teams + build metadata
  data/plays/<season>/<game_id>.json    every scrimmage play in that game
  data/players/<season>/<TEAM>.json     per-player game logs (profile panel)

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
import re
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


# Optional columns: used when nflverse publishes them, never required.
def pid(row, col):
    v = row.get(col)
    return v if v and v != "NA" else None


def id_list(row, pairs):
    """[(id_col, team_col_or_None)] -> [(id, team_or_None)] for the ones present."""
    out = []
    for icol, tcol in pairs:
        v = pid(row, icol)
        if v:
            out.append((v, (pid(row, tcol) if tcol else None)))
    return out


NAME_COLS = [  # (id column, name column) pairs, to map gsis ids to the names pbp prints
    ("passer_player_id", "passer_player_name"), ("receiver_player_id", "receiver_player_name"),
    ("rusher_player_id", "rusher_player_name"), ("interception_player_id", "interception_player_name"),
    ("td_player_id", "td_player_name"), ("sack_player_id", "sack_player_name"),
    ("half_sack_1_player_id", "half_sack_1_player_name"), ("half_sack_2_player_id", "half_sack_2_player_name"),
    ("solo_tackle_1_player_id", "solo_tackle_1_player_name"), ("solo_tackle_2_player_id", "solo_tackle_2_player_name"),
    ("assist_tackle_1_player_id", "assist_tackle_1_player_name"), ("assist_tackle_2_player_id", "assist_tackle_2_player_name"),
    ("assist_tackle_3_player_id", "assist_tackle_3_player_name"), ("assist_tackle_4_player_id", "assist_tackle_4_player_name"),
    ("tackle_with_assist_1_player_id", "tackle_with_assist_1_player_name"),
    ("tackle_with_assist_2_player_id", "tackle_with_assist_2_player_name"),
    ("tackle_for_loss_1_player_id", "tackle_for_loss_1_player_name"), ("tackle_for_loss_2_player_id", "tackle_for_loss_2_player_name"),
    ("qb_hit_1_player_id", "qb_hit_1_player_name"), ("qb_hit_2_player_id", "qb_hit_2_player_name"),
    ("pass_defense_1_player_id", "pass_defense_1_player_name"), ("pass_defense_2_player_id", "pass_defense_2_player_name"),
    ("forced_fumble_player_1_player_id", "forced_fumble_player_1_player_name"),
    ("fumbled_1_player_id", "fumbled_1_player_name"),
    ("fumble_recovery_1_player_id", "fumble_recovery_1_player_name"),
]
JERSEY_IN_DESC = re.compile(r"\b(\d{1,2})-([A-Z][.][A-Za-z'\-]+(?:[.][A-Za-z]+)?)")


def load_roster(season, path):
    """gsis_id -> (full name, jersey number, team, position). Empty when unavailable."""
    out = {}
    try:
        for r in read_rows(path, f"{BASE}/rosters/roster_{season}.csv"):
            gid = r.get("gsis_id")
            if not gid or gid == "NA":
                continue
            jn = num(r.get("jersey_number"), int)
            prev = out.get(gid)
            # a player can have several rows; prefer one that is not cut and has a number
            if prev and (prev[1] is not None and (jn is None or r.get("status") in ("CUT", "RES"))):
                continue
            out[gid] = (r.get("full_name") or None, jn, r.get("team") or None, r.get("position") or None)
    except SystemExit:
        print("  roster unavailable; jersey numbers will come from play descriptions only", file=sys.stderr)
    return out


def play_kind(row):
    pt = row["play_type"]
    if pt not in ("pass", "run"):
        return None
    if flag(row["sack"]):
        return "sack"
    if flag(row["qb_scramble"]):
        return "scramble"
    return pt


def build(season, pbp_path, ftn_path, out_root, roster_path=None, players_root=None):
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

    roster = load_roster(season, roster_path)
    names = {}                  # gsis id -> name as pbp prints it ("U.Stout")
    stats = {}                  # team -> id -> game id -> stat dict
    pinfo = {}                  # id -> [name, jersey, team, pos]
    last_no = {}                # id -> (week, jersey number printed in that game's play text)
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

        off_t, def_t = row["posteam"], row["defteam"]
        for icol, ncol in NAME_COLS:
            if row.get(icol) and row.get(icol) != "NA" and row.get(ncol):
                names.setdefault(row[icol], row[ncol])
        desc_no = {m.group(2): int(m.group(1)) for m in JERSEY_IN_DESC.finditer(row["desc"] or "")}
        tackles = id_list(row, [("solo_tackle_1_player_id", "solo_tackle_1_team"), ("solo_tackle_2_player_id", "solo_tackle_2_team")])
        assists = id_list(row, [(f"assist_tackle_{i}_player_id", f"assist_tackle_{i}_team") for i in range(1, 5)])
        twa = id_list(row, [(f"tackle_with_assist_{i}_player_id", f"tackle_with_assist_{i}_team") for i in (1, 2)])
        sacks = id_list(row, [("sack_player_id", None)])
        halves = id_list(row, [("half_sack_1_player_id", None), ("half_sack_2_player_id", None)])
        tfls = id_list(row, [("tackle_for_loss_1_player_id", None), ("tackle_for_loss_2_player_id", None)])
        hits = id_list(row, [("qb_hit_1_player_id", None), ("qb_hit_2_player_id", None)])
        pds = id_list(row, [("pass_defense_1_player_id", None), ("pass_defense_2_player_id", None)])
        ffs = id_list(row, [("forced_fumble_player_1_player_id", "forced_fumble_player_1_team"), ("forced_fumble_player_2_player_id", "forced_fumble_player_2_team")])
        fums = id_list(row, [("fumbled_1_player_id", "fumbled_1_team"), ("fumbled_2_player_id", "fumbled_2_team")])
        recs_ = id_list(row, [("fumble_recovery_1_player_id", "fumble_recovery_1_team"), ("fumble_recovery_2_player_id", "fumble_recovery_2_team")])
        ints = id_list(row, [("interception_player_id", None)])
        td_on = flag(row["touchdown"])
        td_team = pid(row, "td_team")
        td_id = pid(row, "td_player_id")
        def_td = bool(td_on and td_team and td_team == def_t)
        ret_yds = num(row.get("return_yards"), int) if ints else None

        # ---- per-player game stats (run/pass scrimmage plays only) ----
        def bump(team, i, key, n=1):
            if not i:
                return
            team = team or def_t
            d = stats.setdefault(team, {}).setdefault(i, {}).setdefault(gid, {"opp": off_t if team == def_t else def_t})
            d[key] = round(d.get(key, 0) + n, 1) if isinstance(n, float) else d.get(key, 0) + n
            pinfo.setdefault(i, [None, None, team, None])
            if pinfo[i][2] is None: pinfo[i][2] = team
            nm = names.get(i)
            if nm:
                if pinfo[i][0] is None: pinfo[i][0] = nm
        yds_ = num(row["yards_gained"], int) or 0
        qb_id, rec_id, ru_id = pid(row, "passer_player_id"), pid(row, "receiver_player_id"), pid(row, "rusher_player_id")
        off_td = bool(td_on and not def_td)
        if kind == "pass":
            bump(off_t, qb_id, "pa")
            if flag(row["complete_pass"]):
                bump(off_t, qb_id, "pc"); bump(off_t, qb_id, "py", yds_)
                bump(off_t, rec_id, "rec"); bump(off_t, rec_id, "rcy", yds_)
                if off_td: bump(off_t, qb_id, "pt"); bump(off_t, rec_id, "rct")
            if flag(row["interception"]): bump(off_t, qb_id, "pi")
            bump(off_t, rec_id, "tgt")
        elif kind == "sack":
            bump(off_t, qb_id, "ps")
            for i, _t in sacks: bump(def_t, i, "sk", 1.0)
            for i, _t in halves: bump(def_t, i, "sk", 0.5)
        else:  # run / scramble
            bump(off_t, ru_id or qb_id, "ra"); bump(off_t, ru_id or qb_id, "ruy", yds_)
            if off_td: bump(off_t, ru_id or qb_id, "rut")
        for i, t in tackles + twa: bump(t, i, "ts")
        for i, t in assists: bump(t, i, "ta")
        for i, _t in tfls: bump(def_t, i, "tfl")
        for i, _t in hits: bump(def_t, i, "qbh")
        for i, _t in pds: bump(def_t, i, "pd")
        for i, _t in ints: bump(def_t, i, "int")
        if ints and ret_yds: bump(def_t, ints[0][0], "iry", ret_yds)
        for i, t in ffs: bump(t, i, "ff")
        for i, t in recs_: bump(t, i, "fr")
        if flag(row["fumble_lost"]):
            for i, t in fums[:1]: bump(t or off_t, i, "fl")
        if def_td and td_id: bump(td_team, td_id, "dtd")

        def idl(lst):
            out = [i for i, _t in lst]
            return out or None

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
            # who did what (gsis ids; names/numbers live in the game's "pl" table)
            "qi": qb_id, "ri": rec_id, "ui": ru_id,
            "ii": ints[0][0] if ints else None,
            "ry": ret_yds,
            "rt": pid(row, "return_team") if ints else None,
            "tdp": td_id if td_on else None,
            "dtd": def_td,
            "tk": idl(tackles + twa + assists),
            "sk": idl(sacks + halves),
            "tl": idl(tfls), "qh": idl(hits), "pd": idl(pds),
            "ff": idl(ffs), "fu": idl(fums[:1]), "fr": idl(recs_[:1]),
            "frt": recs_[0][1] if recs_ else None,
            "fry": num(row.get("fumble_recovery_1_yards"), int) if recs_ else None,
            "sf": flag(row.get("safety", "0")),
        }
        involved = set()
        for k_ in ("qi", "ri", "ui", "ii", "tdp"):
            if p.get(k_): involved.add(p[k_])
        for k_ in ("tk", "sk", "tl", "qh", "pd", "ff", "fu", "fr"):
            involved.update(p.get(k_) or [])
        g.setdefault("_ids", {}).setdefault("desc", {}).update(desc_no)
        g["_ids"].setdefault("set", set()).update(involved)
        # The play text prints the number he wore THAT game ("13-C.Rush"); trust it over a roster
        # file that may list a later number.
        for i_ in involved:
            nm_ = names.get(i_)
            if nm_ and nm_ in desc_no:
                g["_ids"].setdefault("num", {})[i_] = desc_no[nm_]
                if (g["week"] or 0) >= last_no.get(i_, (-1, None))[0]:
                    last_no[i_] = (g["week"] or 0, desc_no[nm_])
        # Drop only empty values. Note `0 in (False,)` is True in Python, so a
        # membership test would silently delete real zeros (0 yards, 0 EPA,
        # 0 air yards, an empty backfield) — compare by identity instead.
        g["plays"].append({k: v for k, v in p.items() if not (v is None or v is False or v == "" or v == [])})
        kept += 1

    if kept == 0:
        raise SystemExit("No scrimmage plays found; refusing to write empty data")

    out_dir = os.path.join(out_root, str(season))
    os.makedirs(out_dir, exist_ok=True)
    index_games = []
    teams = set()
    # which team each player was on in each game (from the plays they actually appear in)
    on_team = {}
    for t_, ps_ in stats.items():
        for i_, gm_ in ps_.items():
            for g_ in gm_:
                on_team[(g_, i_)] = t_
    for gid in sorted(games, key=lambda k: (games[k]["week"] or 0, k)):
        g = games[gid]
        ext = g.pop("_ids", {"desc": {}, "set": set()})
        pl = {}
        for i_ in sorted(ext["set"]):
            r_ = roster.get(i_, (None, None, None, None))
            nm = names.get(i_) or r_[0]
            if not nm:
                continue
            jn = ext.get("num", {}).get(i_)
            if jn is None: jn = r_[1] if r_[1] is not None else ext["desc"].get(nm)
            pl[i_] = [nm, jn, on_team.get((gid, i_)) or r_[2], r_[3]]
            if pinfo.get(i_) is not None:
                pinfo[i_][0] = r_[0] or nm
                if pinfo[i_][1] is None: pinfo[i_][1] = jn
                if pinfo[i_][3] is None: pinfo[i_][3] = r_[3]
        if pl:
            g["who"] = pl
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
    # ---- player profile files: one per team, loaded only when a circle is clicked ----
    if players_root:
        pdir = os.path.join(players_root, str(season))
        os.makedirs(pdir, exist_ok=True)
        wk = {gid: games[gid] for gid in games}
        built = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
        n_players = 0
        for team, ps_ in stats.items():
            out_p = {}
            for i_, gm_ in ps_.items():
                info = pinfo.get(i_) or [None, None, team, None]
                r_ = roster.get(i_, (None, None, None, None))
                name = r_[0] or info[0] or names.get(i_)
                if not name:
                    continue
                if i_ in last_no: info[1] = last_no[i_][1]
                elif info[1] is None and r_[1] is not None: info[1] = r_[1]
                log = []
                for g_, st in gm_.items():
                    gm = wk.get(g_)
                    if not gm:
                        continue
                    row_ = dict(st); row_["w"] = gm["week"]; row_["g"] = g_
                    row_["h"] = 1 if gm["home"] == team else 0
                    log.append(row_)
                log.sort(key=lambda r: (r["w"] or 0, r["g"]))
                out_p[i_] = {"n": name, "no": info[1] if info[1] is not None else r_[1], "pos": r_[3] or info[3], "g": log}
            n_players += len(out_p)
            with open(os.path.join(pdir, f"{team}.json"), "w", encoding="utf-8") as fh:
                json.dump({"season": season, "team": team, "builtAt": built,
                           "note": "Run/pass scrimmage plays only (no special teams).", "players": out_p},
                          fh, separators=(",", ":"))
        print(f"players: {n_players} across {len(stats)} teams -> {pdir}")
    print(f"season {season}: {len(index_games)} games, {kept} plays, FTN rows {len(ftn)} -> {out_dir}")


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--season", type=int, required=True)
    ap.add_argument("--pbp", help="local play_by_play CSV (skips download)")
    ap.add_argument("--ftn", help="local ftn_charting CSV (skips download)")
    ap.add_argument("--roster", help="local roster CSV (skips download)")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "..", "data", "plays"))
    ap.add_argument("--players-out", default=None,
                    help="where per-team player files go (default: a 'players' folder next to --out)")
    a = ap.parse_args()
    out = os.path.normpath(a.out)
    players = os.path.normpath(a.players_out) if a.players_out else os.path.join(os.path.dirname(out), "players")
    build(a.season, a.pbp, a.ftn, out, a.roster, players)


if __name__ == "__main__":
    main()

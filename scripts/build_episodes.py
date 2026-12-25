#!/usr/bin/env python3
"""Build one web page per show from data/episodes/*.json, plus the episode list and sitemap.xml.

The Wednesday job writes a data/episodes/<slug>.json for each new episode; the "Update site data" workflow runs this
script, so pages (and pick results, which come from data/picks.json + data/schedule.json) stay current by themselves.
Nothing here is invented: text, quotes and times all come from the JSON. See docs/automation/PLAYBOOK.md.
"""
import glob, html, json, os, re, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SITE = "https://afcnortherners.com/"
NAMES = {"ARI":"Cardinals","ATL":"Falcons","BAL":"Ravens","BUF":"Bills","CAR":"Panthers","CHI":"Bears","CIN":"Bengals","CLE":"Browns",
 "DAL":"Cowboys","DEN":"Broncos","DET":"Lions","GB":"Packers","HOU":"Texans","IND":"Colts","JAX":"Jaguars","KC":"Chiefs","LAC":"Chargers",
 "LAR":"Rams","LV":"Raiders","MIA":"Dolphins","MIN":"Vikings","NE":"Patriots","NO":"Saints","NYG":"Giants","NYJ":"Jets","PHI":"Eagles",
 "PIT":"Steelers","SEA":"Seahawks","SF":"49ers","TB":"Buccaneers","TEN":"Titans","WSH":"Commanders"}
MONTHS = "January February March April May June July August September October November December".split()
REQUIRED = ("videoId", "date", "published", "title", "description", "hosts", "recap", "chapters", "quotes")
E = lambda s: html.escape(str(s), quote=True)
load = lambda p: json.load(open(os.path.join(ROOT, p), encoding="utf-8"))


def clock(s):
    return f"{s//3600}:{s%3600//60:02d}:{s%60:02d}" if s >= 3600 else f"{s//60}:{s%60:02d}"


def nice_date(d):
    y, m, day = d.split("-")
    return f"{MONTHS[int(m)-1]} {int(day)}, {y}"


def write(path, text):
    """Only touch files whose content really changed, so the workflow doesn't commit noise."""
    full = os.path.join(ROOT, path)
    if os.path.exists(full) and open(full, encoding="utf-8").read() == text:
        return
    os.makedirs(os.path.dirname(full), exist_ok=True)
    open(full, "w", encoding="utf-8").write(text)
    print("wrote", path)


def shell(title, desc, path, body, here, image=None, extra=""):
    url, image = SITE + path, image or SITE + "Assets/img/web/share.jpg"
    nav = "".join(f'<a href="{h}"{" aria-current=page" if n == here else ""}>{n}</a>' for h, n in
                  (("/", "Home"), ("/episodes/", "Episodes"), ("/season.html", "Season HQ"), ("/draft.html", "Draft HQ")))
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{E(title)} | AFC Northerners</title>
<meta name="description" content="{E(desc)}">
<link rel="canonical" href="{url}">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="/Assets/img/web/icon-180.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="AFC Northerners">
<meta property="og:title" content="{E(title)}">
<meta property="og:description" content="{E(desc)}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{image}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:site" content="@afcnortherners">
<script async src="https://www.googletagmanager.com/gtag/js?id=G-D45QW183ZD"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){{dataLayer.push(arguments)}}gtag('js',new Date());var afcInt=false;try{{afcInt=localStorage.getItem('afc_internal')==='1'}}catch(e){{}}gtag('config','G-D45QW183ZD',afcInt?{{traffic_type:'internal'}}:{{}});</script>
<link href="https://fonts.googleapis.com/css2?family=Anton&amp;family=Archivo+Narrow:wght@400;700&amp;display=swap" rel="stylesheet">
<link rel="stylesheet" href="/episodes/episodes.css">
{extra}</head>
<body>
<header><div class="wrap"><a class="brand" href="/">AFC NORTHERNERS</a><nav aria-label="Main">{nav}</nav></div></header>
<main class="wrap">
{body}
</main>
<footer><div class="wrap">© AFC Northerners · Live Tuesdays 6:30 PM PT on Twitch and YouTube · Scores via nflverse</div></footer>
</body>
</html>
"""


def game_table(week, sched, picks):
    """The week's AFC North games with each host's pick, graded once the game is final."""
    results = {(g["away"], g["home"]): g for g in sched if g["week"] == week and g.get("afcNorth")}
    games = [g for g in picks if g["week"] == week]
    if not games:
        return ""
    hosts = [h for h in ("Jan", "Chris", "Rob", "Gabe", "Justen", "ChrisD", "Dave") if any(h in g["picks"] for g in games)]
    rows, unsure = [], False
    for g in games:
        r = results.get((g["away"], g["home"]), {})
        final = r.get("completed")
        label = f'{NAMES[g["away"]]} at {NAMES[g["home"]]}'
        if final:
            label += f'<br><span class="sc">Final: {r["awayScore"]}-{r["homeScore"]}</span>'
        cells = ""
        for h in hosts:
            p = g["picks"].get(h)
            if not p:
                cells += "<td>No pick</td>"
                continue
            mark = ""
            if final and (r["winner"] != "TIE" or p == "TIE"):
                mark = ' <span class="ok">✓ right</span>' if p == r["winner"] else ' <span class="no">✗ wrong</span>'
            q = "?" if h in g.get("unconfirmed", []) else ""
            unsure = unsure or bool(q)
            score = g.get("scores", {}).get(h, "")
            cells += f'<td>{"Tie" if p == "TIE" else NAMES[p]}{q}{mark}' + (f'<br><span class="sc">{E(score)}</span>' if score else "") + "</td>"
        rows.append(f"<tr><th scope=row>{label}</th>{cells}</tr>")
    head = "".join(f"<th scope=col>{'Chris D' if h == 'ChrisD' else h}</th>" for h in hosts)
    note = '<p class="note">? = heard on the show and not double-checked yet. <a href="/season.html">See the season standings for every host</a>.</p>' if unsure \
        else '<p class="note"><a href="/season.html">See the season standings for every host</a>.</p>'
    return f'<h2>The picks for Week {week}</h2>\n<div class="scroll" tabindex="0" role="region" aria-label="Week {week} picks"><table><thead><tr><th scope=col>Game</th>{head}</tr></thead><tbody>{"".join(rows)}</tbody></table></div>\n{note}'


def episode_page(slug, ep, sched, picks, teams):
    vid, path = ep["videoId"], f"episodes/{slug}.html"
    yt = lambda t: f"https://www.youtube.com/watch?v={vid}&t={t}s"
    jump = lambda t, inner, cls="": f'<a{cls} data-t="{t}" href="{E(yt(t))}">{inner}</a>'
    chapters = "".join("<li>" + jump(t, f'<span class="time">{clock(t)}</span><span>{E(n)}</span>') + "</li>" for t, n in ep["chapters"])
    quotes = "".join(f'<figure class="quote" style="--tc:var(--{teams.get(q["who"], "")})"><blockquote>“{E(q["text"])}”</blockquote>'
                     f'<figcaption><b>{E(q["who"])}</b> {E(q["about"])}<br>{jump(q["t"], "▶ Hear it at " + clock(q["t"]))}</figcaption></figure>' for q in ep["quotes"])
    scores = ""
    if ep.get("scoresWeek"):
        done = [g for g in sched if g["week"] == ep["scoresWeek"] and g.get("afcNorth") and g.get("completed")]
        scores = '<h2>The scores</h2><ul class="chapters">' + "".join(
            f'<li><a href="/season.html"><span>{NAMES[g["away"]]} {g["awayScore"]}, {NAMES[g["home"]]} {g["homeScore"]}</span></a></li>' for g in done) + "</ul>" if done else ""
    ld = {"@context": "https://schema.org", "@type": "VideoObject", "name": ep["title"], "description": ep["description"],
          "thumbnailUrl": [f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"], "uploadDate": ep["published"],
          "embedUrl": f"https://www.youtube.com/embed/{vid}", "contentUrl": f"https://www.youtube.com/watch?v={vid}",
          "publisher": {"@type": "Organization", "name": "AFC Northerners", "url": SITE}}
    names = ep["hosts"]
    who = names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]
    body = f"""<h1>{E(ep["title"])}</h1>
<p class="meta">{nice_date(ep["date"])} · With {E(who)}</p>
<div class="player" id="player"><iframe id="yt" title="{E(ep["title"])}" src="https://www.youtube.com/embed/{vid}?start={ep.get("start", 0)}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe></div>
<div class="recap"><h2>What happened</h2>{"".join(f"<p>{E(p)}</p>" for p in ep["recap"])}</div>
<h2>Jump to the good part</h2>
<ul class="chapters">{chapters}</ul>
<h2>Best lines</h2>
<div class="quotes">{quotes}</div>
<p class="note">Quotes are lightly cleaned up for reading. Tap one to hear the real thing.</p>
{scores}
{game_table(ep.get("picksWeek"), sched, picks) if ep.get("picksWeek") else ""}
<div class="cta"><a class="btn red" href="https://www.youtube.com/@afcnorthernersshow?sub_confirmation=1">Subscribe on YouTube</a><a class="btn" href="/#newsletter">Get 6-Pack Friday</a><a class="btn" href="/episodes/">All episodes</a></div>
<script>
// Chapter and quote links move the player on this page. Without JavaScript they open YouTube at the right second.
document.querySelectorAll('a[data-t]').forEach(function(a){{a.addEventListener('click',function(e){{
 if(e.metaKey||e.ctrlKey||e.shiftKey)return;e.preventDefault();
 document.getElementById('yt').src='https://www.youtube.com/embed/{vid}?autoplay=1&start='+a.dataset.t;
 document.getElementById('player').scrollIntoView({{block:'center'}});
 gtag('event','episode_jump',{{episode:'{slug}'}});
}})}});
</script>"""
    return path, shell(ep["title"], ep["description"], path, body, "", f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                       '<script type="application/ld+json">' + json.dumps(ld, ensure_ascii=False).replace("</", "<\\/") + "</script>\n")


def main():
    sched, pk = load("data/schedule.json"), load("data/picks.json")
    sched = sched if isinstance(sched, list) else sched["games"]
    teams = {h["name"]: h["team"] for h in pk["hosts"]}
    eps = []
    for f in sorted(glob.glob(os.path.join(ROOT, "data/episodes/*.json"))):
        slug = os.path.basename(f)[:-5]
        try:
            ep = json.load(open(f, encoding="utf-8"))
            missing = [k for k in REQUIRED if not ep.get(k)]
            if missing or not re.fullmatch(r"[a-z0-9-]+", slug) or not re.fullmatch(r"[\w-]{11}", ep["videoId"]):
                raise ValueError(f"missing or bad fields: {missing or 'slug/videoId'}")
            write(*episode_page(slug, ep, sched, pk["games"], teams))
            eps.append((ep["date"], ep["published"], slug, ep))
        except Exception as e:               # one bad file must not take the other pages down
            print(f"::warning::skipped episode {slug}: {e}")
    if not eps:
        sys.exit("no episodes built")
    eps.sort(key=lambda x: (x[0], x[1]), reverse=True)
    cards = "".join(f'<a class="card" href="/episodes/{s}.html"><img src="https://i.ytimg.com/vi/{e["videoId"]}/hqdefault.jpg" alt="" loading="lazy" width="480" height="360">'
                    f'<div><h2>{E(e["title"])}</h2><p>{nice_date(d)}</p><p>{E(e["description"])}</p></div></a>' for d, _, s, e in eps)
    desc = "Recaps, best lines and picks from every AFC Northerners show, with links straight to the moment."
    write("episodes/index.html", shell("Episodes", desc, "episodes/", f'<h1>Every episode</h1><p class="meta">Recaps, best lines and picks, with links straight to the moment.</p><div class="list">{cards}</div>', "Episodes"))
    urls = ["", "season.html", "draft.html", "episodes/"] + [f"episodes/{s}.html" for _, _, s, _ in eps]
    write("sitemap.xml", '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
          "".join(f"<url><loc>{SITE}{u}</loc></url>\n" for u in urls) + "</urlset>\n")


if __name__ == "__main__":
    main()

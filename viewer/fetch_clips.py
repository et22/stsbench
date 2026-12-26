"""Download the natural clips listed in clips.csv from Wikimedia Commons.

c01 to c46 are the longer clips: the 480p transcode (the original where there is none), first 24 s,
kept in cache/clips/.
v0001 and up are the 2,000 videos of the five-frame set: only about the first 6 s of the 240p
transcode are fetched (a range request), and four five-frame windows of the model's 64 x 64 input
are kept in cache/five/, skipping the first second.

Licence and author come from Commons at download time; only CC0, public domain, CC BY and CC BY-SA
files are used. They are written to results/clips.csv and results/videos.csv, which the page shows
as credits. Files that have left Commons are skipped. A run that was cut off resumes.

Run: python3 fetch_clips.py [--videos 2000]
"""

import argparse
import csv
import html
import json
import re
import subprocess
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from stsviewer.frames import decode
from stsviewer.model import CACHE, N_FRAMES, RESULTS, VIEWER

API = "https://commons.wikimedia.org/w/api.php?"
AGENT = "stsbench-viewer/1.0 (https://github.com/et22/stsbench)"
LICENCES = re.compile(r"CC0|Public domain|PD[\w -]*|CC BY(-SA)? \d\.\d( \w+)?", re.IGNORECASE)
LONG = ("480p.vp9.webm", "360p.vp9.webm", "480p.webm", "360p.webm", None)  # None: the original
SHORT = ("240p.vp9.webm", "360p.vp9.webm", "480p.vp9.webm")
WINDOWS = 4  # five-frame windows per video
FIELDS = ["id", "title", "page", "license", "license_url", "author"]


def commons(titles: list[str]) -> dict:
    """Commons' record of up to 50 files, by the title asked for."""
    query = {
        "action": "query",
        "titles": "|".join(titles),
        "redirects": 1,
        "prop": "videoinfo",
        "viprop": "url|extmetadata|derivatives",
        "viextmetadatafilter": "LicenseShortName|LicenseUrl|Artist|Restrictions",
        "format": "json",
    }
    request = urllib.request.Request(
        API + urllib.parse.urlencode(query), headers={"User-Agent": AGENT}
    )
    for attempt in range(1, 7):
        try:
            with urllib.request.urlopen(request, timeout=60) as r:
                found = json.load(r)["query"]
            break
        except (OSError, KeyError) as e:  # 429, a dropped connection, or an API error answer
            print("  Commons:", e, "- waiting")
            time.sleep(10 * attempt)
    else:
        raise SystemExit("Commons does not answer, try again later")
    time.sleep(1)
    now = {t: t for t in titles}
    for step in ("normalized", "redirects"):
        moved = {m["from"]: m["to"] for m in found.get(step, [])}
        now = {t: moved.get(n, n) for t, n in now.items()}
    pages = {p["title"]: p["videoinfo"][0] for p in found["pages"].values() if p.get("videoinfo")}
    return {t: pages[n] for t, n in now.items() if n in pages}


def usable(row: dict, info: dict | None, transcodes: tuple) -> dict | None:
    """The credits of one file and where to download it, or None."""
    meta = {k: v["value"] for k, v in (info or {}).get("extmetadata", {}).items()}
    licence = meta.get("LicenseShortName", "").strip()
    files = {d.get("transcodekey"): d for d in (info or {}).get("derivatives", [])}
    file = next((files[k] for k in transcodes if k in files), None)
    if not LICENCES.fullmatch(licence) or meta.get("Restrictions") or file is None:
        print(f"{row['id']}: {row['title']} is not on Commons any more, or not usable")
        return None
    author = html.unescape(re.sub(r"<[^>]+>", " ", meta.get("Artist", "")))
    return {
        "id": row["id"],
        "title": row["title"].removeprefix("File:"),
        "page": info["descriptionurl"],
        "license": licence,
        "license_url": meta.get("LicenseUrl", ""),
        "author": " ".join(author.split()) or "unknown",
        "src": file["src"],
        "bandwidth": int(file.get("bandwidth") or 600_000),
    }


def curl(url: str, path, *options: str) -> bool:
    path.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(1, 5):
        cmd = ["curl", "-fsSL", "-A", AGENT, "-o", str(path), *options, url]
        done = subprocess.run(cmd, capture_output=True, text=True)
        if done.returncode == 0:
            return True
        if re.search(r"\b(404|416)\b", done.stderr):
            break
        time.sleep(20 * attempt)
    return False


def fetch_long(r: dict) -> bool:
    out = CACHE / "clips" / f"{r['id']}.webm"
    if out.exists():
        return True
    full, cut = CACHE / f"{r['id']}.full.webm", CACHE / f"{r['id']}.cut.webm"
    if not curl(r["src"], full):
        return False
    cmd = ["ffmpeg", "-v", "error", "-y", "-i", str(full), "-t", "24", "-an", "-c", "copy"]
    subprocess.run([*cmd, str(cut)], check=True)
    out.parent.mkdir(exist_ok=True)
    cut.rename(out)
    full.unlink()
    return True


def fetch_short(r: dict) -> bool:
    out = CACHE / "five" / f"{r['id']}.npy"
    if out.exists():
        return True
    part = CACHE / "five" / f"{r['id']}.part.webm"
    size = min(1_000_000, int(r["bandwidth"] * 6 / 8 * 1.3) + 40_000)
    frames = decode(part, cut_short=True) if curl(r["src"], part, "-r", f"0-{size}") else []
    part.unlink(missing_ok=True)
    skip = 24 if len(frames) >= 24 + WINDOWS * 10 else 0
    last = len(frames) - N_FRAMES
    if last - skip < (WINDOWS - 1) * N_FRAMES:
        return False
    starts = np.linspace(skip, last, WINDOWS).round().astype(int)
    np.save(out, np.stack([frames[s : s + N_FRAMES] for s in starts]))
    return True


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--videos", type=int, default=2000, help="size of the five-frame set")
    args = ap.parse_args()
    with (VIEWER / "clips.csv").open(encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    long = [r for r in rows if r["id"][0] == "c"]
    short = [r for r in rows if r["id"][0] == "v"]
    # A smaller set is spread evenly over the list, which is grouped by subject.
    keep = np.unique(np.linspace(0, len(short) - 1, min(args.videos, len(short))).astype(int))
    short = [short[i] for i in keep]
    RESULTS.mkdir(exist_ok=True)
    for name, wanted, transcodes, fetch in (
        ("clips", long, LONG, fetch_long),
        ("videos", short, SHORT, fetch_short),
    ):
        got = []
        with ThreadPoolExecutor(3) as pool:
            for i in range(0, len(wanted), 50):
                block = wanted[i : i + 50]
                info = commons([r["title"] for r in block])
                found = [usable(r, info.get(r["title"]), transcodes) for r in block]
                found = [r for r in found if r]
                for r, ok in zip(found, pool.map(fetch, found)):
                    if ok:
                        got.append(r)
                    else:
                        print(f"{r['id']}: {r['title']} could not be downloaded or is too short")
                print(f"{name}: {len(got)} of {len(wanted)}", flush=True)
        with (RESULTS / f"{name}.csv").open("w", newline="", encoding="utf-8") as f:
            out = csv.DictWriter(f, FIELDS, extrasaction="ignore")
            out.writeheader()
            out.writerows(got)


if __name__ == "__main__":
    main()

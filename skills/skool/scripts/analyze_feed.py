#!/usr/bin/env python3
"""Analítica local del feed de una comunidad de Skool (capa de valor de la skill `skool`).

Lee un JSON con los posts (array, o {"posts":[...]}) tal como los devuelve `skool_feed` y permite
rankear por engagement, filtrar por palabra clave y por fecha. Sin dependencias externas (stdlib).

Campos esperados (alias tolerantes):
  content|text|title  ·  upvotes|likes|reactions  ·  comments|num_comments  ·  createdAt|date  ·  slug|url

Uso:
  analyze_feed.py feed.json --rank engagement --top 5
  analyze_feed.py feed.json --keyword "cliente"
  analyze_feed.py feed.json --from 2026-06-01 --to 2026-06-30
"""
import argparse
import json
import sys
from datetime import date, datetime

UP_KEYS = ("upvotes", "likes", "reactions", "num_likes")
COMMENT_KEYS = ("comments", "num_comments", "comment_count")
TEXT_KEYS = ("content", "text", "title", "body")
DATE_KEYS = ("createdAt", "created_at", "date", "posted_at", "published")
URL_KEYS = ("url", "link", "slug", "permalink")


def _first_int(post, keys):
    for k in keys:
        v = post.get(k)
        if v is None:
            continue
        try:
            return int(v)
        except (TypeError, ValueError):
            continue
    return 0


def _first_str(post, keys, default=""):
    for k in keys:
        v = post.get(k)
        if isinstance(v, str) and v.strip():
            return v.strip()
    return default


def _parse_date(raw):
    if not raw:
        return None
    s = str(raw).strip()
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).date()
    except ValueError:
        pass
    for fmt in ("%Y-%m-%d", "%Y/%m/%d", "%d-%m-%Y", "%d/%m/%Y"):
        try:
            return datetime.strptime(s[:10], fmt).date()
        except ValueError:
            continue
    return None


def normalize(post):
    up = _first_int(post, UP_KEYS)
    com = _first_int(post, COMMENT_KEYS)
    return {
        "text": _first_str(post, TEXT_KEYS),
        "upvotes": up,
        "comments": com,
        "engagement": up + com,
        "date": _parse_date(_first_str(post, DATE_KEYS)),
        "url": _first_str(post, URL_KEYS),
    }


def load(path):
    with open(path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    if isinstance(data, dict):
        for k in ("posts", "data", "items", "results"):
            if isinstance(data.get(k), list):
                data = data[k]
                break
    if not isinstance(data, list):
        sys.exit("Error: el JSON debe ser un array de posts (o {posts:[...]}).")
    return [normalize(p) for p in data if isinstance(p, dict)]


def snippet(text, n=90):
    text = " ".join(text.split())
    return text[:n] + ("…" if len(text) > n else "")


def show(posts, header):
    print(f"\n{header}  ({len(posts)} posts)")
    print("-" * 72)
    for i, p in enumerate(posts, 1):
        d = p["date"].isoformat() if p["date"] else "????-??-??"
        print(f"{i:>2}. [{d}] eng={p['engagement']:<5} (up {p['upvotes']} · com {p['comments']})")
        print(f"    {snippet(p['text'])}")
        if p["url"]:
            print(f"    {p['url']}")
    print()


def main():
    ap = argparse.ArgumentParser(description="Analítica del feed de Skool (local).")
    ap.add_argument("json_file", help="JSON con el array de posts (salida de skool_feed).")
    ap.add_argument("--rank", choices=["engagement", "upvotes", "comments"], help="Rankear por métrica (desc).")
    ap.add_argument("--top", type=int, default=5, help="Cuántos mostrar al rankear (def 5).")
    ap.add_argument("--keyword", help="Filtrar posts que contengan esta palabra (case-insensitive).")
    ap.add_argument("--from", dest="date_from", help="Desde YYYY-MM-DD.")
    ap.add_argument("--to", dest="date_to", help="Hasta YYYY-MM-DD.")
    args = ap.parse_args()

    posts = load(args.json_file)
    if not posts:
        sys.exit("No hay posts que analizar.")

    if args.keyword:
        kw = args.keyword.lower()
        posts = [p for p in posts if kw in p["text"].lower()]

    if args.date_from or args.date_to:
        df = _parse_date(args.date_from) or date.min
        dt = _parse_date(args.date_to) or date.max
        posts = [p for p in posts if p["date"] and df <= p["date"] <= dt]

    if not posts:
        sys.exit("Ningún post cumple los filtros.")

    if args.rank:
        posts = sorted(posts, key=lambda p: p[args.rank], reverse=True)[: args.top]
        show(posts, f"Top {len(posts)} por {args.rank}")
    else:
        total = sum(p["engagement"] for p in posts)
        show(posts, "Posts (orden original)")
        print(f"Resumen: {len(posts)} posts · engagement total {total} · media {total/len(posts):.1f}")


if __name__ == "__main__":
    main()

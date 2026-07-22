#!/usr/bin/env python3
"""Formatea eventos del calendario de Skool en una agenda legible (capa de valor de la skill `skool`).

Lee un JSON (array de eventos, o {"events":[...]}) tal como lo devuelve `skool_calendar` y lo
presenta como agenda / próximas-N-reuniones. Sin dependencias externas (solo stdlib).

Campos esperados (alias tolerantes):
  title|name  ·  start|startTime|start_time  ·  end|endTime|end_time  ·  description|desc|notes
  timezone|tz  ·  location  ·  url

Uso:
  format_calendar.py events.json --next 5
  format_calendar.py events.json --from 2026-07-01 --to 2026-07-31
  format_calendar.py events.json --agenda
"""
import argparse
import json
import sys
from datetime import datetime, date, timezone

TITLE_KEYS = ("title", "name", "label")
START_KEYS = ("start", "startTime", "start_time", "startAt", "start_at")
END_KEYS = ("end", "endTime", "end_time", "endAt", "end_at")
DESC_KEYS = ("description", "desc", "notes", "body")
TZ_KEYS = ("timezone", "tz")
URL_KEYS = ("url", "link", "meeting_url", "join_url")

DAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"]
MONTHS = ["", "ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]


def _first(ev, keys, default=""):
    for k in keys:
        v = ev.get(k)
        if isinstance(v, str) and v.strip():
            return v.strip()
        if v not in (None, ""):
            return v
    return default


def _parse_dt(raw):
    if raw in (None, ""):
        return None
    if isinstance(raw, (int, float)):  # epoch (s o ms)
        ts = raw / 1000 if raw > 1e11 else raw
        return datetime.fromtimestamp(ts, tz=timezone.utc)
    s = str(raw).strip()
    try:
        return datetime.fromisoformat(s)  # maneja offset +02:00
    except ValueError:
        for fmt in ("%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
            try:
                return datetime.strptime(s[:19], fmt)
            except ValueError:
                continue
    return None


def normalize(ev):
    return {
        "title": _first(ev, TITLE_KEYS, "(sin título)"),
        "start": _parse_dt(_first(ev, START_KEYS, None)),
        "end": _parse_dt(_first(ev, END_KEYS, None)),
        "desc": _first(ev, DESC_KEYS),
        "tz": _first(ev, TZ_KEYS),
        "url": _first(ev, URL_KEYS),
    }


def load(path):
    with open(path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    if isinstance(data, dict):
        for k in ("events", "data", "items", "results"):
            if isinstance(data.get(k), list):
                data = data[k]
                break
    if not isinstance(data, list):
        sys.exit("Error: el JSON debe ser un array de eventos (o {events:[...]}).")
    evs = [normalize(e) for e in data if isinstance(e, dict)]
    return [e for e in evs if e["start"]]


def fmt_when(ev):
    s = ev["start"]
    when = f"{DAYS[s.weekday()]} {s.day} {MONTHS[s.month]} · {s:%H:%M}"
    if ev["end"]:
        when += f"–{ev['end']:%H:%M}"
    return when


def show(events, header):
    print(f"\n{header}  ({len(events)} eventos)")
    print("-" * 72)
    last_day = None
    for e in events:
        day = e["start"].date()
        if day != last_day:
            last_day = day
        print(f"• {fmt_when(e)}  {e['title']}")
        if e["desc"]:
            d = " ".join(e["desc"].split())
            print(f"    {d[:110]}{'…' if len(d) > 110 else ''}")
        if e["url"]:
            print(f"    {e['url']}")
    print()


def main():
    ap = argparse.ArgumentParser(description="Formatea el calendario de Skool en una agenda.")
    ap.add_argument("json_file", help="JSON con el array de eventos (salida de skool_calendar).")
    ap.add_argument("--next", type=int, help="Mostrar solo las próximas N reuniones (desde hoy).")
    ap.add_argument("--from", dest="date_from", help="Desde YYYY-MM-DD.")
    ap.add_argument("--to", dest="date_to", help="Hasta YYYY-MM-DD.")
    ap.add_argument("--agenda", action="store_true", help="Todos los eventos, orden cronológico.")
    args = ap.parse_args()

    events = sorted(load(args.json_file), key=lambda e: e["start"])
    now = datetime.now(tz=events[0]["start"].tzinfo) if events and events[0]["start"].tzinfo else datetime.now()

    if args.date_from or args.date_to:
        lo = _parse_dt(args.date_from) if args.date_from else None
        hi = _parse_dt(args.date_to) if args.date_to else None
        def in_range(e):
            d = e["start"].date()
            if lo and d < lo.date():
                return False
            if hi and d > hi.date():
                return False
            return True
        events = [e for e in events if in_range(e)]
        show(events, "Eventos en el rango")
    elif args.next:
        upcoming = [e for e in events if e["start"] >= now]
        show(upcoming[: args.next], f"Próximas {args.next} reuniones")
    else:
        show(events, "Agenda")


if __name__ == "__main__":
    main()

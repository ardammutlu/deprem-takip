"""Deprem veri kaynakları: AFAD (asıl) ve EMSC (yedek)."""

from __future__ import annotations

import gzip
import json
import time
from collections.abc import Callable
from datetime import datetime, timedelta
from http.client import HTTPException
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from .geo import nearest_province
from .model import Event, parse_utc

AFAD_URL = "https://deprem.afad.gov.tr/apiv2/event/filter"
EMSC_URL = "https://www.seismicportal.eu/fdsnws/event/1/query"
BOUNDS = {"minlat": 35.0, "maxlat": 43.0, "minlon": 25.0, "maxlon": 45.5}
LIMIT = 10_000
CHUNK = timedelta(days=7)
NEAR_KM = 120
ATTEMPTS = 3
RETRY_WAIT = 5  # saniye


class SourceError(RuntimeError):
    """Kaynak yanıt vermedi ya da yanıtı kullanılamaz."""


def _get_json(url: str, params: dict) -> object:
    # EMSC sıkıştırılmamış büyük yanıtları çok yavaş gönderiyor; gzip şart.
    request = Request(
        f"{url}?{urlencode(params)}",
        headers={"User-Agent": "deprem-takip", "Accept-Encoding": "gzip"},
    )
    for attempt in range(1, ATTEMPTS + 1):
        try:
            with urlopen(request, timeout=60) as response:
                body = response.read()
                if response.headers.get("Content-Encoding") == "gzip":
                    body = gzip.decompress(body)
            return json.loads(body)
        except (OSError, EOFError, HTTPException, ValueError) as error:
            if attempt == ATTEMPTS:
                raise SourceError(f"{url}: {error}") from error
            time.sleep(RETRY_WAIT * attempt)


def in_bounds(event: Event) -> bool:
    return (
        BOUNDS["minlat"] <= event.lat <= BOUNDS["maxlat"]
        and BOUNDS["minlon"] <= event.lon <= BOUNDS["maxlon"]
    )


def parse_afad(payload: object) -> list[Event]:
    if not isinstance(payload, list):
        raise SourceError("AFAD yanıtı liste değil")
    return [
        Event(
            id=f"afad-{item['eventID']}",
            time=parse_utc(item["date"]),
            lat=float(item["latitude"]),
            lon=float(item["longitude"]),
            depth=float(item["depth"]),
            mag=float(item["magnitude"]),
            magtype=item["type"],
            place=item["location"],
            province=(item["province"] or "") if item["country"] == "Türkiye" else "",
            source="AFAD",
        )
        for item in payload
    ]


def parse_emsc(payload: object) -> list[Event]:
    if not isinstance(payload, dict) or "features" not in payload:
        raise SourceError("EMSC yanıtı beklenen biçimde değil")
    events = []
    for feature in payload["features"]:
        p = feature["properties"]
        if p["evtype"] != "ke":  # yalnızca bilinen depremler (patlatma vb. değil)
            continue
        name, km = nearest_province(p["lat"], p["lon"])
        near = km <= NEAR_KM
        in_turkey = near and "TURKEY" in p["flynn_region"]
        events.append(
            Event(
                id=f"emsc-{p['unid']}",
                time=parse_utc(p["time"]).replace(microsecond=0),
                lat=p["lat"],
                lon=p["lon"],
                depth=p["depth"],
                mag=p["mag"],
                magtype=p["magtype"].upper(),
                place=f"{name} yakınları" if near else p["flynn_region"].title(),
                province=name if in_turkey else "",
                source="EMSC",
            )
        )
    return events


def fetch_afad(start: datetime, end: datetime) -> object:
    return _get_json(
        AFAD_URL,
        {
            "start": start.strftime("%Y-%m-%dT%H:%M:%S"),
            "end": end.strftime("%Y-%m-%dT%H:%M:%S"),
            "orderby": "time",
            "limit": LIMIT,
        },
    )


def fetch_emsc(start: datetime, end: datetime) -> object:
    return _get_json(
        EMSC_URL,
        {
            "format": "json",
            "start": start.strftime("%Y-%m-%dT%H:%M:%S"),
            "end": end.strftime("%Y-%m-%dT%H:%M:%S"),
            "limit": LIMIT,
            **BOUNDS,
        },
    )


SOURCES: list[tuple[str, Callable, Callable]] = [
    ("AFAD", fetch_afad, parse_afad),
    ("EMSC", fetch_emsc, parse_emsc),
]


def _fetch_all(fetch: Callable, parse: Callable, start: datetime, end: datetime) -> list[Event]:
    found: dict[str, Event] = {}
    cursor = start
    while cursor < end:
        stop = min(cursor + CHUNK, end)
        try:
            events = parse(fetch(cursor, stop))
        except (KeyError, TypeError, ValueError, AttributeError) as error:
            raise SourceError(f"yanıt çözümlenemedi: {error!r}") from error
        # Bölgede her gün onlarca deprem kaydedilir; boş yanıt arıza demektir.
        if not events and stop - cursor >= timedelta(days=1):
            raise SourceError(f"{cursor:%Y-%m-%d} için boş yanıt")
        if len(events) >= LIMIT:
            raise SourceError(f"{cursor:%Y-%m-%d} için kayıt sınırı aşıldı")
        found.update((e.id, e) for e in events if in_bounds(e) and start <= e.time <= end)
        cursor = stop
    return list(found.values())


def collect(start: datetime, end: datetime, sources=None) -> tuple[str, list[Event]]:
    """Çalışan ilk kaynaktan [start, end] aralığını getirir."""
    errors = []
    for name, fetch, parse in sources or SOURCES:
        try:
            return name, _fetch_all(fetch, parse, start, end)
        except SourceError as error:
            errors.append(f"{name}: {error}")
            print(f"uyarı: {errors[-1]}")
    raise SourceError("hiçbir kaynak çalışmadı: " + "; ".join(errors))

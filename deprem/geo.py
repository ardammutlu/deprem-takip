"""Koordinattan en yakın il merkezini bulma."""

from __future__ import annotations

import json
from functools import lru_cache
from math import asin, cos, radians, sin, sqrt
from pathlib import Path

PROVINCES_FILE = Path(__file__).resolve().parent.parent / "site" / "iller.json"
EARTH_RADIUS_KM = 6371.0


def distance_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """İki nokta arasındaki büyük daire uzaklığı (haversine)."""
    dlat, dlon = radians(lat2 - lat1), radians(lon2 - lon1)
    a = sin(dlat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_KM * asin(sqrt(a))


@lru_cache(maxsize=1)
def provinces() -> list[tuple[str, float, float]]:
    return [tuple(p) for p in json.loads(PROVINCES_FILE.read_text(encoding="utf-8"))]


def nearest_province(lat: float, lon: float) -> tuple[str, float]:
    """(il adı, il merkezine uzaklık km) döndürür."""
    return min(
        ((name, distance_km(lat, lon, plat, plon)) for name, plat, plon in provinces()),
        key=lambda item: item[1],
    )

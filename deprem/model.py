"""Kaynaktan bağımsız deprem kaydı."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone

TIME_FORMAT = "%Y-%m-%dT%H:%M:%SZ"


def parse_utc(text: str) -> datetime:
    """ISO 8601 metnini UTC'ye çevirir; saat dilimi yoksa UTC kabul eder."""
    value = datetime.fromisoformat(text.strip().replace("Z", "+00:00"))
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


@dataclass(frozen=True)
class Event:
    id: str
    time: datetime
    lat: float
    lon: float
    depth: float
    mag: float
    magtype: str
    place: str
    province: str
    source: str

    def to_row(self) -> dict[str, str]:
        return {
            "id": self.id,
            "time": self.time.strftime(TIME_FORMAT),
            "lat": f"{self.lat:.4f}",
            "lon": f"{self.lon:.4f}",
            "depth": f"{self.depth:.1f}",
            "mag": f"{self.mag:.1f}",
            "magtype": self.magtype,
            "place": self.place,
            "province": self.province,
            "source": self.source,
        }

    @classmethod
    def from_row(cls, row: dict[str, str]) -> "Event":
        return cls(
            id=row["id"],
            time=parse_utc(row["time"]),
            lat=float(row["lat"]),
            lon=float(row["lon"]),
            depth=float(row["depth"]),
            mag=float(row["mag"]),
            magtype=row["magtype"],
            place=row["place"],
            province=row["province"],
            source=row["source"],
        )

"""Aylık CSV arşivi ve sitenin okuduğu index.json."""

from __future__ import annotations

import csv
import json
from collections import defaultdict
from dataclasses import fields
from datetime import datetime
from pathlib import Path

from .model import TIME_FORMAT, Event

COLUMNS = [f.name for f in fields(Event)]


def read_month(path: Path) -> list[Event]:
    if not path.exists():
        return []
    with path.open(encoding="utf-8", newline="") as file:
        return [Event.from_row(row) for row in csv.DictReader(file)]


def write_month(path: Path, events: list[Event]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, COLUMNS, lineterminator="\n")
        writer.writeheader()
        writer.writerows(e.to_row() for e in sorted(events, key=lambda e: (e.time, e.id)))


def _months(start: datetime, end: datetime) -> list[str]:
    result, year, month = [], start.year, start.month
    while (year, month) <= (end.year, end.month):
        result.append(f"{year}-{month:02d}")
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)
    return result


def replace_window(data_dir: Path, events: list[Event], start: datetime, end: datetime) -> bool:
    """[start, end] aralığındaki kayıtları ``events`` ile değiştirir.

    Ekleme yerine değiştirme yapıldığı için sonradan düzeltilen büyüklükler
    güncellenir, geri çekilen kayıtlar silinir ve kaynak değişince aynı deprem
    iki kez sayılmaz. Arşiv değiştiyse True döner.

    Kaynak istenen aralığın başını artık sunmuyor olabilir (AFAD'ın yalnızca son
    birkaç günü verdiği oldu). Gelen ilk depremden öncesi bu yüzden silinmez; yoksa
    arşiv her çalışmada en eski gününden başlayarak eksilirdi.
    """
    if not events:
        return False
    start = max(start, min(e.time for e in events))
    ids = {e.id for e in events}
    fresh = defaultdict(list)
    for event in events:
        fresh[f"{event.time:%Y-%m}"].append(event)
    changed = False
    for month in _months(start, end):
        path = data_dir / f"{month}.csv"
        before = path.read_bytes() if path.exists() else None
        # Saati düzeltilip aralığa giren kaydın eski hali de kalmasın.
        kept = [e for e in read_month(path) if not start <= e.time <= end and e.id not in ids]
        merged = kept + fresh[month]
        if before is None and not merged:
            continue
        write_month(path, merged)
        changed |= path.read_bytes() != before
    return changed


def write_index(data_dir: Path, updated: datetime, source: str) -> None:
    months = []
    for path in sorted(data_dir.glob("????-??.csv")):
        events = read_month(path)
        if events:
            months.append(
                {"month": path.stem, "count": len(events), "max_mag": max(e.mag for e in events)}
            )
    index = {"updated": updated.strftime(TIME_FORMAT), "source": source, "months": months}
    (data_dir / "index.json").write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")

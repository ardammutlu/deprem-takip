"""Komut satırı: ``python -m deprem [--days N | --since YYYY-AA-GG [--until ZAMAN]]``."""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .feed import write_feed
from .model import TIME_FORMAT, parse_utc
from .sources import collect
from .store import replace_window, write_index

DATA_DIR = Path(__file__).resolve().parent.parent / "site" / "data"


def _last_update(data_dir: Path) -> tuple[datetime, str] | None:
    """index.json'daki son güncelleme zamanı ve kaynağı; dosya yoksa None."""
    path = data_dir / "index.json"
    if not path.exists():
        return None
    index = json.loads(path.read_text(encoding="utf-8"))
    return parse_utc(index["updated"]), index["source"]


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="deprem", description="Deprem arşivini günceller.")
    window = parser.add_mutually_exclusive_group()
    window.add_argument("--days", type=int, default=7, help="son kaç gün yenilensin (varsayılan: 7)")
    window.add_argument("--since", type=parse_utc, help="bu tarihten bugüne kadar getir")
    parser.add_argument(
        "--until", type=parse_utc,
        help="--since ile: bu zamana kadar getir (arşivdeki eski bir boşluğu doldurmak için)",
    )
    parser.add_argument("--out", type=Path, default=DATA_DIR, help="veri klasörü")
    args = parser.parse_args(argv)

    now = datetime.now(timezone.utc).replace(microsecond=0)
    if args.until and not args.since:
        parser.error("--until yalnızca --since ile kullanılır")
    if args.until and args.until > now:
        parser.error("bitiş gelecekte olamaz")
    end = args.until or now
    start = args.since or end - timedelta(days=args.days)
    if start >= end:
        parser.error(f"başlangıç bitişten ({end.strftime(TIME_FORMAT)}) önce olmalı")

    source, events = collect(start, end)
    if replace_window(args.out, events, start, end):
        # Eski bir aralığı doldurmak arşivi bugüne getirmez; son güncelleme bilgisi değişmez.
        updated, origin = (_last_update(args.out) if args.until else None) or (now, source)
        write_index(args.out, updated, origin)
        write_feed(args.out, updated)
        print(f"{source}: {len(events)} deprem, arşiv güncellendi")
    else:
        print(f"{source}: {len(events)} deprem, değişiklik yok")


if __name__ == "__main__":
    main()

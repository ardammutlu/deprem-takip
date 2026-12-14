"""Komut satırı: ``python -m deprem [--days N | --since YYYY-AA-GG]``."""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .model import parse_utc
from .sources import collect
from .store import replace_window, write_index

DATA_DIR = Path(__file__).resolve().parent.parent / "site" / "data"


def main() -> None:
    parser = argparse.ArgumentParser(prog="deprem", description="Deprem arşivini günceller.")
    window = parser.add_mutually_exclusive_group()
    window.add_argument("--days", type=int, default=7, help="son kaç gün yenilensin (varsayılan: 7)")
    window.add_argument("--since", type=parse_utc, help="bu tarihten bugüne kadar getir")
    parser.add_argument("--out", type=Path, default=DATA_DIR, help="veri klasörü")
    args = parser.parse_args()

    end = datetime.now(timezone.utc).replace(microsecond=0)
    start = args.since or end - timedelta(days=args.days)
    if start >= end:
        parser.error("başlangıç geçmişte olmalı")

    source, events = collect(start, end)
    if replace_window(args.out, events, start, end):
        write_index(args.out, end, source)
        print(f"{source}: {len(events)} deprem, arşiv güncellendi")
    else:
        print(f"{source}: {len(events)} deprem, değişiklik yok")


if __name__ == "__main__":
    main()

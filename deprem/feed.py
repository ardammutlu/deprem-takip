"""Büyük depremlerin Atom beslemesi: akış okuyucular siteye girmeden izleyebilsin."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode
from xml.etree import ElementTree as ET

from .model import TIME_FORMAT, Event
from .store import read_month

SITE = "https://ardammutlu.github.io/deprem-takip/"
FILE = "buyuk-depremler.xml"
MIN_MAG = 4.0
WINDOW = timedelta(days=30)
TURKEY = timezone(timedelta(hours=3))
MONTHS = ("Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran",
          "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık")
ATOM = "http://www.w3.org/2005/Atom"


def event_link(event: Event) -> str:
    """Depremi haritada açan bağlantı; site/data.js'teki eventQuery ile aynı biçimde."""
    key = f"{event.time:%Y%m%d%H%M%S}_{event.lat:.3f}_{event.lon:.3f}"
    month = f"{event.time.astimezone(TURKEY):%Y-%m}"
    return f"{SITE}?{urlencode({'donem': month, 'min': '0', 'deprem': key})}"


def _decimal(value: float) -> str:
    return f"{value:.1f}".replace(".", ",")


def _summary(event: Event) -> str:
    t = event.time.astimezone(TURKEY)
    return (f"{t.day} {MONTHS[t.month - 1]} {t:%Y %H:%M} (TSİ), büyüklük {_decimal(event.mag)} "
            f"{event.magtype}, derinlik {_decimal(event.depth)} km. Kaynak: {event.source}")


def build_feed(events: list[Event], updated: datetime) -> bytes:
    """``updated``dan önceki 30 günün 4 ve üzeri depremleri, en yenisi başta."""
    strong = sorted(
        (e for e in events if e.mag >= MIN_MAG and updated - WINDOW < e.time <= updated),
        key=lambda e: (e.time, e.id), reverse=True,
    )
    ET.register_namespace("", ATOM)
    feed = ET.Element(f"{{{ATOM}}}feed")

    def add(parent: ET.Element, tag: str, text: str | None = None, **attributes: str) -> ET.Element:
        node = ET.SubElement(parent, f"{{{ATOM}}}{tag}", attributes)
        node.text = text
        return node

    add(feed, "title", "Deprem Takip: 4 ve üzeri depremler")
    add(feed, "id", SITE)
    add(feed, "updated", updated.strftime(TIME_FORMAT))
    add(feed, "link", href=SITE)
    add(feed, "link", rel="self", type="application/atom+xml", href=f"{SITE}data/{FILE}")
    add(add(feed, "author"), "name", "Deprem Takip")
    for event in strong:
        entry = add(feed, "entry")
        add(entry, "title", f"{_decimal(event.mag)} - {event.place}")
        # Kimlik değişmez: büyüklüğü sonradan düzeltilen deprem yeni kayıt gibi görünmez.
        add(entry, "id", f"tag:ardammutlu.github.io,2026:deprem-takip/{event.id}")
        add(entry, "updated", event.time.strftime(TIME_FORMAT))
        add(entry, "link", href=event_link(event))
        add(entry, "summary", _summary(event))
    ET.indent(feed)
    return ET.tostring(feed, encoding="utf-8", xml_declaration=True) + b"\n"


def write_feed(data_dir: Path, updated: datetime) -> None:
    months = {f"{day:%Y-%m}" for day in (updated - WINDOW, updated - WINDOW / 2, updated)}
    events = [e for month in months for e in read_month(data_dir / f"{month}.csv")]
    (data_dir / FILE).write_bytes(build_feed(events, updated))

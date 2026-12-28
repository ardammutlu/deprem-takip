import contextlib
import io
import json
import tempfile
import unittest
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock
from xml.etree import ElementTree as ET

from deprem.__main__ import main
from deprem.feed import FILE, build_feed, event_link, write_feed
from deprem.geo import distance_km, nearest_province, provinces
from deprem.model import Event, parse_utc
from deprem.sources import SourceError, collect, parse_afad, parse_emsc
from deprem.store import read_month, replace_window, write_index

AFAD = {
    "eventID": "737197", "location": "Simav (Kütahya)", "latitude": "39.13833",
    "longitude": "29.08867", "depth": "10.88", "type": "ML", "magnitude": "1.7",
    "country": "Türkiye", "province": "Kütahya", "date": "2026-12-14T12:45:11",
}
EMSC = {
    "unid": "20261214_0000136", "time": "2026-12-14T12:45:11.76Z", "lat": 39.1383,
    "lon": 29.0887, "depth": 10.9, "mag": 1.8, "magtype": "ml", "evtype": "ke",
    "flynn_region": "WESTERN TURKEY",
}


def utc(*args):
    return datetime(*args, tzinfo=timezone.utc)


def event(id="a", time=utc(2026, 12, 10), **changes):
    base = Event(id, time, 39.0, 29.0, 7.0, 2.0, "ML", "Simav (Kütahya)", "Kütahya", "AFAD")
    return replace(base, **changes)


class ModelTest(unittest.TestCase):
    def test_times_become_utc(self):
        self.assertEqual(parse_utc("2026-12-14T12:00:00"), utc(2026, 12, 14, 12))
        self.assertEqual(parse_utc("2026-12-14T15:00:00+03:00"), utc(2026, 12, 14, 12))

    def test_row_round_trip(self):
        self.assertEqual(Event.from_row(event().to_row()), event())


class GeoTest(unittest.TestCase):
    def test_all_provinces_present(self):
        self.assertEqual(len({name for name, _, _ in provinces()}), 81)

    def test_ankara_istanbul_distance(self):
        self.assertAlmostEqual(distance_km(39.93, 32.86, 41.01, 28.98), 350, delta=10)

    def test_nearest(self):
        self.assertEqual(nearest_province(38.5, 43.3)[0], "Van")


class SourcesTest(unittest.TestCase):
    start, end = utc(2026, 12, 12), utc(2026, 12, 15)

    def test_parse_afad(self):
        [e] = parse_afad([AFAD])
        self.assertEqual((e.id, e.mag, e.province), ("afad-737197", 1.7, "Kütahya"))

    def test_foreign_event_has_no_province(self):
        [e] = parse_afad([{**AFAD, "country": "İran", "province": "Hoy"}])
        self.assertEqual(e.province, "")

    def test_parse_emsc_skips_non_earthquakes(self):
        payload = {"features": [{"properties": EMSC}, {"properties": {**EMSC, "evtype": "sr"}}]}
        [e] = parse_emsc(payload)
        self.assertEqual((e.magtype, e.source), ("ML", "EMSC"))

    def test_single_bad_record_is_skipped(self):
        bad_afad = [{**AFAD, "eventID": "2", "magnitude": None}, {"eventID": "3"}]
        events = parse_afad([AFAD, {**AFAD, "eventID": "4"}, *bad_afad[:1]])
        self.assertEqual([e.id for e in events], ["afad-737197", "afad-4"])
        self.assertEqual(len(parse_afad([AFAD, {**AFAD, "eventID": "4"}, *bad_afad])), 2)

    def test_bad_emsc_records_are_skipped(self):
        no_mag = {**EMSC, "unid": "x", "mag": None}
        no_region = {**EMSC, "unid": "y", "lat": 30.0, "lon": 20.0}
        del no_region["flynn_region"]
        events = parse_emsc({"features": [{"properties": p} for p in (EMSC, no_mag, no_region)]})
        self.assertEqual([e.id for e in events], ["emsc-20261214_0000136", "emsc-y"])
        self.assertTrue(all(isinstance(e.mag, float) for e in events))
        self.assertEqual(events[1].province, "")

    def test_mostly_broken_response_fails(self):
        with self.assertRaises(SourceError):
            parse_afad([AFAD, {"bozuk": 1}, {"bozuk": 2}])

    def test_falls_back_when_first_source_fails(self):
        def broken(start, end):
            raise SourceError("kapalı")

        for first in (broken, lambda s, e: [], lambda s, e: [{"bozuk": 1}]):
            with self.subTest(first=first):
                name, events = collect(self.start, self.end, [
                    ("AFAD", first, parse_afad),
                    ("EMSC", lambda s, e: {"features": [{"properties": EMSC}]}, parse_emsc),
                ])
                self.assertEqual((name, len(events)), ("EMSC", 1))

    def test_raises_when_all_fail(self):
        with self.assertRaises(SourceError):
            collect(self.start, self.end, [("AFAD", lambda s, e: {}, parse_afad)])

    def test_out_of_bounds_dropped(self):
        far = {**AFAD, "eventID": "2", "latitude": "10"}
        _, events = collect(self.start, self.end, [("AFAD", lambda s, e: [AFAD, far], parse_afad)])
        self.assertEqual(len(events), 1)


class StoreTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)

    def test_window_is_replaced_and_rest_kept(self):
        start, end = utc(2026, 12, 1), utc(2026, 12, 31)
        replace_window(self.dir, [event("eski", utc(2026, 12, 2)), event("a"), event("b")], start, end)
        changed = replace_window(self.dir, [event("a", mag=3.1)], utc(2026, 12, 9), end)
        self.assertTrue(changed)
        saved = {e.id: e.mag for e in read_month(self.dir / "2026-12.csv")}
        self.assertEqual(saved, {"eski": 2.0, "a": 3.1})

    def test_days_missing_from_source_stay_in_archive(self):
        start, end = utc(2026, 12, 13), utc(2026, 12, 20)
        week = [event(f"g{day}", utc(2026, 12, day)) for day in range(13, 20)]
        replace_window(self.dir, week, start, end)
        # Kaynak yalnızca 17'sinden sonrasını veriyor; 18'indeki kaydı da geri çekmiş.
        replace_window(self.dir, [week[4], week[6]], start, end)
        saved = [e.id for e in read_month(self.dir / "2026-12.csv")]
        self.assertEqual(saved, ["g13", "g14", "g15", "g16", "g17", "g19"])
        self.assertFalse(replace_window(self.dir, [], start, end))
        self.assertEqual(len(read_month(self.dir / "2026-12.csv")), 6)

    def test_corrected_time_does_not_duplicate(self):
        end = utc(2026, 12, 20)
        replace_window(self.dir, [event("a", utc(2026, 12, 10))], utc(2026, 12, 9), end)
        replace_window(self.dir, [event("a", utc(2026, 12, 10, 0, 0, 5))], utc(2026, 12, 9), end)
        self.assertEqual([e.time.second for e in read_month(self.dir / "2026-12.csv")], [5])

    def test_unchanged_window_reports_false(self):
        window = utc(2026, 12, 1), utc(2026, 12, 31)
        self.assertTrue(replace_window(self.dir, [event()], *window))
        self.assertFalse(replace_window(self.dir, [event()], *window))

    def test_events_split_by_month_across_year(self):
        t = utc(2026, 12, 31, 23, 59)
        events = [event("a", t), event("b", t + timedelta(minutes=2))]
        replace_window(self.dir, events, utc(2026, 12, 30), utc(2027, 1, 2))
        self.assertEqual([e.id for e in read_month(self.dir / "2027-01.csv")], ["b"])


class FeedTest(unittest.TestCase):
    NS = {"a": "http://www.w3.org/2005/Atom"}

    def texts(self, body, path):
        return [node.text for node in ET.fromstring(body).findall(path, self.NS)]

    def test_only_recent_strong_events_newest_first(self):
        now = utc(2026, 12, 28)
        events = [
            event("eski", utc(2026, 11, 20), mag=5.0), event("kucuk", utc(2026, 12, 20), mag=3.9),
            event("once", utc(2026, 12, 20), mag=4.0), event("sonra", utc(2026, 12, 27), mag=4.4),
        ]
        ids = self.texts(build_feed(events, now), "a:entry/a:id")
        self.assertEqual([i.rsplit("/", 1)[1] for i in ids], ["sonra", "once"])
        self.assertEqual(self.texts(build_feed([], now), "a:entry/a:id"), [])

    def test_entry_text_and_escaping(self):
        quake = replace(event("a", utc(2026, 12, 31, 22, 5), mag=4.4), place="A & <B>", depth=13.4, magtype="MW")
        body = build_feed([quake], utc(2027, 1, 1))
        self.assertEqual(self.texts(body, "a:entry/a:title"), ["4,4 - A & <B>"])
        self.assertTrue(self.texts(body, "a:entry/a:summary")[0].startswith(
            "1 Ocak 2027 01:05 (TSİ), büyüklük 4,4 MW, derinlik 13,4 km."))

    def test_link_matches_site(self):
        """tests/data.test.mjs aynı depremde aynı bağlantıyı bekler."""
        quake = replace(event("a", utc(2026, 11, 30, 21, 30, 5)), lat=38.9993, lon=43.7218)
        self.assertTrue(event_link(quake).endswith("/?donem=2026-12&min=0&deprem=20261130213005_38.999_43.722"))

    def test_reads_every_month_in_window(self):
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder)
            events = [event("subat", utc(2027, 2, 10), mag=4.1), event("ocak", utc(2027, 1, 31), mag=4.1),
                      event("mart", utc(2027, 3, 1), mag=4.1)]
            replace_window(data, events, utc(2027, 1, 1), utc(2027, 3, 2))
            write_feed(data, utc(2027, 3, 1, 12))
            self.assertEqual(len(self.texts((data / FILE).read_bytes(), "a:entry/a:id")), 3)


class BackfillTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = Path(folder.name)

    def run_main(self, *argv, events=()):
        with mock.patch("deprem.__main__.collect", return_value=("EMSC", list(events))) as collect, \
                contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            main([*argv, "--out", str(self.dir)])
        return collect.call_args.args

    def test_gap_is_filled_and_neighbours_kept(self):
        around = [event("once", utc(2025, 12, 1, 13)), event("sonra", utc(2025, 12, 3, 20, 29, 29))]
        replace_window(self.dir, around, utc(2025, 12, 1), utc(2025, 12, 4))
        write_index(self.dir, utc(2025, 12, 10), "AFAD")
        window = self.run_main("--since", "2025-12-01T13:00:01", "--until", "2025-12-03T20:29:28",
                               events=[event("eksik", utc(2025, 12, 2, 8))])
        self.assertEqual(window, (utc(2025, 12, 1, 13, 0, 1), utc(2025, 12, 3, 20, 29, 28)))
        saved = [e.id for e in read_month(self.dir / "2025-12.csv")]
        self.assertEqual(saved, ["once", "eksik", "sonra"])
        index = json.loads((self.dir / "index.json").read_text(encoding="utf-8"))
        self.assertEqual((index["updated"], index["source"]), ("2025-12-10T00:00:00Z", "AFAD"))
        self.assertEqual(index["months"][0]["count"], 3)
        self.assertTrue((self.dir / FILE).exists())

    def test_invalid_windows_are_rejected(self):
        for argv in (["--until", "2025-12-03"], ["--since", "2025-12-03", "--until", "2025-12-02"],
                     ["--since", "2025-12-03", "--until", "2999-01-01"]):
            with self.subTest(argv=argv), self.assertRaises(SystemExit):
                self.run_main(*argv)


if __name__ == "__main__":
    unittest.main()

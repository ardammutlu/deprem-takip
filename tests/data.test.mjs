import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import {
  DAY, FILTER_DEFAULTS, HOUR, agoText, bucket, countByMagnitude, dayKey, dayRange, depthText, eventKey, eventQuery, filtersToQuery, findEvent, focusBounds, fromEmsc, median, mergeLive, isValidEvent, locationText, monthRange, niceMax, parseCsv, parseEventKey, regionName,
  queryToFilters, toEvent, searchPlaces, sortEvents, strongRecent, toCsv, toGeoJson, topProvinces,
} from "../site/data.js";

const at = (text) => Date.parse(text);
const quake = (id, time, lat = 39, lon = 29) => ({ id, time: at(time), lat, lon });

test("CSV tırnaklı alanları çözer", () => {
  assert.deepEqual(parseCsv('id,place\n1,"Ege, ""açık"""\n2,Van\n'), [
    { id: "1", place: 'Ege, "açık"' }, { id: "2", place: "Van" }]);
});

test("CSV'deki boş satırlar kayıt sayılmaz", () => {
  assert.deepEqual(parseCsv("id,mag\r\n1,2\r\n\r\n2,3\n\n"), [{ id: "1", mag: "2" }, { id: "2", mag: "3" }]);
  assert.deepEqual(parseCsv(""), []);
  assert.deepEqual(parseCsv("id,mag\n"), []);
});

test("eksik alanlı kayıtlar ayıklanır", () => {
  const row = { id: "a", time: "2026-12-14T12:00:00Z", lat: "39", lon: "29", depth: "7", mag: "3.1" };
  assert.ok(isValidEvent(toEvent(row)));
  for (const field of ["time", "lat", "lon", "mag"]) {
    assert.equal(isValidEvent(toEvent({ ...row, [field]: "" })), false, field);
  }
  assert.equal(isValidEvent({ time: 1, lat: 39, lon: 29, mag: null }), false);
});

test("bölge adı olmayan EMSC kaydı akışı bozmaz", () => {
  const e = fromEmsc({ properties: { unid: "y", time: "2026-12-14T12:00:00Z", lat: 30, lon: 20,
    depth: 10, mag: 2.5, magtype: "mb" } }, [["Van", 38.49, 43.38]]);
  assert.equal(e.place, "");
  assert.equal(e.province, "");
  assert.ok(isValidEvent(e));
});

test("depremler büyüklük basamaklarına göre sayılır", () => {
  const events = [5.4, 5, 4.9, 3, 2.9, 0.4, -0.2].map((mag) => ({ mag }));
  assert.deepEqual(countByMagnitude(events, [5, 4, 3, -9]), [2, 1, 1, 3]);
  assert.deepEqual(countByMagnitude([], [5, 4, 3, -9]), [0, 0, 0, 0]);
});

test("EMSC'nin İngilizce bölge adları Türkçe gösterilir", () => {
  assert.equal(regionName("AEGEAN SEA"), "Ege Denizi");
  assert.equal(regionName("Georgia (Sak'Art'Velo)"), "Gürcistan");
  assert.equal(regionName("NEAR THE COAST OF SYRIA"), "Suriye kıyısı açıkları");
  assert.equal(regionName("Sındırgı (Balıkesir)"), "Sındırgı (Balıkesir)"); // tanınmayan ad değişmez
  assert.equal(regionName(undefined), undefined);
  const row = toEvent({ id: "a", place: "Crete, Greece", depth: "7" });
  assert.equal(row.place, "Girit, Yunanistan");
  assert.deepEqual(searchPlaces([row], "girit"), [row]);
  const live = fromEmsc({ properties: { unid: "z", time: "2026-12-14T12:00:00Z", lat: 35, lon: 25,
    depth: 10, mag: 2.5, magtype: "ml", flynn_region: "CRETE, GREECE" } }, [["Van", 38.49, 43.38]]);
  assert.equal(live.place, "Girit, Yunanistan");
  assert.equal(live.province, "");
});

test("arşivdeki EMSC kayıtlarında İngilizce yer adı kalmaz", () => {
  const data = new URL("../site/data/", import.meta.url), names = new Set();
  for (const file of readdirSync(data).filter((f) => f.startsWith("2026-") && f < "2026-12")) { // biten aylar değişmez
    for (const e of parseCsv(readFileSync(new URL(file, data), "utf8")).map(toEvent)) {
      if (e.source === "EMSC") names.add(e.place);
    }
  }
  assert.ok(names.size > 20);
  assert.deepEqual([...names].filter((n) => /\b(sea|region|reg|greece|turkey|coast|iran|syria)\b/i.test(n)), []);
});

test("canlı akıştaki aynı deprem tekrar eklenmez", () => {
  const archive = [quake("afad-1", "2026-12-14T12:00:00Z")];
  const merged = mergeLive(archive, [
    quake("emsc-1", "2026-12-14T12:00:08Z", 39.1),
    quake("emsc-2", "2026-12-14T12:00:08Z", 41, 42),
    quake("emsc-3", "2026-12-14T12:05:00Z")]);
  assert.deepEqual(merged.map((e) => e.id), ["afad-1", "emsc-2", "emsc-3"]);
});

test("günler Türkiye saatine göre ayrılır", () => {
  const [start, end] = monthRange("2026-12");
  assert.equal(start, at("2026-11-30T21:00:00Z"));
  const bins = bucket([quake("a", "2026-12-01T20:59:00Z"), quake("b", "2026-12-01T21:00:00Z")], start, end, DAY);
  assert.equal(bins.length, 31);
  assert.deepEqual(bins.slice(0, 3).map((b) => b.count), [1, 1, 0]);
});

test("grafiğin üst sınırı bütün sütunları kapsar, yarısı da tam sayıdır", () => {
  assert.deepEqual([0, 1, 2, 3, 5, 6, 7, 10, 41, 55].map(niceMax), [2, 2, 2, 4, 6, 6, 10, 10, 50, 60]);
  for (let value = 0; value <= 3000; value++) {
    const max = niceMax(value);
    assert.ok(max >= value && Number.isInteger(max / 2), `${value} -> ${max}`);
  }
});

test("seçilen gün Türkiye saatiyle başlar, grafikteki sütunla aynı depremleri kapsar", () => {
  assert.deepEqual(dayRange("2026-12-25"), [at("2026-12-24T21:00:00Z"), at("2026-12-25T21:00:00Z")]);
  for (const bad of ["", null, undefined, "2026-02-30", "2026-13-01", "25.12.2026", "2026-12-25T00"]) {
    assert.equal(dayRange(bad), null, String(bad));
  }
  const events = [quake("a", "2026-12-24T20:59:59Z"), quake("b", "2026-12-24T21:00:00Z"), quake("c", "2026-12-25T20:59:59Z")];
  for (const bin of bucket(events, at("2026-12-23T10:00:00Z"), at("2026-12-26T10:00:00Z"), DAY)) {
    const [start, end] = dayRange(dayKey(bin.start));
    assert.equal(start, bin.start);
    assert.equal(events.filter((e) => e.time >= start && e.time < end).length, bin.count);
  }
});

test("seçilen gün adreste tutulur, bozuk gün yok sayılır", () => {
  assert.equal(filtersToQuery({ ...FILTER_DEFAULTS, day: "2026-12-25" }), "?gun=2026-12-25");
  assert.equal(queryToFilters("?gun=2026-12-25", {}).day, "2026-12-25");
  assert.equal(queryToFilters("?gun=2026-02-30", {}).day, "");
});

test("saatlik kutular bütün olayları sayar", () => {
  const end = at("2026-12-14T12:30:00Z");
  const bins = bucket([quake("a", "2026-12-13T12:31:00Z"), quake("b", "2026-12-14T12:29:00Z")], end - DAY, end, HOUR);
  assert.equal(bins.reduce((sum, b) => sum + b.count, 0), 2);
});

test("EMSC kaydı en yakın ile bağlanır", () => {
  const e = fromEmsc({ properties: { unid: "x", time: "2026-12-14T12:00:00Z", lat: 38.5, lon: 43.3,
    depth: 5, mag: 2, magtype: "ml", flynn_region: "EASTERN TURKEY" } }, [["Van", 38.49, 43.38], ["Muş", 38.73, 41.49]]);
  assert.equal(e.place, "Van yakınları");
  assert.equal(e.province, "Van");
});

test("depremin en yakın il merkezine uzaklığı ve yönü yazılır", () => {
  const provinces = [["Van", 38.5, 43.4], ["Ankara", 39.93, 32.86]];
  const text = (lat, lon) => locationText({ lat, lon }, provinces);
  assert.equal(text(39.5, 43.4), "Van il merkezinin 111 km kuzeyinde");
  assert.equal(text(37.5, 43.4), "Van il merkezinin 111 km güneyinde");
  assert.equal(text(38.5, 44.4), "Van il merkezinin 87 km doğusunda");
  assert.equal(text(38.5, 42.4), "Van il merkezinin 87 km batısında");
  // Boylam dereceleri kutba doğru daralır: 1° doğu, 1° kuzeyden kısadır.
  assert.equal(text(38.5 + 0.78, 44.4), "Van il merkezinin 123 km kuzeydoğusunda");
  assert.equal(text(38.5 - 0.78, 44.4), "Van il merkezinin 123 km güneydoğusunda");
  assert.equal(text(38.5 - 0.78, 42.4), "Van il merkezinin 123 km güneybatısında");
  assert.equal(text(38.5 + 0.78, 42.4), "Van il merkezinin 123 km kuzeybatısında");
  assert.equal(text(39.7, 32.86), "Ankara il merkezinin 26 km güneyinde"); // en yakını seçilir
  assert.equal(text(38.505, 43.405), "Van il merkezinde");
  assert.equal(text(30, 20), "");
  assert.equal(locationText({ lat: 39, lon: 43 }, []), "");
});

test("ne kadar önce olduğu yalnızca son bir gün için yazılır", () => {
  const now = at("2026-12-31T12:00:00Z"), ago = (minutes) => agoText(now - minutes * 60e3, now);
  assert.equal(ago(0.5), "az önce");
  assert.equal(ago(1), "1 dakika önce");
  assert.equal(ago(59.9), "59 dakika önce");
  assert.equal(ago(60), "1 saat önce");
  assert.equal(ago(24 * 60 - 1), "23 saat önce");
  assert.equal(ago(24 * 60), "");
  assert.equal(ago(-3), ""); // bilgisayarın saati geriyse "-3 dakika önce" denmez
  assert.equal(agoText(NaN, now), "");
});

test("il odağı merkezi ve bütün depremleri kapsar", () => {
  const van = { lat: 38.49, lon: 43.38 };
  const [[s, w], [n, e]] = focusBounds([{ lat: 38.1, lon: 42.9 }, { lat: 39.2, lon: 44.0 }], van);
  assert.deepEqual([s, w, n, e], [38.1, 42.9, 39.2, 44.0]);
});

test("tek noktalı odak en az belirli genişlikte olur", () => {
  const [[s, w], [n, e]] = focusBounds([], { lat: 38.5, lon: 43.4 });
  assert.ok(Math.abs(n - s - 0.6) < 1e-9 && Math.abs(e - w - 0.6) < 1e-9);
  assert.ok(Math.abs((n + s) / 2 - 38.5) < 1e-9);
  assert.equal(focusBounds([], null), null);
});

test("ortanca", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
  assert.equal(median([NaN, 5, null, 7]), 6);
  assert.equal(median([NaN]), null);
});

const allowed = {
  period: new Set(["1", "7", "30", "2026-11", "2026-12"]),
  minmag: new Set(["0", "2", "3", "4", "5"]),
  province: new Set(["", "İzmir", "Kahramanmaraş"]),
  sort: new Set(["time", "mag", "shallow", "deep"]),
};

test("filtreler adrese yazılır ve geri okunur", () => {
  const filters = { period: "30", minmag: "4", province: "İzmir", search: "Seferihisar", day: "2026-12-25", sort: "mag" };
  const query = filtersToQuery(filters);
  assert.equal(new URLSearchParams(query).get("donem"), "30g");
  assert.equal(new URLSearchParams(query).get("il"), "İzmir");
  assert.deepEqual(queryToFilters(query, allowed), filters);
  const month = { ...FILTER_DEFAULTS, period: "2026-11" };
  assert.deepEqual(queryToFilters(filtersToQuery(month), allowed), month);
});

test("yer araması Türkçe karakter ve büyük harf farkına bakmaz", () => {
  const events = [
    { id: "1", place: "Sındırgı (Balıkesir)", province: "Balıkesir" },
    { id: "2", place: "IĞDIR yakınları", province: "Iğdır" },
    { id: "3", place: "Ege Denizi", province: "" }, { id: "4" },
  ];
  const ids = (text) => searchPlaces(events, text).map((e) => e.id).join("");
  assert.equal(ids("sindirgi"), "1");
  assert.equal(ids("SINDIRGI"), "1");
  assert.equal(ids("balıkesir sındırgı"), "1"); // sözcük sırası önemsiz
  assert.equal(ids("ığdır"), "2");
  assert.equal(ids("ege sındırgı"), "");
  assert.equal(ids("  "), "1234");
});

test("arama metni adreste kırpılarak tutulur", () => {
  assert.equal(filtersToQuery({ ...FILTER_DEFAULTS, search: "  " }), "");
  assert.equal(new URLSearchParams(filtersToQuery({ ...FILTER_DEFAULTS, search: " Ege Denizi " })).get("ara"), "Ege Denizi");
  assert.equal(queryToFilters(`?ara=${"a".repeat(500)}`, allowed).search.length, 60);
});

test("varsayılan filtreler adrese yazılmaz", () => {
  assert.equal(filtersToQuery(FILTER_DEFAULTS), "");
  assert.equal(filtersToQuery({ ...FILTER_DEFAULTS, minmag: "4" }), "?min=4");
  assert.deepEqual(queryToFilters("", allowed), FILTER_DEFAULTS);
});

test("elle yazılan adres de anlaşılır", () => {
  assert.deepEqual(queryToFilters("?il=Kahramanmara%C5%9F&min=4,0&donem=1G", allowed),
    { ...FILTER_DEFAULTS, province: "Kahramanmaraş", minmag: "4", period: "1" });
});

test("tanınmayan değerler yok sayılır", () => {
  assert.deepEqual(queryToFilters("?il=Atlantis&min=9&donem=2019-01&sira=x", allowed), FILTER_DEFAULTS);
});

test("liste derinliğe ve büyüklüğe göre sıralanır, eşitlikte yeni olan önce gelir", () => {
  const e = (id, time, mag, depth) => ({ ...quake(id, time), mag, depth });
  const events = [
    e("a", "2026-12-17T09:00:00Z", 3, 7), e("b", "2026-12-17T10:00:00Z", 2, 120),
    e("c", "2026-12-17T11:00:00Z", 3, 7), e("d", "2026-12-17T08:00:00Z", 4, 9.5),
  ];
  const ids = (by) => sortEvents(events, by).map((x) => x.id).join("");
  assert.equal(ids("shallow"), "cadb"); // 120 km, 9,5 km'den sonra: metin değil sayı sıralaması
  assert.equal(ids("deep"), "bdca");
  assert.equal(ids("mag"), "dcab");
  assert.equal(ids("time"), "cbad");
  assert.equal(ids("bilinmeyen"), "cbad");
  assert.equal(events[0].id, "a"); // özgün dizi değişmez
});

test("sıralama seçenekleri adreste Türkçe adla tutulur", () => {
  for (const [sort, name] of [["mag", "buyuk"], ["shallow", "sig"], ["deep", "derin"]]) {
    const filters = { ...FILTER_DEFAULTS, sort };
    assert.equal(filtersToQuery(filters), `?sira=${name}`);
    assert.deepEqual(queryToFilters(`?sira=${name}`, allowed), filters);
  }
});

test("son 24 saatin güçlü depremleri en büyükten sıralanır", () => {
  const now = at("2026-12-17T12:00:00Z");
  const e = (id, time, mag) => ({ ...quake(id, time), mag });
  const events = [
    e("eski", "2026-12-16T11:59:00Z", 5.5), e("kucuk", "2026-12-17T10:00:00Z", 3.9),
    e("a", "2026-12-17T09:00:00Z", 4.0), e("b", "2026-12-16T12:01:00Z", 4.6),
    e("c", "2026-12-17T11:00:00Z", 4.0), e("gelecek", "2026-12-17T12:30:00Z", 6),
  ];
  assert.deepEqual(strongRecent(events, now).map((x) => x.id), ["b", "c", "a"]);
  assert.deepEqual(strongRecent(events, now, 5), []);
});

test("CSV Türkiye saatiyle yazılır ve kendi okuyucumuzla geri okunur", () => {
  const events = [{
    time: at("2026-12-16T14:36:00Z"), mag: 4, magtype: "ML", place: 'Sındırgı, "Balıkesir"',
    province: "Balıkesir", depth: 7.2, lat: 39.2, lon: 28.1, source: "AFAD",
  }];
  const csv = toCsv(events);
  assert.ok(csv.startsWith("\ufeffzaman,buyukluk,"));
  const [row] = parseCsv(csv.slice(1).replaceAll("\r\n", "\n"));
  assert.equal(row.zaman, "2026-12-16 17:36:00");
  assert.equal(row.yer, 'Sındırgı, "Balıkesir"');
  assert.equal(row.buyukluk, "4");
  assert.equal(toCsv([]).split("\r\n").length, 2);
});

test("GeoJSON'da boylam önce gelir, derinlik eksi metre olur, bilinmeyen derinlik yazılmaz", () => {
  const e = { ...quake("afad-1", "2026-12-14T21:30:05Z", 38.5, 43.25), depth: 7.2, mag: 4.1, magtype: "MW",
    place: "Tuşba (Van)", province: "Van", source: "AFAD" };
  const { type, features: [known, unknown, surface] } =
    JSON.parse(toGeoJson([e, { ...e, id: "b", depth: NaN }, { ...e, id: "c", depth: 0 }]));
  assert.equal(type, "FeatureCollection");
  assert.deepEqual(known, {
    type: "Feature", id: "afad-1", geometry: { type: "Point", coordinates: [43.25, 38.5, -7200] },
    properties: { zaman: "2026-12-14T21:30:05Z", buyukluk: 4.1, tur: "MW", yer: "Tuşba (Van)", il: "Van",
      derinlik_km: 7.2, kaynak: "AFAD" },
  });
  assert.deepEqual(unknown.geometry.coordinates, [43.25, 38.5]);
  assert.equal(unknown.properties.derinlik_km, null);
  assert.deepEqual(surface.geometry.coordinates, [43.25, 38.5, 0]);
  assert.deepEqual(JSON.parse(toGeoJson([])), { type: "FeatureCollection", features: [] });
});

test("derinliği bilinmeyen deprem ekranda, sıralamada ve CSV'de sayı gibi görünmez", () => {
  assert.equal(depthText(7.24), "7,2 km");
  assert.equal(depthText(-0), "0,0 km");
  assert.equal(depthText(-0.04), "0,0 km");
  assert.equal(depthText(NaN), "–");
  assert.equal(depthText(null), "–");
  const e = (id, depth, minute) => ({ ...quake(id, `2026-12-14T12:0${minute}:00Z`), mag: 3, depth });
  const list = [e("eski?", NaN, 1), e("sığ", 2, 2), e("yeni?", null, 3), e("derin", 90, 4), e("orta", 10, 5)];
  assert.deepEqual(sortEvents(list, "shallow").map((x) => x.id), ["sığ", "orta", "derin", "yeni?", "eski?"]);
  assert.deepEqual(sortEvents(list, "deep").map((x) => x.id), ["derin", "orta", "sığ", "yeni?", "eski?"]);
  assert.ok(!/NaN|null/.test(toCsv(list.map((x) => ({ ...x, magtype: "ML", place: "", province: "", source: "" })))));
});

test("en çok deprem kaydedilen iller sayıya, eşitlikte alfabeye göre dizilir", () => {
  const events = ["Van", "Çorum", "Van", "", "Denizli", "Bolu", undefined].map((province) => ({ province }));
  assert.deepEqual(topProvinces(events), [["Van", 2], ["Bolu", 1], ["Çorum", 1], ["Denizli", 1]]);
  assert.deepEqual(topProvinces(events, 1), [["Van", 2]]);
  assert.deepEqual(topProvinces([]), []);
});

test("deprem bağlantısı zamanı ve konumu taşır, Türkiye saatine göre doğru ayı açar", () => {
  const e = quake("afad-1", "2026-11-30T21:30:05Z", 38.99934, 43.7222); // Türkiye'de 1 Aralık 00:30
  assert.equal(eventKey(e), "20261130213005_38.999_43.722");
  assert.equal(eventQuery(e), "?donem=2026-12&min=0&deprem=20261130213005_38.999_43.722");
  const [start, end] = monthRange("2026-12");
  assert.ok(e.time >= start && e.time < end);
  assert.deepEqual(parseEventKey(eventKey(e)), { time: e.time, lat: 38.999, lon: 43.722 });
  for (const bad of [null, "", "afad-1", "20261330213005_38_43", "20261130213005_38", "20261130213005_a_b"]) {
    assert.equal(parseEventKey(bad), null, String(bad));
  }
});

test("bağlantıdaki deprem kimliği ve konumu değişse de bulunur, en yakını seçilir", () => {
  const target = parseEventKey(eventKey(quake("emsc-9", "2026-12-14T12:00:00Z", 39, 29)));
  const moved = quake("afad-7", "2026-12-14T12:00:03Z", 39.05, 29.02);
  const aftershock = quake("afad-8", "2026-12-14T12:00:18Z", 39.01, 29);
  const far = quake("afad-9", "2026-12-14T12:00:00Z", 41, 29);
  assert.equal(findEvent([far, aftershock, moved], target).id, "afad-7");
  assert.equal(findEvent([far], target), null);
  assert.equal(findEvent([], target), null);
});

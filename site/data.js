// Veri katmanı: CSV arşivi, canlı EMSC akışı ve ikisinin birleştirilmesi.
// DOM'a dokunmaz; bu yüzden Node ile test edilebilir.

export const HOUR = 3600e3;
export const DAY = 24 * HOUR;
const TR_OFFSET = 3 * HOUR; // Türkiye 2016'dan beri kesintisiz UTC+3

export function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") {
      row.push(cell);
      if (row.length > 1 || row[0]) rows.push(row); // boş satırları atla
      row = []; cell = "";
    }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [header = [], ...body] = rows;
  return body.map((r) => Object.fromEntries(header.map((name, i) => [name, r[i]])));
}

// Boş hücre 0 değil "bilinmiyor" (NaN) sayılır: +"" sıfır verirdi.
const number = (text) => (text === undefined || text.trim() === "" ? NaN : Number(text));

// İl merkezlerine uzak depremlerde EMSC'nin İngilizce bölge adı gelir; Türkçesi gösterilir.
// Arşivde "Aegean Sea", canlı akışta "AEGEAN SEA" yazdığı için büyük/küçük harfe bakılmaz.
const REGIONS = new Map(Object.entries({
  "aegean sea": "Ege Denizi",
  "albania": "Arnavutluk",
  "armenia": "Ermenistan",
  "armenia-azerbaijan-iran border region": "Ermenistan–Azerbaycan–İran sınırı",
  "azerbaijan": "Azerbaycan",
  "black sea": "Karadeniz",
  "bulgaria": "Bulgaristan",
  "caucasus region, russia": "Kafkasya, Rusya",
  "central turkey": "Orta Anadolu",
  "crete, greece": "Girit, Yunanistan",
  "cyprus region": "Kıbrıs çevresi",
  "dodecanese is.-turkey border reg": "On İki Ada–Türkiye sınırı",
  "dodecanese islands, greece": "On İki Ada, Yunanistan",
  "eastern mediterranean sea": "Doğu Akdeniz",
  "eastern turkey": "Doğu Anadolu",
  "georgia (sak'art'velo)": "Gürcistan",
  "greece": "Yunanistan",
  "greece-turkey border region": "Yunanistan–Türkiye sınırı",
  "iran-iraq border region": "İran–Irak sınırı",
  "iraq": "Irak",
  "near the coast of syria": "Suriye kıyısı açıkları",
  "near the coast of western turkey": "Türkiye'nin batı kıyısı açıkları",
  "northwestern iran": "Kuzeybatı İran",
  "syria": "Suriye",
  "syria-iraq border region": "Suriye–Irak sınırı",
  "turkey-iran border region": "Türkiye–İran sınırı",
  "turkey-iraq border region": "Türkiye–Irak sınırı",
  "turkey-syria border region": "Türkiye–Suriye sınırı",
  "western turkey": "Batı Anadolu",
}));

// Listede olmayan ad olduğu gibi kalır.
export const regionName = (place) => REGIONS.get(place?.trim().toLowerCase()) ?? place;

export const toEvent = (r) => ({
  id: r.id, time: Date.parse(r.time), lat: number(r.lat), lon: number(r.lon), depth: number(r.depth),
  mag: number(r.mag), magtype: r.magtype, place: regionName(r.place), province: r.province, source: r.source,
});

// Haritaya ve sayımlara girebilmesi için zamanı, konumu ve büyüklüğü sayı olmalı.
// Eksik alanlı tek bir kayıt (boş CSV satırı, büyüklüğü henüz verilmemiş canlı kayıt)
// çizimi bozmasın diye ayıklanır.
export const isValidEvent = (e) =>
  [e.time, e.lat, e.lon, e.mag].every((v) => typeof v === "number" && Number.isFinite(v));

export function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// En yakın il merkezi ve noktaya uzaklığı: { name, km, lat, lon }. Liste boşsa km sonsuzdur.
function nearestProvince(point, provinces) {
  let nearest = { name: "", km: Infinity };
  for (const [name, lat, lon] of provinces) {
    const km = distanceKm(point, { lat, lon });
    if (km < nearest.km) nearest = { name, km, lat, lon };
  }
  return nearest;
}

const DIRECTIONS = ["kuzeyinde", "kuzeydoğusunda", "doğusunda", "güneydoğusunda",
  "güneyinde", "güneybatısında", "batısında", "kuzeybatısında"];

// "Van il merkezinin 35 km kuzeydoğusunda". Yakında il merkezi yoksa boş döner.
export function locationText(point, provinces, maxKm = 300) {
  const { name, km, lat, lon } = nearestProvince(point, provinces);
  if (km > maxKm) return "";
  if (km < 2) return `${name} il merkezinde`; // merkezin koordinatı da yaklaşık, yön anlamsız olur
  const rad = Math.PI / 180;
  const east = (point.lon - lon) * Math.cos((point.lat + lat) / 2 * rad), north = point.lat - lat;
  const direction = DIRECTIONS[(Math.round(Math.atan2(east, north) / rad / 45) + 8) % 8];
  return `${name} il merkezinin ${Math.round(km)} km ${direction}`;
}

export function fromEmsc(feature, provinces) {
  const p = feature.properties;
  const region = p.flynn_region ?? "";
  const { name, km } = nearestProvince(p, provinces);
  const near = km <= 120;
  return {
    id: `emsc-${p.unid}`, time: Date.parse(p.time), lat: p.lat, lon: p.lon, depth: p.depth,
    mag: p.mag, magtype: (p.magtype || "").toUpperCase(),
    place: near ? `${name} yakınları` : regionName(region),
    province: near && region.includes("TURKEY") ? name : "", source: "EMSC",
  };
}

// Aynı deprem iki kurumda biraz farklı saat ve konumla yer alır.
const same = (a, b) => Math.abs(a.time - b.time) <= 20e3 && distanceKm(a, b) <= 100;

export function mergeLive(archive, live) {
  return archive.concat(live.filter((l) => !archive.some((a) => a.id === l.id || same(a, l))));
}

// Tek bir depreme verilen bağlantının anahtarı: UTC zamanı ve konumu, "20261225123100_38.999_43.722".
// Kimlik yazılmaz: canlı akıştaki EMSC kaydı arşive AFAD kimliğiyle girer, bağlantı kırılırdı.
export const eventKey = (e) =>
  [new Date(e.time).toISOString().slice(0, 19).replace(/\D/g, ""), e.lat.toFixed(3), e.lon.toFixed(3)].join("_");

export function parseEventKey(text) {
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)_(-?\d{1,2}(?:\.\d+)?)_(-?\d{1,3}(?:\.\d+)?)$/.exec(text ?? "");
  if (!m) return null;
  const time = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`);
  return Number.isNaN(time) ? null : { time, lat: Number(m[7]), lon: Number(m[8]) };
}

// Anahtarın gösterdiği deprem; saati ya da yeri sonradan biraz düzeltilmiş olabilir. Yoksa null.
export function findEvent(events, target) {
  const gap = (e) => Math.abs(e.time - target.time) / 1e3 + distanceKm(e, target);
  return events.filter((e) => same(e, target)).sort((a, b) => gap(a) - gap(b))[0] ?? null;
}

// Depremin bağlantısı, ayının arşivini açar; "son 7 gün" deseydi bir hafta sonra bulunamazdı.
export const eventQuery = (e) => `?${new URLSearchParams({
  donem: monthKey(e.time + TR_OFFSET), min: "0", deprem: eventKey(e) })}`;

export const monthKey = (ms) => new Date(ms).toISOString().slice(0, 7);

// Arşiv dosyaları UTC ayına göredir; gösterilen aralık Türkiye saatine göre.
export function monthRange(key) {
  const [y, m] = key.split("-").map(Number);
  return [Date.UTC(y, m - 1, 1) - TR_OFFSET, Date.UTC(y, m, 1) - TR_OFFSET];
}

// [start, end) aralığını Türkiye saatine hizalı kutulara böler.
export function bucket(events, start, end, size) {
  const first = Math.floor((start + TR_OFFSET) / size);
  const last = Math.floor((end - 1 + TR_OFFSET) / size);
  const bins = Array.from({ length: last - first + 1 }, (_, i) => ({
    start: (first + i) * size - TR_OFFSET, count: 0,
  }));
  for (const e of events) {
    const bin = bins[Math.floor((e.time + TR_OFFSET) / size) - first];
    if (bin) bin.count++;
  }
  return bins;
}

// Sayım grafiğinin üst sınırı. Eksenin ortasına yarısı yazılır; "2,5 deprem" çıkmasın diye hep çift sayıdır.
export function niceMax(value) {
  const scale = 10 ** Math.floor(Math.log10(Math.max(value, 1)));
  return [1, 2, 4, 5, 6, 10].map((n) => n * scale).find((n) => n >= value && n % 2 === 0);
}

// Grafikte seçilen gün: "2026-12-25" -> o günün [başı, sonu) (Türkiye saati). Takvimde yoksa null.
export function dayRange(text) {
  const start = /^\d{4}-\d\d-\d\d$/.test(text ?? "") ? Date.parse(`${text}T00:00:00Z`) : NaN;
  if (Number.isNaN(start) || new Date(start).toISOString().slice(0, 10) !== text) return null;
  return [start - TR_OFFSET, start - TR_OFFSET + DAY];
}
export const dayKey = (ms) => new Date(ms + TR_OFFSET).toISOString().slice(0, 10);

// Derinliği bilinmeyen kayıtlar (NaN, null) hesaba katılmaz; yoksa sonuç NaN olurdu.
export function median(values) {
  const s = values.filter(Number.isFinite).sort((a, b) => a - b), mid = s.length >> 1;
  if (!s.length) return null;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Her büyüklük basamağındaki deprem sayısı. `mins`: basamakların alt sınırları, büyükten küçüğe;
// her deprem yalnızca girdiği ilk basamakta sayılır.
export function countByMagnitude(events, mins) {
  const counts = mins.map(() => 0);
  for (const { mag } of events) {
    const i = mins.findIndex((min) => mag >= min);
    if (i >= 0) counts[i]++;
  }
  return counts;
}

// En çok deprem kaydedilen iller: [ad, sayı]. İli bilinmeyenler sayılmaz.
export function topProvinces(events, limit = 8) {
  const counts = new Map();
  for (const { province } of events) if (province) counts.set(province, (counts.get(province) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "tr")).slice(0, limit);
}

// Aramada büyük/küçük harf ve Türkçe karakter farkı gözetilmez: "sindirgi" -> Sındırgı.
export const fold = (text) => text.toLocaleLowerCase("tr").normalize("NFKD")
  .replace(/\p{M}/gu, "").replace(/ı/g, "i");

// Aranan her sözcük depremin yerinde ya da ilinde geçmeli.
export function searchPlaces(events, text) {
  const words = fold(text).split(/\s+/).filter(Boolean);
  if (!words.length) return events;
  return events.filter((e) => {
    const place = fold(`${e.place ?? ""} ${e.province ?? ""}`);
    return words.every((word) => place.includes(word));
  });
}

// Filtreler adres çubuğunda tutulur; böylece bağlantı paylaşılabilir ve geri tuşu çalışır.
export const FILTER_DEFAULTS = { period: "7", minmag: "2", province: "", search: "", day: "", sort: "time" };
// Adres çubuğundaki adı -> sıralama seçeneği
const SORT_KEYS = { yeni: "time", buyuk: "mag", sig: "shallow", derin: "deep" };
const FILTER_KEYS = { period: "donem", minmag: "min", province: "il", search: "ara", day: "gun", sort: "sira" };

const SEARCH_MAX = 60; // index.html'deki maxlength ile aynı

// Varsayılan değerler adrese yazılmaz: ?donem=30g&min=4&il=İzmir
export function filtersToQuery(filters) {
  const query = new URLSearchParams();
  for (const [name, key] of Object.entries(FILTER_KEYS)) {
    let value = filters[name];
    if (name === "search") value = value?.trim();
    if (value === undefined || value === FILTER_DEFAULTS[name]) continue;
    if (name === "period" && /^\d+$/.test(value)) value += "g";
    if (name === "sort") value = Object.keys(SORT_KEYS).find((k) => SORT_KEYS[k] === value) ?? value;
    query.set(key, value);
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

// allowed: her filtre için seçilebilen değerler. Tanınmayan değer varsayılana döner.
export function queryToFilters(search, allowed) {
  const query = new URLSearchParams(search);
  const filters = { ...FILTER_DEFAULTS };
  for (const [name, key] of Object.entries(FILTER_KEYS)) {
    let value = query.get(key);
    if (value === null) continue;
    if (name === "search") { filters.search = value.trim().slice(0, SEARCH_MAX); continue; } // serbest metin
    if (name === "day") { if (dayRange(value)) filters.day = value; continue; }
    if (name === "period") value = value.replace(/g$/i, "");
    if (name === "minmag") value = String(Number(value.replace(",", ".")));
    if (name === "sort") value = SORT_KEYS[value] ?? value;
    if (allowed[name]?.has(value)) filters[name] = value;
  }
  return filters;
}

// "25 dakika önce", "3 saat önce"; bir günden eskiyse (ya da saat ileri görünüyorsa) boş döner.
export function agoText(time, now) {
  const minutes = Math.floor((now - time) / 60e3);
  if (!(minutes >= 0 && minutes < 24 * 60)) return "";
  if (minutes < 1) return "az önce";
  return minutes < 60 ? `${minutes} dakika önce` : `${Math.floor(minutes / 60)} saat önce`;
}

const oneDigit = new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// "7,2 km"; bilinmiyorsa "–". Sondaki + 0, -0,04 gibi değerlerin "-0,0" yazılmasını önler.
export const depthText = (depth) =>
  Number.isFinite(depth) ? `${oneDigit.format(Math.round(depth * 10) / 10 + 0)} km` : "–";

// Derinliği bilinmeyenler iki yönde de sona kalır.
const byDepth = (sign) => (a, b) => {
  const known = Number.isFinite(b.depth) - Number.isFinite(a.depth);
  return known || (Number.isFinite(a.depth) ? sign * (a.depth - b.depth) : 0);
};

const ORDERS = {
  time: () => 0,
  mag: (a, b) => b.mag - a.mag,
  shallow: byDepth(1),
  deep: byDepth(-1),
};

// Listeyi sıralar; eşitlikte yeni olan önce gelir. Verilen diziyi değiştirmez.
export function sortEvents(events, by = "time") {
  const order = ORDERS[by] ?? ORDERS.time;
  return [...events].sort((a, b) => order(a, b) || b.time - a.time);
}

// Seçilen ilin haritada gösterileceği alan: ilin merkezi ve o ildeki bütün depremler.
// Tek bir deprem haritayı sokak düzeyine indirmesin diye her kenar en az `minSpan` derece.
export function focusBounds(events, center, minSpan = 0.6) {
  const points = center ? [center, ...events] : events;
  if (!points.length) return null;
  const lats = points.map((p) => p.lat), lons = points.map((p) => p.lon);
  const widen = (lo, hi) => {
    const pad = Math.max(0, minSpan - (hi - lo)) / 2;
    return [lo - pad, hi + pad];
  };
  const [south, north] = widen(Math.min(...lats), Math.max(...lats));
  const [west, east] = widen(Math.min(...lons), Math.max(...lons));
  return [[south, west], [north, east]];
}

// Son `hours` saatte `min` ve üzeri büyüklükteki depremler, en büyüğü başta.
export function strongRecent(events, now, min = 4, hours = 24) {
  return events.filter((e) => e.mag >= min && e.time <= now && e.time > now - hours * HOUR)
    .sort((a, b) => b.mag - a.mag || b.time - a.time);
}

const CSV_COLUMNS = ["zaman", "buyukluk", "tur", "yer", "il", "derinlik_km", "enlem", "boylam", "kaynak"];
const csvCell = (value) => {
  const text = String(value ?? "");
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

// Listedeki depremler; zaman Türkiye saatiyle. Excel'de Türkçe harfler bozulmasın diye BOM ile başlar.
export function toCsv(events) {
  const rows = events.map((e) => [
    new Date(e.time + TR_OFFSET).toISOString().slice(0, 19).replace("T", " "),
    e.mag, e.magtype, e.place, e.province, Number.isFinite(e.depth) ? e.depth : "", e.lat, e.lon, e.source,
  ].map(csvCell).join(","));
  return "\ufeff" + [CSV_COLUMNS.join(","), ...rows].join("\r\n") + "\r\n";
}

// Listedeki depremler GeoJSON olarak; QGIS, geojson.io gibi harita araçlarında açılır.
// Koordinat sırası boylam, enlem, yükseklik (metre); derinlik yerin altı olduğu için eksidir.
export function toGeoJson(events) {
  return JSON.stringify({
    type: "FeatureCollection",
    features: events.map((e) => {
      const known = Number.isFinite(e.depth);
      return {
        type: "Feature", id: e.id,
        geometry: { type: "Point", coordinates: known ? [e.lon, e.lat, Math.round(e.depth * -1000) + 0] : [e.lon, e.lat] },
        properties: { zaman: new Date(e.time).toISOString().slice(0, 19) + "Z", buyukluk: e.mag, tur: e.magtype, yer: e.place,
          il: e.province, derinlik_km: known ? e.depth : null, kaynak: e.source },
      };
    }),
  });
}

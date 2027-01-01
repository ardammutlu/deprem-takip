import {
  DAY, FILTER_DEFAULTS, HOUR, agoText, bucket, countByMagnitude, dayKey, dayRange, depthText, eventQuery, filtersToQuery, findEvent, focusBounds, fromEmsc, median, mergeLive, monthKey, niceMax,
  fold, isValidEvent, locationText, monthRange, parseEventKey, queryToFilters, searchPlaces, sortEvents, strongRecent, toCsv, toGeoJson, topProvinces,
} from "./data.js";
import { createArchive } from "./archive.js";

const $ = (id) => document.getElementById(id);
const TIERS = [
  { min: 5, label: "5 ve üzeri", color: "--m4" },
  { min: 4, label: "4 – 4,9", color: "--m3" },
  { min: 3, label: "3 – 3,9", color: "--m2" },
  { min: -9, label: "3'ten küçük", color: "--m1" },
];
const PAGE = 50;
const tz = "Europe/Istanbul";
const num = new Intl.NumberFormat("tr-TR");
const one = new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmt = (options) => {
  const f = new Intl.DateTimeFormat("tr-TR", { timeZone: tz, ...options });
  return (ms) => f.format(ms);
};
const fullTime = fmt({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dayLabel = fmt({ day: "numeric", month: "short" });
const hourLabel = fmt({ hour: "2-digit", minute: "2-digit" });
const monthLabel = (key) =>
  new Intl.DateTimeFormat("tr-TR", { timeZone: "UTC", month: "long", year: "numeric" })
    .format(Date.parse(`${key}-01T00:00:00Z`));

const tier = (mag) => TIERS.find((t) => mag >= t.min);
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
function dot(mag) {
  const d = el("i", { className: "dot" });
  d.style.background = `var(${tier(mag).color})`;
  return d;
}

let shownRange, provinces = [], live = [], liveOk = false, shown = PAGE, view = [], drawId = 0;
let day = "", base = []; // grafikte seçilen gün ve gün süzgecinden önceki depremler
const archive = createArchive((url) => fetch(url));
const markers = new Map();

const HOME = [[38.9, 35.2], 6];
const map = L.map("map", { preferCanvas: true, minZoom: 4 }).setView(...HOME);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 18,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
const layer = L.layerGroup().addTo(map);

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.json();
}

function range() {
  const value = $("period").value;
  if (value.includes("-")) return monthRange(value);
  const end = Date.now();
  return [end - value * DAY, end];
}

async function loadRange(start, end) {
  const keys = [...new Set([monthKey(start), monthKey((start + end) / 2), monthKey(end - 1)])];
  const stored = (await Promise.all(keys.map(archive.load))).flat();
  return mergeLive(stored, live).filter((e) => e.time >= start && e.time < end);
}

async function refreshLive() {
  const start = new Date(Date.now() - DAY).toISOString().slice(0, 19);
  try {
    const data = await getJson(
      "https://www.seismicportal.eu/fdsnws/event/1/query?format=json&limit=1000" +
      `&start=${start}&minlat=35&maxlat=43&minlon=25&maxlon=45.5`);
    live = data.features.filter((f) => f.properties.evtype === "ke")
      .map((f) => fromEmsc(f, provinces)).filter(isValidEvent);
    liveOk = true;
  } catch {
    liveOk = false; // arşiv tek başına yeterli
  }
}

function showStatus() {
  $("status").textContent = liveOk
    ? `Canlı, son kontrol ${hourLabel(Date.now())}`
    : `Canlı akışa ulaşılamadı, arşiv ${fullTime(Date.parse(archive.index.updated))} itibarıyla`;
}

// Filtre alanlarının id'leri filtre adlarıyla aynı.
const FILTERS = Object.keys(FILTER_DEFAULTS).filter((id) => $(id)); // önbellekteki eski sayfada arama kutusu olmayabilir
const searchText = () => $("search")?.value ?? "";
const currentFilters = () => ({ ...Object.fromEntries(FILTERS.map((id) => [id, $(id).value])), day });

function applyQuery() {
  const allowed = Object.fromEntries(
    FILTERS.map((id) => [id, new Set([...($(id).options ?? [])].map((o) => o.value))]));
  const filters = queryToFilters(location.search, allowed);
  for (const id of FILTERS) $(id).value = filters[id];
  day = filters.day;
}

function saveQuery(replace = false) {
  const url = filtersToQuery(currentFilters()) || location.pathname;
  history[replace ? "replaceState" : "pushState"](null, "", url);
}

// Seçili filtrelerden bağımsız olarak son 24 saatin 4+ depremlerini bildirir.
async function updateAlert() {
  const now = Date.now();
  let strong;
  try {
    strong = strongRecent(await loadRange(now - DAY, now + 1), now);
  } catch {
    return;
  }
  const alert = $("alert");
  if (!alert) return; // önbellekte eski sayfa kalmışsa
  alert.hidden = !strong.length;
  if (!strong.length) return;
  const [top] = strong;
  alert.replaceChildren(
    el("strong", { textContent: `⚠︎ Son 24 saatte 4 ve üzeri büyüklükte ${strong.length} deprem oldu.` }),
    `En büyüğü ${one.format(top.mag)}, ${top.place}, ${fullTime(top.time)}. Listelemek için tıklayın.`);
}

async function draw() {
  const id = ++drawId;
  const [start, end] = range();
  let events;
  try {
    events = await loadRange(start, end);
  } catch {
    $("status").textContent = "Bu dönemin verisi yüklenemedi. Sayfayı yenileyin.";
    return;
  }
  if (id !== drawId) return; // bu arada filtre değişti
  const min = +$("minmag").value, province = $("province").value;
  base = searchPlaces(events, searchText())
    .filter((e) => e.mag >= min && (!province || e.province === province));
  const picked = pickedDay(start, end);
  view = picked ? base.filter((e) => e.time >= picked[0] && e.time < picked[1]) : base;
  showStatus();
  drawTiles();
  drawLegend();
  drawMap();
  shownRange = [start, end];
  drawTime(start, end);
  drawProvinces();
  drawRows();
}

// Seçilen günün aralığı. Gün ekrandaki dönemin dışındaysa ya da grafik saatlikse seçim yok sayılır.
function pickedDay(start, end) {
  const picked = dayRange(day);
  return picked && end - start > DAY && picked[1] > start && picked[0] < end ? picked : null;
}

function pickDay(key) {
  day = key;
  saveQuery();
  shown = PAGE;
  return draw();
}

function drawTiles() {
  const depth = median(view.map((e) => e.depth));
  $("t-count").textContent = num.format(view.length);
  $("t-max").textContent = view.length ? one.format(view.reduce((m, e) => Math.max(m, e.mag), -9)) : "–";
  $("t-depth").textContent = depth === null ? "–" : `${num.format(Math.round(depth))} km`;
}

function drawLegend() {
  const counts = countByMagnitude(view, TIERS.map((t) => t.min));
  $("legend").replaceChildren(...TIERS.map((t, i) =>
    el("span", {}, dot(t.min), `${t.label} `, el("b", { textContent: num.format(counts[i]) }))).reverse());
}

function popup(e) {
  const copy = el("button", { type: "button", className: "copy", textContent: "Bağlantıyı kopyala" });
  copy.addEventListener("click", async () => {
    const url = new URL(eventQuery(e), location.href);
    try {
      await navigator.clipboard.writeText(url.href);
      copy.textContent = "Kopyalandı";
    } catch {
      history.replaceState(null, "", url);
      copy.textContent = "Adres çubuğundan kopyalayın";
    }
  });
  return el("div", {},
    el("strong", { textContent: `${one.format(e.mag)} ${e.magtype}` }),
    el("div", { textContent: e.place }),
    el("div", { textContent: locationText(e, provinces) }),
    el("div", {}, ...timeNodes(e)),
    el("div", { textContent: `Derinlik ${depthText(e.depth)}` }),
    el("div", { textContent: `Kaynak: ${e.source}` }), copy);
}

function drawMap() {
  // Açık bilgi kutusu, deprem hâlâ listedeyse yeniden çizimden sonra da açık kalsın.
  const open = [...markers].find(([, marker]) => marker.isPopupOpen())?.[0];
  layer.clearLayers();
  markers.clear();
  const colors = new Map(TIERS.map((t) => [t, cssVar(t.color)]));
  const ring = cssVar("--surface");
  for (const e of [...view].sort((a, b) => a.mag - b.mag)) { // büyükler üstte kalsın
    const marker = L.circleMarker([e.lat, e.lon], {
      radius: Math.max(4, 1.9 ** (e.mag - 1) + 2.5), weight: 1, color: ring,
      fillColor: colors.get(tier(e.mag)), fillOpacity: 0.85,
    }).bindPopup(() => popup(e)).addTo(layer);
    markers.set(e.id, marker);
  }
  const reopened = markers.get(open);
  if (!reopened) return;
  const { options } = reopened.getPopup();
  options.autoPan = false; // kullanıcının kaydırdığı harita yerinden oynamasın
  reopened.openPopup();
  options.autoPan = true;
}

function focusEvent(e) {
  map.setView([e.lat, e.lon], 9, { animate: false });
  markers.get(e.id)?.openPopup();
}

// İl seçimi değişince haritayı o ile yaklaştırır, seçim kalkınca bütün bölgeye döner.
// Yalnızca il değişince çalışır; canlı yenilemede kullanıcının kaydırdığı harita korunur.
let focused = "";
function focusProvince() {
  const province = $("province").value;
  if (province === focused) return;
  focused = province;
  const found = provinces.find(([name]) => name === province);
  if (!found) { map.setView(...HOME); return; }
  const [, lat, lon] = found;
  map.fitBounds(focusBounds(view, { lat, lon }), { padding: [24, 24], maxZoom: 9 });
}

function svg(tag, attrs, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

function drawTime(start, end) {
  const hourly = end - start <= DAY;
  const bins = bucket(base, start, end, hourly ? HOUR : DAY);
  const picked = pickedDay(start, end) ? day : "";
  $("time-title").textContent = hourly ? "Saatlik deprem sayısı" : "Günlük deprem sayısı";
  const W = $("chart-time").clientWidth || 320, H = 150, left = 34, bottom = 20, top = 8;
  const max = niceMax(Math.max(...bins.map((b) => b.count)));
  const y = (v) => top + (H - top - bottom) * (1 - v / max);
  const slot = (W - left) / bins.length, width = Math.min(24, Math.max(1, slot - 2));
  const label = hourly ? hourLabel : dayLabel;
  const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: hourly ? "img" : "group",
    class: picked ? "picked" : "",
    "aria-label": `${$("time-title").textContent}, en yüksek ${Math.max(...bins.map((b) => b.count))}` });
  for (const v of [0, max / 2, max]) {
    const text = svg("text", { x: left - 6, y: y(v) + 4, "text-anchor": "end" });
    text.textContent = num.format(v);
    root.append(svg("line", { class: "grid", x1: left, x2: W, y1: y(v), y2: y(v) }), text);
  }
  const every = Math.ceil(bins.length / Math.max(2, Math.floor((W - left) / 58)));
  bins.forEach((b, i) => {
    const x = left + i * slot + (slot - width) / 2, h = y(0) - y(b.count), r = Math.min(4, width / 2, h);
    const group = svg("g", {});
    if (b.count) {
      group.append(svg("path", { class: "bar",
        d: `M${x},${y(0)}v${r - h}q0,${-r} ${r},${-r}h${width - 2 * r}q${r},0 ${r},${r}v${h - r}z` }));
    }
    group.append(svg("rect", { class: "hit", x: left + i * slot, y: 0, width: slot, height: H - bottom }));
    tooltip(group, `${label(b.start)}: ${num.format(b.count)} deprem`);
    if (!hourly) {
      const key = dayKey(b.start);
      dayButton(group, key, `${label(b.start)}: ${num.format(b.count)} deprem`, picked);
      group.setAttribute("tabindex", key === (picked || dayKey(bins.at(-1).start)) ? 0 : -1);
    }
    root.append(group);
    if (i % every === 0) {
      const text = svg("text", { x: left + (i + 0.5) * slot, y: H - 4, "text-anchor": "middle" });
      text.textContent = label(b.start);
      root.append(text);
    }
  });
  const chart = $("chart-time"), focusedDay = chart.contains(document.activeElement) && document.activeElement.dataset.day;
  chart.replaceChildren(root);
  if (focusedDay) root.querySelector(`[data-day="${focusedDay}"]`)?.focus({ preventScroll: true }); // yeniden çizim odağı düşürmesin
  const clear = $("clear-day");
  if (!clear) return; // önbellekte eski sayfa kalmışsa
  clear.hidden = !picked;
  clear.textContent = picked ? `${dayLabel(dayRange(picked)[0])} seçili, bütün günleri göster` : "";
}

// Günlük sütun: tıklanınca harita ve liste o günle sınırlanır, yeniden tıklanınca açılır.
// Tab grafiğe tek adımda girer; günler arasında sağ ve sol oklarla gezilir.
function dayButton(group, key, name, picked) {
  group.dataset.day = key;
  group.setAttribute("role", "button");
  group.setAttribute("aria-label", name);
  group.setAttribute("aria-pressed", key === picked);
  group.addEventListener("click", () => pickDay(key === picked ? "" : key));
  group.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); pickDay(key === picked ? "" : key); return; }
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const days = [...group.parentNode.querySelectorAll("[data-day]")];
    const next = step && days[days.indexOf(group) + step];
    if (!next) return;
    event.preventDefault();
    group.setAttribute("tabindex", -1);
    next.setAttribute("tabindex", 0);
    next.focus();
  });
}

function tooltip(node, text) {
  const tip = $("tip");
  node.addEventListener("pointermove", (event) => {
    tip.textContent = text;
    tip.hidden = false;
    const half = tip.offsetWidth / 2 + 4;
    tip.style.left = `${Math.min(innerWidth - half, Math.max(half, event.clientX))}px`;
    tip.style.top = `${event.clientY}px`;
  });
  node.addEventListener("pointerleave", () => { tip.hidden = true; });
}

function drawProvinces() {
  const top = topProvinces(view), chart = $("chart-provinces"), selected = $("province").value;
  // Satırlar baştan çizilir; klavye odağı aynı ilin düğmesinde kalsın.
  const focusedName = chart.contains(document.activeElement) ? document.activeElement.textContent : null;
  chart.replaceChildren(...(top.length ? top.flatMap(([name, count]) => {
    const bar = el("i");
    bar.style.width = `${(count / top[0][1]) * 80}%`;
    const button = el("button", { type: "button", textContent: name,
      title: name === selected ? "Bütün bölgeyi göster" : "Yalnızca bu ili göster" });
    button.setAttribute("aria-pressed", name === selected);
    button.addEventListener("click", () => {
      $("province").value = name === selected ? "" : name;
      $("province").dispatchEvent(new Event("change"));
    });
    return [button,
      el("span", { className: "track" }, bar, el("span", { textContent: num.format(count) }))];
  }) : [el("p", { className: "empty", textContent: "Bu filtrelere uyan kayıt yok." })]));
  if (focusedName) [...chart.querySelectorAll("button")].find((b) => b.textContent === focusedName)?.focus({ preventScroll: true });
}

// Depremin saati ve son bir gün içindeyse ne kadar önce olduğu.
function timeNodes(e) {
  const ago = el("span", { className: "ago", textContent: agoText(e.time, Date.now()) });
  ago.dataset.time = e.time;
  return [`${fullTime(e.time)} `, ago];
}

// Açık kalan sayfada "3 dakika önce" eskimesin; yalnızca yazılar değişir, liste yeniden çizilmez.
function refreshAgo() {
  for (const node of document.querySelectorAll(".ago")) node.textContent = agoText(+node.dataset.time, Date.now());
}

function drawRows() {
  const sorted = sortEvents(view, $("sort").value);
  $("rows").replaceChildren(...sorted.slice(0, shown).map((e) => {
    const place = el("button", { type: "button", textContent: e.place, title: "Haritada göster" });
    place.addEventListener("click", () => {
      $("map").scrollIntoView({ block: "center" });
      focusEvent(e);
    });
    return el("tr", {},
      el("td", {}, dot(e.mag), one.format(e.mag)),
      el("td", {}, place),
      el("td", {}, ...timeNodes(e)),
      el("td", { className: "num", textContent: depthText(e.depth) }));
  }));
  if (!sorted.length) {
    $("rows").append(el("tr", {}, el("td", { colSpan: 4, className: "empty", textContent: "Bu filtrelere uyan deprem yok." })));
  }
  $("more").hidden = sorted.length <= shown;
}

function download(extension, type, convert) {
  const sorted = sortEvents(view, $("sort").value);
  const url = URL.createObjectURL(new Blob([convert(sorted)], { type }));
  const name = ["deprem", $("period").value.includes("-") ? $("period").value : `son-${$("period").value}-gun`, shownRange && pickedDay(...shownRange) && day,
    $("province").value && slug($("province").value), slug(searchText()), `m${$("minmag").value}`].filter(Boolean).join("-");
  el("a", { href: url, download: `${name}.${extension}` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const slug = (text) => fold(text).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function fillMonths() {
  const selected = $("period").value;
  $("months").replaceChildren(...[...archive.index.months].reverse().map(
    (m) => new Option(`${monthLabel(m.month)} (${num.format(m.count)})`, m.month)));
  $("period").value = selected;
}

// Canlı akış yalnızca son 24 saati verir. Sayfa günlerce açık kalırsa daha eskisi arşivden
// tamamlanmalı, "son 24 saat"ten çıkan depremler de ekrandan kalkmalı.
let checked = Date.now();
async function refresh() {
  checked = Date.now();
  const before = live.map((e) => e.id + e.mag).join();
  const [renewed] = await Promise.all([archive.refresh(), refreshLive()]);
  if (renewed) fillMonths();
  const expired = base.some((e) => e.time < range()[0]);
  // Değişen bir şey yoksa haritayı yeniden çizme; açık bilgi kutusu kapanmasın.
  if (!renewed && !expired && live.map((e) => e.id + e.mag).join() === before) return showStatus();
  await draw();
  updateAlert();
}

async function start() {
  try {
    [provinces] = await Promise.all([getJson("iller.json"), archive.open()]);
  } catch {
    $("status").textContent = "Veriler yüklenemedi. Sayfayı yenileyin.";
    return;
  }
  fillMonths();
  $("province").append(...provinces.map(([name]) => new Option(name, name)));

  // Bağlantı tek bir depremi gösteriyorsa (?deprem=...) o deprem çizilince haritada açılır.
  const wanted = parseEventKey(new URLSearchParams(location.search).get("deprem"));
  const showWanted = () => {
    const found = findEvent(view, wanted);
    if (found) focusEvent(found);
    return found;
  };
  applyQuery();
  if (!wanted) saveQuery(true); // adresteki geçersiz değerleri temizle
  const reset = () => { saveQuery(); shown = PAGE; return draw(); };
  $("minmag").addEventListener("change", reset);
  $("period").addEventListener("change", () => { day = ""; return reset(); });
  $("clear-day")?.addEventListener("click", () => { $("period").focus(); pickDay(""); });
  $("province").addEventListener("change", async () => { await reset(); focusProvince(); });
  let typing;
  $("search")?.addEventListener("input", () => {
    clearTimeout(typing);
    // Her harf geri tuşuna ayrı bir adım eklemesin diye adres yerinde değiştirilir.
    typing = setTimeout(() => { saveQuery(true); shown = PAGE; draw(); }, 250);
  });
  $("filters").addEventListener("submit", (event) => event.preventDefault());
  $("sort").addEventListener("change", () => { saveQuery(); drawRows(); });
  addEventListener("popstate", async () => { applyQuery(); shown = PAGE; await draw(); focusProvince(); });
  $("more").addEventListener("click", () => { shown += PAGE; drawRows(); });
  $("download").addEventListener("click", () => download("csv", "text/csv;charset=utf-8", toCsv));
  $("download-geojson")?.addEventListener("click", () => download("geojson", "application/geo+json", toGeoJson));
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", draw);
  // Yalnızca zaman grafiği genişliğe bağlıdır. Telefonda sayfa kayarken adres çubuğu gizlenince
  // de "resize" gelir; o zaman genişlik değişmediği için hiçbir şey yeniden çizilmez.
  setInterval(refreshAgo, 30e3);
  let timer, width = innerWidth;
  addEventListener("resize", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (innerWidth === width || !shownRange) return;
      width = innerWidth;
      drawTime(...shownRange);
    }, 200);
  });

  await draw();
  focusProvince(); // adreste il varsa (?il=Van) haritayı ona yaklaştır
  const shownWanted = wanted && showWanted();
  await refreshLive();
  await draw();
  if (wanted && !shownWanted && !showWanted()) { // arşive henüz girmemişse canlı akışta aranır
    $("status").textContent = "Bağlantıdaki deprem bulunamadı; kayıt geri çekilmiş olabilir.";
  }
  await updateAlert();
  const every = 2 * 60e3;
  setInterval(() => { if (!document.hidden) refresh(); }, every);
  // Arka plandaki sekmeye dönülünce eski veriyle beklenmesin.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - checked >= every) refresh();
  });
}

start();

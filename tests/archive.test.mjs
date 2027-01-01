import assert from "node:assert/strict";
import { test } from "node:test";
import { createArchive } from "../site/archive.js";

const HEADER = "id,time,lat,lon,depth,mag,magtype,place,province,source\n";
const row = (id) => `${id},2026-12-14T12:00:00Z,39,29,7,3.1,ML,Van,Van,AFAD\n`;

// Sahte sunucu: dosyalar sonradan değiştirilebilir, `down` iken bütün istekler düşer.
function server(files) {
  const state = { files, down: false, requests: [] };
  const get = async (url) => {
    state.requests.push(url);
    const name = url.replace(/^data\//, "").replace(/\?.*/, "");
    if (state.down) throw new Error("bağlantı yok");
    const body = state.files[name];
    return { ok: body !== undefined, status: body === undefined ? 404 : 200,
      text: async () => body, json: async () => JSON.parse(body) };
  };
  return [state, createArchive(get)];
}
const index = (updated, ...months) => JSON.stringify({ updated, months: months.map((month) => ({ month })) });
const ids = async (archive, key) => (await archive.load(key)).map((e) => e.id);

test("ay bir kez indirilir, arşivde olmayan ay istenmez", async () => {
  const [state, archive] = server({ "index.json": index("1", "2026-12"), "2026-12.csv": HEADER + row("a") });
  await archive.open();
  assert.deepEqual(await ids(archive, "2026-12"), ["a"]);
  assert.deepEqual(await ids(archive, "2026-12"), ["a"]);
  assert.deepEqual(await ids(archive, "2027-01"), []);
  assert.equal(state.requests.filter((url) => url.includes(".csv")).length, 1);
});

test("arşiv güncellenince açık sayfa yeni kayıtları ve yeni ayı görür", async () => {
  const [state, archive] = server({ "index.json": index("1", "2026-12"), "2026-12.csv": HEADER + row("a") });
  await archive.open();
  await archive.load("2026-12");
  assert.equal(await archive.refresh(), false); // değişen bir şey yok
  state.files = { "index.json": index("2", "2026-12", "2027-01"),
    "2026-12.csv": HEADER + row("a") + row("b"), "2027-01.csv": HEADER + row("c") };
  assert.equal(await archive.refresh(), true);
  assert.deepEqual(await ids(archive, "2026-12"), ["a", "b"]);
  assert.deepEqual(await ids(archive, "2027-01"), ["c"]);
  assert.equal(archive.index.months.length, 2);
});

test("yenileme yarıda kalırsa eldeki veri korunur, sonra yeniden denenir", async () => {
  const [state, archive] = server({ "index.json": index("1", "2026-12"), "2026-12.csv": HEADER + row("a") });
  await archive.open();
  await archive.load("2026-12");
  state.down = true;
  assert.equal(await archive.refresh(), false);
  state.down = false;
  state.files = { "index.json": index("2", "2026-12") }; // dizin yeni, ay dosyası henüz yok
  assert.equal(await archive.refresh(), false);
  assert.deepEqual(await ids(archive, "2026-12"), ["a"]);
  state.files["2026-12.csv"] = HEADER + row("b");
  assert.equal(await archive.refresh(), true);
  assert.deepEqual(await ids(archive, "2026-12"), ["b"]);
});

test("inemeyen ay saklanmaz, yeniden istenir", async () => {
  const [state, archive] = server({ "index.json": index("1", "2026-12") });
  await archive.open();
  await assert.rejects(archive.load("2026-12"));
  state.files["2026-12.csv"] = HEADER + row("a");
  assert.deepEqual(await ids(archive, "2026-12"), ["a"]);
});

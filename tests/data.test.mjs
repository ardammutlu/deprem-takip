import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY, HOUR, bucket, fromEmsc, median, mergeLive, monthRange, parseCsv } from "../site/data.js";

const at = (text) => Date.parse(text);
const quake = (id, time, lat = 39, lon = 29) => ({ id, time: at(time), lat, lon });

test("CSV tırnaklı alanları çözer", () => {
  assert.deepEqual(parseCsv('id,place\n1,"Ege, ""açık"""\n2,Van\n'), [
    { id: "1", place: 'Ege, "açık"' }, { id: "2", place: "Van" }]);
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

test("ortanca", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
});

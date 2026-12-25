import assert from "node:assert/strict";
import test from "node:test";
import { distanceKm, evaluate } from "../app/watch-rules.ts";

const now = new Date(2026, 5, 1, 12).getTime();
const profile = { id: "p", name: "LA", active: true, area: { kind: "circle", lat: 34.05, lon: -118.25, radiusKm: 200 }, minMag: 4, nightMinMag: 5, minPager: "", updates: true, since: now - 3_600_000 };
const quake = (over = {}) => ({ id: "a", properties: { mag: 4.5, place: "x", time: now - 60_000, url: "u", alert: null, ids: ",a,", type: "earthquake", ...over }, geometry: { coordinates: [-118, 34, 10] } });
const run = (events, seen = {}, over = {}, at = now) => evaluate(events, [{ ...profile, ...over }], seen, () => [[-126, 31, -113, 41]], at);

test("matches once, then only on a large revision", () => {
  const first = run([quake()]);
  assert.equal(first.notices.length, 1);
  assert.equal(run([quake()], first.seen).notices.length, 0);
  assert.equal(run([quake({ mag: 4.8 })], first.seen).notices.length, 0);
  assert.equal(run([quake({ mag: 5.0 })], first.seen).notices[0].revised, true);
  assert.equal(run([quake({ mag: 5.0 })], first.seen, { updates: false }).notices.length, 0);
});

test("a renamed event ID does not repeat", () => {
  const { seen } = run([quake()]);
  assert.equal(run([{ ...quake({ ids: ",a,b," }), id: "b" }], seen).notices.length, 0);
});

test("night, age, area, PAGER and on/off filters", () => {
  const night = new Date(2026, 5, 1, 23).getTime();
  assert.equal(run([quake()], {}, {}, night).notices.length, 0);
  assert.equal(run([quake({ time: now - 7_200_000 })]).notices.length, 0);
  assert.equal(run([quake()], {}, { area: { kind: "circle", lat: 40, lon: -74, radiusKm: 200 } }).notices.length, 0);
  assert.equal(run([quake()], {}, { area: { kind: "lens", id: "san-andreas" } }).notices.length, 1);
  assert.equal(run([quake()], {}, { minPager: "yellow" }).notices.length, 0);
  assert.equal(run([quake()], {}, { active: false }).notices.length, 0);
  assert.ok(Math.abs(distanceKm(0, 179.5, 0, -179.5) - 111) < 1);
});

// Pure matching rules for watch profiles, modelled on USGS ENS region settings.

export type Bounds = [number, number, number, number];

export type Area =
  | { kind: "world" }
  | { kind: "lens"; id: string }
  | { kind: "circle"; lat: number; lon: number; radiusKm: number };

export type PagerLevel = "" | "yellow" | "orange" | "red";

export type WatchProfile = {
  id: string;
  name: string;
  active: boolean;
  area: Area;
  minMag: number;
  nightMinMag: number; // applies 22:00–07:00 in the viewer's local time
  minPager: PagerLevel;
  updates: boolean;
  since: number; // only events originating after this time notify
};

export type WatchEvent = {
  id: string;
  properties: {
    mag: number | null;
    place: string | null;
    time: number;
    url: string;
    alert: string | null;
    ids?: string | null;
    type: string;
  };
  geometry: { coordinates: [number, number, number] };
};

export type Seen = Record<string, { mag: number; time: number }>;

export type Notice = { event: WatchEvent; profile: WatchProfile; revised: boolean };

const PAGER_RANK: Record<string, number> = { green: 1, yellow: 2, orange: 3, red: 4 };
export const REVISION_STEP = 0.5;
export const RETAIN_MS = 3 * 24 * 60 * 60 * 1000;

export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

export function isNight(time: number) {
  const hour = new Date(time).getHours();
  return hour >= 22 || hour < 7;
}

export function matches(
  profile: WatchProfile,
  event: WatchEvent,
  lensWindows: (id: string) => Bounds[],
  now: number,
) {
  const { mag, alert, type } = event.properties;
  if (!profile.active || type !== "earthquake" || mag == null) return false;
  if (mag < (isNight(now) ? profile.nightMinMag : profile.minMag)) return false;
  if (profile.minPager && (PAGER_RANK[alert ?? ""] ?? 0) < PAGER_RANK[profile.minPager]) return false;
  const [lon, lat] = event.geometry.coordinates;
  const { area } = profile;
  if (area.kind === "circle") return distanceKm(area.lat, area.lon, lat, lon) <= area.radiusKm;
  if (area.kind === "lens") {
    return lensWindows(area.id).some(
      ([west, south, east, north]) => lon >= west && lon <= east && lat >= south && lat <= north,
    );
  }
  return true;
}

/** One notice per event, even when several profiles match (as ENS does). */
export function evaluate(
  events: WatchEvent[],
  profiles: WatchProfile[],
  seen: Seen,
  lensWindows: (id: string) => Bounds[],
  now: number,
) {
  const next: Seen = Object.fromEntries(
    Object.entries(seen).filter(([, value]) => now - value.time < RETAIN_MS),
  );
  const notices: Notice[] = [];
  for (const event of events) {
    // USGS can change an event's preferred ID, so check every alias.
    const aliases = [event.id, ...(event.properties.ids ?? "").split(",").filter(Boolean)];
    const previous = aliases.map((id) => next[id]).find(Boolean);
    const mag = event.properties.mag ?? 0;
    const revised = previous !== undefined && Math.abs(mag - previous.mag) >= REVISION_STEP - 1e-9;
    const profile = profiles.find(
      (item) =>
        event.properties.time >= item.since &&
        (previous === undefined || (revised && item.updates)) &&
        matches(item, event, lensWindows, now),
    );
    if (!profile) continue;
    notices.push({ event, profile, revised });
    for (const id of aliases) next[id] = { mag, time: event.properties.time };
  }
  return { notices, seen: next };
}

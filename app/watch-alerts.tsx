"use client";

import { FormEvent, useEffect, useState } from "react";
import { Area, Bounds, evaluate, PagerLevel, Seen, WatchEvent, WatchProfile } from "./watch-rules";

const FEED = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson";
const STORE = "seismic-atlas:watch:v1";
const POLL_MS = 60_000;

type Entry = { key: string; text: string; detail: string; url: string };
type Saved = { profiles: WatchProfile[]; seen: Seen; log: Entry[] };
type Lens = { id: string; name: string; windows: Bounds[]; global?: boolean };

const EMPTY: Saved = { profiles: [], seen: {}, log: [] };

function read(): Saved {
  try {
    return { ...EMPTY, ...JSON.parse(window.localStorage.getItem(STORE) ?? "{}") };
  } catch {
    return EMPTY;
  }
}

function write(value: Saved) {
  try {
    window.localStorage.setItem(STORE, JSON.stringify(value));
  } catch {
    // Storage can be blocked; profiles then last only for this visit.
  }
}

export default function WatchAlerts({ lenses }: { lenses: Lens[] }) {
  const [saved, setSaved] = useState<Saved>(EMPTY);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState("No active profiles.");
  const [permission, setPermission] = useState("unsupported");
  const [kind, setKind] = useState<Area["kind"]>("circle");
  const [point, setPoint] = useState({ lat: "", lon: "" });

  useEffect(() => {
    const kickoff = window.setTimeout(() => {
      setSaved(read());
      if ("Notification" in window) setPermission(Notification.permission);
      setReady(true);
    }, 0);
    return () => window.clearTimeout(kickoff);
  }, []);

  useEffect(() => {
    if (ready) write(saved);
  }, [ready, saved]);

  const { profiles } = saved;
  const watching = profiles.some((profile) => profile.active);

  useEffect(() => {
    if (!watching) return;
    const controller = new AbortController();
    const windows = (id: string) => lenses.find((lens) => lens.id === id)?.windows ?? [];
    const poll = async () => {
      try {
        const response = await fetch(FEED, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error(String(response.status));
        const events = ((await response.json()) as { features: WatchEvent[] }).features;
        // Read storage again so a second open tab does not repeat a notice.
        const current = read();
        const { notices, seen } = evaluate(events, profiles, current.seen, windows, Date.now());
        const entries = notices.map(({ event, profile, revised }) => ({
          key: `${event.id}-${event.properties.mag}`,
          text: `${revised ? "Revised: " : ""}M${event.properties.mag?.toFixed(1)} · ${event.properties.place ?? "Unknown location"}`,
          detail: `${profile.name} · ${new Date(event.properties.time).toLocaleString()} · depth ${event.geometry.coordinates[2].toFixed(0)} km`,
          url: event.properties.url,
        }));
        const next = { profiles, seen, log: [...entries, ...current.log].slice(0, 20) };
        write(next);
        setSaved(next);
        if ("Notification" in window && Notification.permission === "granted") {
          for (const entry of entries.slice(0, 5)) {
            try {
              new Notification(entry.text, { body: entry.detail, tag: entry.key });
            } catch {
              // Some mobile browsers allow notifications only from a service worker.
            }
          }
        }
        setStatus(`Watching. Last checked ${new Date().toLocaleTimeString()}.`);
      } catch (error) {
        if ((error as Error).name !== "AbortError") setStatus("Could not reach USGS. Retrying in one minute.");
      }
    };
    poll();
    const timer = window.setInterval(poll, POLL_MS);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [profiles, watching, lenses]);

  const locate = () =>
    navigator.geolocation?.getCurrentPosition(({ coords }) =>
      setPoint({ lat: coords.latitude.toFixed(2), lon: coords.longitude.toFixed(2) }),
    );

  const addProfile = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const area: Area =
      kind === "circle"
        ? { kind, lat: Number(point.lat), lon: Number(point.lon), radiusKm: Number(data.get("radius")) }
        : kind === "lens"
          ? { kind, id: String(data.get("lens")) }
          : { kind };
    const profile: WatchProfile = {
      id: String(Date.now()),
      name: String(data.get("name")).trim() || "My region",
      active: true,
      area,
      minMag: Number(data.get("minMag")),
      nightMinMag: Number(data.get("nightMinMag")),
      minPager: String(data.get("minPager")) as PagerLevel,
      updates: data.get("updates") === "on",
      since: Date.now(),
    };
    setSaved((current) => ({ ...current, profiles: [...current.profiles, profile] }));
    form.reset();
  };

  const toggle = (id: string) =>
    setSaved((current) => ({
      ...current,
      profiles: current.profiles.map((item) =>
        item.id === id ? { ...item, active: !item.active, since: item.active ? item.since : Date.now() } : item,
      ),
    }));

  const remove = (id: string) =>
    setSaved((current) => ({ ...current, profiles: current.profiles.filter((item) => item.id !== id) }));

  const describe = ({ area }: WatchProfile) =>
    area.kind === "circle"
      ? `${area.radiusKm} km around ${area.lat}, ${area.lon}`
      : area.kind === "lens"
        ? lenses.find((lens) => lens.id === area.id)?.name
        : "Worldwide";

  const magnitudes = [2.5, 3, 4, 4.5, 5, 5.5, 6, 7].map((value) => (
    <option key={value} value={value}>M{value}+</option>
  ));

  return (
    <section id="alerts" className="watch wrap" aria-labelledby="watch-title">
      <p className="section-kicker">Watch regions</p>
      <h2 id="watch-title">Earthquake alerts</h2>
      <p>
        Alerts run only while this page is open, and settings stay in this browser. For email or text alerts that
        arrive when it is closed, use the{" "}
        <a href="https://earthquake.usgs.gov/ens/" target="_blank" rel="noreferrer">USGS Earthquake Notification Service ↗</a>.
      </p>

      <form className="watch-form" onSubmit={addProfile}>
        <label>Name<input name="name" placeholder="Home" maxLength={40} /></label>
        <label>Area
          <select value={kind} onChange={(event) => setKind(event.target.value as Area["kind"])}>
            <option value="circle">Radius around a point</option>
            <option value="lens">Tectonic region</option>
            <option value="world">Worldwide</option>
          </select>
        </label>
        {kind === "circle" && (
          <>
            <label>Latitude<input required type="number" step="any" min="-90" max="90" value={point.lat} onChange={(event) => setPoint({ ...point, lat: event.target.value })} /></label>
            <label>Longitude<input required type="number" step="any" min="-180" max="180" value={point.lon} onChange={(event) => setPoint({ ...point, lon: event.target.value })} /></label>
            <label>Radius (km)<input name="radius" required type="number" min="10" max="20000" defaultValue="200" /></label>
            <button type="button" onClick={locate}>Use my location</button>
          </>
        )}
        {kind === "lens" && (
          <label>Region
            <select name="lens">{lenses.filter((lens) => !lens.global).map((lens) => <option key={lens.id} value={lens.id}>{lens.name}</option>)}</select>
          </label>
        )}
        <label>Day minimum<select name="minMag" defaultValue="4">{magnitudes}</select></label>
        <label>Night minimum (10pm–7am)<select name="nightMinMag" defaultValue="5">{magnitudes}</select></label>
        <label>PAGER impact
          <select name="minPager">
            <option value="">Any</option>
            <option value="yellow">Yellow or higher</option>
            <option value="orange">Orange or higher</option>
            <option value="red">Red only</option>
          </select>
        </label>
        <label className="watch-check"><input type="checkbox" name="updates" /> Notify on magnitude revisions of 0.5+</label>
        <button type="submit" className="primary-button">Add profile</button>
      </form>

      <ul className="watch-list">
        {profiles.map((profile) => (
          <li key={profile.id}>
            <span><strong>{profile.name}</strong> {describe(profile)} · M{profile.minMag}+ day, M{profile.nightMinMag}+ night{profile.minPager && ` · PAGER ${profile.minPager}+`}</span>
            <button onClick={() => toggle(profile.id)} aria-pressed={profile.active}>{profile.active ? "On" : "Off"}</button>
            <button onClick={() => remove(profile.id)} aria-label={`Delete ${profile.name}`}>Delete</button>
          </li>
        ))}
      </ul>

      {permission === "default" && (
        <button onClick={() => Notification.requestPermission().then(setPermission)}>Enable browser notifications</button>
      )}
      {permission === "denied" && <p>Browser notifications are blocked. Matches still appear below.</p>}
      <p role="status">{watching ? status : "No active profiles."}</p>

      <ul className="watch-list" aria-label="Recent alerts" aria-live="polite">
        {saved.log.map((entry) => (
          <li key={entry.key}>
            <span><a href={entry.url} target="_blank" rel="noreferrer">{entry.text} ↗</a> {entry.detail}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

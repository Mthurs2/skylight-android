// On-device provider adapters. Android's WebView intercepts these narrowly
// allowlisted HTTPS fetches; no service binds a listening socket.
import type { Aircraft, Config } from "@shared/index.js";
import { llToMeters, metersToMiles, NM_PER_MILE, rangeMeters } from "@shared/index.js";

export const ADS_B_CREDIT = "https://adsb.fi";
export const ROUTE_CREDIT = "https://www.adsbdb.com/";
export const ORBIT_CREDIT = "https://celestrak.org/";
const ADS_B = "https://opendata.adsb.fi/api/v3";
const ROUTES = "https://api.adsbdb.com/v0/callsign";
const ISS = "https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE";
const MAX_AIRCRAFT = 2500;
const HOUR = 3600_000;

type Dict = Record<string, unknown>;
function dict(value: unknown): Dict | undefined {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as Dict : undefined;
}

function number(value: unknown, min = -Infinity, max = Infinity): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
    ? value : undefined;
}

function shortText(value: unknown, max: number): string | undefined {
  return typeof value === "string" ? value.trim().slice(0, max) || undefined : undefined;
}

function airportCode(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Z0-9]{3,4}$/.test(value) ? value : undefined;
}

export class AndroidFeedHttpError extends Error {
  readonly retryAfterMs: number | undefined;

  constructor(readonly provider: string, readonly status: number, retryAfter: string | null = null) {
    super(`${provider}: HTTP ${status}`);
    this.name = "AndroidFeedHttpError";
    if (retryAfter) {
      const seconds = /^\d+$/.test(retryAfter) ? Number(retryAfter) : undefined;
      const ms = seconds === undefined ? Date.parse(retryAfter) - Date.now() : seconds * 1000;
      if (Number.isFinite(ms)) this.retryAfterMs = Math.max(0, ms);
    }
  }
}

async function providerGet(url: string, provider: string, signal?: AbortSignal): Promise<Response> {
  const response = await fetch(`/skylight-network?url=${encodeURIComponent(url)}`, { signal });
  if (!response.ok) throw new AndroidFeedHttpError(provider, response.status, response.headers.get("Retry-After"));
  return response;
}

export function androidAircraftUrl(config: Pick<Config, "centerLat" | "centerLon" | "radiusMiles">): string {
  const lat = number(config.centerLat, -90, 90);
  const lon = number(config.centerLon, -180, 180);
  const radius = number(config.radiusMiles, 0.01);
  if (lat == null || lon == null || radius == null) throw new Error("Enter valid latitude, longitude, and radius.");
  // Fixed decimals avoid exponent syntax in the upstream path and whitelist.
  // Query the feed within ~100 m of the configured center, not a precise address.
  const nm = Math.min(250, Math.ceil(radius * NM_PER_MILE * 1.08) + 1);
  return `${ADS_B}/lat/${lat.toFixed(3)}/lon/${lon.toFixed(3)}/dist/${nm}`;
}

function normalizeTrack(raw: unknown, now: number, ageSeconds: number): Aircraft | undefined {
  const record = dict(raw);
  if (!record || typeof record.hex !== "string" || !/^~?[0-9a-f]{6}$/i.test(record.hex)) return undefined;
  const onGround = record.alt_baro === "ground";
  const seen = number(record.seen, 0);
  const seenPos = number(record.seen_pos, 0);
  return {
    hex: record.hex.toLowerCase(),
    flight: shortText(record.flight, 8),
    lat: number(record.lat, -90, 90),
    lon: number(record.lon, -180, 180),
    altBaro: onGround ? null : number(record.alt_baro) ?? null,
    altGeom: number(record.alt_geom) ?? null,
    gs: number(record.gs, 0),
    track: number(record.track, 0, 360),
    baroRate: number(record.baro_rate) ?? number(record.geom_rate) ?? null,
    onGround,
    squawk: shortText(record.squawk, 4),
    category: shortText(record.category, 2),
    registration: shortText(record.r, 16),
    typeCode: shortText(record.t, 4),
    typeName: shortText(record.desc, 100),
    seen: seen === undefined ? undefined : seen + ageSeconds,
    seenPos: seenPos === undefined ? undefined : seenPos + ageSeconds,
    rssi: number(record.rssi),
    ts: now,
  };
}

export function decodeAndroidAircraft(payload: unknown, config: Config, now = Date.now()): Aircraft[] {
  const response = dict(payload);
  const records = response?.ac ?? response?.aircraft;
  // An HTTP 200 error/mismatched schema must not masquerade as an empty sky.
  if (!Array.isArray(records)) throw new Error("adsb.fi returned an unrecognized aircraft response.");
  const providerTime = number(response?.now);
  const providerSeconds = providerTime != null && providerTime > 1e11 ? providerTime / 1000 : providerTime;
  // Clamp clock skew; measurement age itself already comes from the provider.
  const docAge = providerSeconds == null ? 0 : Math.min(2, Math.max(0, now / 1000 - providerSeconds));
  const tracks = new Map<string, Aircraft>();
  for (let i = 0; i < Math.min(records.length, MAX_AIRCRAFT); i++) {
    const aircraft = normalizeTrack(records[i], now, docAge);
    if (!aircraft) continue;
    if (aircraft.lat != null && aircraft.lon != null) {
      const lonDelta = ((aircraft.lon - config.centerLon + 540) % 360) - 180;
      const miles = metersToMiles(rangeMeters(
        llToMeters(aircraft.lat, config.centerLon + lonDelta, config.centerLat, config.centerLon),
      ));
      if (miles > config.radiusMiles * 1.08) continue;
    }
    const old = tracks.get(aircraft.hex);
    if (!old || (aircraft.seenPos ?? aircraft.seen ?? Infinity) < (old.seenPos ?? old.seen ?? Infinity)) {
      tracks.set(aircraft.hex, aircraft);
    }
  }
  return [...tracks.values()];
}

// Follow identifiers are exact matches, never free-form URLs.
export function normalizeRegistration(value: string): string | null {
  const tail = value.trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9-]{0,14}[A-Z0-9]$/.test(tail) ? tail : null;
}

export type FollowLookup = "registration" | "callsign";

export function androidFollowLookups(id: string): FollowLookup[] {
  if (!/^[A-Z0-9]{3,8}$/.test(id)) return ["registration"];
  return /^[A-Z]{3}[0-9][A-Z0-9]*$/.test(id) ? ["callsign", "registration"] : ["registration", "callsign"];
}

export function decodeAndroidFollow(payload: unknown, id: string, now = Date.now(),
  lookup: FollowLookup = "registration"): Aircraft | null {
  const data = dict(payload);
  const records = data?.ac ?? data?.aircraft;
  if (!Array.isArray(records)) throw new Error("adsb.fi returned an unrecognized aircraft lookup response.");
  let latest: Aircraft | null = null;
  for (const raw of records.slice(0, MAX_AIRCRAFT)) {
    const ac = normalizeTrack(raw, now, 0);
    const value = lookup === "callsign" ? ac?.flight : ac?.registration;
    if (!ac || value?.toUpperCase() !== id || ac.lat == null || ac.lon == null ||
        (ac.seenPos ?? ac.seen ?? Infinity) > 30) continue;
    if (!latest || (ac.seenPos ?? ac.seen ?? Infinity) < (latest.seenPos ?? latest.seen ?? Infinity)) latest = ac;
  }
  return latest;
}

export async function fetchAndroidFollow(id: string, signal: AbortSignal,
  lookup: FollowLookup = "registration"): Promise<Aircraft | null> {
  if (normalizeRegistration(id) !== id || !androidFollowLookups(id).includes(lookup)) {
    throw new Error("Enter a valid tail number or callsign.");
  }
  try {
    const response = await providerGet(`https://opendata.adsb.fi/api/v2/${lookup}/${id}`, "adsb.fi", signal);
    return decodeAndroidFollow(await response.json(), id, Date.now(), lookup);
  } catch (error) {
    if (error instanceof AndroidFeedHttpError && error.status === 404) return null;
    throw error;
  }
}

export async function fetchAndroidAircraft(config: Config, signal: AbortSignal): Promise<Aircraft[]> {
  const response = await providerGet(androidAircraftUrl(config), "adsb.fi", signal);
  return decodeAndroidAircraft(await response.json(), config);
}

type Route = Pick<Aircraft, "airline" | "origin" | "destination" | "originName" | "destName" |
  "originLat" | "originLon" | "destLat" | "destLon">;

export function decodeAndroidRoute(payload: unknown): Route | undefined {
  const response = dict(dict(payload)?.response);
  const route = dict(response?.flightroute);
  if (!route) return undefined;
  const origin = dict(route.origin);
  const dest = dict(route.destination);
  return {
    airline: shortText(dict(route.airline)?.name, 120),
    origin: airportCode(origin?.iata_code) ?? airportCode(origin?.icao_code),
    destination: airportCode(dest?.iata_code) ?? airportCode(dest?.icao_code),
    originName: shortText(origin?.municipality, 120),
    destName: shortText(dest?.municipality, 120),
    originLat: number(origin?.latitude, -90, 90),
    originLon: number(origin?.longitude, -180, 180),
    destLat: number(dest?.latitude, -90, 90),
    destLon: number(dest?.longitude, -180, 180),
  };
}

const MAX_ROUTE_CACHE = 256;
const routeCache = new Map<string, { until: number; route: Route | undefined }>();
let routeBusy = false;
let nextRouteAt = 0;

async function loadRoute(callsign: string): Promise<void> {
  routeBusy = true;
  nextRouteAt = Date.now() + 5_000;
  const abort = new AbortController();
  const deadline = setTimeout(() => abort.abort(), 8_000);
  let route: Route | undefined;
  let ttl = 12 * HOUR;
  try {
    const response = await providerGet(`${ROUTES}/${callsign}`, "adsbdb", abort.signal);
    route = decodeAndroidRoute(await response.json());
  } catch (e) {
    ttl = 10 * 60_000;
    if (e instanceof AndroidFeedHttpError && e.status === 404) ttl = 12 * HOUR;
    else if (e instanceof AndroidFeedHttpError && e.status === 429) {
      ttl = Math.max(60_000, e.retryAfterMs ?? 0);
      nextRouteAt = Date.now() + ttl;
    } else if (e instanceof AndroidFeedHttpError && [401, 403].includes(e.status)) {
      nextRouteAt = Date.now() + HOUR;
    }
  } finally {
    clearTimeout(deadline);
    routeBusy = false;
    routeCache.delete(callsign);
    routeCache.set(callsign, { route, until: Date.now() + ttl });
    if (routeCache.size > MAX_ROUTE_CACHE) {
      const oldest = routeCache.keys().next().value;
      if (oldest !== undefined) routeCache.delete(oldest);
    }
  }
}

// Do not stall aircraft display on optional route lookups. Begin at most one
// lookup on a snapshot, from aircraft with a local position. A route reflects
// the database's callsign association, not a destination broadcast by ADS-B.
export function enrichAndroidRoutes(aircraft: Aircraft[], now = Date.now()): Aircraft[] {
  return aircraft.map((track) => {
    const callsign = track.flight?.toUpperCase();
    if (!callsign || !/^[A-Z][A-Z0-9]{2,7}$/.test(callsign) || track.lat == null || track.lon == null) {
      return track;
    }
    const cached = routeCache.get(callsign);
    if (cached && cached.until > now) return cached.route ? { ...track, ...cached.route } : track;
    if (!routeBusy && now >= nextRouteAt) void loadRoute(callsign);
    return track;
  });
}

export interface AndroidTle { name: string; line1: string; line2: string }
type OrbitCache = { nextAttemptAt: number; tles: AndroidTle[]; halted?: boolean };
const ORBIT_CACHE_KEY = "skylight.android.iss.v1";
let orbitMemory: OrbitCache | undefined;
let orbitRequest: Promise<AndroidTle[]> | undefined;

export function decodeAndroidIss(text: string): AndroidTle[] {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (let i = 0; i + 1 < lines.length; i++) {
    // The ISS has the supported five-digit catalog number 25544.
    if (/^1 25544[ A-Z]/.test(lines[i]) && /^2 25544 /.test(lines[i + 1]) &&
        lines[i].length >= 68 && lines[i + 1].length >= 68) {
      return [{ name: "ISS (ZARYA)", line1: lines[i], line2: lines[i + 1] }];
    }
  }
  throw new Error("CelesTrak did not return valid ISS orbital elements.");
}

function orbitCache(): OrbitCache {
  if (orbitMemory) return orbitMemory;
  try {
    const cached = JSON.parse(localStorage.getItem(ORBIT_CACHE_KEY) ?? "null") as unknown;
    const entry = dict(cached);
    if (entry && number(entry.nextAttemptAt, 0) !== undefined && Array.isArray(entry.tles)) {
      const record = dict(entry.tles[0]);
      const tles = record && typeof record.line1 === "string" && typeof record.line2 === "string"
        ? decodeAndroidIss(`${record.line1}\n${record.line2}`) : [];
      return { nextAttemptAt: entry.nextAttemptAt as number, tles, halted: entry.halted === true };
    }
  } catch { /* first run, or storage is not available */ }
  return { nextAttemptAt: 0, tles: [] };
}

function saveOrbitCache(cache: OrbitCache): void {
  orbitMemory = cache;
  try { localStorage.setItem(ORBIT_CACHE_KEY, JSON.stringify(cache)); } catch { /* use process cache */ }
}

export function fetchAndroidTle(): Promise<AndroidTle[]> {
  if (orbitRequest) return orbitRequest;
  const cached = orbitCache();
  const now = Date.now();
  if (cached.halted || cached.nextAttemptAt > now) return Promise.resolve(cached.tles);
  if (typeof navigator !== "undefined" && navigator.onLine === false) return Promise.resolve(cached.tles);
  // Rate the attempts, not just successes, including across fresh WebViews.
  const state = { ...cached, nextAttemptAt: now + 2 * HOUR };
  saveOrbitCache(state);
  const abort = new AbortController();
  const deadline = setTimeout(() => abort.abort(), 12_000);
  orbitRequest = (async () => {
    try {
      const response = await providerGet(ISS, "CelesTrak", abort.signal);
      const tles = decodeAndroidIss(await response.text());
      saveOrbitCache({ nextAttemptAt: now + 12 * HOUR, tles });
      return tles;
    } catch (e) {
      // Respect the provider's policy to stop on upstream HTTP errors. Network
      // failures (including the native bridge's 502/504) can recover later.
      if (e instanceof AndroidFeedHttpError && ![500, 502, 503, 504].includes(e.status)) {
        saveOrbitCache({ ...state, halted: true });
      }
      if (cached.tles.length) return cached.tles;
      throw e;
    } finally {
      clearTimeout(deadline);
      orbitRequest = undefined;
    }
  })();
  return orbitRequest;
}

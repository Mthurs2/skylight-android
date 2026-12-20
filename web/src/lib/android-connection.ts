import { DEFAULT_CONFIG, mergeConfig, type ClientMessage, type Config } from "@shared/index.js";
import type { AircraftFollow, StreamState } from "./connection.js";
import { fetchAndroidAircraft, fetchAndroidFollow, androidFollowLookups, normalizeRegistration, enrichAndroidRoutes } from "./android-feeds.js";

const key = "skylight.android.config.v1";
const defaults: Config = { ...DEFAULT_CONFIG, maxFps: 30, telemetry: false, androidPollSeconds: 5 };
export function pollSeconds(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(2, Math.min(120, Math.round(value))) : 5;
}
function read(): Config {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? mergeConfig(defaults, raw as Partial<Config>) : defaults;
  } catch {
    return defaults;
  }
}

export class AndroidConnection {
  private config = read();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private request: AbortController | undefined;
  private running = false;
  private failures = 0;
  private lastOk: number | null = null;
  private count = 0;
  private follow: AircraftFollow | null = null;
  private followLookupIndex = 0;
  private followRetryAt = 0;
  private nextAdsbAt = 0;
  private lastAttempt = -Infinity;
  private nextAllowed = 0;
  private readonly online = () => this.schedule(0);
  private readonly visibility = () => {
    if (document.hidden) this.pause();
    else this.schedule(0);
  };

  constructor(private readonly update: (part: Partial<StreamState>) => void) {}
  start(): void {
    this.running = true;
    this.update({ connected: true, config: this.config });
    window.addEventListener("online", this.online);
    document.addEventListener("visibilitychange", this.visibility);
    this.schedule(0);
  }
  handle(msg: ClientMessage): void {
    if (msg.type === "hello") return;
    const previous = this.config;
    this.config = msg.type === "resetConfig" ? defaults :
      mergeConfig(msg.type === "patchConfig" ? previous : defaults,
        msg.type === "patchConfig" ? msg.patch : msg.config);
    this.config = { ...this.config, telemetry: false, androidPollSeconds: pollSeconds(this.config.androidPollSeconds) };
    try { localStorage.setItem(key, JSON.stringify(this.config)); } catch { /* storage disabled */ }
    this.update({ config: this.config });
    const coordinatesChanged = previous.centerLat !== this.config.centerLat || previous.centerLon !== this.config.centerLon ||
      previous.radiusMiles !== this.config.radiusMiles;
    if (coordinatesChanged) {
      this.pause();
      this.count = 0;
      this.lastOk = null;
      this.update({ now: Date.now(), aircraft: [], status: null });
    }
    if (coordinatesChanged || previous.androidPollSeconds !== this.config.androidPollSeconds) this.schedule(0);
  }
  followAircraft(tail: string | null): void {
    const registration = tail === null ? null : normalizeRegistration(tail);
    if ((tail !== null && !registration) || registration === (this.follow?.tail ?? null)) return;
    this.pause();
    const clearTraffic = this.follow?.fix != null;
    this.followLookupIndex = 0;
    this.followRetryAt = 0;
    this.follow = registration ? { tail: registration, fix: null, live: false } : null;
    if (clearTraffic) {
      this.count = 0;
      this.lastOk = null;
    }
    this.update({ follow: this.follow, ...(clearTraffic ? { now: Date.now(), aircraft: [], status: null } : {}) });
    this.lastAttempt = -Infinity;
    this.schedule(0);
  }

  private async paceAdsb(signal: AbortSignal): Promise<void> {
    const wait = this.nextAdsbAt - Date.now();
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    if (wait > 0) await new Promise<void>((resolve, reject) => {
      const abort = () => { clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); };
      const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, wait);
      signal.addEventListener("abort", abort, { once: true });
    });
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    this.nextAdsbAt = Date.now() + 1_150;
  }

  stop(): void {
    this.running = false;
    window.removeEventListener("online", this.online);
    document.removeEventListener("visibilitychange", this.visibility);
    this.pause();
  }
  private pause(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.request?.abort();
    this.request = undefined;
  }
  private schedule(delay: number): void {
    if (!this.running || this.request || document.hidden) return;
    clearTimeout(this.timer);
    const now = Date.now();
    const minimum = pollSeconds(this.config.androidPollSeconds) * 1000;
    this.timer = setTimeout(() => { void this.poll(); }, Math.max(0, delay, this.lastAttempt + minimum - now, this.nextAllowed - now));
  }
  private async lookupFollow(following: AircraftFollow, signal: AbortSignal): Promise<AircraftFollow> {
    const unavailable = { ...following, live: false };
    if (Date.now() < this.followRetryAt) return unavailable;
    await this.paceAdsb(signal);
    const targetRequest = new AbortController();
    const abort = () => targetRequest.abort();
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    const deadline = setTimeout(abort, 4_000);
    try {
      const lookups = androidFollowLookups(following.tail);
      const fix = await fetchAndroidFollow(following.tail, targetRequest.signal, lookups[this.followLookupIndex]);
      if (targetRequest.signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (!fix && !following.fix) this.followLookupIndex = (this.followLookupIndex + 1) % lookups.length;
      return { tail: following.tail, fix: fix ?? following.fix, live: fix !== null };
    } catch (error: unknown) {
      const status = (error as { status?: number } | null)?.status;
      // Rate limiting and access denial can apply to both endpoints. Preserve
      // the shared backoff; a bad response or outage only on lookup is local.
      if (signal.aborted || status === 429 || status === 401 || status === 403) throw error;
      const retry = (error as { retryAfterMs?: number } | null)?.retryAfterMs;
      this.followRetryAt = Date.now() + Math.max(10_000,
        typeof retry === "number" && Number.isFinite(retry) ? retry : 0);
      return unavailable;
    } finally {
      clearTimeout(deadline);
      signal.removeEventListener("abort", abort);
    }
  }

  private async poll(): Promise<void> {
    if (!this.running || this.request || document.hidden) return;
    const request = new AbortController();
    this.request = request;
    this.lastAttempt = Date.now();
    const watchdog = setTimeout(() => request.abort(), this.follow ? 25_000 : 12_000);
    let delay = 0;
    try {
      const following = this.follow;
      const nextFollow = following ? await this.lookupFollow(following, request.signal) : null;
      if (this.request !== request) return;
      const center = nextFollow?.fix;
      const view = center?.lat != null && center.lon != null
        ? { ...this.config, centerLat: center.lat, centerLon: center.lon }
        : this.config;
      await this.paceAdsb(request.signal);
      let aircraft = await fetchAndroidAircraft(view, request.signal);
      if (this.request !== request) return;
      if (center) {
        // The camera and the target use the same fix, not two asynchronous snapshots.
        aircraft = aircraft.filter((ac) => ac.hex !== center.hex);
        if (nextFollow?.live) aircraft.push(center);
      }
      this.follow = nextFollow;
      aircraft = enrichAndroidRoutes(aircraft);
      this.lastOk = Date.now();
      this.count = aircraft.length;
      this.failures = 0;
      this.update({ now: this.lastOk, follow: this.follow, aircraft, status: { source: "api", ok: true, count: this.count, lastOk: this.lastOk } });
    } catch (error: unknown) {
      if (this.request !== request) return;
      const status = (error as {status?: number} | null)?.status;
      const retry = (error as {retryAfterMs?: number} | null)?.retryAfterMs;
      this.failures++;
      delay = Math.max(Math.min(120_000, 5_000 * 2 ** Math.min(5, this.failures - 1)),
        status === 429 ? 15_000 : status === 401 || status === 403 ? 60_000 : 0,
        typeof retry === "number" && Number.isFinite(retry) ? retry : 0);
      this.nextAllowed = Date.now() + delay;
      const expired = this.lastOk !== null && Date.now() - this.lastOk > 60_000;
      if (expired) this.count = 0;
      if (this.follow?.live) this.follow = { ...this.follow, live: false };
      this.update({ follow: this.follow, ...(expired ? { aircraft: [], now: Date.now() } : {}),
        status: { source: "api", ok: false, count: this.count, lastOk: this.lastOk,
          message: status === 429 ? "Rate limited; retrying" : status === 401 || status === 403 ? "Feed denied access; retrying" : "Feed unavailable; retrying" } });
    } finally {
      clearTimeout(watchdog);
      if (this.request === request) {
        this.request = undefined;
        this.schedule(delay);
      }
    }
  }
}

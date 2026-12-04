// OurAirports public-domain snapshot: https://ourairports.com/data/
// Offline support: Android bundles the generated index with the visualizer.
import type { Airport } from "@shared/index.js";

type Entry = Airport & { city?: string | null };
type Shard = Record<string, Entry>;
const cache = new Map<string, Promise<Shard>>();
const maxShards = 4;

export function androidAirportBucket(code: string): string {
  let hash = 0;
  for (let i = 0; i < code.length; i++) hash = (31 * hash + code.charCodeAt(i)) & 255;
  return hash.toString(16).padStart(2, "0");
}

async function lookup(input: string): Promise<Entry | null> {
  const code = input.trim().toUpperCase();
  if (!/^[A-Z0-9]{3,4}$/.test(code)) return null;
  const bucket = androidAirportBucket(code);
  let data = cache.get(bucket);
  if (!data) {
    data = fetch(new URL(`airport-index/${bucket}.json`, document.baseURI))
      .then(async (res) => {
        if (!res.ok) throw new Error(`Bundled airport index could not load (HTTP ${res.status})`);
        return (await res.json()) as Shard;
      });
    const attempt = data;
    void attempt.catch(() => { if (cache.get(bucket) === attempt) cache.delete(bucket); });
  }
  cache.delete(bucket);
  cache.set(bucket, data);
  if (cache.size > maxShards) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  const loaded = await data;
  return Object.prototype.hasOwnProperty.call(loaded, code) ? loaded[code] : null;
}

export async function findAndroidAirport(code: string): Promise<Airport | null> {
  const entry = await lookup(code);
  if (!entry) return null;
  const { icao, name, fullName, lat, lon, runways } = entry;
  return { icao, name, fullName, lat, lon, runways };
}

export async function findAndroidAirportCity(code: string): Promise<string | null> {
  return (await lookup(code))?.city ?? null;
}

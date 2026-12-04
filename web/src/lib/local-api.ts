import { isAndroid } from "./platform.js";
import { findAndroidAirport, findAndroidAirportCity } from "./android-airports.js";
import { fetchAndroidTle } from "./android-feeds.js";

export async function appFetch(path: string): Promise<Response> {
  if (!isAndroid) return fetch(path);
  const url = new URL(path, location.origin);
  if (url.pathname === "/api/tle") return json(await fetchAndroidTle());
  if (url.pathname === "/api/satcat") return json([{ noradId: "25544", category: "Space station" }]);
  if (url.pathname === "/api/city") {
    const code = url.searchParams.get("code") ?? "";
    return json({ city: await findAndroidAirportCity(code) ?? code });
  }
  if (url.pathname === "/api/airline") return json({ name: null });
  if (url.pathname === "/api/airport") {
    const airport = await findAndroidAirport(url.searchParams.get("code") ?? "");
    return airport ? json(airport) : new Response(null, { status: 404 });
  }
  if (url.pathname === "/api/geocode") {
    const input = url.searchParams.get("q")?.trim() ?? "";
    const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*,\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))$/.exec(input);
    if (match) {
      const lat = Number(match[1]), lon = Number(match[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return json({ lat, lon, name: `${lat.toFixed(4)}, ${lon.toFixed(4)}` });
      return new Response(null, { status: 404 });
    }
    const airport = await findAndroidAirport(input);
    return airport ? json({ lat: airport.lat, lon: airport.lon, name: airport.fullName ?? airport.name }) :
      new Response(null, { status: 404 });
  }
  return new Response(null, { status: 404 });
}

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
}

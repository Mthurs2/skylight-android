import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "@shared/index.js";
import {
  AndroidFeedHttpError, androidAircraftUrl, decodeAndroidFollow, normalizeRegistration, androidFollowLookups, fetchAndroidFollow,
  decodeAndroidAircraft, decodeAndroidIss, decodeAndroidRoute, fetchAndroidAircraft,
  enrichAndroidRoutes, fetchAndroidTle,
} from "../src/lib/android-feeds.js";

const config = { ...DEFAULT_CONFIG, centerLat: 40.25, centerLon: -76.88, radiusMiles: 8 };
const now = 1_795_000_000_000;
const iss = `ISS (ZARYA)\r
1 25544U 98067A   26338.03763307  .00006892  00000+0  12990-3 0  9999\r
2 25544  51.6304 179.5108 0007349  93.6267 266.5563 15.49706978598087\r
`;

afterEach(() => vi.unstubAllGlobals());

describe("adsb.fi Android aircraft adapter", () => {
  it("uses a bounded point query at a coarse center", () => {
    expect(androidAircraftUrl(config)).toBe("https://opendata.adsb.fi/api/v3/lat/40.250/lon/-76.880/dist/9");
    expect(androidAircraftUrl({ ...config, radiusMiles: 1000 })).toContain("/dist/250");
    expect(() => androidAircraftUrl({ ...config, centerLon: -181 })).toThrow("valid latitude");
  });

  it("normalizes readsb fields, including ground altitude and fix age", () => {
    const [track] = decodeAndroidAircraft({
      now: now - 1000,
      ac: [{
        hex: "ABC123", lat: 40.25, lon: -76.88, alt_baro: "ground",
        flight: " EJA111 ", gs: 19, track: 92, alt_geom: 550,
        geom_rate: -64, category: "A3", r: "N111AB", t: "B738", desc: "Boeing 737-800",
        seen: 0.2, seen_pos: 0.4, squawk: "1200",
      }],
    }, config, now);
    expect(track).toMatchObject({
      hex: "abc123", lat: 40.25, lon: -76.88, onGround: true,
      altBaro: null, altGeom: 550, flight: "EJA111", gs: 19, track: 92,
      baroRate: -64, category: "A3", registration: "N111AB", typeCode: "B738",
      typeName: "Boeing 737-800", seen: 1.2, seenPos: 1.4, squawk: "1200", ts: now,
    });
  });

  it("drops malformed and out-of-radius rows, keeps coastable fixes, and deduplicates", () => {
    expect(decodeAndroidAircraft({ aircraft: [
      null, { hex: "broken" }, { hex: "a00400", lat: 42, lon: -76.88 },
      { hex: "a00500", seen_pos: 3 }, { hex: "a00500", lat: 40.26, lon: -76.88, seen_pos: 1 },
      { hex: "~a00600", lat: 200, seen: 0.1 },
    ] }, config, now)).toMatchObject([
      { hex: "a00500", lat: 40.26, seenPos: 1 },
      { hex: "~a00600", lat: undefined, seen: 0.1 },
    ]);
    expect(() => decodeAndroidAircraft({ message: "backend failure" }, config, now)).toThrow("unrecognized");
    expect(decodeAndroidAircraft({ ac: [] }, config, now)).toEqual([]);
  });

  it("follows only the exact registration with a fresh valid fix", () => {
    expect(normalizeRegistration(" c-fabc ")).toBe("C-FABC");
    expect(normalizeRegistration("N1/ALT")).toBeNull();
    const track = { hex: "ABC123", lat: 42, lon: -74, r: "C-FABC" };
    expect(decodeAndroidFollow({ ac: [
      { ...track, r: "OTHER", seen_pos: 0 },
      { ...track, seen_pos: 31 },
      { ...track, seen_pos: 6 },
      { ...track, lat: 42.12, seen_pos: 0.4 },
    ] }, "C-FABC", now)).toMatchObject({ lat: 42.12, registration: "C-FABC" });
    expect(decodeAndroidFollow({ ac: [{ ...track, seen_pos: 31 }] }, "C-FABC", now)).toBeNull();
  });

  it("checks a flight callsign first and accepts only the exact ADS-B flight identifier", async () => {
    expect(androidFollowLookups("UPS5195")).toEqual(["callsign", "registration"]);
    expect(androidFollowLookups("N123AB")[0]).toBe("registration");
    expect(androidFollowLookups("C-FABC")).toEqual(["registration"]);
    const signal = new AbortController().signal;
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ac: [
      { hex: "a10001", r: "UPS5195", flight: "UPS5196", lat: 40.2, lon: -76.9, seen_pos: 1 },
      { hex: "a10002", r: "N123CD", flight: "UPS5195 ", lat: 40.4, lon: -76.5, seen_pos: 2 },
    ] })));
    vi.stubGlobal("fetch", fetch);
    await expect(fetchAndroidFollow("UPS5195", signal, "callsign")).resolves.toMatchObject({
      flight: "UPS5195", registration: "N123CD", lat: 40.4,
    });
    expect(fetch).toHaveBeenCalledWith(
      `/skylight-network?url=${encodeURIComponent("https://opendata.adsb.fi/api/v2/callsign/UPS5195")}`, { signal });
  });

  it("uses only the local proxy and propagates retry-after and cancellation", async () => {
    const signal = new AbortController().signal;
    const fetch = vi.fn().mockResolvedValue(new Response("", {
      status: 429,
      headers: { "Retry-After": "45" },
    }));
    vi.stubGlobal("fetch", fetch);
    const test = fetchAndroidAircraft(config, signal);
    await expect(test).rejects.toMatchObject({ status: 429, retryAfterMs: 45000 });
    await expect(test).rejects.toBeInstanceOf(AndroidFeedHttpError);
    expect(fetch).toHaveBeenCalledWith(
      `/skylight-network?url=${encodeURIComponent(androidAircraftUrl(config))}`, { signal },
    );
  });
});

describe("optional projection metadata", () => {
  it("accepts the ISS only and rejects HTML or unrelated TLEs", () => {
    expect(decodeAndroidIss(iss)).toEqual([{
      name: "ISS (ZARYA)",
      line1: iss.split("\n")[1].trim(),
      line2: iss.split("\n")[2].trim(),
    }]);
    expect(() => decodeAndroidIss(iss.replaceAll("25544", "99999"))).toThrow("ISS orbital elements");
    expect(() => decodeAndroidIss("<html>maintenance</html>")).toThrow("ISS orbital elements");
  });

  it("supports partial route records and validates coordinates and airport codes", () => {
    expect(decodeAndroidRoute({ response: { flightroute: {
      airline: { name: " Example Air " },
      origin: { iata_code: "BWI" },
      destination: { iata_code: "<>", icao_code: "KMDT", municipality: "Harrisburg",
        latitude: 40.1935, longitude: -76.7634 },
    } } })).toMatchObject({
      airline: "Example Air", origin: "BWI", destination: "KMDT",
      destName: "Harrisburg", destLat: 40.1935, destLon: -76.7634,
    });
    expect(decodeAndroidRoute({ response: null })).toBeUndefined();
  });
  it("deduplicates concurrent ISS requests and reuses the cached result", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(iss));
    const setItem = vi.fn();
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("localStorage", { getItem: () => null, setItem });
    const first = fetchAndroidTle();
    const concurrent = fetchAndroidTle();
    expect(first).toBe(concurrent);
    const rows = await first;
    expect(rows.length).toBe(1);
    await expect(fetchAndroidTle()).resolves.toEqual(rows);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledTimes(2);
  });

  it("enriches from cache without blocking and starts just one nearby callsign lookup", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      response: { flightroute: { destination: { iata_code: "MDT" } } },
    })));
    vi.stubGlobal("fetch", fetch);
    const tracks = [
      { hex: "a00001", flight: "N1000", lat: 40.25, lon: -76.88 },
      { hex: "a00002", flight: "N2000", lat: 40.25, lon: -76.88 },
      { hex: "a00003", flight: "N3000" },
    ];
    expect(enrichAndroidRoutes(tracks)).toEqual(tracks);
    expect(enrichAndroidRoutes(tracks)).toEqual(tracks);
    await vi.waitFor(() => expect(enrichAndroidRoutes(tracks)[0].destination).toBe("MDT"));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

});

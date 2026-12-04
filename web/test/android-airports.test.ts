import { afterEach, describe, expect, it, vi } from "vitest";
import { androidAirportBucket, findAndroidAirport, findAndroidAirportCity } from "../src/lib/android-airports.js";

const sample = {
  icao: "KMDT", name: "MDT", fullName: "Harrisburg International Airport",
  lat: 40.1935, lon: -76.7634, city: "Harrisburg",
  runways: [{ leIdent: "13", heIdent: "31", le: [40.198, -76.781], he: [40.183, -76.745], widthFt: 200 }],
};
afterEach(() => vi.unstubAllGlobals());

describe("Android airport assets", () => {
  it("reads a normalized code relative to the APK document with no remote request", async () => {
    vi.stubGlobal("document", { baseURI: "https://appassets.androidplatform.net/assets/control.html" });
    const fetch = vi.fn().mockResolvedValue(Response.json({ MDT: sample }));
    vi.stubGlobal("fetch", fetch);
    expect(androidAirportBucket("MDT")).toBe("9d");
    const { city, ...airport } = sample;
    expect(await findAndroidAirport("  mdt  ")).toEqual(airport);
    expect(await findAndroidAirportCity("MDT")).toBe(city);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(new URL("https://appassets.androidplatform.net/assets/airport-index/9d.json"));
  });

  it("discards a failed shard and retries, but never fetches malformed codes", async () => {
    vi.stubGlobal("document", { baseURI: "https://appassets.androidplatform.net/assets/control.html" });
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal("fetch", fetch);
    expect(await findAndroidAirport("../KMDT")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    await expect(findAndroidAirport("ZZZ")).rejects.toThrow("HTTP 404");
    expect(await findAndroidAirport("ZZZ")).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

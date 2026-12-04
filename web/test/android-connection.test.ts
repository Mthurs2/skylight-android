import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AndroidConnection, pollSeconds } from "../src/lib/android-connection.js";
import type { StreamState } from "../src/lib/connection.js";
import { fetchAndroidAircraft } from "../src/lib/android-feeds.js";

vi.mock("../src/lib/android-feeds.js", () => ({
  fetchAndroidAircraft: vi.fn(),
  enrichAndroidRoutes: (aircraft: unknown) => aircraft,
}));

const poll = vi.mocked(fetchAndroidAircraft);
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
  vi.stubGlobal("document", { ...new EventTarget(), hidden: false,
    addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal("window", new EventTarget());
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value) });
  poll.mockReset();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Android aircraft polling", () => {
  it("clamps saved input and passes configuration across a page reload", async () => {
    expect(pollSeconds(NaN)).toBe(5);
    expect(pollSeconds(1)).toBe(2);
    expect(pollSeconds(999)).toBe(120);
    poll.mockResolvedValue([]);
    const first = new AndroidConnection(() => {});
    first.start();
    first.handle({ type: "patchConfig", patch: { centerLat: 40, centerLon: -76, androidPollSeconds: 9 } });
    first.stop();
    const update = vi.fn();
    const restarted = new AndroidConnection(update);
    restarted.start();
    await vi.advanceTimersByTimeAsync(1);
    expect(update).toHaveBeenCalledWith({ config: expect.objectContaining({ centerLat: 40, centerLon: -76, androidPollSeconds: 9 }), connected: true });
    expect(poll).toHaveBeenCalledTimes(1);
    restarted.stop();
  });

  it("honors a provider Retry-After and recovers automatically", async () => {
    const states: Partial<StreamState>[] = [];
    poll.mockRejectedValueOnce({ status: 429, retryAfterMs: 19_000 }).mockResolvedValue([]);
    const session = new AndroidConnection((patch) => states.push(patch));
    session.start();
    await vi.advanceTimersByTimeAsync(1);
    expect(poll).toHaveBeenCalledTimes(1);
    expect(states.at(-1)?.status).toMatchObject({ ok: false, message: "Rate limited; retrying" });
    await vi.advanceTimersByTimeAsync(18_998);
    expect(poll).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(poll).toHaveBeenCalledTimes(2);
    expect(states.at(-1)?.status).toMatchObject({ ok: true });
    session.stop();
  });
});

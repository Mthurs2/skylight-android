import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "@shared/index.js";

afterEach(() => vi.unstubAllEnvs());

describe("Android projector canvas", () => {
  it("requests software rasterization only when selected and resets transforms per frame", async () => {
    vi.stubEnv("MODE", "android");
    const { Renderer } = await import("../src/display/renderer.js");
    const ctx = { fillStyle: "", setTransform: vi.fn(), fillRect: vi.fn() };
    const getContext = vi.fn(() => ctx);
    const canvas = { getContext, clientWidth: 1280, clientHeight: 720 } as unknown as HTMLCanvasElement;
    vi.stubGlobal("window", { devicePixelRatio: 2 });
    const cfg = { ...DEFAULT_CONFIG, androidSoftwareCanvas: true, showStars: false,
      showSun: false, showMoon: false, showPlanets: false, showSatellites: false,
      rangeRings: false, compass: false, showAirport: false };
    try {
      const renderer = new Renderer(canvas, () => cfg);
      expect(getContext).toHaveBeenCalledWith("2d", { alpha: false, willReadFrequently: true });
      ctx.setTransform.mockClear();
      const frame = renderer as unknown as { draw(): void };
      frame.draw();
      frame.draw();
      expect(ctx.setTransform.mock.calls).toEqual([[1, 0, 0, 1, 0, 0], [1, 0, 0, 1, 0, 0]]);
      expect(ctx.setTransform.mock.invocationCallOrder[0]).toBeLessThan(ctx.fillRect.mock.invocationCallOrder[0]!);
      new Renderer(canvas, () => ({ ...cfg, androidSoftwareCanvas: false }));
      expect(getContext).toHaveBeenLastCalledWith("2d", { alpha: false });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

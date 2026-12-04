import { describe, expect, it, vi } from "vitest";
import { drawAircraftGlyph, type GlyphKind } from "../src/display/aircraftGlyph.js";

function drawingContext() {
  return {
    beginPath: vi.fn(), closePath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
    arcTo: vi.fn(), arc: vi.fn(), ellipse: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(),
  };
}

describe("aircraft silhouette canvas compatibility", () => {
  it.each<GlyphKind>(["airliner", "widebody", "quadjet", "turboprop", "light", "glider"])(
    "draws the %s fuselage and wings when roundRect is absent", (kind) => {
      const ctx = drawingContext();
      expect(() => drawAircraftGlyph(ctx as unknown as CanvasRenderingContext2D, kind, 10, [200, 220, 230], 1, 0, 0)).not.toThrow();
      expect(ctx.arcTo).toHaveBeenCalledTimes(4);
      expect(ctx.lineTo.mock.calls.some(([x]) => Math.abs(x) >= 8)).toBe(true);
      expect(ctx.fill).toHaveBeenCalled();
    },
  );

  it("keeps the built-in path on newer WebViews", () => {
    const ctx = { ...drawingContext(), roundRect: vi.fn() };
    drawAircraftGlyph(ctx as unknown as CanvasRenderingContext2D, "airliner", 10, [200, 220, 230], 1, 0, 0);
    expect(ctx.roundRect).toHaveBeenCalledOnce();
    expect(ctx.arcTo).not.toHaveBeenCalled();
    expect(ctx.fill).toHaveBeenCalled();
  });
});

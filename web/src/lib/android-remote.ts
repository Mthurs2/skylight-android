// D-pad focus movement for the bundled settings page. On a range control,
// horizontal keys retain native control; up/down move to the adjacent field.
const settingsControls = ".android-settings a[href], .android-settings button:not(:disabled), .android-settings input:not(:disabled), .android-settings select:not(:disabled)";

export function enableAndroidSettingsRemote(selector = settingsControls): () => void {
  const keys: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  };
  const handle = (event: KeyboardEvent) => {
    const direction = keys[event.key];
    if (!direction || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    const [x, y] = direction;
    const active = document.activeElement;
    if (x && active instanceof HTMLInputElement) return;
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter((el) => el.getClientRects().length > 0 && el.tabIndex !== -1);
    if (!nodes.length) return;
    const rect = active instanceof HTMLElement && nodes.includes(active) ? active.getBoundingClientRect() : null;
    if (!rect) { event.preventDefault(); nodes[0].focus(); return; }
    const centerX = (rect.left + rect.right) / 2, centerY = (rect.top + rect.bottom) / 2;
    let best: HTMLElement | undefined, bestScore = Infinity;
    for (const node of nodes) {
      if (node === active) continue;
      const r = node.getBoundingClientRect();
      const dx = (r.left + r.right) / 2 - centerX, dy = (r.top + r.bottom) / 2 - centerY;
      const primary = dx * x + dy * y;
      if (primary < 4) continue;
      const lateral = Math.abs(x ? dy : dx);
      const score = primary + 3 * lateral;
      if (score < bestScore) { best = node; bestScore = score; }
    }
    if (best) { event.preventDefault(); best.focus(); best.scrollIntoView({ block: "nearest" }); }
  };
  window.addEventListener("keydown", handle);
  return () => window.removeEventListener("keydown", handle);
}

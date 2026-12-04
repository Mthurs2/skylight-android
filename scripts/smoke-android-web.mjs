// Browser smoke test for the packaged HTML/JS, not an Android emulator.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { chromium } from "playwright";

const dist = resolve("web/dist-android");
const mime = { html: "text/html", js: "text/javascript", css: "text/css", json: "application/json" };
let aircraftRequests = 0;
let failNext = false;
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/skylight-network") {
    const upstream = new URL(url.searchParams.get("url"));
    if (upstream.hostname === "opendata.adsb.fi") {
      aircraftRequests++;
      if (failNext) {
        failNext = false;
        res.writeHead(503); res.end(); return;
      }
      const [, , , , lat, , lon] = upstream.pathname.split("/");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ac: [{ hex: "a4ab12", lat: Number(lat) + 0.013, lon: Number(lon), alt_baro: 5000, gs: 220, track: 180, seen_pos: 0.6 }] }));
    } else {
      res.writeHead(404); res.end();
    }
    return;
  }
  const path = resolve(dist, url.pathname.replace(/^\/assets\//, ""));
  if (!path.startsWith(dist + sep)) { res.writeHead(403); res.end(); return; }
  try {
    const data = await readFile(path);
    res.writeHead(200, { "Content-Type": mime[path.split(".").pop()] ?? "application/octet-stream" });
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.addInitScript(() => {
    // Simulate a factory projector WebView with the older Canvas API.
    Object.defineProperty(CanvasRenderingContext2D.prototype, "roundRect", { value: undefined });
    const originalArcTo = CanvasRenderingContext2D.prototype.arcTo;
    CanvasRenderingContext2D.prototype.arcTo = function (...args) {
      window.skylightTestLegacyAircraft = true;
      return originalArcTo.apply(this, args);
    };
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      if (type === "2d" && options?.willReadFrequently === true) window.skylightTestSoftwareCanvas = true;
      return original.call(this, type, options);
    };
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${origin}/assets/index.html`);
  await page.locator("canvas").waitFor();
  await page.getByRole("link", { name: "Open projector settings" }).click();
  await page.getByText("Skylight Android", { exact: true }).waitFor();
  await page.locator("body").click({ position: { x: 5, y: 100 } });
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), "Back to sky");
  const location = page.getByRole("textbox", { name: "Change location" });
  await location.fill("40.225, -76.851");
  await location.press("Enter");
  await page.getByText("40.2250, -76.8510", { exact: true }).waitFor();
  const runways = page.getByRole("textbox", { name: "Import airport runways" });
  await runways.fill("MDT");
  await runways.press("Enter");
  await page.getByText(/KMDT.*Harrisburg/).waitFor();
  await page.locator("#androidPollSeconds-number").fill("2");
  await page.reload();
  assert.equal(await page.locator("#androidPollSeconds-number").inputValue(), "2");
  await page.getByText(/KMDT.*Harrisburg/).waitFor();
  await page.getByText(/1 overhead/).waitFor();
  failNext = true;
  await page.getByText(/Feed unavailable; retrying/).waitFor({ timeout: 12_000 });
  await page.locator(".stat").filter({ hasText: /^api · 1 overhead$/ }).waitFor({ timeout: 15_000 });
  const compatibility = page.locator(".row").filter({ hasText: "Projector compatibility mode" }).getByRole("switch");
  await compatibility.click();
  assert.equal(await compatibility.getAttribute("aria-checked"), "true");
  await page.getByRole("link", { name: "Back to sky" }).click();
  await page.locator("canvas").waitFor();
  await page.waitForFunction(() => window.skylightTestSoftwareCanvas === true);
  await page.waitForFunction(() => window.skylightTestLegacyAircraft === true);
  assert.ok(aircraftRequests >= 3);
  assert.deepEqual(errors, []);
  console.log("Packaged web smoke passed: display/settings, D-pad focus, local airports, config persistence, feed and recovery.");
} finally {
  await browser?.close();
  await new Promise((ready) => server.close(ready));
}

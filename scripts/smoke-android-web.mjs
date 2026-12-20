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
let targetLat = 42.25;
let targetVisible = true;
let failRegistration = false;
const pointCenters = [];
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
      if (upstream.pathname === "/api/v2/callsign/UPS5195") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ac: [{
          hex: "a02001", r: "N123CD", flight: "UPS5195 ", lat: 41.12, lon: -73.52,
          alt_baro: 12500, gs: 320, track: 90, seen_pos: 0.3,
        }] }));
        return;
      }
      if (upstream.pathname === "/api/v2/registration/N123AB") {
        if (failRegistration) {
          res.writeHead(503); res.end(); return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ac: targetVisible ? [{
          hex: "a01001", r: "N123AB", lat: targetLat, lon: -74.75, alt_baro: 9000,
          gs: 250, track: 90, seen_pos: 0.3,
        }] : [] }));
        return;
      }
      const [, , , , lat, , lon] = upstream.pathname.split("/");
      pointCenters.push([Number(lat), Number(lon)]);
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
  const hud = page.locator(".row").filter({ hasText: "On-screen HUD" }).getByRole("switch");
  if (await hud.getAttribute("aria-checked") === "false") await hud.click();
  const compatibility = page.locator(".row").filter({ hasText: "Projector compatibility mode" }).getByRole("switch");
  await compatibility.click();
  assert.equal(await compatibility.getAttribute("aria-checked"), "true");
  await page.getByRole("link", { name: "Back to sky" }).click();
  await page.locator("canvas").waitFor();
  await page.waitForFunction(() => window.skylightTestSoftwareCanvas === true);
  await page.waitForFunction(() => window.skylightTestLegacyAircraft === true);
  const home = await page.evaluate(() => localStorage.getItem("skylight.android.config.v1"));
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press("ArrowDown");
  const tail = page.getByRole("textbox", { name: "Aircraft tail number or callsign" });
  assert.equal(await tail.evaluate((input) => input === document.activeElement), true);
  const controls = page.locator(".aircraft-follow");
  async function checkCorner(width, height) {
    await page.setViewportSize({ width, height });
    const r = await controls.boundingBox();
    assert.ok(r && Math.abs(r.x + r.width - (width - 12)) < 2 &&
      Math.abs(r.y + r.height - (height - 12)) < 2, "follow controls are in the bottom right");
  }
  await checkCorner(360, 780);
  await checkCorner(1280, 720);
  await tail.fill("n123ab");
  await tail.press("Enter");
  await page.getByText("Following N123AB", { exact: true }).waitFor();
  assert.deepEqual(pointCenters.at(-1), [42.25, -74.75], "search for traffic around the plane instead of the airport");
  targetLat = 42.33;
  await page.getByText(/2 ac/).waitFor();
  // Wait for a whole cycle and check the center follows a second position.
  for (let i = 0; i < 50 && pointCenters.at(-1)[0] !== targetLat; i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(pointCenters.at(-1), [42.33, -74.75]);
  await page.mouse.click(640, 360);
  await page.locator(".plane-card").getByText("N123AB", { exact: true }).first().waitFor();
  // Only the registration endpoint fails. The camera and nearby traffic must survive.
  failRegistration = true;
  await page.getByText(/Signal lost for N123AB/).waitFor();
  await page.locator(".hud").getByText(/1 ac/).waitFor();
  assert.equal(await page.getByText("Feed unavailable; retrying").count(), 0);
  failRegistration = false;
  targetVisible = false;
  assert.deepEqual(pointCenters.at(-1), [42.33, -74.75], "no live fix should retain last known area");
  assert.equal(await page.evaluate(() => window.dispatchEvent(new Event("skylight-back", { cancelable: true }))), false);
  await tail.waitFor();
  for (let i = 0; i < 50 && pointCenters.at(-1)[0] !== 40.225; i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(pointCenters.at(-1), [40.225, -76.851]);
  assert.equal(await page.evaluate(() => localStorage.getItem("skylight.android.config.v1")), home);
  // The on-screen button also cancels a search before the tail has a fix.
  await tail.press("Enter");
  await page.getByRole("button", { name: "Return to airport" }).click();
  await tail.waitFor();
  await tail.fill("ups5195");
  await tail.press("Enter");
  await page.getByText("Following UPS5195", { exact: true }).waitFor();
  assert.deepEqual(pointCenters.at(-1), [41.12, -73.52], "callsign centers on the live aircraft");
  const back = page.getByRole("button", { name: "Return to airport" });
  assert.equal(await back.evaluate((button) => button === document.activeElement), true);
  await page.keyboard.press("Enter");
  await tail.waitFor();
  assert.ok(aircraftRequests >= 3);
  assert.deepEqual(errors, []);
  console.log("Packaged web smoke passed: display/settings, D-pad focus, local airports, config persistence, feed recovery, moving tail follow, and both return controls.");
} finally {
  await browser?.close();
  await new Promise((ready) => server.close(ready));
}

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";
import { Game, SIZE } from "../resources/web/game.mjs";

const output = new URL("../out/", import.meta.url);
const mime = new Map([
  ["html", "text/html"], ["css", "text/css"], ["js", "text/javascript"],
  ["mjs", "text/javascript"], ["png", "image/png"], ["json", "application/json"],
]);

let legacy = false;
let browser;
let origin;
let server;

before(async () => {
  server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    const filename = pathname === "/" ? "index.html" : pathname.slice(1);
    response.setHeader("Content-Type", mime.get(filename.split(".").at(-1)) ?? "application/octet-stream");
    response.setHeader("Cache-Control", "no-store");
    if (legacy && filename === "index.html") {
      response.end(`<!doctype html><title>Legacy Blocks</title><script>
        localStorage.setItem("highscore", "12870");
        localStorage.setItem("displaymode", "dark");
        navigator.serviceWorker.register("/sw.js");
      </script>`);
      return;
    }
    if (legacy && filename === "sw.js") {
      response.end(`
        self.addEventListener("install", event => {
          event.waitUntil(caches.open("blocks-v1").then(cache => cache.add("/")));
        });
        self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
        self.addEventListener("fetch", event => {
          if (event.request.mode === "navigate") event.respondWith(caches.match("/"));
        });
      `);
      return;
    }
    try {
      response.end(await readFile(fileURLToPath(new URL(filename, output))));
    } catch {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: process.env.BLOCKS_CHROMIUM_EXECUTABLE });
});

after(async () => {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
});

async function openGame(t, options) {
  const context = await browser.newContext(options);
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(origin + "/?game=28");
  await page.locator(".cell").last().waitFor();
  return { page, context };
}

function firstFits() {
  const game = new Game(0x28n);
  const moves = [];
  while (!game.gameOver) {
    const slot = game.pieces.findIndex(piece => piece && game.canPlace(piece));
    const { height, width } = game.pieces[slot];
    for (let row = 0; row <= SIZE - height; row++) {
      let placed = false;
      for (let col = 0; col <= SIZE - width; col++) {
        const result = game.place(slot, row, col);
        if (!result) continue;
        moves.push({ slot, row, col, height, before: game.score - BigInt(result.points),
          score: game.score, cleared: result.clearedBlocks });
        placed = true;
        break;
      }
      if (placed) break;
    }
  }
  return moves;
}

const piece = (page, slot) => page.locator(".piece").nth(slot);
const cell = (page, row, col) => page.locator(".cell").nth(row * SIZE + col);
const score = page => page.locator("#score").innerText();

async function center(locator) {
  const rect = await locator.boundingBox();
  assert.ok(rect);
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

async function mouseDrop(page, { slot, row, col }) {
  const from = await center(piece(page, slot));
  const to = await center(cell(page, row, col));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}

async function touchSwipe(session, from, to, beforeRelease = async () => {}) {
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  for (let step = 1; step <= 8; step++) {
    const point = {
      x: from.x + (to.x - from.x) * step / 8,
      y: from.y + (to.y - from.y) * step / 8,
    };
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point] });
  }
  await beforeRelease();
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test("mouse can place the next piece during a clear and after the animation ends", { timeout: 30000 }, async t => {
  const { page } = await openGame(t, { viewport: { width: 1100, height: 660 } });
  await piece(page, 0).click();
  await cell(page, 0, 0).click();
  assert.equal(await score(page), "0");
  const moves = firstFits();
  let clears = 0;
  let pausedClear = false;
  const directions = new Set();
  const effects = page.locator(".flying-block");

  for (const move of moves) {
    if (pausedClear) assert.ok(await effects.count() > 0);
    await mouseDrop(page, move);
    assert.equal(await score(page), move.score.toString());
    if (pausedClear) {
      assert.equal(move.cleared.length, 0);
      await effects.evaluateAll(blocks => blocks.forEach(block => block.getAnimations()[0].play()));
      await page.waitForFunction(() => !document.querySelector(".flying-block"));
      pausedClear = false;
    }
    if (!move.cleared.length) continue;
    clears++;
    const vectors = await effects.evaluateAll(blocks => blocks.map(block => {
      const x = parseFloat(block.style.getPropertyValue("--travel-x"));
      const y = parseFloat(block.style.getPropertyValue("--travel-y"));
      const { delay, duration } = block.getAnimations()[0].effect.getTiming();
      return { x, y, exit: delay + duration };
    }));
    assert.equal(vectors.length, move.cleared.length);
    const lines = new Map();
    vectors.forEach(({ x, y, exit }, index) => {
      const { row, col, vertical } = move.cleared[index];
      assert.equal(x === 0, vertical);
      assert.equal(y !== 0, vertical);
      directions.add(x > 0 ? "right" : x < 0 ? "left" : y > 0 ? "down" : "up");
      const key = vertical ? `column ${col}` : `row ${row}`;
      const order = (vertical ? row : col) * Math.sign(x || y);
      if (!lines.has(key)) lines.set(key, []);
      lines.get(key).push({ order, exit });
    });
    for (const line of lines.values()) {
      line.sort((a, b) => b.order - a.order);
      for (let index = 1; index < line.length; index++) {
        assert.ok(line[index].exit - line[index - 1].exit >= 40,
          "Blocks should exit in order with enough time to see each one leave");
      }
    }
    if (clears === 1) {
      await effects.evaluateAll(blocks => blocks.forEach(block => block.getAnimations()[0].pause()));
      pausedClear = true;
    } else {
      await page.waitForFunction(() => !document.querySelector(".flying-block"));
      assert.equal(await page.locator("#clear-effect").isVisible(), false);
    }
  }

  assert.deepEqual([...directions].sort(), ["down", "left", "right", "up"]);
  const lastMove = moves.at(-1);
  assert.equal(await page.locator("#best").innerText(), lastMove.score.toString());
  assert.ok(await page.locator("#game-over").isVisible());
  await page.reload();
  await page.locator("#game-over").waitFor();
  assert.equal(await score(page), lastMove.score.toString());
  await page.locator("#undo").click();
  assert.equal(await score(page), lastMove.before.toString());
  assert.ok(await page.locator("#game-over").isHidden());
  assert.ok(await page.locator("#undo").isDisabled());
  await mouseDrop(page, lastMove);
  assert.ok(await page.locator("#game-over").isVisible());
  await page.locator("#game-over").getByRole("button", { name: "New game" }).click();
  assert.notEqual(page.url(), origin + "/?game=28");
  assert.equal(await score(page), "0");
  assert.equal(await page.locator("#best").innerText(), lastMove.score.toString());
});

test("touch can continue after a clear and recovers from an interrupted drag", { timeout: 30000 }, async t => {
  const { page, context } = await openGame(t, {
    viewport: { width: 390, height: 640 }, isMobile: true, hasTouch: true,
  });
  const session = await context.newCDPSession(page);
  const grid = await page.locator("#board").boundingBox();
  const moves = firstFits();
  let afterClear = false;
  for (const move of moves) {
    const from = await center(piece(page, move.slot));
    const to = await center(cell(page, move.row, move.col));
    to.y += (move.height + 1) * grid.height / SIZE;
    if (afterClear) {
      await touchSwipe(session, from, to, async () => {
        assert.ok(await page.locator("[data-preview=valid]").count() > 0);
        await page.evaluate(() => window.dispatchEvent(new Event("blur")));
        assert.equal(await page.locator("[data-preview=valid]").count(), 0);
      });
      assert.equal(await score(page), move.before.toString());
    }
    await touchSwipe(session, from, to);
    assert.equal(await score(page), move.score.toString());
    if (afterClear) return;
    afterClear = move.cleared.length > 0;
    if (afterClear) await page.waitForFunction(() => !document.querySelector(".flying-block"));
  }
  assert.fail("Expected to play a move after a clear");
});

test("touch can reach the bottom row in a short landscape viewport", { timeout: 15000 }, async t => {
  const { page, context } = await openGame(t, {
    viewport: { width: 844, height: 350 }, isMobile: true, hasTouch: true,
  });
  const session = await context.newCDPSession(page);
  const from = await center(piece(page, 0));
  const { x } = await center(cell(page, SIZE - 1, 0));
  await touchSwipe(session, from, { x, y: 348 });
  assert.equal(await score(page), "5");
  const colors = await page.locator(".cell").evaluateAll(cells => cells.map(item => item.dataset.color));
  assert.ok(colors.slice(-SIZE).includes("1"));
});

test("retry, saved best score, offline play, and reduced motion survive the old install", { timeout: 30000 }, async t => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  t.after(() => context.close());
  const page = await context.newPage();
  const url = origin + "/?game=28";
  legacy = true;
  try {
    await page.goto(url);
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    assert.equal(await page.title(), "Legacy Blocks");
  } finally {
    legacy = false;
  }

  await page.evaluate(() => {
    window.workerUpdated = new Promise(resolve =>
      navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
  });
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await page.evaluate(() => window.workerUpdated);
  await page.reload();
  await page.locator(".cell").last().waitFor();
  assert.equal(await page.locator("#best").innerText(), "12,870");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  const firstTray = await page.locator("#pieces").innerHTML();

  for (const move of firstFits()) {
    await mouseDrop(page, move);
    if (!move.cleared.length) continue;
    assert.equal(await page.locator(".flying-block").count(), 0);
    assert.ok(await page.locator(".cell.cleared").count() > 0);
    break;
  }

  await page.locator("summary").click();
  await page.getByRole("button", { name: "Retry game" }).click();
  assert.equal(await score(page), "0");
  assert.equal(page.url(), url);
  assert.equal(await page.locator("#pieces").innerHTML(), firstTray);
  assert.ok(await page.locator("#undo").isDisabled());
  await context.setOffline(true);
  await page.reload();
  await page.locator(".cell").last().waitFor();
  assert.equal(await page.locator("#best").innerText(), "12,870");
  assert.equal(await page.locator("#pieces").innerHTML(), firstTray);
});

test("resume restores progress and undo offline without overwriting a different shared game", { timeout: 30000 }, async t => {
  const { page, context } = await openGame(t);
  const moves = firstFits();
  await mouseDrop(page, moves[0]);
  const firstBoard = await page.locator("#board").innerHTML();
  await mouseDrop(page, moves[1]);
  const board = await page.locator("#board").innerHTML();
  const tray = await page.locator("#pieces").innerHTML();
  const previousRun = page.url();
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await page.close();

  const resumed = await context.newPage();
  await resumed.goto(origin + "/?game=839");
  await resumed.locator(".cell").last().waitFor();
  assert.equal(await score(resumed), "0");
  assert.equal(new URL(resumed.url()).searchParams.get("game"), "839");

  await context.setOffline(true);
  await resumed.goto(origin + "/");
  await resumed.locator(".cell").last().waitFor();
  assert.equal(resumed.url(), previousRun);
  assert.equal(await score(resumed), moves[1].score.toString());
  assert.equal(await resumed.locator("#board").innerHTML(), board);
  assert.equal(await resumed.locator("#pieces").innerHTML(), tray);

  await resumed.locator("#undo").click();
  await resumed.reload();
  await resumed.locator(".cell").last().waitFor();
  assert.equal(await score(resumed), moves[0].score.toString());
  assert.equal(await resumed.locator("#board").innerHTML(), firstBoard);
  assert.ok(await resumed.locator("#undo").isDisabled());
});

test("optional haptics distinguish line and board clears and skip ordinary placements", { timeout: 30000 }, async t => {
  const { page, context } = await openGame(t);
  await context.addInitScript(() => {
    window.vibrationCalls = [];
    Object.defineProperty(navigator, "vibrate", {
      value: pattern => { window.vibrationCalls.push(pattern); return true; },
    });
  });
  await page.reload();
  await page.locator(".cell").last().waitFor();
  const calls = () => page.evaluate(() => window.vibrationCalls);
  const vibration = page.getByRole("switch", { name: "Haptic feedback" });
  const moves = firstFits();
  await mouseDrop(page, moves[0]);
  assert.deepEqual(await calls(), []);
  await page.locator("summary").click();
  assert.equal(await vibration.getAttribute("aria-checked"), "false");
  await vibration.click();
  assert.equal(await vibration.getAttribute("aria-checked"), "true");

  await page.reload();
  await page.locator(".cell").last().waitFor();
  await page.locator("summary").click();
  assert.equal(await vibration.getAttribute("aria-checked"), "true");
  await page.locator("summary").click();
  for (const move of moves.slice(1)) {
    await mouseDrop(page, move);
    if (move.cleared.length) break;
  }
  assert.deepEqual(await calls(), [[25, 20, 40, 20, 65]]);

  // Put a single playable piece in the tray, with one gap in the last occupied line.
  const nearlyClear = new Game(0x28n).snapshot();
  nearlyClear.position.board[0].fill(2, 1);
  nearlyClear.position.pieces = [0, null, null];
  await page.evaluate(snapshot => {
    localStorage.setItem("blocks.savedGame", JSON.stringify(snapshot));
  }, nearlyClear);
  await page.reload();
  await page.locator(".cell").last().waitFor();
  await mouseDrop(page, { slot: 0, row: 0, col: 0 });
  assert.equal(await score(page), "311");
  assert.deepEqual(await calls(), [[30, 25, 45, 25, 65, 65, 40, 25, 70, 30, 120]]);

  await page.locator("summary").click();
  await vibration.click();
  assert.equal(await vibration.getAttribute("aria-checked"), "false");
  await page.reload();
  await page.locator(".cell").last().waitFor();
  await page.locator("summary").click();
  assert.equal(await vibration.getAttribute("aria-checked"), "false");
});

test("an unreadable save and unsupported haptics still allow a new run", { timeout: 15000 }, async t => {
  const { page, context } = await openGame(t);
  await context.addInitScript(() => {
    localStorage.setItem("blocks.savedGame", "{");
    Object.defineProperty(navigator, "vibrate", { value: undefined });
  });
  await page.reload();
  await page.locator(".cell").last().waitFor();
  await page.locator("summary").click();
  assert.ok(await page.getByRole("switch", { name: "Haptic feedback unavailable" }).isDisabled());
  await page.locator("summary").click();
  await mouseDrop(page, firstFits()[0]);
  assert.equal(await score(page), firstFits()[0].score.toString());
});

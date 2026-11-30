import { Game, SIZE, newGameID, parseGameID } from "./game.mjs?v=8";

const board = document.querySelector("#board");
const clearEffect = document.querySelector("#clear-effect");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const score = document.querySelector("#score");
const best = document.querySelector("#best");
const finalScore = document.querySelector("#final-score");
const gameOver = document.querySelector("#game-over");
const tray = document.querySelector("#pieces");
const undo = document.querySelector("#undo");
const menu = document.querySelector("#menu");
const theme = document.querySelector("#theme");
const haptics = document.querySelector("#haptics");
const hapticsState = document.querySelector("#haptics-state");
const savedGameKey = "blocks.savedGame";
const hapticsKey = "blocks.haptics";
const lineClearVibration = [25, 20, 40, 20, 65];
const boardClearVibration = [30, 25, 45, 25, 65, 65, 40, 25, 70, 30, 120];
const toast = document.querySelector("#toast");
const announcement = document.querySelector("#announcement");

function readStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The game remains playable if this browser blocks local storage.
  }
}

function loadGame() {
  try {
    return Game.restore(JSON.parse(readStorage(savedGameKey)));
  } catch {
    return null;
  }
}

function saveGame() {
  writeStorage(savedGameKey, JSON.stringify(game.snapshot()));
}

function parseBest(value) {
  if (!/^[+-]?[0-9]+$/.test(value ?? "")) return 0n;
  const stored = BigInt(value);
  return stored > 0n && stored <= 0x7fffffffffffffffn ? stored : 0n;
}

const cells = Array.from({ length: SIZE * SIZE }, () => {
  const cell = document.createElement("div");
  cell.className = "cell";
  cell.setAttribute("aria-hidden", "true");
  board.append(cell);
  return cell;
});

const slots = Array.from({ length: 3 }, (_, index) => {
  const piece = document.createElement("div");
  piece.className = "piece";
  piece.dataset.slot = index;
  piece.setAttribute("role", "img");
  tray.append(piece);
  return piece;
});

let game;
let drag = null;
let bestScore = parseBest(readStorage("highscore"));
let toastTimer;
let hapticsEnabled = readStorage(hapticsKey) === "on";

const format = new Intl.NumberFormat();
const cellAt = (row, col) => cells[row * SIZE + col];
const coords = index => [Math.floor(index / SIZE), index % SIZE];

function announce(message) {
  announcement.textContent = message;
}

function notify(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  announce(message);
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, 2400);
}

function setTheme(dark) {
  document.documentElement.dataset.theme = dark ? "dark" : "normal";
  document.querySelector('meta[name="theme-color"]').content = dark ? "#142522" : "#f7f5ef";
  theme.setAttribute("aria-pressed", String(dark));
}

function toggleTheme() {
  const dark = document.documentElement.dataset.theme !== "dark";
  setTheme(dark);
  writeStorage("displaymode", dark ? "dark" : "normal");
}

function renderHaptics() {
  const supported = typeof navigator.vibrate === "function";
  haptics.disabled = !supported;
  haptics.setAttribute("aria-checked", String(supported && hapticsEnabled));
  hapticsState.textContent = supported ? (hapticsEnabled ? "On" : "Off") : "Unavailable";
  if (!supported) haptics.setAttribute("aria-label", "Haptic feedback unavailable");
}

function vibrate(pattern) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // Feedback can be blocked by the device or browser.
  }
}

haptics.addEventListener("click", () => {
  hapticsEnabled = !hapticsEnabled;
  writeStorage(hapticsKey, hapticsEnabled ? "on" : "off");
  renderHaptics();
  vibrate(hapticsEnabled ? 12 : 0);
});

function renderBoard() {
  const preview = drag?.target ? game.preview(drag.slot, ...drag.target) : null;
  const states = new Map();
  preview?.cleared.forEach(([r, c]) => states.set(cellAt(r, c), "line"));
  preview?.cells.forEach(([r, c]) => {
    const state = preview.valid ? "valid" : game.board[r][c] ? "invalid" : "blocked";
    states.set(cellAt(r, c), state);
  });
  cells.forEach((cell, index) => {
    const [r, c] = coords(index);
    const value = game.board[r][c];
    cell.dataset.color = value;
    cell.dataset.preview = states.get(cell) ?? "";
  });
}

function renderPieces() {
  slots.forEach((element, index) => {
    const piece = game.pieces[index];
    const canPlace = Boolean(piece && game.canPlace(piece));
    element.dataset.available = String(canPlace);
    element.classList.toggle("unplaceable", Boolean(piece && !canPlace));
    element.setAttribute("aria-label", piece
      ? `Piece ${index + 1}, ${piece.blocks.length} blocks${canPlace ? "" : ", no valid placement"}`
      : `Piece ${index + 1}, placed`);
    element.replaceChildren();
    if (!piece) return;

    const shape = document.createElement("span");
    shape.className = "mini-shape";
    shape.setAttribute("aria-hidden", "true");
    shape.style.setProperty("--width", piece.width);
    shape.style.gridTemplateRows = `repeat(${piece.height}, var(--mini-size))`;
    piece.blocks.forEach(([row, col]) => {
      const block = document.createElement("span");
      block.className = "mini-block";
      block.dataset.color = piece.color;
      block.style.gridArea = `${row + 1} / ${col + 1}`;
      shape.append(block);
    });
    element.append(shape);
  });
}

function renderScores() {
  score.textContent = format.format(game.score);
  best.textContent = format.format(bestScore);
}

function animateClear(blocks) {
  if (blocks.length === 0) return;

  const { clientWidth, clientHeight } = document.documentElement;
  const fragments = document.createDocumentFragment();
  const movingBlocks = reduceMotion.matches ? [] : blocks;
  for (const { row, col, color, vertical } of movingBlocks) {
    const rect = cellAt(row, col).getBoundingClientRect();
    const line = vertical ? col : row;
    const position = vertical ? row : col;
    const forward = line % 2 === 0;
    const order = forward ? SIZE - 1 - position : position;
    const travel = vertical
      ? (forward ? clientHeight - rect.top + 12 : -rect.bottom - 12)
      : (forward ? clientWidth - rect.left + 12 : -rect.right - 12);
    const windup = (forward ? -1 : 1) * Math.min(rect.width * 0.15, 8);

    const block = document.createElement("span");
    block.className = "flying-block";
    block.dataset.color = color;
    block.style.left = `${rect.left}px`;
    block.style.top = `${rect.top}px`;
    block.style.width = `${rect.width}px`;
    block.style.height = `${rect.height}px`;
    block.style.setProperty("--travel-x", `${vertical ? 0 : travel}px`);
    block.style.setProperty("--travel-y", `${vertical ? travel : 0}px`);
    block.style.setProperty("--windup-x", `${vertical ? 0 : windup}px`);
    block.style.setProperty("--windup-y", `${vertical ? windup : 0}px`);
    // Give each block its own exit time. Later blocks close the gap without overtaking.
    const launch = order * 60;
    const exit = 510 + order * 48;
    block.style.animationDelay = `${launch + (line % 3) * 7}ms`;
    block.style.animationDuration = `${exit - launch}ms`;
    block.addEventListener("animationend", () => block.remove(), { once: true });
    fragments.append(block);
  }
  for (const { row, col } of blocks) cellAt(row, col).classList.add("cleared");
  clearEffect.append(fragments);
}

function renderPosition() {
  undo.disabled = !game.canUndo;
  cells.forEach(cell => cell.classList.remove("cleared"));
  renderPieces();
  renderBoard();
  renderScores();
  gameOver.hidden = !game.gameOver;
  if (!gameOver.hidden) finalScore.textContent = score.textContent;
}

function showGame(nextGame, restoreFocus = false) {
  clearEffect.replaceChildren();
  releaseDrag();
  game = nextGame;
  menu.open = false;

  const url = new URL(location.href);
  url.searchParams.set("game", game.id.toString(16));
  history.replaceState(history.state, "", url);
  renderPosition();

  if (restoreFocus) menu.querySelector("summary").focus({ preventScroll: true });
}

function start(id) {
  showGame(new Game(id), true);
  saveGame();
}

function place(slot, target) {
  const result = game.place(slot, ...target);
  if (!result) {
    renderBoard();
    announce("That piece does not fit there.");
    return;
  }

  const savedBest = parseBest(readStorage("highscore"));
  if (savedBest > bestScore) bestScore = savedBest;
  if (game.score > bestScore) {
    bestScore = game.score;
    writeStorage("highscore", bestScore.toString());
  }

  saveGame();
  renderPosition();
  animateClear(result.clearedBlocks);
  if (hapticsEnabled && result.lines) {
    vibrate(result.empty ? boardClearVibration : lineClearVibration);
  }

  if (!gameOver.hidden) {
    undo.focus({ preventScroll: true });
    announce(`No moves left. Final score ${score.textContent}.`);
  } else {
    const cleared = result.lines === 1 ? "1 line cleared. " : `${result.lines} lines cleared. `;
    announce(`${result.empty ? "Board cleared. " : result.lines ? cleared : ""}+${result.points} points.`);
  }
}

function dragTarget(event) {
  const rect = board.getBoundingClientRect();
  const piece = game.pieces[drag.slot];
  const x = event.clientX - rect.left;
  let lift = 0;
  if (event.pointerType === "touch") {
    const cellHeight = rect.height / SIZE;
    const viewport = window.visualViewport;
    const visibleBottom = viewport ? viewport.offsetTop + viewport.height : document.documentElement.clientHeight;
    // Keep the last placement row reachable when there is little room below the board.
    const maxLift = Math.max(0, visibleBottom - rect.bottom + (piece.height - 0.5) * cellHeight);
    lift = Math.min((piece.height + 1) * cellHeight, maxLift);
  }
  const y = event.clientY - rect.top - lift;
  if (x < 0 || x >= rect.width || y >= rect.height || y < -lift) return null;
  return [Math.max(0, Math.floor(y * SIZE / rect.height)), Math.floor(x * SIZE / rect.width)];
}

function releaseDrag() {
  if (!drag) return false;
  const { id } = drag;
  drag = null;
  if (tray.hasPointerCapture(id)) tray.releasePointerCapture(id);
  return true;
}

function cancelDrag() {
  if (releaseDrag()) renderBoard();
}

tray.addEventListener("pointerdown", event => {
  const element = event.target.closest('[data-available="true"]');
  if (!element || !gameOver.hidden || !event.isPrimary || event.button !== 0) return;
  cancelDrag();
  tray.setPointerCapture(event.pointerId);
  drag = {
    id: event.pointerId,
    slot: Number(element.dataset.slot),
    x: event.clientX,
    y: event.clientY,
    moved: false,
    target: null,
  };
});

tray.addEventListener("pointermove", event => {
  if (drag?.id !== event.pointerId) return;
  drag.moved ||= Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 6;
  if (!drag.moved) return;
  drag.target = dragTarget(event);
  renderBoard();
});

tray.addEventListener("pointerup", event => {
  if (drag?.id !== event.pointerId) return;
  const { slot, moved } = drag;
  const target = moved ? dragTarget(event) : null;
  releaseDrag();
  if (target) place(slot, target);
  else renderBoard();
});

function cancelPointerDrag(event) {
  if (drag?.id === event.pointerId) cancelDrag();
}

tray.addEventListener("pointercancel", cancelPointerDrag);
tray.addEventListener("lostpointercapture", cancelPointerDrag);
window.addEventListener("blur", cancelDrag);
window.addEventListener("pagehide", cancelDrag);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) cancelDrag();
});

undo.addEventListener("click", () => {
  if (!game.undo()) return;
  clearEffect.replaceChildren();
  releaseDrag();
  saveGame();
  renderPosition();
  announce(`Move undone. Score ${score.textContent}.`);
});

board.addEventListener("animationend", event => event.target.classList.remove("cleared"));

async function copyLink() {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set("game", game.id.toString(16));
  try {
    await navigator.clipboard.writeText(url.href);
    notify("Game link copied.");
  } catch {
    window.prompt("Copy this game link", url.href);
  }
}

document.addEventListener("click", event => {
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (action === "copy") {
    menu.open = false;
    menu.querySelector("summary").focus();
    copyLink();
  }
  if (action === "retry") start(game.id);
  if (action === "new") start(newGameID());
  if (!menu.contains(event.target)) menu.open = false;
});

theme.addEventListener("click", toggleTheme);

document.addEventListener("keydown", event => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
  if (event.key === "Escape") {
    if (menu.open) menu.querySelector("summary").focus();
    menu.open = false;
    cancelDrag();
  }
  if (event.key.toLowerCase() === "m") toggleTheme();
  if (event.key.toLowerCase() === "r") start(newGameID());
});

window.addEventListener("storage", event => {
  if (event.key === hapticsKey) {
    hapticsEnabled = event.newValue === "on";
    renderHaptics();
  }
  if (event.key !== "highscore") return;
  const updated = parseBest(event.newValue);
  if (updated > bestScore) {
    bestScore = updated;
    renderScores();
  }
});

setTheme(readStorage("displaymode") === "dark");
renderHaptics();
const requestedID = parseGameID(new URLSearchParams(location.search).get("game"));
const savedGame = loadGame();
showGame(savedGame && (!requestedID || savedGame.id === requestedID)
  ? savedGame
  : new Game(requestedID ?? newGameID()));

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(error => {
    console.warn("Offline play could not be enabled.", error);
  });
}

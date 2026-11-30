import { Game, SIZE, newGameID, parseGameID } from "./game.mjs?v=3";

const board = document.querySelector("#board");
const score = document.querySelector("#score");
const best = document.querySelector("#best");
const finalScore = document.querySelector("#final-score");
const gameOver = document.querySelector("#game-over");
const tray = document.querySelector("#pieces");
const undo = document.querySelector("#undo");
const menu = document.querySelector("#menu");
const theme = document.querySelector("#theme");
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

function renderPosition() {
  undo.disabled = !game.canUndo;
  cells.forEach(cell => cell.classList.remove("cleared"));
  renderPieces();
  renderBoard();
  renderScores();
}

function start(id, restoreFocus = false) {
  game = new Game(id);
  drag = null;
  menu.open = false;
  gameOver.hidden = true;

  const url = new URL(location.href);
  url.searchParams.set("game", id.toString(16));
  history.replaceState(history.state, "", url);
  renderPosition();

  if (restoreFocus) menu.querySelector("summary").focus({ preventScroll: true });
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

  renderPosition();
  for (const [row, col] of result.cleared) cellAt(row, col).classList.add("cleared");

  if (game.gameOver) {
    finalScore.textContent = score.textContent;
    gameOver.hidden = false;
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
  // Lift touch previews above the finger, following the legacy drag behavior.
  const lift = event.pointerType === "touch" ? (piece.height + 1) * rect.height / SIZE : 0;
  const y = event.clientY - rect.top - lift;
  if (x < 0 || x >= rect.width || y >= rect.height || y < -lift) return null;
  return [Math.max(0, Math.floor(y * SIZE / rect.height)), Math.floor(x * SIZE / rect.width)];
}

tray.addEventListener("pointerdown", event => {
  const element = event.target.closest('[data-available="true"]');
  if (!element || drag || !gameOver.hidden || !event.isPrimary || event.button !== 0) return;
  drag = {
    id: event.pointerId,
    slot: Number(element.dataset.slot),
    x: event.clientX,
    y: event.clientY,
    moved: false,
    target: null,
  };
  element.setPointerCapture(event.pointerId);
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
  drag = null;
  if (target) place(slot, target);
  else renderBoard();
});

function cancelDrag(event) {
  if (drag?.id !== event.pointerId) return;
  drag = null;
  renderBoard();
}

tray.addEventListener("pointercancel", cancelDrag);
tray.addEventListener("lostpointercapture", cancelDrag);

undo.addEventListener("click", () => {
  if (!game.undo()) return;
  drag = null;
  gameOver.hidden = true;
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
  if (action === "retry") start(game.id, true);
  if (action === "new") start(newGameID(), true);
  if (!menu.contains(event.target)) menu.open = false;
});

theme.addEventListener("click", toggleTheme);

document.addEventListener("keydown", event => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
  if (event.key === "Escape") {
    if (menu.open) menu.querySelector("summary").focus();
    menu.open = false;
    drag = null;
    renderBoard();
  }
  if (event.key.toLowerCase() === "m") toggleTheme();
  if (event.key.toLowerCase() === "r") start(newGameID(), true);
});

window.addEventListener("storage", event => {
  if (event.key !== "highscore") return;
  const updated = parseBest(event.newValue);
  if (updated > bestScore) {
    bestScore = updated;
    renderScores();
  }
});

setTheme(readStorage("displaymode") === "dark");
start(parseGameID(new URLSearchParams(location.search).get("game")) ?? newGameID());

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(error => {
    console.warn("Offline play could not be enabled.", error);
  });
}

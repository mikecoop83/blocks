import assert from "node:assert/strict";
import test from "node:test";

import { Game, parseGameID } from "../resources/web/game.mjs";

function shapeOf({ width, height, blocks }) {
  const rows = Array.from({ length: height }, () => Array(width).fill("."));
  blocks.forEach(([row, col]) => { rows[row][col] = "#"; });
  return rows.map(row => row.join("")).join("/");
}

test("shared game IDs reproduce the same piece sequence", () => {
  const id = parseGameID("ffffffffffffffff");
  const game = new Game(id);
  const retry = new Game(id);
  for (let set = 0; set < 5; set++) {
    assert.deepEqual(game.pieces.map(shapeOf), retry.pieces.map(shapeOf));
    game.deal();
    retry.deal();
  }
  assert.equal(parseGameID("10000000000000000"), null);
  assert.equal(parseGameID("invalid"), null);
});

test("a row and column clear together and award the empty-board bonus", () => {
  const game = new Game(1n);
  const single = { width: 1, height: 1, color: 2, blocks: [[0, 0]] };
  game.pieces = [single, single, null];
  for (let index = 1; index < 8; index++) {
    game.board[0][index] = 1;
    game.board[index][0] = 1;
  }

  assert.equal(game.place(0, 0, 1), null);
  assert.equal(game.score, 0n);
  assert.equal(game.preview(0, 0, 0).cleared.length, 15);

  const move = game.place(0, 0, 0);
  assert.equal(move.lines, 2);
  assert.equal(move.clearedBlocks.length, 15);
  assert.deepEqual(move.clearedBlocks.find(block => block.row === 0 && block.col === 0),
    { row: 0, col: 0, color: 2, vertical: false });
  assert.deepEqual(move.clearedBlocks.find(block => block.row === 1 && block.col === 0),
    { row: 1, col: 0, color: 1, vertical: true });
  assert.equal(move.empty, true);
  assert.equal(game.score, 321n);
  assert.deepEqual(game.pieces, [null, single, null]);
  assert.equal(game.undo(), true);
  assert.equal(game.score, 0n);
  assert.equal(game.preview(0, 0, 0).cleared.length, 15);
  assert.deepEqual(game.pieces, [single, single, null]);
  assert.ok(game.place(0, 0, 0));
  game.place(1, 7, 7);
  assert.ok(game.pieces.every(Boolean));
});

test("placement snaps to the edge and game over considers the whole board", () => {
  const game = new Game(0x839n);
  assert.deepEqual(game.preview(0, 7, 7).cells, [[5, 6], [6, 6], [6, 7], [7, 7]]);
  game.board.forEach(row => row.fill(1));
  assert.equal(game.gameOver, true);
  game.board[6][7] = game.board[7][7] = 0;
  assert.equal(game.gameOver, false);
});

test("undo restores the board, score and final piece before a new set", () => {
  const game = new Game(0x839n);
  assert.equal(game.canUndo, false);
  assert.ok(game.place(0, 0, 0));
  assert.ok(game.place(1, 0, 2));

  const board = game.board.map(row => [...row]);
  const pieces = [...game.pieces];
  const score = game.score;
  assert.ok(game.place(2, 0, 4));
  const next = [...game.pieces];
  assert.equal(game.place(0, 0, 0), null);
  assert.equal(game.undo(), true);
  assert.equal(game.canUndo, false);
  assert.equal(game.undo(), false);
  assert.deepEqual(game.board, board);
  assert.deepEqual(game.pieces, pieces);
  assert.equal(game.score, score);

  assert.ok(game.place(2, 4, 4));
  assert.deepEqual(game.pieces, next);
});

test("a saved game retains undo, the queued tray and the seeded sequence", () => {
  const game = new Game(0x839n);
  const reload = game => Game.restore(JSON.parse(JSON.stringify(game.snapshot())));
  assert.ok(game.place(0, 0, 0));
  assert.ok(game.place(1, 0, 2));
  const before = game.snapshot().position;
  assert.ok(game.place(2, 0, 4));
  const after = game.snapshot();
  const resumed = reload(game);
  assert.deepEqual(resumed.snapshot(), after);
  assert.ok(resumed.undo());
  assert.deepEqual(resumed.snapshot().position, before);

  const afterUndo = reload(resumed);
  assert.equal(afterUndo.canUndo, false);
  assert.ok(afterUndo.place(2, 0, 4));
  assert.deepEqual(afterUndo.snapshot(), after);
  game.deal();
  afterUndo.deal();
  assert.deepEqual(afterUndo.pieces, game.pieces);
});

test("unknown save versions and malformed positions are ignored", () => {
  const save = new Game(1n).snapshot();
  assert.equal(Game.restore(null), null);
  assert.equal(Game.restore({ ...save, version: 2 }), null);
  assert.equal(Game.restore({ ...save, randomState: "bad-state" }), null);
  assert.equal(Game.restore({ ...save, position: { ...save.position, pieces: [80, null, null] } }), null);
  assert.equal(Game.restore({ ...save, position: { ...save.position, board: [] } }), null);
  assert.equal(Game.restore({ ...save, nextPieces: [0, null, 0] }), null);
});

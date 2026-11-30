import assert from "node:assert/strict";
import test from "node:test";

import { Game, parseGameID } from "../resources/web/game.mjs";

function shapeOf({ width, height, blocks }) {
  const rows = Array.from({ length: height }, () => Array(width).fill("."));
  blocks.forEach(([row, col]) => { rows[row][col] = "#"; });
  return rows.map(row => row.join("")).join("/");
}

test("legacy link seeds reproduce the Go piece order and rotation", () => {
  // Fixtures recorded from lib.RandomRotatedPiece using Go 1.23.
  const fixtures = [
    ["1", ["#./##/.#", "#/#", "#../#../###", "..#/..#/###", "##/##/##", "#/#/#/#/#"]],
    ["ffffffffffffffff", ["##/##/##", "##/##", "###/..#/..#", "###/###", "#./##/.#", "#/#/#"]],
  ];
  for (const [id, expected] of fixtures) {
    const game = new Game(parseGameID(id));
    const first = game.pieces.map(shapeOf);
    game.deal();
    assert.deepEqual([...first, ...game.pieces.map(shapeOf)], expected);
  }
  assert.equal(parseGameID("10000000000000000"), null);
  assert.equal(parseGameID("invalid"), null);
});

test("a row and column clear together and award the empty-board bonus", () => {
  const game = new Game(1n);
  const single = { width: 1, height: 1, color: 1, blocks: [[0, 0]] };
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
  assert.equal(move.empty, true);
  assert.equal(game.score, 321n);
  assert.deepEqual(game.pieces, [null, single, null]);
  game.place(1, 7, 7);
  assert.ok(game.pieces.every(Boolean));
});

test("placement snaps to the edge and game over considers the whole board", () => {
  const game = new Game(1n);
  assert.deepEqual(game.preview(0, 7, 7).cells, [[5, 6], [6, 6], [6, 7], [7, 7]]);
  game.board.forEach(row => row.fill(1));
  assert.equal(game.gameOver, true);
  game.board[6][7] = game.board[7][7] = 0;
  assert.equal(game.gameOver, false);
});

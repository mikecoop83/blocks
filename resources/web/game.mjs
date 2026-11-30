export const SIZE = 8;
const SHAPES = [
  ["#"], ["##"], ["###"], ["####"], ["#####"],
  ["##", "##"], ["###", "###", "###"], ["###", " # "],
  ["# ", "# ", "##"], [" #", " #", "##"], [" ##", "## "], ["## ", " ##"],
  ["##", " #"], ["# ", "##"], ["#  ", " # ", "  #"], ["# ", " #"],
  ["###", "###"], ["#  ", "#  ", "###"], ["  #", "  #", "###"], [" # ", "###", " # "],
];

function seededRandom(seed) {
  // SplitMix64 uses the full game ID and keeps retries and shared links repeatable.
  let state = seed;
  return bound => {
    state = BigInt.asUintN(64, state + 0x9e3779b97f4a7c15n);
    let value = state;
    value = BigInt.asUintN(64, (value ^ (value >> 30n)) * 0xbf58476d1ce4e5b9n);
    value = BigInt.asUintN(64, (value ^ (value >> 27n)) * 0x94d049bb133111ebn);
    return Number((value ^ (value >> 31n)) % BigInt(bound));
  };
}

function rotate(shape) {
  return Array.from({ length: shape[0].length }, (_, col) => (
    shape.map((_, row) => shape[shape.length - 1 - row][col]).join("")
  ));
}

function pieceFrom(shape, color) {
  const blocks = [];
  shape.forEach((line, row) => {
    Array.from(line).forEach((block, col) => {
      if (block === "#") blocks.push([row, col]);
    });
  });
  return { width: shape[0].length, height: shape.length, blocks, color };
}

export function parseGameID(value) {
  if (!value || !/^[0-9a-f]+$/i.test(value)) return null;
  const id = BigInt("0x" + value);
  return id > 0n && id <= 0xffffffffffffffffn ? id : null;
}

export function newGameID() {
  let id;
  do {
    [id] = crypto.getRandomValues(new BigUint64Array(1));
  } while (id === 0n);
  return id;
}

export class Game {
  #previousMove = null;
  #nextPieces = null;

  constructor(id) {
    this.id = id;
    this.random = seededRandom(id);
    this.board = Array.from({ length: SIZE }, () => Array(SIZE).fill(0));
    this.score = 0n;
    this.deal();
  }

  deal() {
    this.pieces = this.#nextPieces ?? [1, 2, 3].map(color => {
      let shape = SHAPES[this.random(SHAPES.length)];
      const turns = this.random(4);
      for (let i = 0; i < turns; i++) shape = rotate(shape);
      return pieceFrom(shape, color);
    });
    this.#nextPieces = null;
  }

  preview(slot, row, col) {
    const piece = this.pieces[slot];
    if (!piece) return null;
    row = Math.min(Math.max(0, row), SIZE - piece.height);
    col = Math.min(Math.max(0, col), SIZE - piece.width);

    const cells = piece.blocks.map(([r, c]) => [row + r, col + c]);
    const valid = cells.every(([r, c]) => !this.board[r][c]);
    const cleared = [];
    if (valid) {
      const occupied = this.board.map(line => line.map(Boolean));
      cells.forEach(([r, c]) => { occupied[r][c] = true; });
      const rows = occupied.map(line => line.every(Boolean));
      const cols = rows.map((_, c) => occupied.every(line => line[c]));
      rows.forEach((full, r) => {
        cols.forEach((fullColumn, c) => {
          if (full || fullColumn) cleared.push([r, c]);
        });
      });
      const lines = rows.filter(Boolean).length + cols.filter(Boolean).length;
      return { cells, valid, cleared, lines, rows };
    }
    return { cells, valid, cleared, lines: 0 };
  }

  canPlace(piece) {
    for (let row = 0; row <= SIZE - piece.height; row++) {
      for (let col = 0; col <= SIZE - piece.width; col++) {
        if (piece.blocks.every(([r, c]) => !this.board[row + r][col + c])) return true;
      }
    }
    return false;
  }

  get gameOver() {
    return !this.pieces.some(piece => piece && this.canPlace(piece));
  }

  get canUndo() {
    return this.#previousMove !== null;
  }

  undo() {
    const previous = this.#previousMove;
    if (!previous) return false;
    // Reuse the same set if play crosses this deal again after undoing.
    if (previous.dealt) this.#nextPieces = this.pieces;
    this.board = previous.board;
    this.pieces = previous.pieces;
    this.score = previous.score;
    this.#previousMove = null;
    return true;
  }

  place(slot, row, col) {
    const move = this.preview(slot, row, col);
    if (!move?.valid) return null;
    const dealt = this.pieces.every((piece, index) => !piece || index === slot);
    this.#previousMove = {
      board: this.board.map(line => [...line]),
      pieces: [...this.pieces],
      score: this.score,
      dealt,
    };
    move.cells.forEach(([r, c]) => { this.board[r][c] = this.pieces[slot].color; });
    const clearedBlocks = move.cleared.map(([row, col]) => {
      const color = this.board[row][col];
      this.board[row][col] = 0;
      // A block at an intersection belongs to the row for the animation.
      return { row, col, color, vertical: !move.rows[row] };
    });
    const empty = this.board.every(line => line.every(cell => !cell));
    const points = move.cells.length + move.lines * 10 + (empty ? 300 : 0);
    this.score += BigInt(points);
    this.pieces[slot] = null;
    if (dealt) this.deal();
    return { ...move, points, empty, clearedBlocks };
  }
}

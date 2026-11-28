import { ARENA_COLS, ARENA_ROWS, CELL_SIZE } from './constants.js';

/**
 * Generates a random 13x9 maze using Recursive Backtracker, then removes 16-20%
 * of interior walls to create loops and tactical routes.
 * Retains hWalls / vWalls for fast grid-based BFS homing missile pathfinding.
 */
export function generateMaze(cols = ARENA_COLS, rows = ARENA_ROWS, cellSize = CELL_SIZE) {
  const hWalls = Array.from({ length: rows + 1 }, () => Array(cols).fill(true));
  const vWalls = Array.from({ length: rows }, () => Array(cols + 1).fill(true));
  const visited = Array.from({ length: rows }, () => Array(cols).fill(false));

  const startR = Math.floor(Math.random() * rows);
  const startC = Math.floor(Math.random() * cols);
  const stack = [[startR, startC]];
  visited[startR][startC] = true;

  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];

  while (stack.length > 0) {
    const [r, c] = stack[stack.length - 1];
    const neighbors = [];

    for (const [dr, dc] of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && !visited[nr][nc]) {
        neighbors.push([nr, nc, dr, dc]);
      }
    }

    if (neighbors.length === 0) {
      stack.pop();
      continue;
    }

    const [nr, nc, dr, dc] = neighbors[Math.floor(Math.random() * neighbors.length)];
    if (dr === -1) hWalls[r][c] = false;
    else if (dr === 1) hWalls[r + 1][c] = false;
    else if (dc === -1) vWalls[r][c] = false;
    else if (dc === 1) vWalls[r][c + 1] = false;

    visited[nr][nc] = true;
    stack.push([nr, nc]);
  }

  // Randomly remove 16% - 20% of remaining interior walls for loops
  const interiorWalls = [];
  for (let r = 1; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (hWalls[r][c]) interiorWalls.push({ type: 'h', r, c });
    }
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 1; c < cols; c++) {
      if (vWalls[r][c]) interiorWalls.push({ type: 'v', r, c });
    }
  }

  for (let i = interiorWalls.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [interiorWalls[i], interiorWalls[j]] = [interiorWalls[j], interiorWalls[i]];
  }
  const removeRatio = 0.16 + Math.random() * 0.04;
  const removeCount = Math.floor(interiorWalls.length * removeRatio);
  for (let i = 0; i < removeCount; i++) {
    const w = interiorWalls[i];
    if (w.type === 'h') hWalls[w.r][w.c] = false;
    else vWalls[w.r][w.c] = false;
  }

  // Merge collinear wall segments into { x1, y1, x2, y2 }
  const walls = [];
  for (let r = 0; r <= rows; r++) {
    let c = 0;
    while (c < cols) {
      if (!hWalls[r][c]) {
        c++;
        continue;
      }
      const startCol = c;
      while (c < cols && hWalls[r][c]) c++;
      walls.push({
        x1: startCol * cellSize,
        y1: r * cellSize,
        x2: c * cellSize,
        y2: r * cellSize,
      });
    }
  }
  for (let c = 0; c <= cols; c++) {
    let r = 0;
    while (r < rows) {
      if (!vWalls[r][c]) {
        r++;
        continue;
      }
      const startRow = r;
      while (r < rows && vWalls[r][c]) r++;
      walls.push({
        x1: c * cellSize,
        y1: startRow * cellSize,
        x2: c * cellSize,
        y2: r * cellSize,
      });
    }
  }

  return {
    cols,
    rows,
    cellSize,
    width: cols * cellSize,
    height: rows * cellSize,
    hWalls,
    vWalls,
    walls,
  };
}

/**
 * Picks N well-spaced distinct cell centers for tank spawns.
 */
export function pickSpawnPoints(count, cols = ARENA_COLS, rows = ARENA_ROWS, cellSize = CELL_SIZE) {
  const cells = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      cells.push({
        r,
        c,
        x: (c + 0.5) * cellSize,
        y: (r + 0.5) * cellSize,
      });
    }
  }

  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }

  const chosen = [];
  if (cells.length === 0) return chosen;

  chosen.push(cells.pop());
  while (chosen.length < count && cells.length > 0) {
    let bestIdx = 0;
    let bestMinDist = -1;
    for (let i = 0; i < cells.length; i++) {
      let minDist = Infinity;
      for (const ch of chosen) {
        const dx = cells[i].x - ch.x;
        const dy = cells[i].y - ch.y;
        const d = dx * dx + dy * dy;
        if (d < minDist) minDist = d;
      }
      const score = minDist * (0.85 + Math.random() * 0.3);
      if (score > bestMinDist) {
        bestMinDist = score;
        bestIdx = i;
      }
    }
    chosen.push(cells.splice(bestIdx, 1)[0]);
  }

  return chosen.map((cell) => ({
    x: cell.x,
    y: cell.y,
    angle: Math.random() * Math.PI * 2,
  }));
}

/**
 * BFS on the maze grid from (fromX, fromY) to (toX, toY).
 * Returns the world coordinates { x, y } of the next cell center to steer toward
 * (or { x: toX, y: toY } if already in the same cell).
 */
export function findNextWaypointBFS(maze, fromX, fromY, toX, toY) {
  const { cols, rows, cellSize, hWalls, vWalls } = maze;
  const sc = Math.max(0, Math.min(cols - 1, Math.floor(fromX / cellSize)));
  const sr = Math.max(0, Math.min(rows - 1, Math.floor(fromY / cellSize)));
  const tc = Math.max(0, Math.min(cols - 1, Math.floor(toX / cellSize)));
  const tr = Math.max(0, Math.min(rows - 1, Math.floor(toY / cellSize)));

  if (sr === tr && sc === tc) {
    return { x: toX, y: toY };
  }

  const total = rows * cols;
  const visited = new Uint8Array(total);
  const parent = new Int16Array(total).fill(-1);
  const queue = new Int16Array(total);
  let head = 0;
  let tail = 0;

  const startIdx = sr * cols + sc;
  const targetIdx = tr * cols + tc;
  visited[startIdx] = 1;
  queue[tail++] = startIdx;

  let found = false;
  while (head < tail) {
    const cur = queue[head++];
    if (cur === targetIdx) {
      found = true;
      break;
    }
    const r = Math.floor(cur / cols);
    const c = cur % cols;

    // Up
    if (r > 0 && !hWalls[r][c]) {
      const nxt = (r - 1) * cols + c;
      if (!visited[nxt]) {
        visited[nxt] = 1;
        parent[nxt] = cur;
        queue[tail++] = nxt;
      }
    }
    // Down
    if (r < rows - 1 && !hWalls[r + 1][c]) {
      const nxt = (r + 1) * cols + c;
      if (!visited[nxt]) {
        visited[nxt] = 1;
        parent[nxt] = cur;
        queue[tail++] = nxt;
      }
    }
    // Left
    if (c > 0 && !vWalls[r][c]) {
      const nxt = r * cols + (c - 1);
      if (!visited[nxt]) {
        visited[nxt] = 1;
        parent[nxt] = cur;
        queue[tail++] = nxt;
      }
    }
    // Right
    if (c < cols - 1 && !vWalls[r][c + 1]) {
      const nxt = r * cols + (c + 1);
      if (!visited[nxt]) {
        visited[nxt] = 1;
        parent[nxt] = cur;
        queue[tail++] = nxt;
      }
    }
  }

  if (!found) return { x: toX, y: toY };

  // Backtrack from target to find the immediate next step after start
  let step = targetIdx;
  while (parent[step] !== -1 && parent[step] !== startIdx) {
    step = parent[step];
  }

  const nr = Math.floor(step / cols);
  const nc = step % cols;
  return {
    x: (nc + 0.5) * cellSize,
    y: (nr + 0.5) * cellSize,
  };
}

import {
  CELL_SIZE,
  TANK_BACKWARD_SPEED,
  TANK_BARREL_LENGTH,
  TANK_FORWARD_SPEED,
  TANK_TURN_SPEED,
} from './constants.js';
import { findNextWaypointBFS } from './maze.js';
import {
  closestPointOnSegment,
  isPositionClear,
  normalizeAngle,
  segmentIntersection,
  traceLaserPath,
} from './physics.js';

// Per-bot lightweight cache (path cache, stuck detector, dodge commitment hysteresis)
const botMemory = new Map();

export function clearBotAICache() {
  botMemory.clear();
}

function getMemory(botId) {
  let mem = botMemory.get(botId);
  if (!mem) {
    mem = {
      lastX: 0,
      lastY: 0,
      stuckTimer: 0,
      unstuckTimer: 0,
      unstuckTurn: 1,
      lastRound: -1,
      cachedCellKey: '',
      cachedWaypoint: null,
      cacheTime: -1,
      prevShoot: false,
      lastThinkTime: -1,
      cachedAction: null,
      // Dodge commitment / hysteresis
      dodgeLockUntil: -1,
      lockedAction: null,
    };
    botMemory.set(botId, mem);
  }
  return mem;
}

function raycastWall(x, y, angle, maxDist, walls) {
  const ex = x + Math.cos(angle) * maxDist;
  const ey = y + Math.sin(angle) * maxDist;
  let best = null;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    const hit = segmentIntersection(x, y, ex, ey, w.x1, w.y1, w.x2, w.y2);
    if (hit && (!best || hit.t < best.t)) {
      best = { ...hit, dist: hit.t * maxDist, wall: w };
    }
  }
  return best;
}

function raycastDist(x, y, angle, maxDist, walls) {
  const hit = raycastWall(x, y, angle, maxDist, walls);
  return hit ? hit.dist : maxDist;
}

function hasLineOfSight(ax, ay, bx, by, walls) {
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    if (segmentIntersection(ax, ay, bx, by, w.x1, w.y1, w.x2, w.y2)) {
      return false;
    }
  }
  return true;
}

function pointToSegDist(px, py, ax, ay, bx, by) {
  const cp = closestPointOnSegment(px, py, ax, ay, bx, by);
  return Math.hypot(px - cp.x, py - cp.y);
}

/**
 * Checks if firing from `me` along `angle` hits an enemy (either direct or 1 wall bounce)
 * without bouncing straight back into `me`.
 */
function checkRicochetShot(me, angle, enemies, walls) {
  const firstHit = raycastWall(me.x, me.y, angle, 560, walls);
  if (firstHit && firstHit.dist < 32) return false;

  const startX = me.x + Math.cos(angle) * TANK_BARREL_LENGTH;
  const startY = me.y + Math.sin(angle) * TANK_BARREL_LENGTH;
  const end1X = firstHit ? firstHit.x : startX + Math.cos(angle) * 520;
  const end1Y = firstHit ? firstHit.y : startY + Math.sin(angle) * 520;

  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (pointToSegDist(e.x, e.y, startX, startY, end1X, end1Y) < e.radius + 4) {
      return true;
    }
  }

  if (!firstHit) return false;

  const w = firstHit.wall;
  const wx = w.x2 - w.x1;
  const wy = w.y2 - w.y1;
  const wLen = Math.hypot(wx, wy) || 1;
  let nx = -wy / wLen;
  let ny = wx / wLen;
  const vx = Math.cos(angle);
  const vy = Math.sin(angle);
  if (vx * nx + vy * ny > 0) {
    nx = -nx;
    ny = -ny;
  }
  const dot = vx * nx + vy * ny;
  const rvx = vx - 2 * dot * nx;
  const rvy = vy - 2 * dot * ny;
  const rAngle = Math.atan2(rvy, rvx);

  const bx = firstHit.x + nx * 2;
  const by = firstHit.y + ny * 2;
  const secondHit = raycastWall(bx, by, rAngle, 360, walls);
  const end2X = secondHit ? secondHit.x : bx + rvx * 360;
  const end2Y = secondHit ? secondHit.y : by + rvy * 360;

  if (pointToSegDist(me.x, me.y, bx, by, end2X, end2Y) < me.radius + 16) {
    return false;
  }

  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (pointToSegDist(e.x, e.y, bx, by, end2X, end2Y) < e.radius + 3) {
      return true;
    }
  }
  return false;
}

/**
 * Simulates bullet trajectories up to 1-2 wall bounces over the next `horizon` seconds (0.8s).
 * Returns threatening trajectory segments that actually pass through the tank's safety radius
 * (`tankRadius + bulletRadius + 14px`).
 */
function predictThreatSegments(me, bullets, bombs, missiles, walls, difficulty) {
  const horizon = difficulty === 'hard' ? 0.8 : difficulty === 'medium' ? 0.72 : 0.45;
  const maxBounces = difficulty === 'hard' ? 2 : difficulty === 'medium' ? 1 : 0;
  const threateningSegs = [];

  for (let i = 0; i < bullets.length; i++) {
    const b = bullets[i];
    const spdSq = b.vx * b.vx + b.vy * b.vy;
    if (spdSq < 1) continue;
    if (b.ownerId === me.id && b.age !== undefined && b.age < 0.16) continue;

    // Quick coarse distance cull (max bullet speed ~330 px/s -> 0.8s ~ 270px)
    if (Math.hypot(b.x - me.x, b.y - me.y) > 340) continue;

    const bRad = b.radius || 4;
    const safeRadius = me.radius + bRad + 14;
    const spd = Math.sqrt(spdSq);

    let cx = b.x;
    let cy = b.y;
    let vx = b.vx;
    let vy = b.vy;
    let remainingTime = Math.min(horizon, b.timeLeft ?? horizon);
    const bulletSegs = [];
    let hitsSafetyZone = false;

    for (let bounce = 0; bounce <= maxBounces && remainingTime > 0.01; bounce++) {
      const rayDist = spd * remainingTime;
      const angle = Math.atan2(vy, vx);
      const hit = raycastWall(cx, cy, angle, rayDist, walls);

      const ex = hit ? hit.x : cx + vx * remainingTime;
      const ey = hit ? hit.y : cy + vy * remainingTime;

      bulletSegs.push({ x1: cx, y1: cy, x2: ex, y2: ey });
      if (pointToSegDist(me.x, me.y, cx, cy, ex, ey) <= safeRadius) {
        hitsSafetyZone = true;
      }

      if (!hit) break;

      const travelTime = hit.dist / spd;
      remainingTime -= travelTime;
      if (remainingTime <= 0.01) break;

      // Reflect velocity off hit wall
      const w = hit.wall;
      const wx = w.x2 - w.x1;
      const wy = w.y2 - w.y1;
      const wLen = Math.hypot(wx, wy) || 1;
      let nx = -wy / wLen;
      let ny = wx / wLen;
      if (vx * nx + vy * ny > 0) {
        nx = -nx;
        ny = -ny;
      }
      const dot = vx * nx + vy * ny;
      vx -= 2 * dot * nx;
      vy -= 2 * dot * ny;
      cx = hit.x + nx * 1.5;
      cy = hit.y + ny * 1.5;
    }

    if (hitsSafetyZone) {
      for (let s = 0; s < bulletSegs.length; s++) {
        threateningSegs.push(bulletSegs[s]);
      }
    }
  }

  // Also treat nearby homing missiles & bombs as point threats
  if (missiles && difficulty !== 'easy') {
    for (let i = 0; i < missiles.length; i++) {
      const m = missiles[i];
      if (m.ownerId === me.id && m.age < 1.0) continue;
      if (Math.hypot(m.x - me.x, m.y - me.y) < 130) {
        const ex = m.x + Math.cos(m.angle) * 110;
        const ey = m.y + Math.sin(m.angle) * 110;
        threateningSegs.push({ x1: m.x, y1: m.y, x2: ex, y2: ey });
      }
    }
  }

  if (bombs && difficulty !== 'easy') {
    for (let i = 0; i < bombs.length; i++) {
      const bm = bombs[i];
      if (Math.hypot(bm.x - me.x, bm.y - me.y) < 135) {
        threateningSegs.push({
          x1: bm.x,
          y1: bm.y,
          x2: bm.x + bm.vx * 0.4,
          y2: bm.y + bm.vy * 0.4,
        });
      }
    }
  }

  return threateningSegs;
}

/**
 * Simulates a tank movement action over 0.25s in 3 substeps.
 * Returns { valid, x, y, angle } — invalid if it collides with a maze wall.
 */
function simulateCandidateMove(me, action, walls, mazeWidth, mazeHeight) {
  const totalT = 0.25;
  const steps = 3;
  const dt = totalT / steps;

  let x = me.x;
  let y = me.y;
  let angle = me.angle;

  const speedMult = me.speedTimer > 0 ? 1.5 : 1;

  for (let s = 0; s < steps; s++) {
    if (action.turnLeft) angle -= TANK_TURN_SPEED * speedMult * dt;
    if (action.turnRight) angle += TANK_TURN_SPEED * speedMult * dt;

    let spd = 0;
    if (action.forward) spd = TANK_FORWARD_SPEED * speedMult;
    else if (action.backward) spd = -TANK_BACKWARD_SPEED * speedMult;

    const nx = x + Math.cos(angle) * spd * dt;
    const ny = y + Math.sin(angle) * spd * dt;

    if (!isPositionClear(nx, ny, me.radius, walls, mazeWidth, mazeHeight)) {
      return { valid: false, x, y, angle };
    }
    x = nx;
    y = ny;
  }

  return { valid: true, x, y, angle };
}

const DODGE_CANDIDATES = [
  { forward: true, backward: false, turnLeft: false, turnRight: false },  // 1. Straight forward
  { forward: false, backward: true, turnLeft: false, turnRight: false },  // 2. Straight backward
  { forward: true, backward: false, turnLeft: true, turnRight: false },   // 3. Turn left + forward
  { forward: true, backward: false, turnLeft: false, turnRight: true },   // 4. Turn right + forward
  { forward: false, backward: true, turnLeft: true, turnRight: false },   // 5a. Turn left + backward
  { forward: false, backward: true, turnLeft: false, turnRight: true },   // 5b. Turn right + backward
];

/**
 * Scores the 5+ movement options against threatening bullet trajectories,
 * rejecting any wall collisions and returning the safest action.
 */
function chooseBestDodgeAction(me, threatSegs, walls, mazeWidth, mazeHeight) {
  let bestAction = null;
  let bestScore = -Infinity;

  for (let i = 0; i < DODGE_CANDIDATES.length; i++) {
    const cand = DODGE_CANDIDATES[i];
    const sim = simulateCandidateMove(me, cand, walls, mazeWidth, mazeHeight);
    if (!sim.valid) continue;

    let minDistToThreats = Infinity;
    for (let t = 0; t < threatSegs.length; t++) {
      const seg = threatSegs[t];
      const d = pointToSegDist(sim.x, sim.y, seg.x1, seg.y1, seg.x2, seg.y2);
      if (d < minDistToThreats) minDistToThreats = d;
    }

    // Slight preference for forward movement on ties
    const tieBreaker = cand.forward ? 1.5 : 0;
    const score = minDistToThreats + tieBreaker;
    if (score > bestScore) {
      bestScore = score;
      bestAction = cand;
    }
  }

  if (bestAction) return bestAction;

  // Fallback if boxed in: turn toward widest open space
  const leftD = raycastDist(me.x, me.y, me.angle - 0.8, 70, walls);
  const rightD = raycastDist(me.x, me.y, me.angle + 0.8, 70, walls);
  return {
    forward: false,
    backward: true,
    turnLeft: leftD >= rightD,
    turnRight: rightD > leftD,
  };
}

const ITEM_PRIORITY = {
  railgun: 3.2,
  shield: 2.8,
  laser: 2.4,
  bomb: 2.2,
  missile: 2.0,
  shotgun: 1.8,
  speed: 1.6,
  blink: 1.3,
};

function finalizeAction(mem, out) {
  const just = out.shoot && !mem.prevShoot;
  mem.prevShoot = out.shoot;
  out.shootJustPressed = just;
  mem.cachedAction = out;
  return out;
}

/**
 * Checks if our barrel is already naturally lined up with an enemy (so we can fire opportunistically while dodging).
 */
function canOpportunisticFire(me, enemies, walls, frontWallDist) {
  if (me.cooldown > 0 || enemies.length === 0) return false;
  if (me.weapon === 'railgun') {
    for (let i = 0; i < enemies.length; i++) {
      const aim = Math.atan2(enemies[i].y - me.y, enemies[i].x - me.x);
      if (Math.abs(normalizeAngle(aim - me.angle)) < 0.12) return true;
    }
    return false;
  }
  if (frontWallDist <= 34 || me.weapon === 'blink') return false;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    const aim = Math.atan2(e.y - me.y, e.x - me.x);
    if (
      Math.abs(normalizeAngle(aim - me.angle)) < 0.13 &&
      hasLineOfSight(me.x, me.y, e.x, e.y, walls)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Pure Bot AI brain: returns standard 5-boolean controls + shootJustPressed.
 * Compatible directly with TankGameEngine.step().
 */
export function getBotInput(gameState, botId, difficulty = 'medium') {
  const idle = {
    forward: false,
    backward: false,
    turnLeft: false,
    turnRight: false,
    shoot: false,
    shootJustPressed: false,
  };

  if (!gameState || !gameState.maze) return idle;
  const me = gameState.tanks.find((t) => t.id === botId);
  if (!me || !me.alive) return idle;

  const mem = getMemory(botId);
  const now = gameState.time || 0;
  const round = gameState.roundNumber || 0;

  if (mem.lastRound !== round) {
    mem.lastRound = round;
    mem.lastX = me.x;
    mem.lastY = me.y;
    mem.stuckTimer = 0;
    mem.unstuckTimer = 0;
    mem.cachedCellKey = '';
    mem.cachedWaypoint = null;
    mem.prevShoot = false;
    mem.lastThinkTime = -1;
    mem.cachedAction = null;
    mem.dodgeLockUntil = -1;
    mem.lockedAction = null;
  }

  // Easy bots have a slightly slower reaction cadence (~160ms)
  if (difficulty === 'easy' && mem.cachedAction && now - mem.lastThinkTime < 0.16) {
    const act = { ...mem.cachedAction };
    const just = act.shoot && !mem.prevShoot;
    mem.prevShoot = act.shoot;
    act.shootJustPressed = just;
    return act;
  }

  const { walls, width: mazeW, height: mazeH } = gameState.maze;
  const enemies = gameState.tanks.filter((t) => t.id !== botId && t.alive);
  const bullets = gameState.bullets || [];
  const bombs = gameState.bombs || [];
  const missiles = gameState.missiles || [];
  const items = gameState.items || [];

  const out = {
    forward: false,
    backward: false,
    turnLeft: false,
    turnRight: false,
    shoot: false,
    shootJustPressed: false,
  };

  const dtEstimate =
    mem.lastThinkTime >= 0
      ? Math.min(0.1, Math.max(0.016, now - mem.lastThinkTime))
      : 0.016;
  mem.lastThinkTime = now;

  // Stuck detection (if tank barely moved for > 0.6s)
  const moved = Math.hypot(me.x - mem.lastX, me.y - mem.lastY);
  if (moved < 0.75) {
    mem.stuckTimer += dtEstimate;
  } else {
    mem.stuckTimer = 0;
    mem.lastX = me.x;
    mem.lastY = me.y;
  }
  if (mem.stuckTimer > 0.6) {
    mem.unstuckTimer = 0.45;
    mem.unstuckTurn = Math.random() < 0.5 ? -1 : 1;
    mem.stuckTimer = 0;
    mem.dodgeLockUntil = -1;
    mem.lockedAction = null;
  }

  const frontWallDist = raycastDist(me.x, me.y, me.angle, 85, walls);

  // Early bomb detonation if our flying bomb is close to an enemy
  const myBomb = bombs.find((b) => b.ownerId === me.id);
  let triggerEarlyBomb = false;
  if (myBomb) {
    for (let i = 0; i < enemies.length; i++) {
      if (Math.hypot(enemies[i].x - myBomb.x, enemies[i].y - myBomb.y) < 185) {
        triggerEarlyBomb = true;
        break;
      }
    }
  }

  // 1. Smooth Trajectory Dodge with Commitment / Hysteresis (240ms lock)
  const threatSegs = predictThreatSegments(me, bullets, bombs, missiles, walls, difficulty);

  if (threatSegs.length === 0) {
    // Escaped danger zone -> release dodge lock early
    mem.dodgeLockUntil = -1;
    mem.lockedAction = null;
  } else if (mem.unstuckTimer <= 0) {
    let useLocked = false;
    if (mem.lockedAction && now < mem.dodgeLockUntil) {
      // Keep locked action unless it is about to crash into a wall
      const checkSim = simulateCandidateMove(me, mem.lockedAction, walls, mazeW, mazeH);
      if (checkSim.valid) {
        useLocked = true;
      }
    }

    if (!useLocked) {
      mem.lockedAction = chooseBestDodgeAction(me, threatSegs, walls, mazeW, mazeH);
      mem.dodgeLockUntil = now + 0.24; // Lock escape direction for 240ms to eliminate jitter
    }

    out.forward = mem.lockedAction.forward;
    out.backward = mem.lockedAction.backward;
    out.turnLeft = mem.lockedAction.turnLeft;
    out.turnRight = mem.lockedAction.turnRight;
    out.shoot =
      triggerEarlyBomb || canOpportunisticFire(me, enemies, walls, frontWallDist);

    return finalizeAction(mem, out);
  }

  if (triggerEarlyBomb) {
    out.shoot = true;
  }

  // Find nearest enemy & visible enemy
  let nearestEnemy = null;
  let nearestEnemyDist = Infinity;
  let visibleEnemy = null;
  let visibleEnemyDist = Infinity;

  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    const d = Math.hypot(e.x - me.x, e.y - me.y);
    if (d < nearestEnemyDist) {
      nearestEnemyDist = d;
      nearestEnemy = e;
    }
    if (d < visibleEnemyDist && hasLineOfSight(me.x, me.y, e.x, e.y, walls)) {
      visibleEnemyDist = d;
      visibleEnemy = e;
    }
  }

  // 2. Special Weapon usage
  if (me.weapon === 'railgun' && nearestEnemy) {
    const aim = Math.atan2(nearestEnemy.y - me.y, nearestEnemy.x - me.x);
    const diff = normalizeAngle(aim - me.angle);
    if (diff > 0.06) out.turnRight = true;
    else if (diff < -0.06) out.turnLeft = true;
    if (Math.abs(diff) < 0.1) out.shoot = true;
    return finalizeAction(mem, out);
  }

  if (me.weapon === 'bomb' && nearestEnemy) {
    if (visibleEnemy && visibleEnemyDist < 320) {
      const aim = Math.atan2(visibleEnemy.y - me.y, visibleEnemy.x - me.x);
      const diff = normalizeAngle(aim - me.angle);
      if (diff > 0.08) out.turnRight = true;
      else if (diff < -0.08) out.turnLeft = true;
      if (Math.abs(diff) < 0.16 && frontWallDist > 35) out.shoot = true;
      return finalizeAction(mem, out);
    } else if (nearestEnemyDist < 220) {
      const hit = raycastWall(me.x, me.y, me.angle, 240, walls);
      if (
        hit &&
        hit.dist > 40 &&
        Math.hypot(hit.x - nearestEnemy.x, hit.y - nearestEnemy.y) < 190
      ) {
        out.shoot = true;
        return finalizeAction(mem, out);
      }
    }
  }

  if (me.weapon === 'laser' && enemies.length > 0 && frontWallDist > 26) {
    const pts = traceLaserPath(
      me.x + Math.cos(me.angle) * TANK_BARREL_LENGTH,
      me.y + Math.sin(me.angle) * TANK_BARREL_LENGTH,
      me.angle,
      walls,
      3
    );
    let hitsEnemy = false;
    let hitsSelf = false;
    for (let s = 0; s < pts.length - 1; s++) {
      for (let i = 0; i < enemies.length; i++) {
        if (
          pointToSegDist(
            enemies[i].x,
            enemies[i].y,
            pts[s].x,
            pts[s].y,
            pts[s + 1].x,
            pts[s + 1].y
          ) <
          enemies[i].radius + 3
        ) {
          hitsEnemy = true;
        }
      }
      if (
        s > 0 &&
        pointToSegDist(me.x, me.y, pts[s].x, pts[s].y, pts[s + 1].x, pts[s + 1].y) <
          me.radius + 5
      ) {
        hitsSelf = true;
      }
    }
    if (hitsEnemy && !hitsSelf) {
      out.shoot = true;
      return finalizeAction(mem, out);
    }
  }

  if (me.weapon === 'missile' && nearestEnemy && frontWallDist > 34) {
    out.shoot = true;
  }

  // 3. Direct Line-of-Sight Combat
  const aimTolerance =
    difficulty === 'hard' ? 0.12 : difficulty === 'medium' ? 0.16 : 0.22;
  if (visibleEnemy) {
    const aim = Math.atan2(visibleEnemy.y - me.y, visibleEnemy.x - me.x);
    const diff = normalizeAngle(aim - me.angle);
    if (diff > 0.06) out.turnRight = true;
    else if (diff < -0.06) out.turnLeft = true;

    if (Math.abs(diff) < aimTolerance && me.cooldown <= 0 && frontWallDist > 34) {
      if (me.weapon !== 'blink') out.shoot = true;
    }

    if (visibleEnemyDist > 180 && frontWallDist > 40) out.forward = true;
    else if (visibleEnemyDist < 95) out.backward = true;

    return finalizeAction(mem, out);
  }

  // 4. Hard difficulty: 1-bounce ricochet shot check when no direct LOS
  if (
    difficulty === 'hard' &&
    !me.weapon &&
    me.cooldown <= 0 &&
    enemies.length > 0 &&
    frontWallDist > 36
  ) {
    if (checkRicochetShot(me, me.angle, enemies, walls)) {
      out.shoot = true;
      return finalizeAction(mem, out);
    }
  }

  // 5. Unstuck maneuver
  if (mem.unstuckTimer > 0) {
    mem.unstuckTimer -= dtEstimate;
    out.backward = true;
    if (mem.unstuckTurn > 0) out.turnRight = true;
    else out.turnLeft = true;
    return finalizeAction(mem, out);
  }

  // 6. Choose navigation target: high-value item (medium/hard) or nearest enemy
  let navTarget = nearestEnemy;
  if (difficulty !== 'easy' && items.length > 0 && !me.weapon) {
    let bestItemScore = Infinity;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const d = Math.hypot(it.x - me.x, it.y - me.y);
      const prio = difficulty === 'hard' ? ITEM_PRIORITY[it.type] || 1.5 : 1.6;
      const score = d / prio;
      if (score < bestItemScore && d < nearestEnemyDist * 0.95) {
        bestItemScore = score;
        navTarget = it;
      }
    }
  }

  // 7. Cached BFS Maze Navigation
  if (navTarget) {
    const cs = gameState.maze.cellSize || CELL_SIZE;
    const myCell = `${Math.floor(me.x / cs)},${Math.floor(me.y / cs)}`;
    const tgtCell = `${Math.floor(navTarget.x / cs)},${Math.floor(navTarget.y / cs)}`;
    const cellKey = `${myCell}->${tgtCell}`;

    if (!mem.cachedWaypoint || mem.cachedCellKey !== cellKey || now - mem.cacheTime > 0.22) {
      mem.cachedWaypoint = findNextWaypointBFS(
        gameState.maze,
        me.x,
        me.y,
        navTarget.x,
        navTarget.y
      );
      mem.cachedCellKey = cellKey;
      mem.cacheTime = now;
    }

    const wp = mem.cachedWaypoint;
    const desired = Math.atan2(wp.y - me.y, wp.x - me.x);
    const diff = normalizeAngle(desired - me.angle);

    const leftDist = raycastDist(me.x, me.y, me.angle - 0.55, 68, walls);
    const rightDist = raycastDist(me.x, me.y, me.angle + 0.55, 68, walls);

    if (frontWallDist < 34) {
      if (frontWallDist < 22) out.backward = true;
      if (diff > 0) out.turnRight = true;
      else out.turnLeft = true;
    } else {
      out.forward = Math.abs(diff) < 1.25;
      if (diff > 0.14) out.turnRight = true;
      else if (diff < -0.14) out.turnLeft = true;
      else if (leftDist < 28) out.turnRight = true;
      else if (rightDist < 28) out.turnLeft = true;
    }
  } else {
    if (frontWallDist < 40) out.turnRight = true;
    else out.forward = true;
  }

  return finalizeAction(mem, out);
}

// ============================================================================
// Custom AI Code Compiler & Safe Sandbox Runner
// ============================================================================

export const CUSTOM_BOT_STARTER = `// Viết thuật toán AI của bạn trong hàm getAction(state)
function getAction(state) {
  const { me, enemies } = state;
  const out = { forward: false, backward: false, turnLeft: false, turnRight: false, shoot: false };
  if (!me.alive || enemies.length === 0) return out;

  // Tìm xe địch gần nhất
  let target = enemies[0];
  let bestDist = Infinity;
  for (const e of enemies) {
    const d = Math.hypot(e.x - me.x, e.y - me.y);
    if (d < bestDist) { bestDist = d; target = e; }
  }

  // Xoay nòng về phía địch và bắn
  let diff = Math.atan2(target.y - me.y, target.x - me.x) - me.angle;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;

  if (diff > 0.1) out.turnRight = true;
  else if (diff < -0.1) out.turnLeft = true;
  if (bestDist > 120) out.forward = true;
  if (Math.abs(diff) < 0.18 && me.cooldown <= 0) out.shoot = true;

  return out;
}`;

export const CUSTOM_AI_PROMPT_TEMPLATE = `Bạn là chuyên gia lập trình AI game. Hãy viết một đoạn mã JavaScript thuần cho bot xe tăng tham gia game **Tank Arena** (lối chơi giống Tank Trouble: bắn xe tăng trong mê cung, đạn nảy tường 15 lần, trúng 1 viên là chết, có các item đặc biệt như Railgun, Bom, Laser, Khiên, Tên lửa...).

### Yêu cầu kỹ thuật bắt buộc
1. Định nghĩa hàm \`function getAction(state)\` ở cấp top-level.
2. Không dùng \`import\`, \`require\`, DOM, \`window\` hay thư viện ngoài — chỉ dùng JavaScript thuần (ES6+).
3. Hàm được gọi 60 lần/giây, cần chạy nhanh (< 1ms/frame).

### Cấu trúc đầu vào \`state\`
\`\`\`js
{
  me: {
    id, x, y, angle, radius, cooldown, alive,
    weapon,   // null | 'laser' | 'bomb' | 'blink' | 'shotgun' | 'missile' | 'railgun'
    shield    // boolean
  },
  enemies: [
    { id, x, y, angle, radius, alive, weapon, shield }
  ],
  bullets: [
    { x, y, vx, vy, radius, ownerId, timeLeft } // đạn thường ~305 px/s, nảy tối đa 15 lần
  ],
  items: [
    { id, type, x, y } // type: 'laser'|'bomb'|'shield'|'blink'|'shotgun'|'missile'|'speed'|'railgun'
  ],
  maze: {
    width, height, cellSize,
    walls: [{ x1, y1, x2, y2 }]
  }
}
\`\`\`

### Đầu ra bắt buộc
Trả về object gồm 5 cờ boolean:
\`\`\`js
return {
  forward: boolean,
  backward: boolean,
  turnLeft: boolean,
  turnRight: boolean,
  shoot: boolean
};
\`\`\`

Chỉ trả về code JavaScript sạch có hàm \`getAction(state)\` để tôi dán trực tiếp vào game.`;

/**
 * Compiles user-pasted JS code once before the match starts.
 * Returns { fn, error }.
 */
export function compileCustomBot(code) {
  if (!code || typeof code !== 'string' || !code.trim()) {
    return { fn: null, error: 'Chưa nhập code thuật toán.' };
  }

  try {
    const cleaned = code
      .replace(/\bexport\s+default\s+/g, 'const __defaultExport = ')
      .replace(/\bexport\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/g, '');

    const wrapper = `
      "use strict";
      const module = { exports: {} };
      const exports = module.exports;
      ${cleaned}
      if (typeof getAction === 'function') return getAction;
      if (typeof __defaultExport === 'function') return __defaultExport;
      if (typeof module.exports === 'function') return module.exports;
      if (module.exports && typeof module.exports.getAction === 'function') return module.exports.getAction;
      return null;
    `;

    const factory = new Function(wrapper);
    const fn = factory();

    if (typeof fn !== 'function') {
      return { fn: null, error: 'Không tìm thấy hàm getAction(state).' };
    }

    return { fn, error: null };
  } catch (err) {
    return { fn: null, error: `Lỗi cú pháp: ${err.message}` };
  }
}

/**
 * Builds the clean `state` object passed to custom user `getAction(state)` functions.
 */
export function buildCustomBotState(engine, botId) {
  const tank = engine.tanks.find((t) => t.id === botId);
  if (!tank) return null;

  return {
    me: {
      id: tank.id,
      x: tank.x,
      y: tank.y,
      angle: tank.angle,
      radius: tank.radius,
      cooldown: tank.cooldown,
      alive: tank.alive,
      weapon: tank.weapon,
      shield: tank.shield,
    },
    enemies: engine.tanks
      .filter((t) => t.id !== botId && t.alive)
      .map((t) => ({
        id: t.id,
        x: t.x,
        y: t.y,
        angle: t.angle,
        radius: t.radius,
        alive: t.alive,
        weapon: t.weapon,
        shield: t.shield,
      })),
    bullets: engine.bullets.map((b) => ({
      x: b.x,
      y: b.y,
      vx: b.vx,
      vy: b.vy,
      radius: b.radius,
      ownerId: b.ownerId,
      timeLeft: b.timeLeft,
    })),
    items: engine.items.map((it) => ({
      id: it.id,
      type: it.type,
      x: it.x,
      y: it.y,
    })),
    maze: {
      width: engine.maze.width,
      height: engine.maze.height,
      cellSize: engine.maze.cellSize,
      walls: engine.maze.walls,
    },
  };
}

/**
 * Executes a compiled custom bot safely inside try/catch.
 * Tracks `shootJustPressed` per botId so special weapons trigger reliably.
 */
export function runCustomBotSafe(compiledFn, engine, botId) {
  const idle = {
    forward: false,
    backward: false,
    turnLeft: false,
    turnRight: false,
    shoot: false,
    shootJustPressed: false,
  };

  if (typeof compiledFn !== 'function' || !engine?.maze) {
    return { action: idle, error: null };
  }

  const mem = getMemory(botId);
  const round = engine.roundNumber || 0;
  if (mem.lastRound !== round) {
    mem.lastRound = round;
    mem.prevShoot = false;
  }

  try {
    const state = buildCustomBotState(engine, botId);
    if (!state || !state.me.alive) return { action: idle, error: null };

    const res = compiledFn(state);
    if (!res || typeof res !== 'object') {
      return { action: idle, error: 'getAction(state) phải trả về object.' };
    }

    const shoot = Boolean(res.shoot);
    const shootJustPressed = shoot && !mem.prevShoot;
    mem.prevShoot = shoot;

    return {
      action: {
        forward: Boolean(res.forward),
        backward: Boolean(res.backward),
        turnLeft: Boolean(res.turnLeft),
        turnRight: Boolean(res.turnRight),
        shoot,
        shootJustPressed,
      },
      error: null,
    };
  } catch (err) {
    return {
      action: idle,
      error: err?.message || 'Lỗi runtime trong getAction(state)',
    };
  }
}

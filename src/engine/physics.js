import {
  LASER_MAX_BOUNCES,
  LASER_MAX_LENGTH,
  SELF_IMMUNITY_TIME,
  WALL_HALF_THICKNESS,
} from './constants.js';

export function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function closestPointOnSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return { x: x1, y: y1 };
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return { x: x1 + t * dx, y: y1 + t * dy };
}

export function resolveTankWalls(tank, walls, arenaWidth, arenaHeight) {
  const minDist = tank.radius + WALL_HALF_THICKNESS;
  const minDistSq = minDist * minDist;

  for (let pass = 0; pass < 5; pass++) {
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      const cp = closestPointOnSegment(tank.x, tank.y, w.x1, w.y1, w.x2, w.y2);
      const dx = tank.x - cp.x;
      const dy = tank.y - cp.y;
      const distSq = dx * dx + dy * dy;

      if (distSq < minDistSq) {
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const overlap = minDist - dist;
          tank.x += (dx / dist) * overlap;
          tank.y += (dy / dist) * overlap;
        } else {
          const wx = w.x2 - w.x1;
          const wy = w.y2 - w.y1;
          const wLen = Math.hypot(wx, wy) || 1;
          tank.x += (-wy / wLen) * minDist;
          tank.y += (wx / wLen) * minDist;
        }
      }
    }
  }

  tank.x = Math.max(minDist, Math.min(arenaWidth - minDist, tank.x));
  tank.y = Math.max(minDist, Math.min(arenaHeight - minDist, tank.y));
}

export function resolveTankTankCollisions(tanks) {
  for (let i = 0; i < tanks.length; i++) {
    const a = tanks[i];
    if (!a.alive) continue;
    for (let j = i + 1; j < tanks.length; j++) {
      const b = tanks[j];
      if (!b.alive) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const minDist = a.radius + b.radius + 1;
      const distSq = dx * dx + dy * dy;
      if (distSq < minDist * minDist && distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const push = (minDist - dist) * 0.5;
        const nx = dx / dist;
        const ny = dy / dist;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
      }
    }
  }
}

export function segmentIntersection(ax, ay, bx, by, cx, cy, dx, dy) {
  const rX = bx - ax;
  const rY = by - ay;
  const sX = dx - cx;
  const sY = dy - cy;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-9) return null;

  const t = ((cx - ax) * sY - (cy - ay) * sX) / denom;
  const u = ((cx - ax) * rY - (cy - ay) * rX) / denom;

  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    return { x: ax + t * rX, y: ay + t * rY, t };
  }
  return null;
}

export function computeProjectileSpawn(tank, barrelLength, projectileRadius, walls, angleOverride) {
  const angle = angleOverride !== undefined ? angleOverride : tank.angle;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const tipX = tank.x + cos * barrelLength;
  const tipY = tank.y + sin * barrelLength;

  let earliest = null;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    const hit = segmentIntersection(tank.x, tank.y, tipX, tipY, w.x1, w.y1, w.x2, w.y2);
    if (hit && (!earliest || hit.t < earliest.t)) {
      earliest = { hit, wall: w };
    }
  }

  if (!earliest) {
    return { x: tipX, y: tipY, bouncedImmediately: false, nx: 0, ny: 0 };
  }

  const safeDist = Math.max(0, earliest.hit.t * barrelLength - (WALL_HALF_THICKNESS + projectileRadius + 1));
  const w = earliest.wall;
  const wx = w.x2 - w.x1;
  const wy = w.y2 - w.y1;
  const wLen = Math.hypot(wx, wy) || 1;
  let nx = -wy / wLen;
  let ny = wx / wLen;
  if ((tank.x - earliest.hit.x) * nx + (tank.y - earliest.hit.y) * ny < 0) {
    nx = -nx;
    ny = -ny;
  }

  return {
    x: tank.x + cos * safeDist,
    y: tank.y + sin * safeDist,
    bouncedImmediately: true,
    nx,
    ny,
  };
}

/**
 * Steps a bouncing projectile (normal bullet, shotgun pellet, gatling round, or frag bomb).
 */
export function stepBouncingProjectile(
  proj,
  dt,
  walls,
  tanks,
  arenaWidth,
  arenaHeight,
  onWallBounce,
  onTankHit
) {
  proj.age += dt;
  proj.timeLeft -= dt;
  if (proj.timeLeft <= 0) return 'expired';

  const substeps = 4;
  const subDt = dt / substeps;
  const hitRadius = proj.radius + WALL_HALF_THICKNESS;
  const hitRadiusSq = hitRadius * hitRadius;

  for (let s = 0; s < substeps; s++) {
    proj.x += proj.vx * subDt;
    proj.y += proj.vy * subDt;

    let closestWall = null;
    let closestCp = null;
    let minDistSq = hitRadiusSq;

    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      const cp = closestPointOnSegment(proj.x, proj.y, w.x1, w.y1, w.x2, w.y2);
      const dx = proj.x - cp.x;
      const dy = proj.y - cp.y;
      const dSq = dx * dx + dy * dy;
      if (dSq < minDistSq) {
        minDistSq = dSq;
        closestWall = w;
        closestCp = cp;
      }
    }

    if (closestWall) {
      let dx = proj.x - closestCp.x;
      let dy = proj.y - closestCp.y;
      let dist = Math.sqrt(minDistSq);
      let nx, ny;

      if (dist > 1e-6) {
        nx = dx / dist;
        ny = dy / dist;
      } else {
        const wx = closestWall.x2 - closestWall.x1;
        const wy = closestWall.y2 - closestWall.y1;
        const wLen = Math.hypot(wx, wy) || 1;
        nx = -wy / wLen;
        ny = wx / wLen;
        if (proj.vx * nx + proj.vy * ny > 0) {
          nx = -nx;
          ny = -ny;
        }
      }

      proj.x = closestCp.x + nx * (hitRadius + 0.25);
      proj.y = closestCp.y + ny * (hitRadius + 0.25);

      const dot = proj.vx * nx + proj.vy * ny;
      if (dot < 0) {
        if (proj.explodeOnWall) {
          proj.x = closestCp.x + nx * 2;
          proj.y = closestCp.y + ny * 2;
          return 'wallHit';
        }
        proj.vx -= 2 * dot * nx;
        proj.vy -= 2 * dot * ny;
        proj.bounces += 1;
        if (onWallBounce) onWallBounce(closestCp.x, closestCp.y, nx, ny, proj);
        if (proj.maxBounces && proj.bounces > proj.maxBounces) {
          return 'expired';
        }
      }
    }

    if (
      proj.x < -30 ||
      proj.x > arenaWidth + 30 ||
      proj.y < -30 ||
      proj.y > arenaHeight + 30
    ) {
      return 'expired';
    }

    // Tank collision check (bombs don't insta-kill on touch unless desired — actually in Tank Trouble bombs detonate on timer/trigger, or we can detonate on direct enemy hit too!)
    if (onTankHit) {
      for (let i = 0; i < tanks.length; i++) {
        const t = tanks[i];
        if (!t.alive) continue;
        if (proj.ownerId === t.id && proj.age < SELF_IMMUNITY_TIME) continue;
        const dx = proj.x - t.x;
        const dy = proj.y - t.y;
        const r = t.radius + proj.radius;
        if (dx * dx + dy * dy <= r * r) {
          const consumed = onTankHit(t, proj);
          if (consumed) return 'hit';
        }
      }
    }
  }

  return 'alive';
}

/**
 * Traces a laser path with up to `maxBounces` reflections off maze walls.
 * Returns an array of points [{ x, y }, ...].
 */
export function traceLaserPath(startX, startY, angle, walls, maxBounces = LASER_MAX_BOUNCES, maxLength = LASER_MAX_LENGTH) {
  const points = [{ x: startX, y: startY }];
  let curX = startX;
  let curY = startY;
  let dx = Math.cos(angle);
  let dy = Math.sin(angle);
  let remaining = maxLength;

  for (let bounce = 0; bounce <= maxBounces && remaining > 1; bounce++) {
    const endX = curX + dx * remaining;
    const endY = curY + dy * remaining;
    let closest = null;

    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      const hit = segmentIntersection(curX, curY, endX, endY, w.x1, w.y1, w.x2, w.y2);
      if (hit && hit.t > 1e-4 && (!closest || hit.t < closest.t)) {
        closest = { ...hit, wall: w };
      }
    }

    if (!closest) {
      points.push({ x: endX, y: endY });
      break;
    }

    const segDist = closest.t * remaining;
    remaining -= segDist;
    points.push({ x: closest.x, y: closest.y });

    // Reflect direction off the hit wall
    const w = closest.wall;
    const wx = w.x2 - w.x1;
    const wy = w.y2 - w.y1;
    const wLen = Math.hypot(wx, wy) || 1;
    let nx = -wy / wLen;
    let ny = wx / wLen;
    if (dx * nx + dy * ny > 0) {
      nx = -nx;
      ny = -ny;
    }
    const dot = dx * nx + dy * ny;
    dx -= 2 * dot * nx;
    dy -= 2 * dot * ny;
    curX = closest.x + nx * 0.6;
    curY = closest.y + ny * 0.6;
  }

  return points;
}

/**
 * Checks if a line segment (x1,y1)-(x2,y2) intersects a circle (cx,cy,r).
 */
export function segmentHitsCircle(x1, y1, x2, y2, cx, cy, r) {
  const cp = closestPointOnSegment(cx, cy, x1, y1, x2, y2);
  const dx = cx - cp.x;
  const dy = cy - cp.y;
  return dx * dx + dy * dy <= r * r;
}

/**
 * Checks whether a candidate circle (x, y, radius) overlaps any maze wall or lies outside arena.
 */
export function isPositionClear(x, y, radius, walls, arenaWidth, arenaHeight) {
  const minDist = radius + WALL_HALF_THICKNESS + 1;
  if (x < minDist || x > arenaWidth - minDist || y < minDist || y > arenaHeight - minDist) {
    return false;
  }
  const minDistSq = minDist * minDist;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    const cp = closestPointOnSegment(x, y, w.x1, w.y1, w.x2, w.y2);
    const dx = x - cp.x;
    const dy = y - cp.y;
    if (dx * dx + dy * dy < minDistSq) return false;
  }
  return true;
}

/**
 * Finds the nearest valid open position to (targetX, targetY) for Blink teleport.
 */
export function findNearestClearPosition(targetX, targetY, radius, walls, arenaWidth, arenaHeight) {
  const margin = radius + WALL_HALF_THICKNESS + 2;
  const clampedX = Math.max(margin, Math.min(arenaWidth - margin, targetX));
  const clampedY = Math.max(margin, Math.min(arenaHeight - margin, targetY));

  if (isPositionClear(clampedX, clampedY, radius, walls, arenaWidth, arenaHeight)) {
    return { x: clampedX, y: clampedY };
  }

  // First try resolving out of walls directly
  const probe = { x: clampedX, y: clampedY, radius };
  resolveTankWalls(probe, walls, arenaWidth, arenaHeight);
  if (isPositionClear(probe.x, probe.y, radius - 0.5, walls, arenaWidth, arenaHeight)) {
    return { x: probe.x, y: probe.y };
  }

  // Spiral search for nearest clear spot
  for (let r = 8; r <= 120; r += 8) {
    const steps = 16;
    for (let k = 0; k < steps; k++) {
      const ang = (k / steps) * Math.PI * 2;
      const cx = clampedX + Math.cos(ang) * r;
      const cy = clampedY + Math.sin(ang) * r;
      if (isPositionClear(cx, cy, radius, walls, arenaWidth, arenaHeight)) {
        return { x: cx, y: cy };
      }
    }
  }

  return { x: probe.x, y: probe.y };
}

/**
 * Computes the endpoint where a straight ray from (x, y) along `angle` exits the arena bounds [0..width] x [0..height].
 * Ignores all interior walls (used for Railgun warning line and piercing beam).
 */
export function rayToArenaEdge(x, y, angle, width, height) {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  let tMin = Infinity;

  if (dx > 1e-6) tMin = Math.min(tMin, (width - x) / dx);
  else if (dx < -1e-6) tMin = Math.min(tMin, (0 - x) / dx);

  if (dy > 1e-6) tMin = Math.min(tMin, (height - y) / dy);
  else if (dy < -1e-6) tMin = Math.min(tMin, (0 - y) / dy);

  if (!Number.isFinite(tMin) || tMin < 0) tMin = Math.hypot(width, height);
  return {
    x: x + dx * tMin,
    y: y + dy * tMin,
    length: tMin,
  };
}

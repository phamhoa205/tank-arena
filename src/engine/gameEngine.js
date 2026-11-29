import {
  ARENA_COLS,
  ARENA_ROWS,
  BLINK_DISTANCE,
  BOMB_DART_COUNT,
  BOMB_DART_RANGE,
  BOMB_DART_SPEED,
  BOMB_FUSE,
  BOMB_RADIUS,
  BOMB_SPEED,
  BULLET_LIFETIME,
  BULLET_MAX_BOUNCES,
  BULLET_RADIUS,
  BULLET_SPEED,
  CELL_SIZE,
  FIRE_COOLDOWN,
  GATLING_BULLET_LIFETIME,
  GATLING_BULLET_RADIUS,
  GATLING_BULLET_SPEED,
  GATLING_DURATION,
  GATLING_INTERVAL,
  GATLING_SPREAD,
  ITEM_MAX_ON_MAP,
  ITEM_RADIUS,
  ITEM_SPAWN_MAX,
  ITEM_SPAWN_MIN,
  ITEM_TYPES,
  ITEMS_META,
  LASER_EFFECT_DURATION,
  LASER_MAX_BOUNCES,
  MAX_BULLETS_PER_TANK,
  MISSILE_LIFETIME,
  MISSILE_RADIUS,
  MISSILE_SPEED,
  MISSILE_TURN_SPEED,
  RAILGUN_BEAM_WIDTH,
  RAILGUN_CHARGE_TIME,
  RAILGUN_EFFECT_DURATION,
  RAILGUN_SHAKE_DURATION,
  RAILGUN_TURN_FACTOR,
  ROUND_END_DELAY,
  SHIELD_INVULN_AFTER_BREAK,
  SHOTGUN_LIFETIME,
  SHOTGUN_PELLETS,
  SHOTGUN_SPEED,
  SHOTGUN_SPREAD_DEG,
  SPEED_BOOST_DURATION,
  SPEED_BOOST_MULTIPLIER,
  TANK_BACKWARD_SPEED,
  TANK_BARREL_LENGTH,
  TANK_FORWARD_SPEED,
  TANK_RADIUS,
  TANK_TURN_SPEED,
  WALL_HALF_THICKNESS,
} from './constants.js';
import { findNextWaypointBFS, generateMaze, pickSpawnPoints } from './maze.js';
import {
  closestPointOnSegment,
  computeProjectileSpawn,
  findNearestClearPosition,
  normalizeAngle,
  rayToArenaEdge,
  resolveTankTankCollisions,
  resolveTankWalls,
  segmentHitsCircle,
  stepBouncingProjectile,
  traceLaserPath,
} from './physics.js';

/**
 * Local Multiplayer Tank Arena Game Engine (2-3 Players on 1 keyboard + 8 Power-up Items).
 */
export class TankGameEngine {
  constructor(playersConfig, matchConfig) {
    this.playersConfig = playersConfig.filter((p) => p.enabled);
    this.targetScore = Number(matchConfig.targetScore) || 0; // 0 = infinite
    this.itemsEnabled = matchConfig.itemsEnabled !== false;

    this.scores = new Map();
    for (const p of this.playersConfig) {
      this.scores.set(p.id, 0);
    }

    this.roundNumber = 0;
    this.phase = 'playing'; // 'playing' | 'roundEnd' | 'matchFinished'
    this.roundEndTimer = 0;
    this.lastRoundWinner = null; // { id, name, color } | null
    this.matchWinner = null;

    this.maze = null;
    this.tanks = [];
    this.bullets = [];     // normal, shotgun, gatling
    this.bombs = [];       // frag bombs
    this.darts = [];       // wall-piercing bomb darts
    this.missiles = [];    // BFS homing missiles
    this.items = [];       // map pickups
    this.laserBeams = [];  // transient fired laser VFX
    this.railgunBeams = []; // transient fired railgun VFX
    this.particles = [];   // sparks, explosions, shatter
    this.rings = [];       // expanding shockwaves / blink portals
    this.trails = [];      // speed boost afterimage dots
    this.screenShake = 0;  // transient camera shake timer

    this.itemSpawnTimer = 0;
    this.time = 0;

    this.startNextRound();
  }

  startNextRound() {
    this.roundNumber += 1;
    this.maze = generateMaze(ARENA_COLS, ARENA_ROWS, CELL_SIZE);
    const spawns = pickSpawnPoints(this.playersConfig.length, ARENA_COLS, ARENA_ROWS, CELL_SIZE);

    this.tanks = this.playersConfig.map((p, idx) => {
      const sp = spawns[idx] || { x: this.maze.width / 2, y: this.maze.height / 2, angle: 0 };
      return {
        id: p.id,
        name: p.name,
        color: p.color,
        keys: p.keys,
        x: sp.x,
        y: sp.y,
        angle: sp.angle,
        radius: TANK_RADIUS,
        cooldown: 0,
        alive: true,
        // Special weapon & buffs
        weapon: null,          // null | 'laser' | 'bomb' | 'gatling' | 'blink' | 'shotgun' | 'missile' | 'railgun'
        shield: false,
        invulnTimer: 0,
        speedTimer: 0,
        gatlingTimer: 0,
        gatlingFireTimer: 0,
        railgunCharge: 0,
        trailTimer: 0,
      };
    });

    this.bullets = [];
    this.bombs = [];
    this.darts = [];
    this.missiles = [];
    this.items = [];
    this.laserBeams = [];
    this.railgunBeams = [];
    this.particles = [];
    this.rings = [];
    this.trails = [];
    this.screenShake = 0;

    this.phase = 'playing';
    this.roundEndTimer = 0;
    this.lastRoundWinner = null;
    this.itemSpawnTimer = this.randomSpawnDelay() * 0.65; // First item spawns slightly faster
  }

  resetMatch() {
    for (const p of this.playersConfig) {
      this.scores.set(p.id, 0);
    }
    this.roundNumber = 0;
    this.matchWinner = null;
    this.startNextRound();
  }

  /**
   * Removes a player cleanly mid-match (e.g. when an online Guest disconnects).
   * Remaining players continue without interruption.
   */
  removePlayer(playerId) {
    this.playersConfig = this.playersConfig.filter((p) => p.id !== playerId);
    const idx = this.tanks.findIndex((t) => t.id === playerId);
    if (idx !== -1) {
      const removed = this.tanks[idx];
      if (removed.alive) {
        this.spawnParticles(removed.x, removed.y, removed.color, 14, 40, 140, 0.4, 2, 4);
      }
      this.tanks.splice(idx, 1);
    }
    this.bombs = this.bombs.filter((b) => b.ownerId !== playerId);
    this.missiles = this.missiles.filter((m) => m.ownerId !== playerId);
    this.scores.delete(playerId);
  }

  /**
   * Pure serializable maze snapshot (sent once per round over network).
   */
  getMazeSnapshot() {
    if (!this.maze) return null;
    return {
      width: this.maze.width,
      height: this.maze.height,
      cellSize: this.maze.cellSize,
      walls: this.maze.walls,
    };
  }

  /**
   * Pure serializable render & HUD state snapshot (independent of engine internals).
   * Passed directly to renderer.renderGame(ctx, state, maze) or broadcast over PeerJS.
   */
  getRenderState() {
    const r1 = (n) => Math.round(n * 10) / 10;
    const r2 = (n) => Math.round(n * 100) / 100;

    return {
      time: r2(this.time),
      roundNumber: this.roundNumber,
      targetScore: this.targetScore,
      phase: this.phase,
      roundEndTimer: r2(this.roundEndTimer),
      matchWinner: this.matchWinner,
      tanks: this.tanks.map((t) => ({
        id: t.id,
        name: t.name,
        color: t.color,
        x: r1(t.x),
        y: r1(t.y),
        angle: r2(t.angle),
        radius: t.radius,
        alive: t.alive,
        score: this.scores.get(t.id) || 0,
        weapon: t.weapon,
        shield: t.shield,
        invulnTimer: r2(t.invulnTimer),
        speedTimer: r2(t.speedTimer),
        gatlingTimer: r2(t.gatlingTimer),
        railgunCharge: r2(t.railgunCharge),
      })),
      bullets: this.bullets.map((b) => ({
        x: r1(b.x),
        y: r1(b.y),
        radius: b.radius,
        color: b.color,
      })),
      bombs: this.bombs.map((b) => ({
        x: r1(b.x),
        y: r1(b.y),
        radius: b.radius,
        ownerId: b.ownerId,
        timeLeft: r2(b.timeLeft),
        maxTime: b.maxTime,
      })),
      darts: this.darts.map((d) => ({
        x: r1(d.x),
        y: r1(d.y),
        angle: r2(d.angle),
      })),
      missiles: this.missiles.map((m) => ({
        x: r1(m.x),
        y: r1(m.y),
        angle: r2(m.angle),
      })),
      items: this.items.map((it) => ({
        id: it.id,
        type: it.type,
        x: it.x,
        y: it.y,
      })),
      laserBeams: this.laserBeams.map((lb) => ({
        points: lb.points.map((p) => ({ x: r1(p.x), y: r1(p.y) })),
        color: lb.color,
        life: r2(lb.life),
        maxLife: lb.maxLife,
      })),
      railgunBeams: this.railgunBeams.map((rb) => ({
        x1: r1(rb.x1),
        y1: r1(rb.y1),
        x2: r1(rb.x2),
        y2: r1(rb.y2),
        life: r2(rb.life),
        maxLife: rb.maxLife,
      })),
      screenShake: r2(this.screenShake),
      particles: this.particles.map((p) => ({
        x: r1(p.x),
        y: r1(p.y),
        life: r2(p.life),
        maxLife: p.maxLife,
        size: r1(p.size),
        color: p.color,
      })),
      rings: this.rings.map((rg) => ({
        x: r1(rg.x),
        y: r1(rg.y),
        color: rg.color,
        startR: rg.startR,
        endR: rg.endR,
        life: r2(rg.life),
        maxLife: rg.maxLife,
        lineWidth: rg.lineWidth,
      })),
      trails: this.trails.map((tr) => ({
        x: r1(tr.x),
        y: r1(tr.y),
        color: tr.color,
        radius: tr.radius,
        life: r2(tr.life),
        maxLife: tr.maxLife,
      })),
    };
  }

  randomSpawnDelay() {
    return ITEM_SPAWN_MIN + Math.random() * (ITEM_SPAWN_MAX - ITEM_SPAWN_MIN);
  }

  // --- Visual Effects Helpers ---
  spawnParticles(x, y, color, count = 16, minSpeed = 50, maxSpeed = 190, maxLife = 0.55, sizeMin = 2, sizeMax = 4.5) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = minSpeed + Math.random() * (maxSpeed - minSpeed);
      const life = maxLife * (0.5 + Math.random() * 0.5);
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life,
        maxLife: life,
        size: sizeMin + Math.random() * (sizeMax - sizeMin),
        color,
      });
    }
  }

  spawnWallSparks(x, y, nx, ny, color = '#F59E0B') {
    const baseAngle = Math.atan2(ny, nx);
    for (let i = 0; i < 6; i++) {
      const ang = baseAngle + (Math.random() - 0.5) * 1.4;
      const spd = 60 + Math.random() * 120;
      const life = 0.14 + Math.random() * 0.14;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life,
        maxLife: life,
        size: 1.8 + Math.random() * 1.6,
        color,
      });
    }
  }

  spawnRing(x, y, color, startR, endR, duration = 0.35, lineWidth = 3) {
    this.rings.push({
      x,
      y,
      color,
      startR,
      endR,
      life: duration,
      maxLife: duration,
      lineWidth,
    });
  }

  // --- Damage & Shield Handling ---
  damageTank(tank) {
    if (!tank.alive) return false;
    if (tank.invulnTimer > 0) return false;

    if (tank.shield) {
      tank.shield = false;
      tank.invulnTimer = SHIELD_INVULN_AFTER_BREAK;
      this.spawnParticles(tank.x, tank.y, '#38BDF8', 22, 90, 240, 0.45, 2.5, 4.5);
      this.spawnRing(tank.x, tank.y, '#0284C7', tank.radius + 4, tank.radius + 32, 0.3, 3.5);
      return true;
    }

    tank.alive = false;
    this.spawnParticles(tank.x, tank.y, tank.color, 26, 60, 230, 0.7, 3, 6);
    this.spawnParticles(tank.x, tank.y, '#1E293B', 10, 40, 140, 0.5, 2, 4);
    this.spawnRing(tank.x, tank.y, tank.color, 6, 46, 0.35, 3);
    return true;
  }

  // --- Item Spawning & Pickup ---
  trySpawnItem() {
    if (!this.itemsEnabled || this.items.length >= ITEM_MAX_ON_MAP) return;

    const candidates = [];
    for (let r = 0; r < this.maze.rows; r++) {
      for (let c = 0; c < this.maze.cols; c++) {
        const cx = (c + 0.5) * this.maze.cellSize;
        const cy = (r + 0.5) * this.maze.cellSize;

        // Avoid cells occupied by an existing item or very close to an alive tank
        let blocked = false;
        for (const it of this.items) {
          if (Math.hypot(it.x - cx, it.y - cy) < this.maze.cellSize * 0.75) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;

        for (const t of this.tanks) {
          if (t.alive && Math.hypot(t.x - cx, t.y - cy) < this.maze.cellSize * 0.9) {
            blocked = true;
            break;
          }
        }
        if (!blocked) candidates.push({ x: cx, y: cy });
      }
    }

    if (candidates.length === 0) return;
    const spot = candidates[Math.floor(Math.random() * candidates.length)];
    const type = ITEM_TYPES[Math.floor(Math.random() * ITEM_TYPES.length)];

    this.items.push({
      id: `item-${Math.random().toString(36).slice(2, 8)}`,
      type,
      x: spot.x,
      y: spot.y,
      radius: ITEM_RADIUS,
      spawnTime: this.time,
    });
    this.spawnRing(spot.x, spot.y, ITEMS_META[type].color, 4, 24, 0.3, 2);
  }

  pickupItem(tank, item) {
    const meta = ITEMS_META[item.type];
    this.spawnParticles(item.x, item.y, meta.color, 12, 40, 120, 0.35, 2, 3.5);
    this.spawnRing(tank.x, tank.y, meta.color, tank.radius, tank.radius + 18, 0.25, 2.5);

    if (item.type === 'shield') {
      tank.shield = true;
    } else if (item.type === 'speed') {
      tank.speedTimer = SPEED_BOOST_DURATION;
    } else {
      // Weapon item replaces any currently held special weapon (and cancels active gatling if replaced)
      tank.weapon = item.type;
      tank.gatlingTimer = 0;
    }
  }

  // --- Weapon Firing ---
  fireTankWeapon(tank, shootHeld, shootJustPressed) {
    // 1. Check early bomb detonation if this tank has an active flying bomb
    if (shootJustPressed) {
      const myBombIdx = this.bombs.findIndex((b) => b.ownerId === tank.id);
      if (myBombIdx !== -1) {
        this.detonateBomb(this.bombs[myBombIdx]);
        this.bombs.splice(myBombIdx, 1);
        return;
      }
    }

    // 2. If Gatling or Railgun charge is currently active, ignore manual fire
    if (tank.gatlingTimer > 0 || tank.railgunCharge > 0) return;

    // 3. Special weapons trigger on fresh press (or held if ready)
    if (tank.weapon) {
      if (!shootJustPressed) return;

      switch (tank.weapon) {
        case 'railgun':
          tank.railgunCharge = RAILGUN_CHARGE_TIME;
          tank.weapon = null;
          return;
        case 'laser':
          this.fireLaser(tank);
          tank.weapon = null;
          tank.cooldown = 0.25;
          return;

        case 'bomb':
          this.fireBomb(tank);
          tank.weapon = null;
          tank.cooldown = 0.25;
          return;

        case 'gatling':
          tank.gatlingTimer = GATLING_DURATION;
          tank.gatlingFireTimer = 0;
          tank.weapon = null;
          return;

        case 'blink':
          this.fireBlink(tank);
          tank.weapon = null;
          tank.cooldown = 0.2;
          return;

        case 'shotgun':
          this.fireShotgun(tank);
          tank.weapon = null;
          tank.cooldown = 0.3;
          return;

        case 'missile':
          this.fireMissile(tank);
          tank.weapon = null;
          tank.cooldown = 0.3;
          return;
      }
    }

    // 4. Normal bullet
    if (shootHeld && tank.cooldown <= 0) {
      let activeCount = 0;
      for (const b of this.bullets) {
        if (b.ownerId === tank.id && b.kind === 'normal') activeCount++;
      }
      if (activeCount < MAX_BULLETS_PER_TANK) {
        this.spawnStandardBullet(tank, tank.angle, BULLET_SPEED, BULLET_RADIUS, BULLET_LIFETIME, BULLET_MAX_BOUNCES, 'normal', '#0F172A');
        tank.cooldown = FIRE_COOLDOWN;
      }
    }
  }

  spawnStandardBullet(tank, angle, speed, radius, lifetime, maxBounces, kind, color) {
    const spawn = computeProjectileSpawn(tank, TANK_BARREL_LENGTH, radius, this.maze.walls, angle);
    let vx = Math.cos(angle) * speed;
    let vy = Math.sin(angle) * speed;
    if (spawn.bouncedImmediately) {
      const dot = vx * spawn.nx + vy * spawn.ny;
      if (dot < 0) {
        vx -= 2 * dot * spawn.nx;
        vy -= 2 * dot * spawn.ny;
      }
    }
    this.bullets.push({
      x: spawn.x,
      y: spawn.y,
      vx,
      vy,
      radius,
      ownerId: tank.id,
      timeLeft: lifetime,
      age: 0,
      bounces: spawn.bouncedImmediately ? 1 : 0,
      maxBounces,
      kind,
      color,
    });
  }

  fireLaser(tank) {
    const spawn = computeProjectileSpawn(tank, TANK_BARREL_LENGTH, 2, this.maze.walls);
    let angle = tank.angle;
    if (spawn.bouncedImmediately) {
      const vx = Math.cos(angle);
      const vy = Math.sin(angle);
      const dot = vx * spawn.nx + vy * spawn.ny;
      angle = Math.atan2(vy - 2 * dot * spawn.ny, vx - 2 * dot * spawn.nx);
    }

    const points = traceLaserPath(spawn.x, spawn.y, angle, this.maze.walls, LASER_MAX_BOUNCES);
    this.laserBeams.push({
      points,
      color: '#EF4444',
      life: LASER_EFFECT_DURATION,
      maxLife: LASER_EFFECT_DURATION,
    });

    // Bounce sparks at each wall reflection point
    for (let i = 1; i < points.length - 1; i++) {
      this.spawnParticles(points[i].x, points[i].y, '#FCA5A5', 8, 40, 140, 0.25, 2, 3.5);
    }

    // Check hits along each segment
    for (let s = 0; s < points.length - 1; s++) {
      const p1 = points[s];
      const p2 = points[s + 1];
      for (const t of this.tanks) {
        if (!t.alive) continue;
        // Self-immune on the very first outgoing segment from barrel tip
        if (s === 0 && t.id === tank.id) continue;
        if (segmentHitsCircle(p1.x, p1.y, p2.x, p2.y, t.x, t.y, t.radius + 3)) {
          this.damageTank(t);
        }
      }
    }
  }

  fireBomb(tank) {
    const spawn = computeProjectileSpawn(tank, TANK_BARREL_LENGTH + 2, BOMB_RADIUS, this.maze.walls);
    let vx = Math.cos(tank.angle) * BOMB_SPEED;
    let vy = Math.sin(tank.angle) * BOMB_SPEED;
    if (spawn.bouncedImmediately) {
      const dot = vx * spawn.nx + vy * spawn.ny;
      if (dot < 0) {
        vx -= 2 * dot * spawn.nx;
        vy -= 2 * dot * spawn.ny;
      }
    }
    this.bombs.push({
      x: spawn.x,
      y: spawn.y,
      vx,
      vy,
      radius: BOMB_RADIUS,
      ownerId: tank.id,
      timeLeft: BOMB_FUSE,
      maxTime: BOMB_FUSE,
      age: 0,
      bounces: 0,
      maxBounces: 99,
    });
  }

  detonateBomb(bomb) {
    this.spawnRing(bomb.x, bomb.y, '#EA580C', 8, BOMB_DART_RANGE * 0.45, 0.35, 4);
    this.spawnRing(bomb.x, bomb.y, '#FDBA74', 4, BOMB_DART_RANGE * 0.25, 0.25, 2.5);
    this.spawnParticles(bomb.x, bomb.y, '#F97316', 20, 70, 220, 0.45, 2.5, 5);

    const startOffset = Math.random() * (Math.PI * 2 / BOMB_DART_COUNT);
    for (let i = 0; i < BOMB_DART_COUNT; i++) {
      const ang = startOffset + (i / BOMB_DART_COUNT) * Math.PI * 2;
      this.darts.push({
        x: bomb.x,
        y: bomb.y,
        vx: Math.cos(ang) * BOMB_DART_SPEED,
        vy: Math.sin(ang) * BOMB_DART_SPEED,
        angle: ang,
        traveled: 0,
        maxRange: BOMB_DART_RANGE,
        radius: 3.5,
      });
    }
  }

  fireBlink(tank) {
    const oldX = tank.x;
    const oldY = tank.y;
    const targetX = tank.x + Math.cos(tank.angle) * BLINK_DISTANCE;
    const targetY = tank.y + Math.sin(tank.angle) * BLINK_DISTANCE;

    const dest = findNearestClearPosition(
      targetX,
      targetY,
      tank.radius,
      this.maze.walls,
      this.maze.width,
      this.maze.height
    );

    // Departure & arrival portal VFX
    this.spawnRing(oldX, oldY, '#7C3AED', tank.radius + 4, 4, 0.32, 3.5);
    this.spawnParticles(oldX, oldY, '#A78BFA', 14, 40, 130, 0.35, 2, 4);

    tank.x = dest.x;
    tank.y = dest.y;

    this.spawnRing(dest.x, dest.y, '#7C3AED', 4, tank.radius + 22, 0.35, 3.5);
    this.spawnParticles(dest.x, dest.y, '#C4B5FD', 16, 50, 150, 0.38, 2, 4);
  }

  fireShotgun(tank) {
    const spreadRad = (SHOTGUN_SPREAD_DEG * Math.PI) / 180;
    for (let i = 0; i < SHOTGUN_PELLETS; i++) {
      const t = SHOTGUN_PELLETS === 1 ? 0 : i / (SHOTGUN_PELLETS - 1) - 0.5;
      const ang = tank.angle + t * spreadRad;
      this.spawnStandardBullet(tank, ang, SHOTGUN_SPEED, 3.4, SHOTGUN_LIFETIME, 6, 'shotgun', '#0F766E');
    }
    this.spawnParticles(
      tank.x + Math.cos(tank.angle) * TANK_BARREL_LENGTH,
      tank.y + Math.sin(tank.angle) * TANK_BARREL_LENGTH,
      '#14B8A6',
      8,
      60,
      140,
      0.22,
      2,
      3
    );
  }

  fireRailgun(tank) {
    const startX = tank.x + Math.cos(tank.angle) * TANK_BARREL_LENGTH;
    const startY = tank.y + Math.sin(tank.angle) * TANK_BARREL_LENGTH;
    const edge = rayToArenaEdge(startX, startY, tank.angle, this.maze.width, this.maze.height);

    this.railgunBeams.push({
      x1: startX,
      y1: startY,
      x2: edge.x,
      y2: edge.y,
      life: RAILGUN_EFFECT_DURATION,
      maxLife: RAILGUN_EFFECT_DURATION,
    });

    this.screenShake = RAILGUN_SHAKE_DURATION;
    this.spawnRing(startX, startY, '#06B6D4', 4, 34, 0.3, 3.5);

    // Sparks along the piercing beam path
    const steps = Math.max(6, Math.floor(edge.length / 42));
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const sx = startX + (edge.x - startX) * f;
      const sy = startY + (edge.y - startY) * f;
      this.spawnParticles(sx, sy, i % 2 === 0 ? '#22D3EE' : '#A855F7', 3, 30, 120, 0.35, 1.8, 3.5);
    }

    // Pierces all walls and hits every alive enemy along the thick beam (never self-damages)
    const halfWidth = RAILGUN_BEAM_WIDTH / 2;
    for (const t of this.tanks) {
      if (!t.alive || t.id === tank.id) continue;
      if (segmentHitsCircle(startX, startY, edge.x, edge.y, t.x, t.y, t.radius + halfWidth)) {
        this.damageTank(t);
      }
    }
  }

  fireMissile(tank) {
    const spawn = computeProjectileSpawn(tank, TANK_BARREL_LENGTH + 2, MISSILE_RADIUS, this.maze.walls);
    let ang = tank.angle;
    if (spawn.bouncedImmediately) {
      const vx = Math.cos(ang);
      const vy = Math.sin(ang);
      const dot = vx * spawn.nx + vy * spawn.ny;
      ang = Math.atan2(vy - 2 * dot * spawn.ny, vx - 2 * dot * spawn.nx);
    }
    this.missiles.push({
      x: spawn.x,
      y: spawn.y,
      angle: ang,
      radius: MISSILE_RADIUS,
      ownerId: tank.id,
      timeLeft: MISSILE_LIFETIME,
      age: 0,
      smokeTimer: 0,
    });
  }

  // --- Main Fixed-Timestep Update ---
  step(dt, playerInputs) {
    this.time += dt;
    this.updateEffects(dt);

    if (this.phase === 'matchFinished') return;

    // 1. Item spawning during active play
    if (this.phase === 'playing' && this.itemsEnabled) {
      this.itemSpawnTimer -= dt;
      if (this.itemSpawnTimer <= 0) {
        this.trySpawnItem();
        this.itemSpawnTimer = this.randomSpawnDelay();
      }
    }

    // 2. Update tanks (still movable during 2s roundEnd for fun classic Tank Trouble feel!)
    for (const tank of this.tanks) {
      if (!tank.alive) continue;
      const input = playerInputs.get(tank.id) || {};

      if (tank.cooldown > 0) tank.cooldown = Math.max(0, tank.cooldown - dt);
      if (tank.invulnTimer > 0) tank.invulnTimer = Math.max(0, tank.invulnTimer - dt);

      const speedMult = tank.speedTimer > 0 ? SPEED_BOOST_MULTIPLIER : 1;
      if (tank.speedTimer > 0) {
        tank.speedTimer = Math.max(0, tank.speedTimer - dt);
        tank.trailTimer -= dt;
        if (tank.trailTimer <= 0) {
          tank.trailTimer = 0.04;
          this.trails.push({
            x: tank.x - Math.cos(tank.angle) * 10,
            y: tank.y - Math.sin(tank.angle) * 10,
            color: '#22C55E',
            radius: 7,
            life: 0.25,
            maxLife: 0.25,
          });
        }
      }

      const turnFactor = tank.railgunCharge > 0 ? RAILGUN_TURN_FACTOR : 1;
      if (input.turnLeft) tank.angle -= TANK_TURN_SPEED * speedMult * turnFactor * dt;
      if (input.turnRight) tank.angle += TANK_TURN_SPEED * speedMult * turnFactor * dt;
      tank.angle = normalizeAngle(tank.angle);

      // Railgun charging countdown -> fire when complete
      if (tank.railgunCharge > 0) {
        tank.railgunCharge = Math.max(0, tank.railgunCharge - dt);
        if (tank.railgunCharge <= 0) {
          this.fireRailgun(tank);
          tank.cooldown = 0.35;
        }
      }

      let moveSpeed = 0;
      if (input.forward && !input.backward) moveSpeed = TANK_FORWARD_SPEED * speedMult;
      else if (input.backward && !input.forward) moveSpeed = -TANK_BACKWARD_SPEED * speedMult;

      if (moveSpeed !== 0) {
        tank.x += Math.cos(tank.angle) * moveSpeed * dt;
        tank.y += Math.sin(tank.angle) * moveSpeed * dt;
      }

      resolveTankWalls(tank, this.maze.walls, this.maze.width, this.maze.height);

      // Active Gatling auto-spray
      if (tank.gatlingTimer > 0) {
        tank.gatlingTimer = Math.max(0, tank.gatlingTimer - dt);
        tank.gatlingFireTimer -= dt;
        if (tank.gatlingFireTimer <= 0) {
          tank.gatlingFireTimer = GATLING_INTERVAL;
          const jitter = (Math.random() - 0.5) * GATLING_SPREAD;
          this.spawnStandardBullet(
            tank,
            tank.angle + jitter,
            GATLING_BULLET_SPEED,
            GATLING_BULLET_RADIUS,
            GATLING_BULLET_LIFETIME,
            3,
            'gatling',
            '#B45309'
          );
        }
      }

      // Firing / weapon activation
      this.fireTankWeapon(tank, Boolean(input.shoot), Boolean(input.shootJustPressed));

      // Pickup check
      for (let i = this.items.length - 1; i >= 0; i--) {
        const it = this.items[i];
        const dist = Math.hypot(tank.x - it.x, tank.y - it.y);
        if (dist <= tank.radius + it.radius) {
          this.pickupItem(tank, it);
          this.items.splice(i, 1);
        }
      }
    }

    resolveTankTankCollisions(this.tanks);
    for (const tank of this.tanks) {
      if (tank.alive) resolveTankWalls(tank, this.maze.walls, this.maze.width, this.maze.height);
    }

    // 3. Step normal / shotgun / gatling bullets
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      const status = stepBouncingProjectile(
        b,
        dt,
        this.maze.walls,
        this.tanks,
        this.maze.width,
        this.maze.height,
        (x, y, nx, ny) => this.spawnWallSparks(x, y, nx, ny, b.kind === 'gatling' ? '#F59E0B' : '#94A3B8'),
        (hitTank) => {
          this.damageTank(hitTank);
          return true;
        }
      );
      if (status !== 'alive') this.bullets.splice(i, 1);
    }

    // 4. Step frag bombs
    for (let i = this.bombs.length - 1; i >= 0; i--) {
      const bomb = this.bombs[i];
      const status = stepBouncingProjectile(
        bomb,
        dt,
        this.maze.walls,
        this.tanks,
        this.maze.width,
        this.maze.height,
        (x, y, nx, ny) => this.spawnWallSparks(x, y, nx, ny, '#F97316'),
        null // Bombs detonate on timer or manual trigger
      );
      if (status === 'expired') {
        this.detonateBomb(bomb);
        this.bombs.splice(i, 1);
      }
    }

    // 5. Step wall-piercing bomb darts
    for (let i = this.darts.length - 1; i >= 0; i--) {
      const d = this.darts[i];
      const stepDist = Math.hypot(d.vx * dt, d.vy * dt);
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.traveled += stepDist;

      let consumed = false;
      for (const t of this.tanks) {
        if (!t.alive) continue;
        const dist = Math.hypot(d.x - t.x, d.y - t.y);
        if (dist <= t.radius + d.radius) {
          this.damageTank(t);
          consumed = true;
          break;
        }
      }
      if (consumed || d.traveled >= d.maxRange) {
        this.darts.splice(i, 1);
      }
    }

    // 6. Step BFS homing missiles
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      m.age += dt;
      m.timeLeft -= dt;

      if (m.timeLeft <= 0) {
        this.spawnParticles(m.x, m.y, '#E11D48', 14, 50, 160, 0.4, 2, 4);
        this.spawnRing(m.x, m.y, '#E11D48', 4, 28, 0.28, 2.5);
        this.missiles.splice(i, 1);
        continue;
      }

      // Smoke trail
      m.smokeTimer -= dt;
      if (m.smokeTimer <= 0) {
        m.smokeTimer = 0.04;
        this.particles.push({
          x: m.x - Math.cos(m.angle) * 8,
          y: m.y - Math.sin(m.angle) * 8,
          vx: (Math.random() - 0.5) * 18,
          vy: (Math.random() - 0.5) * 18,
          life: 0.25,
          maxLife: 0.25,
          size: 2.5,
          color: '#FDA4AF',
        });
      }

      // Find nearest alive enemy (or fallback to any alive tank after 1.5s if only owner alive)
      let target = null;
      let bestDist = Infinity;
      for (const t of this.tanks) {
        if (!t.alive) continue;
        if (t.id === m.ownerId && m.age < 1.2) continue;
        const d = Math.hypot(t.x - m.x, t.y - m.y);
        if (d < bestDist) {
          bestDist = d;
          target = t;
        }
      }

      if (target) {
        const waypoint = findNextWaypointBFS(this.maze, m.x, m.y, target.x, target.y);
        const desired = Math.atan2(waypoint.y - m.y, waypoint.x - m.x);
        const diff = normalizeAngle(desired - m.angle);
        const maxTurn = MISSILE_TURN_SPEED * dt;
        m.angle = normalizeAngle(m.angle + Math.max(-maxTurn, Math.min(maxTurn, diff)));
      }

      // Move missile & bounce/slide gently off walls so it navigates corners cleanly
      m.x += Math.cos(m.angle) * MISSILE_SPEED * dt;
      m.y += Math.sin(m.angle) * MISSILE_SPEED * dt;

      const minWallDist = m.radius + WALL_HALF_THICKNESS;
      for (const w of this.maze.walls) {
        const cp = closestPointOnSegment(m.x, m.y, w.x1, w.y1, w.x2, w.y2);
        const dx = m.x - cp.x;
        const dy = m.y - cp.y;
        const dSq = dx * dx + dy * dy;
        if (dSq < minWallDist * minWallDist && dSq > 1e-6) {
          const d = Math.sqrt(dSq);
          const nx = dx / d;
          const ny = dy / d;
          m.x = cp.x + nx * minWallDist;
          m.y = cp.y + ny * minWallDist;
          // Deflect velocity vector smoothly along wall
          const vx = Math.cos(m.angle);
          const vy = Math.sin(m.angle);
          const dot = vx * nx + vy * ny;
          if (dot < 0) {
            m.angle = Math.atan2(vy - 1.5 * dot * ny, vx - 1.5 * dot * nx);
          }
        }
      }

      // Tank hit check
      let hit = false;
      for (const t of this.tanks) {
        if (!t.alive) continue;
        if (t.id === m.ownerId && m.age < 0.3) continue;
        if (Math.hypot(m.x - t.x, m.y - t.y) <= t.radius + m.radius) {
          this.damageTank(t);
          this.spawnParticles(m.x, m.y, '#E11D48', 16, 60, 180, 0.4, 2.5, 4.5);
          this.spawnRing(m.x, m.y, '#E11D48', 4, 30, 0.25, 3);
          hit = true;
          break;
        }
      }
      if (hit) this.missiles.splice(i, 1);
    }

    // 7. Round end detection (2.0s hold before awarding point & starting next map)
    const aliveTanks = this.tanks.filter((t) => t.alive);
    if (this.phase === 'playing') {
      if (aliveTanks.length <= 1) {
        this.phase = 'roundEnd';
        this.roundEndTimer = ROUND_END_DELAY;
      }
    } else if (this.phase === 'roundEnd') {
      this.roundEndTimer -= dt;
      if (this.roundEndTimer <= 0) {
        const survivors = this.tanks.filter((t) => t.alive);
        if (survivors.length === 1) {
          const w = survivors[0];
          const newScore = (this.scores.get(w.id) || 0) + 1;
          this.scores.set(w.id, newScore);
          this.lastRoundWinner = { id: w.id, name: w.name, color: w.color };

          if (this.targetScore > 0 && newScore >= this.targetScore) {
            this.phase = 'matchFinished';
            this.matchWinner = { id: w.id, name: w.name, color: w.color, score: newScore };
            return;
          }
        } else {
          this.lastRoundWinner = null;
        }
        this.startNextRound();
      }
    }
  }

  updateEffects(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.93;
      p.vy *= 0.93;
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      this.rings[i].life -= dt;
      if (this.rings[i].life <= 0) this.rings.splice(i, 1);
    }

    for (let i = this.laserBeams.length - 1; i >= 0; i--) {
      this.laserBeams[i].life -= dt;
      if (this.laserBeams[i].life <= 0) this.laserBeams.splice(i, 1);
    }

    for (let i = this.railgunBeams.length - 1; i >= 0; i--) {
      this.railgunBeams[i].life -= dt;
      if (this.railgunBeams[i].life <= 0) this.railgunBeams.splice(i, 1);
    }

    if (this.screenShake > 0) {
      this.screenShake = Math.max(0, this.screenShake - dt);
    }

    for (let i = this.trails.length - 1; i >= 0; i--) {
      this.trails[i].life -= dt;
      if (this.trails[i].life <= 0) this.trails.splice(i, 1);
    }
  }

  getHudSnapshot() {
    return extractHudFromState(this.getRenderState());
  }
}

/**
 * Pure helper to build HUD data from any serialized gameState snapshot.
 * Used identically by Local mode, Online Host, and Online Guests.
 */
export function extractHudFromState(state) {
  if (!state) return null;
  const aliveTanks = state.tanks.filter((t) => t.alive);
  const provisionalWinner =
    state.phase === 'roundEnd' && aliveTanks.length === 1
      ? { id: aliveTanks[0].id, name: aliveTanks[0].name, color: aliveTanks[0].color }
      : null;

  return {
    roundNumber: state.roundNumber,
    targetScore: state.targetScore,
    phase: state.phase,
    roundEndTimer: state.roundEndTimer,
    provisionalWinner,
    matchWinner: state.matchWinner,
    players: state.tanks.map((t) => ({
      id: t.id,
      name: t.name,
      color: t.color,
      alive: t.alive,
      score: t.score || 0,
      weapon: t.weapon,
      gatlingActive: t.gatlingTimer > 0,
      railgunCharging: t.railgunCharge > 0,
      shield: t.shield,
      speedActive: t.speedTimer > 0,
      hasFlyingBomb: state.bombs.some((b) => b.ownerId === t.id),
    })),
  };
}

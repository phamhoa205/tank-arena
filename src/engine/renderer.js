import {
  ITEMS_META,
  LASER_MAX_BOUNCES,
  RAILGUN_BEAM_WIDTH,
  RAILGUN_CHARGE_TIME,
  RAILGUN_SHAKE_DURATION,
  TANK_BARREL_LENGTH,
  WALL_THICKNESS,
} from './constants.js';
import { computeProjectileSpawn, rayToArenaEdge, traceLaserPath } from './physics.js';

const PADDING = 10;

/**
 * Pure Canvas renderer — accepts only plain `state` and `maze` snapshots.
 * Completely decoupled from TankGameEngine and network layers.
 */
export function renderGame(ctx, state, maze) {
  if (!state || !maze) return;

  const { width, height, walls, cellSize } = maze;
  const canvasW = width + PADDING * 2;
  const canvasH = height + PADDING * 2;

  if (ctx.canvas.width !== canvasW || ctx.canvas.height !== canvasH) {
    ctx.canvas.width = canvasW;
    ctx.canvas.height = canvasH;
  }

  // Light clean arena background
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, canvasW, canvasH);

  ctx.save();
  // Screen shake on Railgun blast
  let shakeX = 0;
  let shakeY = 0;
  if (state.screenShake > 0) {
    const intensity = (state.screenShake / RAILGUN_SHAKE_DURATION) * 5.5;
    shakeX = (Math.random() - 0.5) * 2 * intensity;
    shakeY = (Math.random() - 0.5) * 2 * intensity;
  }
  ctx.translate(PADDING + shakeX, PADDING + shakeY);

  // Subtle floor grid
  ctx.strokeStyle = '#EEF2F6';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = cellSize; x < width; x += cellSize) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = cellSize; y < height; y += cellSize) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();

  // 1. Speed trails
  for (const tr of state.trails) {
    const alpha = Math.max(0, tr.life / tr.maxLife) * 0.45;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = tr.color;
    ctx.beginPath();
    ctx.arc(tr.x, tr.y, tr.radius * (tr.life / tr.maxLife + 0.3), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // 2. Map Items (Power-up Crates)
  for (const item of state.items) {
    drawMapItem(ctx, item, state.time);
  }

  // 3. Laser aiming sightlines (drawn before walls so walls stay crisp on top)
  for (const t of state.tanks) {
    if (!t.alive || t.weapon !== 'laser') continue;
    const spawn = computeProjectileSpawn(t, TANK_BARREL_LENGTH, 2, walls);
    let ang = t.angle;
    if (spawn.bouncedImmediately) {
      const vx = Math.cos(ang);
      const vy = Math.sin(ang);
      const dot = vx * spawn.nx + vy * spawn.ny;
      ang = Math.atan2(vy - 2 * dot * spawn.ny, vx - 2 * dot * spawn.nx);
    }
    const pts = traceLaserPath(spawn.x, spawn.y, ang, walls, LASER_MAX_BOUNCES);
    if (pts.length >= 2) {
      ctx.save();
      ctx.strokeStyle = 'rgba(220, 38, 38, 0.36)';
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 6]);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 4. Maze walls (thick crisp dark lines with subtle rounded caps/joins)
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = WALL_THICKNESS;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    ctx.moveTo(w.x1, w.y1);
    ctx.lineTo(w.x2, w.y2);
  }
  ctx.stroke();

  // 5. Fired Laser beams (glowing outer + bright white core)
  for (const beam of state.laserBeams) {
    const alpha = Math.max(0, beam.life / beam.maxLife);
    if (beam.points.length < 2) continue;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.globalAlpha = alpha * 0.45;
    ctx.strokeStyle = '#EF4444';
    ctx.lineWidth = 12 * alpha + 3;
    ctx.beginPath();
    ctx.moveTo(beam.points[0].x, beam.points[0].y);
    for (let i = 1; i < beam.points.length; i++) ctx.lineTo(beam.points[i].x, beam.points[i].y);
    ctx.stroke();

    ctx.globalAlpha = alpha;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 3.5 * alpha + 1;
    ctx.stroke();
    ctx.restore();
  }

  // 5b. Railgun charging warning line (flashing cyan/purple straight through ALL walls)
  for (const t of state.tanks) {
    if (!t.alive || !t.railgunCharge || t.railgunCharge <= 0) continue;
    const progress = 1 - Math.max(0, t.railgunCharge / RAILGUN_CHARGE_TIME);
    const startX = t.x + Math.cos(t.angle) * TANK_BARREL_LENGTH;
    const startY = t.y + Math.sin(t.angle) * TANK_BARREL_LENGTH;
    const edge = rayToArenaEdge(startX, startY, t.angle, width, height);
    const blink = Math.sin(state.time * (18 + progress * 35)) > 0;

    ctx.save();
    // Dashed warning ray piercing all walls
    ctx.strokeStyle = blink ? 'rgba(6, 182, 212, 0.85)' : 'rgba(168, 85, 247, 0.55)';
    ctx.lineWidth = 2 + progress * 2.5;
    ctx.setLineDash([10, 6]);
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(edge.x, edge.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Growing charge orb at barrel tip
    const orbR = 3 + progress * 7;
    ctx.fillStyle = blink ? '#22D3EE' : '#C084FC';
    ctx.beginPath();
    ctx.arc(startX, startY, orbR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(startX, startY, orbR * 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 5c. Fired Railgun piercing beams (drawn on top of walls)
  if (state.railgunBeams) {
    for (const beam of state.railgunBeams) {
      const alpha = Math.max(0, beam.life / beam.maxLife);
      ctx.save();
      ctx.lineCap = 'round';

      // Outer purple/cyan energy glow
      ctx.globalAlpha = alpha * 0.38;
      ctx.strokeStyle = '#A855F7';
      ctx.lineWidth = (RAILGUN_BEAM_WIDTH + 12) * (0.6 + 0.4 * alpha);
      ctx.beginPath();
      ctx.moveTo(beam.x1, beam.y1);
      ctx.lineTo(beam.x2, beam.y2);
      ctx.stroke();

      // Main thick cyan beam (~16px)
      ctx.globalAlpha = alpha * 0.9;
      ctx.strokeStyle = '#06B6D4';
      ctx.lineWidth = RAILGUN_BEAM_WIDTH * (0.55 + 0.45 * alpha);
      ctx.stroke();

      // Blazing white core
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 6 * alpha + 1.5;
      ctx.stroke();
      ctx.restore();
    }
  }

  // 6. Expanding shockwave / portal rings
  for (const ring of state.rings) {
    const progress = 1 - Math.max(0, ring.life / ring.maxLife);
    const curR = ring.startR + (ring.endR - ring.startR) * progress;
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - progress);
    ctx.strokeStyle = ring.color;
    ctx.lineWidth = ring.lineWidth * (1 - progress * 0.5);
    ctx.beginPath();
    ctx.arc(ring.x, ring.y, Math.max(1, curR), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 7. Particles
  for (const p of state.particles) {
    const alpha = Math.max(0, p.life / p.maxLife);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // 8. Projectiles: bullets, bombs, darts, homing missiles
  for (const b of state.bullets) {
    ctx.fillStyle = b.color || '#0F172A';
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
    ctx.fill();
  }

  for (const bomb of state.bombs) {
    const urgency = 1 - bomb.timeLeft / bomb.maxTime;
    const pulse = Math.sin(state.time * (10 + urgency * 24)) > 0;
    ctx.save();
    ctx.fillStyle = pulse ? '#EA580C' : '#1E293B';
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(bomb.x, bomb.y, bomb.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FEF08A';
    ctx.beginPath();
    ctx.arc(bomb.x, bomb.y, 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Wall-piercing sharp darts
  for (const d of state.darts) {
    ctx.save();
    ctx.translate(d.x, d.y);
    ctx.rotate(d.angle);
    ctx.fillStyle = '#EA580C';
    ctx.strokeStyle = '#7C2D12';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(8, 0);
    ctx.lineTo(-5, -3.2);
    ctx.lineTo(-2.5, 0);
    ctx.lineTo(-5, 3.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // BFS Homing missiles
  for (const m of state.missiles) {
    ctx.save();
    ctx.translate(m.x, m.y);
    ctx.rotate(m.angle);
    ctx.fillStyle = '#F97316';
    ctx.beginPath();
    ctx.moveTo(-7, -3);
    ctx.lineTo(-13 - Math.random() * 4, 0);
    ctx.lineTo(-7, 3);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#1E293B';
    ctx.beginPath();
    ctx.roundRect(-7, -3.5, 11, 7, 2);
    ctx.fill();
    ctx.fillStyle = '#E11D48';
    ctx.beginPath();
    ctx.moveTo(4, -3.5);
    ctx.lineTo(10, 0);
    ctx.lineTo(4, 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // 9. Tanks
  for (const t of state.tanks) {
    if (!t.alive) continue;
    drawTank(ctx, t, state.time);
  }

  // 10. Tank names & weapon badges
  for (const t of state.tanks) {
    if (!t.alive) continue;
    drawTankLabels(ctx, t, state.bombs.some((b) => b.ownerId === t.id));
  }

  // 11. Round End banner
  if (state.phase === 'roundEnd') {
    const alive = state.tanks.filter((t) => t.alive);
    const bannerY = 48;
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 2;
    const boxW = 380;
    const boxH = 56;
    ctx.beginPath();
    ctx.roundRect(width / 2 - boxW / 2, bannerY - boxH / 2, boxW, boxH, 10);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (alive.length === 1) {
      ctx.font = '800 18px Inter, system-ui, sans-serif';
      ctx.fillStyle = alive[0].color;
      ctx.fillText(`${alive[0].name.toUpperCase()} THẮNG VÒNG ${state.roundNumber}!`, width / 2, bannerY - 7);
    } else {
      ctx.font = '800 18px Inter, system-ui, sans-serif';
      ctx.fillStyle = '#0F172A';
      ctx.fillText(`VÒNG ${state.roundNumber} — HÒA!`, width / 2, bannerY - 7);
    }
    ctx.font = '600 11px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#64748B';
    ctx.fillText(`Chuyển sang bản đồ mới sau ${Math.max(0, state.roundEndTimer).toFixed(1)}s...`, width / 2, bannerY + 13);
    ctx.restore();
  }

  ctx.restore();
}

function drawTank(ctx, tank, time) {
  ctx.save();
  ctx.translate(tank.x, tank.y);

  // Brief invulnerability flicker after shield break
  if (tank.invulnTimer > 0 && Math.floor(time * 24) % 2 === 0) {
    ctx.globalAlpha = 0.55;
  }

  // Shield energy halo
  if (tank.shield) {
    const pulse = 1 + Math.sin(time * 7) * 0.06;
    ctx.save();
    ctx.strokeStyle = '#0284C7';
    ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(0, 0, (tank.radius + 7) * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Speed aura ring
  if (tank.speedTimer > 0) {
    ctx.save();
    ctx.strokeStyle = 'rgba(22, 163, 74, 0.55)';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(0, 0, tank.radius + 4, time * 5, time * 5 + Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  ctx.rotate(tank.angle);

  const bodyW = 24;
  const bodyH = 20;

  // Treads
  ctx.fillStyle = '#0F172A';
  ctx.beginPath();
  ctx.roundRect(-bodyW / 2 - 1, -bodyH / 2 - 2.5, bodyW + 2, 4.5, 1.5);
  ctx.roundRect(-bodyW / 2 - 1, bodyH / 2 - 2, bodyW + 2, 4.5, 1.5);
  ctx.fill();

  // Hull
  ctx.fillStyle = tank.color;
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.roundRect(-bodyW / 2, -bodyH / 2, bodyW, bodyH, 3.5);
  ctx.fill();
  ctx.stroke();

  // Barrel (colored accent when holding special weapon, charging railgun, or gatling active)
  const weaponColor = tank.railgunCharge > 0
    ? '#06B6D4'
    : tank.gatlingTimer > 0
    ? '#CA8A04'
    : tank.weapon
    ? ITEMS_META[tank.weapon]?.color || '#0F172A'
    : '#0F172A';
  ctx.fillStyle = weaponColor;
  ctx.beginPath();
  ctx.roundRect(2, -2.7, TANK_BARREL_LENGTH - 2, 5.4, 1.5);
  ctx.fill();

  // Turret dome
  ctx.fillStyle = tank.color;
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(0, 0, 6.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

function drawTankLabels(ctx, tank, hasFlyingBomb) {
  ctx.save();
  ctx.textAlign = 'center';

  // Player name above tank
  ctx.font = '700 11px Inter, system-ui, sans-serif';
  ctx.textBaseline = 'bottom';
  const nameY = tank.y - tank.radius - (tank.shield ? 10 : 6);
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.95)';
  ctx.strokeText(tank.name, tank.x, nameY);
  ctx.fillStyle = '#0F172A';
  ctx.fillText(tank.name, tank.x, nameY);

  // Weapon pill badge below tank
  let badgeText = null;
  let badgeColor = '#0F172A';
  if (tank.railgunCharge > 0) {
    badgeText = 'TỤ NĂNG LƯỢNG...';
    badgeColor = '#06B6D4';
  } else if (hasFlyingBomb) {
    badgeText = 'NỔ BOM';
    badgeColor = '#EA580C';
  } else if (tank.gatlingTimer > 0) {
    badgeText = `GATLING ${tank.gatlingTimer.toFixed(1)}s`;
    badgeColor = '#CA8A04';
  } else if (tank.weapon && ITEMS_META[tank.weapon]) {
    badgeText = ITEMS_META[tank.weapon].shortName;
    badgeColor = ITEMS_META[tank.weapon].color;
  }

  if (badgeText) {
    ctx.font = '800 9px Inter, system-ui, sans-serif';
    const textW = ctx.measureText(badgeText).width;
    const pillW = textW + 10;
    const pillH = 14;
    const pillY = tank.y + tank.radius + (tank.shield ? 10 : 6);

    ctx.fillStyle = badgeColor;
    ctx.beginPath();
    ctx.roundRect(tank.x - pillW / 2, pillY, pillW, pillH, 4);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, tank.x, pillY + pillH / 2 + 0.5);
  }

  ctx.restore();
}

function drawMapItem(ctx, item, time) {
  const meta = ITEMS_META[item.type];
  if (!meta) return;

  const bob = Math.sin(time * 4 + item.x * 0.05) * 1.5;
  const x = item.x;
  const y = item.y + bob;
  const size = 26;

  ctx.save();
  ctx.translate(x, y);

  // Soft shadow
  ctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
  ctx.beginPath();
  ctx.ellipse(0, size / 2 + 2 - bob, 11, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  // Crate box
  ctx.fillStyle = meta.bg;
  ctx.strokeStyle = meta.color;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.roundRect(-size / 2, -size / 2, size, size, 6);
  ctx.fill();
  ctx.stroke();

  // Distinct icon inside crate
  ctx.strokeStyle = meta.color;
  ctx.fillStyle = meta.color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (item.type) {
    case 'laser':
      ctx.beginPath();
      ctx.moveTo(-7, 6);
      ctx.lineTo(0, -6);
      ctx.lineTo(7, 3);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -6, 2.2, 0, Math.PI * 2);
      ctx.fill();
      break;

    case 'bomb':
      ctx.beginPath();
      ctx.arc(-1, 2, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(3, -3);
      ctx.quadraticCurveTo(6, -8, 8, -6);
      ctx.stroke();
      break;

    case 'gatling':
      ctx.beginPath();
      ctx.moveTo(-6, -4);
      ctx.lineTo(7, -4);
      ctx.moveTo(-6, 0);
      ctx.lineTo(7, 0);
      ctx.moveTo(-6, 4);
      ctx.lineTo(7, 4);
      ctx.stroke();
      break;

    case 'shield':
      ctx.beginPath();
      ctx.moveTo(0, -7.5);
      ctx.lineTo(6.5, -4.5);
      ctx.lineTo(5.5, 2.5);
      ctx.quadraticCurveTo(0, 7.5, 0, 7.5);
      ctx.quadraticCurveTo(0, 7.5, -5.5, 2.5);
      ctx.lineTo(-6.5, -4.5);
      ctx.closePath();
      ctx.stroke();
      break;

    case 'blink':
      ctx.beginPath();
      ctx.moveTo(2, -8);
      ctx.lineTo(-5, 1);
      ctx.lineTo(0, 1);
      ctx.lineTo(-2, 8);
      ctx.lineTo(5, -1);
      ctx.lineTo(0, -1);
      ctx.closePath();
      ctx.fill();
      break;

    case 'shotgun':
      for (const dy of [-5, 0, 5]) {
        ctx.beginPath();
        ctx.moveTo(-6, 0);
        ctx.lineTo(6, dy);
        ctx.stroke();
      }
      break;

    case 'missile':
      ctx.beginPath();
      ctx.moveTo(7, -7);
      ctx.lineTo(2, 4);
      ctx.lineTo(-1, 1);
      ctx.lineTo(-4, -2);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-3, 3);
      ctx.lineTo(-7, 7);
      ctx.stroke();
      break;

    case 'speed':
      ctx.beginPath();
      ctx.moveTo(-6, -5);
      ctx.lineTo(0, 0);
      ctx.lineTo(-6, 5);
      ctx.moveTo(0, -5);
      ctx.lineTo(6, 0);
      ctx.lineTo(0, 5);
      ctx.stroke();
      break;

    case 'railgun':
      // Twin parallel rails + glowing core beam
      ctx.beginPath();
      ctx.moveTo(-7, -4.5);
      ctx.lineTo(5, -4.5);
      ctx.moveTo(-7, 4.5);
      ctx.lineTo(5, 4.5);
      ctx.stroke();
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-6, 0);
      ctx.lineTo(8, 0);
      ctx.stroke();
      break;
  }

  ctx.restore();
}

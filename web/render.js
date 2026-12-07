import { clamp } from './physics.js';

export const viewHeight = 720;
export const zoom = 0.6;
const worldHeight = viewHeight / zoom;

function follow(map, x, y, worldWidth) {
  return {
    x: clamp(x - worldWidth / 2, 0, map.width - worldWidth),
    y: clamp(y - worldHeight / 2, 0, map.height - worldHeight),
  };
}

function interpolateSeed(flight, progress) {
  const { seed, previousSeed } = flight;
  if (flight.outcome) return seed;
  return {
    x: previousSeed.x + (seed.x - previousSeed.x) * progress,
    y: previousSeed.y + (seed.y - previousSeed.y) * progress,
    angle: previousSeed.angle + (seed.angle - previousSeed.angle) * progress,
  };
}

export function frame(context, image, columns, rows, index, x, y, width, height) {
  const w = image.width / columns;
  const h = image.height / rows;
  context.drawImage(image, index % columns * w, Math.floor(index / columns) * h, w, h, x, y, width, height);
}

function tile(context, graphic, gid, x, y, width = graphic?.w, height = graphic?.h) {
  if (!graphic) return;
  const { image, sx, sy, w, h } = graphic;
  if (gid >>> 28) {
    context.save();
    context.translate(x + width / 2, y + height / 2);
    context.scale(gid & 0x80000000 ? -1 : 1, gid & 0x40000000 ? -1 : 1);
    if (gid & 0x20000000) context.transform(0, -1, -1, 0, 0, 0);
    context.drawImage(image, sx, sy, w, h, -width / 2, -height / 2, width, height);
    context.restore();
  } else {
    context.drawImage(image, sx, sy, w, h, x, y, width, height);
  }
}

function scenery(context, map, camera, worldWidth, flight, foreground) {
  const time = flight?.sceneTime ?? 0;
  const windAge = flight ? flight.time - flight.lastWind : Infinity;
  const breeze = Math.max(0, 1 - windAge / 0.9);
  for (const object of map.scenery) {
    const { x, y, w, h, z, gid, type } = object;
    if (!flight && (object.name === 'parachute' || object.name === 'windarrow')) continue;
    if ((z > 0) !== foreground || x + w < camera.x || x > camera.x + worldWidth
        || y + h < camera.y || y > camera.y + worldHeight) continue;
    if (type === 'windskewable') {
      context.save();
      context.translate(x + w / 2, y + h);
      context.transform(1, 0, 0.16 * breeze * Math.sin(time * 18 + x) + 0.035 * Math.sin(time * 1.8 + x), 1, 0, 0);
      tile(context, object.tile, gid, -w / 2, -h);
      context.restore();
    } else if (type === 'windanimated' && windAge < 1.5) {
      tile(context, map.tiles.get(object.tile?.windGid) ?? object.tile, gid, x, y);
    } else {
      tile(context, object.tile, gid, x, y);
    }
  }
}

function terrain(context, map, camera, worldWidth) {
  const { size, columns, rows } = map;
  const left = Math.max(0, Math.floor(camera.x / size));
  const right = Math.min(columns - 1, Math.ceil((camera.x + worldWidth) / size));
  const top = Math.max(0, Math.floor(camera.y / size));
  const bottom = Math.min(rows - 1, Math.ceil((camera.y + worldHeight) / size));
  const { a: scaleX, d: scaleY } = context.getTransform();
  const snapX = x => camera.x + Math.round((x - camera.x) * scaleX) / scaleX;
  const snapY = y => camera.y + Math.round((y - camera.y) * scaleY) / scaleY;
  for (let row = top; row <= bottom; row++) {
    const y = snapY(row * size);
    const height = snapY((row + 1) * size) - y;
    for (let column = left; column <= right; column++) {
      const gid = map.gids[row * columns + column];
      if (!gid) continue;
      const x = snapX(column * size);
      const width = snapX((column + 1) * size) - x;
      tile(context, map.tiles.get(gid & 0x0fffffff), gid, x, y, width, height);
    }
  }
}

function drawBody(context, object) {
  if (object.removed) return;
  context.save();
  context.translate(object.x, object.y);
  context.rotate(object.angle);
  tile(context, object.tile, object.gid, -object.w / 2, -object.h / 2);
  context.restore();
}

function goalMarker(context, goal, time) {
  const x = goal.x + goal.w / 2;
  const y = goal.y - 103 + Math.sin(time * 3) * 7;
  context.fillStyle = '#fff3ba';
  context.beginPath();
  context.moveTo(x - 10, y);
  context.lineTo(x + 10, y);
  context.lineTo(x, y + 15);
  context.closePath();
  context.fill();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d', { alpha: false });
    this.camera = null;
    this.flakes = Array.from({ length: 42 }, () =>
      [Math.random(), Math.random() * viewHeight, 0.25 + Math.random() * 0.75]);
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const viewWidth = viewHeight * bounds.width / bounds.height;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (this.viewWidth !== viewWidth) this.camera = null;
    this.viewWidth = viewWidth;
    const width = Math.max(1, Math.round(bounds.width * ratio));
    const height = Math.max(1, Math.round(bounds.height * ratio));
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
  }

  draw(map, sprites, flight, progress, time, dt, trails, stroke, radar) {
    const viewWidth = this.viewWidth;
    if (!map || !viewWidth) return;
    const worldWidth = viewWidth / zoom;
    const ctx = this.context;
    ctx.setTransform(this.canvas.width / viewWidth, 0, 0, this.canvas.height / viewHeight, 0, 0);
    const pose = flight && interpolateSeed(flight, progress);
    const targetX = pose ? pose.x : map.goal.x - 440;
    const targetY = pose ? pose.y - 110 : map.goal.y - 300;
    const target = follow(map, targetX, targetY, worldWidth);
    if (!this.camera || !flight) this.camera = target;
    else {
      this.camera.x += (target.x - this.camera.x) * (1 - Math.exp(-dt * 7));
      this.camera.y += (target.y - this.camera.y) * (1 - Math.exp(-dt * 7));
    }
    const camera = this.camera;
    const sky = ctx.createLinearGradient(0, 0, 0, viewHeight);
    sky.addColorStop(0, map.season.sky[0]);
    sky.addColorStop(1, map.season.sky[1]);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, viewWidth, viewHeight);
    const backgroundWidth = viewHeight * map.background.width / map.background.height;
    const crop = Math.max(0, (backgroundWidth - viewWidth) / 2);
    const offset = -(camera.x * zoom * 0.32 + crop) % backgroundWidth;
    ctx.drawImage(map.background, offset, 0, backgroundWidth, viewHeight);
    if (offset + backgroundWidth < viewWidth) {
      ctx.drawImage(map.background, offset + backgroundWidth, 0, backgroundWidth, viewHeight);
    }

    ctx.save();
    ctx.scale(zoom, zoom);
    ctx.translate(-camera.x, -camera.y);
    terrain(ctx, map, camera, worldWidth);
    scenery(ctx, map, camera, worldWidth, flight, false);
    if (flight && sprites) this.drawFlight(ctx, flight, sprites, pose);
    scenery(ctx, map, camera, worldWidth, flight, true);
    if (flight && !flight.outcome) goalMarker(ctx, map.goal, flight.sceneTime);
    ctx.restore();

    if (map.seasonIndex === 2 && ![6, 13].includes(map.levelIndex) && sprites) {
      for (const [x, y, depth] of this.flakes) {
        const snowX = (x * viewWidth + time * 16 * depth) % viewWidth;
        const snowY = (y + time * 44 * depth) % viewHeight;
        ctx.globalAlpha = depth * 0.65;
        ctx.drawImage(sprites.snow, snowX, snowY, 12 * depth, 12 * depth);
      }
      ctx.globalAlpha = 1;
    }

    if (flight && !flight.outcome) {
      this.drawWind(ctx, trails, stroke, time);
      this.goalPointer(ctx, map.goal, camera);
      if (radar) this.drawRadar(ctx, flight);
    }
  }

  drawFlight(ctx, flight, sprites, pose) {
    for (const clog of flight.clogs) tile(ctx, clog.tile, clog.gid, clog.x, clog.y);
    for (const apple of flight.apples) drawBody(ctx, apple);
    for (const leaf of flight.leaves) drawBody(ctx, leaf);
    for (const butterfly of flight.butterflies) {
      const t = flight.sceneTime;
      ctx.save();
      ctx.translate(butterfly.x + Math.sin(t * 1.15 + butterfly.phase) * 52,
        butterfly.y + Math.sin(t * 1.7 + butterfly.phase) * 38 - 15);
      ctx.scale(0.36 + 0.64 * Math.abs(Math.cos(t * 16)), 1);
      tile(ctx, butterfly.tile, butterfly.gid, -butterfly.w / 2, -butterfly.h / 2);
      ctx.restore();
    }
    for (const bird of flight.birds) {
      ctx.save();
      ctx.translate(bird.x, bird.y);
      ctx.scale(bird.vx < 0 ? -1 : 1, 1);
      ctx.rotate(Math.atan2(bird.vy, Math.abs(bird.vx)));
      ctx.drawImage(sprites.bird, -64, -64, 128, 128);
      ctx.restore();
    }
    for (const coin of flight.coins) {
      const elapsed = flight.time - coin.pickedAt;
      if (elapsed > 0.32) continue;
      const visible = Number.isNaN(elapsed) ? 1 : 1 - elapsed / 0.32;
      const spin = (flight.sceneTime + coin.phase) % 4.5;
      const index = spin < 0.45 ? Math.floor(spin / 0.05) : 0;
      const radius = 64 * visible;
      ctx.globalAlpha = visible;
      frame(ctx, sprites.coin, 3, 3, index, coin.x - radius, coin.y - radius, radius * 2, radius * 2);
    }
    for (const particle of flight.particles) {
      ctx.save();
      ctx.translate(particle.x, particle.y);
      ctx.rotate(particle.angle);
      ctx.globalAlpha = 0.65 * (1 - (flight.time - particle.at) / 1.15);
      ctx.drawImage(sprites.petal, -15, -15, 30, 30);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    const { seed, outcome, sceneTime, endedAt, falling } = flight;
    const goal = flight.map.goal;
    if (outcome?.success) {
      const size = 150 * Math.min(1, (sceneTime - endedAt) / 0.8);
      ctx.drawImage(sprites.flower, seed.x - size / 2, goal.y + goal.h - size, size, size);
    } else {
      const elapsed = outcome ? sceneTime - endedAt : 0;
      const sprite = outcome ? 2 : seed.grounded ? 3 : falling > 2 ? 4 : falling > 0.24 ? 1 : 0;
      const bob = !flight.started ? Math.sin(sceneTime * 3) * 6 : 0;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - elapsed * 1.5);
      ctx.translate(pose.x, pose.y + bob + (outcome?.reason === 'water' ? elapsed * 85 : 0));
      ctx.rotate(pose.angle + (outcome?.reason === 'web' ? Math.sin(elapsed * 30) * 0.13 : elapsed * 3));
      ctx.scale(seed.facing, 1);
      ctx.drawImage(sprites.seedFrames[sprite], -64, -64, 128, 128);
      ctx.restore();
    }

    ctx.font = 'bold 38px system-ui';
    ctx.textAlign = 'center';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#483421';
    ctx.fillStyle = '#fff2af';
    for (const { x, y, text, at } of flight.popups) {
      const age = flight.time - at;
      ctx.globalAlpha = 1 - age / 0.75;
      ctx.strokeText(text, x, y - 38 - age * 80);
      ctx.fillText(text, x, y - 38 - age * 80);
    }
    ctx.globalAlpha = 1;
  }

  drawWind(ctx, trails, stroke, time) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const { points, at } of stroke ? [...trails, { points: stroke, at: time }] : trails) {
      if (points.length < 2) continue;
      const alpha = Math.max(0, 1 - (time - at) / 0.55);
      ctx.globalAlpha = alpha * 0.75;
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
      ctx.lineWidth = 8;
      ctx.strokeStyle = '#309cdd';
      ctx.stroke();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#f1fcff';
      ctx.stroke();
    }
    ctx.restore();
  }

  goalPointer(ctx, goal, camera) {
    const viewWidth = this.viewWidth;
    const x = (goal.x + goal.w / 2 - camera.x) * zoom;
    const y = (goal.y - 70 - camera.y) * zoom;
    if (x > 28 && x < viewWidth - 28 && y > 18 && y < viewHeight - 32) return;
    const px = clamp(x, 35, viewWidth - 35);
    const py = clamp(y, 105, viewHeight - 35);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(Math.atan2(y - py, x - px));
    ctx.fillStyle = '#253b2e';
    ctx.strokeStyle = '#fff3ba';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 19, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fff3ba';
    ctx.beginPath();
    ctx.moveTo(9, 0);
    ctx.lineTo(-5, -7);
    ctx.lineTo(-5, 7);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  drawRadar(ctx, flight) {
    const map = flight.map;
    const width = 211;
    const height = Math.min(106, width * map.height / map.width);
    const left = this.viewWidth - width - 30;
    const top = 110;
    ctx.save();
    ctx.fillStyle = '#162d40e8';
    ctx.beginPath();
    ctx.roundRect(left - 10, top - 10, width + 20, height + 20, 12);
    ctx.fill();
    const draw = (x, y, w, h, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(left + x / map.width * width, top + y / map.height * height,
        Math.max(2, w / map.width * width), Math.max(2, h / map.height * height));
    };
    for (const wall of map.walls) draw(wall.x, wall.y, wall.w, wall.h, '#637d8e');
    for (const coin of flight.coins) {
      if (coin.pickedAt === undefined) draw(coin.x, coin.y, 92, 92, '#ffd572');
    }
    draw(map.goal.x, map.goal.y, map.goal.w, 145, '#9af8a3');
    draw(flight.seed.x, flight.seed.y, 140, 140, 'white');
    ctx.restore();
  }
}

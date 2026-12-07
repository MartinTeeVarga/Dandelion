export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const gravity = 314;
const seedBody = { left: 28, right: 28, top: 16, bottom: 61 };

function intersects(body, shape, box) {
  return body.x + shape.right > box.x && body.x - shape.left < box.x + box.w
    && body.y + shape.bottom > box.y && body.y - shape.top < box.y + box.h;
}

function circleHits(body, shape, x, y, radius) {
  const dx = x - clamp(x, body.x - shape.left, body.x + shape.right);
  const dy = y - clamp(y, body.y - shape.top, body.y + shape.bottom);
  return dx * dx + dy * dy < radius * radius;
}

function move(body, shape, walls, dt) {
  body.x += body.vx * dt;
  if (body.vx) {
    for (const wall of walls) {
      if (!intersects(body, shape, wall)) continue;
      body.x = body.vx > 0 ? wall.x - shape.right : wall.x + wall.w + shape.left;
      body.vx *= wall.bounce ? -0.92 : -0.12;
      break;
    }
  }
  const beforeY = body.y;
  body.y += body.vy * dt;
  for (const wall of walls) {
    if (!intersects(body, shape, wall)) continue;
    const fromAbove = beforeY + shape.bottom <= wall.y + 3;
    const fromBelow = beforeY - shape.top >= wall.y + wall.h - 3;
    if (fromAbove && body.vy >= 0) {
      body.y = wall.y - shape.bottom;
      body.vx *= wall.bounce ? 1 : Math.exp(-dt * 12);
      body.vy = wall.bounce ? -Math.max(540, body.vy * 0.92) : 0;
      return !wall.bounce;
    }
    if (fromBelow && body.vy < 0) {
      body.y = wall.y + wall.h + shape.top;
      body.vy *= wall.bounce ? -0.92 : -0.12;
      return false;
    }
  }
  return false;
}

function createBody(object) {
  return {
    ...object, x: object.x + object.w / 2, y: object.y + object.h / 2,
    vx: 0, vy: 0, angle: 0, phase: Math.random() * Math.PI * 2,
  };
}

export class Flight {
  constructor(map, onEffect, onFinish) {
    this.map = map;
    this.effect = onEffect;
    this.finish = onFinish;
    this.seed = { x: map.start.x, y: map.start.y, vx: 0, vy: 0, angle: 0, facing: 1, grounded: false };
    this.previousSeed = { x: this.seed.x, y: this.seed.y, angle: this.seed.angle };
    this.walls = map.walls.map(wall => ({
      ...wall, w: Math.max(1, wall.w), h: Math.max(1, wall.h), bounce: wall.type === 'elastic',
    }));
    this.coins = map.coins.map(createBody);
    this.traps = map.specials.filter(object => object.name === 'swallow').map(object => ({ ...object, triggered: false }));
    this.birds = [];
    this.apples = map.specials.filter(object => object.name === 'apple').map(createBody);
    this.butterflies = map.specials.filter(object => object.name === 'butterfly').map(createBody);
    this.clogs = map.specials.filter(object => object.name === 'clog');
    this.leaves = map.leaves.map(createBody);
    this.walls.push(...this.clogs);
    this.breezes = [];
    this.particles = [];
    this.popups = [];
    this.time = 0;
    this.sceneTime = 0;
    this.lastWind = -4;
    this.started = false;
    this.count = 0;
    this.combo = 0;
    this.score = 0;
    this.falling = 0;
    this.timeLimit = map.seasonIndex === 2 ? this.coins.length + map.columns + map.levelIndex * 2 : null;
  }

  blow(points, zoom, minimumLength = 13) {
    const length = points.slice(1).reduce((total, point, i) =>
      total + Math.hypot(point.x - points[i].x, point.y - points[i].y), 0);
    if (length < minimumLength || this.outcome) return false;

    const duration = clamp((points.at(-1).time - points[0].time) / 1000, 0.09, 0.55);
    const strength = 2.5 * Math.min(1, 650 / length) / zoom;
    let travelled = 0;
    for (let i = 1; i < points.length; i++) {
      const dx = points[i].x - points[i - 1].x;
      const dy = points[i].y - points[i - 1].y;
      this.breezes.push({ x: dx * strength, y: dy * strength, at: this.time + duration * travelled / length });
      travelled += Math.hypot(dx, dy);
    }
    this.started = true;
    this.combo = 0;
    this.lastWind = this.time;
    this.effect('wind', 1 + Math.floor(Math.random() * 2));
    return true;
  }

  end(success, reason) {
    this.outcome = { success, reason };
    this.endedAt = this.sceneTime;
    this.finish(this.outcome);
  }

  tick(dt) {
    this.sceneTime += dt;
    if (!this.started || this.outcome) return;
    this.time += dt;
    if (this.timeLimit !== null && this.time >= this.timeLimit) {
      this.end(false, 'frozen');
      return;
    }

    const seed = this.seed;
    this.previousSeed.x = seed.x;
    this.previousSeed.y = seed.y;
    this.previousSeed.angle = seed.angle;
    let windX = 0;
    let windY = 0;
    this.breezes = this.breezes.filter(gust => {
      if (this.time < gust.at) return true;
      windX += gust.x;
      windY += gust.y;
      return false;
    });
    seed.vx = clamp((seed.vx + windX) * Math.exp(-dt), -1450, 1450);
    seed.vy = clamp((seed.vy + windY + gravity * dt) * Math.exp(-dt), -1450, 1450);
    const previousY = seed.y;
    seed.grounded = move(seed, seedBody, this.walls, dt);
    if (seed.x < seedBody.left || seed.x > this.map.width - seedBody.right) {
      seed.x = clamp(seed.x, seedBody.left, this.map.width - seedBody.right);
      seed.vx *= -0.1;
    }
    if (seed.y < seedBody.top) {
      seed.y = seedBody.top;
      seed.vy = Math.max(0, seed.vy);
    }
    if (Math.abs(seed.vx) > 22) seed.facing = Math.sign(seed.vx);
    seed.angle += (clamp(seed.vx / 1600, -0.65, 0.65) - seed.angle) * Math.min(1, dt * 12);
    this.falling = seed.vy > 15 ? this.falling + dt : 0;

    if ((windX || windY) && this.particles.length < 85) {
      this.particles.push({
        x: seed.x + (Math.random() - 0.5) * 95, y: seed.y - 9,
        vx: -seed.vx * 0.16 + (Math.random() - 0.5) * 55,
        vy: -30 - Math.random() * 28, angle: Math.random() * Math.PI, at: this.time,
      });
    }
    this.particles = this.particles.filter(particle => this.time - particle.at < 1.15);
    for (const particle of this.particles) {
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.angle += dt;
    }

    for (const coin of this.coins) {
      if (coin.pickedAt === undefined && circleHits(seed, seedBody, coin.x, coin.y, 47)) {
        coin.pickedAt = this.time;
        this.score += 10 * ++this.combo;
        this.count++;
        this.popups.push({ x: coin.x, y: coin.y, text: `+${10 * this.combo}`, at: this.time });
        this.effect('pickup', Math.min(this.combo, 5));
      }
    }
    this.popups = this.popups.filter(popup => this.time - popup.at < 0.75);

    const hazard = this.map.hazards.find(box => intersects(seed, seedBody, box));
    if (hazard || seed.y + seedBody.bottom >= this.map.height) {
      this.end(false, hazard?.name || 'lost');
      return;
    }
    const goal = this.map.goal;
    if (seed.y >= previousY && seed.y < goal.y && intersects(seed, seedBody, { ...goal, h: goal.h + 1 })) {
      this.end(true);
      return;
    }

    this.updateSpecials(dt, windX, windY);
  }

  updateSpecials(dt, windX, windY) {
    const seed = this.seed;
    for (const trap of this.traps) {
      if (trap.triggered || !intersects(seed, seedBody, trap)) continue;
      trap.triggered = true;
      const side = seed.vx > -30 ? 1 : -1;
      const x = clamp(seed.x + side * 630, 48, this.map.width - 48);
      const y = clamp(seed.y - 240, 48, this.map.height - 48);
      const distance = Math.hypot(seed.x - x, seed.y - y) || 1;
      this.birds.push({ x, y, vx: 1020 * (seed.x - x) / distance, vy: 1020 * (seed.y - y) / distance, age: 0 });
      this.effect('swallow', 1 + Math.floor(Math.random() * 2));
    }
    for (const bird of this.birds) {
      bird.x += bird.vx * dt;
      bird.y += bird.vy * dt;
      bird.age += dt;
      if (circleHits(seed, seedBody, bird.x, bird.y, 42)) {
        this.end(false, 'swallow');
        return;
      }
    }
    this.birds = this.birds.filter(bird => bird.age < 2.1 && bird.x > -128 && bird.x < this.map.width + 128);

    for (const apple of this.apples) {
      if (apple.removed) continue;
      const radius = Math.min(apple.w, apple.h) * 0.36;
      const shape = { left: radius, right: radius, top: radius, bottom: radius };
      apple.vy += gravity * dt;
      apple.angle += apple.vx * dt / radius;
      apple.vx *= Math.exp(-dt * 0.8);
      move(apple, shape, this.walls, dt);
      if (circleHits(seed, seedBody, apple.x, apple.y, radius)) {
        const side = seed.x < apple.x ? -1 : 1;
        apple.vx = seed.vx * 0.7 - side * 135;
        seed.vx = seed.vx * 0.4 + side * 155;
        if (seed.y + 15 < apple.y) seed.vy = Math.min(-135, -Math.abs(seed.vy) * 0.35);
      }
      const hazard = this.map.hazards.find(box => intersects(apple, shape, box));
      if (hazard?.name === 'water') apple.vy *= Math.exp(-dt * 7);
      if (hazard?.name === 'web' || apple.y > this.map.height + 128) apple.removed = true;
    }

    for (const leaf of this.leaves) {
      if (leaf.removed) continue;
      const radius = leaf.w * 0.24;
      leaf.vx = (leaf.vx + windX * 0.23 + Math.sin(this.time * 2 + leaf.phase) * dt * 55) * Math.exp(-dt);
      leaf.vy = (leaf.vy + windY * 0.23 + dt * 49) * Math.exp(-dt);
      leaf.angle += (0.6 + leaf.vx * 0.02) * dt;
      const shape = { left: radius, right: radius, top: radius, bottom: radius };
      move(leaf, shape, this.walls, dt);
      if (leaf.y > this.map.height || this.map.hazards.some(box => intersects(leaf, shape, box))) leaf.removed = true;
    }
  }
}

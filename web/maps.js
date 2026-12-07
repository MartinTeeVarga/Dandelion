export const seasons = [
  { title: 'Summer', id: 'SUMMER', sky: ['#54a5df', '#b9e3fc'] },
  { title: 'Autumn', id: 'AUTUMN', sky: ['#d85c2e', '#ffae59'] },
  { title: 'Winter', id: 'WINTER', sky: ['#264a9c', '#81b5e9'] },
];
export const levelsPerSeason = 21;
export const assets = new URL('../assets/', import.meta.url);

const images = new Map();

export function loadImage(path, transparentColor) {
  if (!images.has(path)) {
    images.set(path, (async () => {
      const image = new Image();
      image.src = new URL(path, assets);
      await image.decode();
      if (!transparentColor) return image;

      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      const color = Number.parseInt(transparentColor, 16);
      const data = pixels.data;
      let changed = false;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] && ((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]) === color) {
          data[i + 3] = 0;
          changed = true;
        }
      }
      if (!changed) return image;
      context.putImageData(pixels, 0, 0);
      return canvas;
    })().catch(error => {
      images.delete(path);
      throw error;
    }));
  }
  return images.get(path);
}

const number = (node, attribute) => Number(node.getAttribute(attribute) ?? 0);
const property = (node, name) => node.querySelector(`:scope > properties > property[name="${name}"]`)?.getAttribute('value');

async function tileLayer(layer) {
  const bytes = Uint8Array.from(atob(layer.textContent.replace(/\s/g, '')), character => character.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  const data = new DataView(await new Response(stream).arrayBuffer());
  return Array.from({ length: data.byteLength / 4 }, (_, index) => data.getUint32(index * 4, true));
}

async function readTileset(node) {
  const source = node.querySelector('image');
  const path = source.getAttribute('source');
  const image = await loadImage(path, source.getAttribute('trans'));
  const w = number(node, 'tilewidth');
  const h = number(node, 'tileheight');
  const spacing = number(node, 'spacing');
  const margin = number(node, 'margin');
  return {
    image, path, w, h, spacing, margin, first: number(node, 'firstgid'),
    columns: Math.floor((image.width - 2 * margin + spacing) / (w + spacing)),
    rows: Math.floor((image.height - 2 * margin + spacing) / (h + spacing)),
  };
}

function tilesFor(tilesets) {
  const tiles = new Map();
  for (const { image, path, w, h, spacing, margin, first, columns, rows } of tilesets) {
    const mushroomSheet = /^gfx\/w[12]\/objects-animated\.png$/.test(path);
    for (let i = 0; i < columns * rows; i++) {
      const tile = {
        image, w, h, sx: margin + i % columns * (w + spacing),
        sy: margin + Math.floor(i / columns) * (h + spacing),
      };
      if (mushroomSheet && i < 4) {
        // The brown and red mushrooms each have a row of two poses.
        tile.mushroom = i < 2 ? 'brown' : 'red';
        tile.windGid = first + (i % 2 === 0 ? i + 1 : i);
      }
      tiles.set(first + i, tile);
    }
  }
  return tiles;
}

function collisionLayers(groups, scenery) {
  const walls = [...(groups.wall ?? [])];
  const hazards = [...(groups.death ?? [])];
  const mushrooms = scenery.filter(object => object.tile?.mushroom);
  const centerX = object => object.x + object.w / 2;

  for (const box of groups.elastic ?? []) {
    const matches = mushrooms.filter(object =>
      object.x < box.x + box.w && object.x + object.w > box.x &&
      object.y < box.y + box.h && object.y + object.h > box.y);
    if (!matches.length) {
      walls.push(box);
      continue;
    }
    matches.sort((a, b) => centerX(a) - centerX(b));
    // Some maps use one elastic rectangle for an entire row of mushrooms.
    let left = box.x;
    for (const [index, mushroom] of matches.entries()) {
      const next = matches[index + 1];
      const color = mushroom.tile.mushroom;
      if (next?.tile.mushroom === color) continue;
      const right = next ? Math.min(box.x + box.w, (centerX(mushroom) + centerX(next)) / 2) : box.x + box.w;
      if (right <= left) continue;
      const bounds = { ...box, x: left, w: right - left };
      if (color === 'red') hazards.push({ ...bounds, name: 'mushroom', type: 'death' });
      else walls.push(bounds);
      left = right;
    }
  }
  return { walls, hazards };
}

export async function loadLevel(seasonIndex, levelIndex) {
  const season = seasons[seasonIndex];
  const name = `${season.id}-L${levelIndex}`;
  const response = await fetch(new URL(`${name}.tmx`, assets));
  if (!response.ok) throw new Error(`Could not load ${name} (${response.status}).`);
  const xml = new DOMParser().parseFromString(await response.text(), 'application/xml');
  const map = xml.documentElement;
  if (map.localName !== 'map') throw new Error(`Invalid map: ${name}.`);

  const [tilesets, gids, background] = await Promise.all([
    Promise.all([...map.querySelectorAll('tileset')].map(readTileset)),
    tileLayer(map.querySelector('layer > data')),
    loadImage(`gfx/w${seasonIndex + 1}/background.png`),
  ]);
  const columns = number(map, 'width');
  const rows = number(map, 'height');
  const size = number(map, 'tilewidth');
  if (gids.length !== columns * rows) throw new Error(`Wrong tile count in ${name}.`);
  const tiles = tilesFor(tilesets);
  const groups = {};
  const scenery = [];
  for (const group of map.querySelectorAll('objectgroup')) {
    const type = property(group, 'type');
    const z = Number(property(group, 'zIndex') ?? 0);
    const objects = [...group.querySelectorAll('object')].map(node => {
      const gid = number(node, 'gid');
      const tile = tiles.get(gid & 0x0fffffff);
      const x = number(node, 'x');
      const y = number(node, 'y');
      const name = node.getAttribute('name')?.toLowerCase() ?? '';
      if (tile) return { gid, tile, x, y: y - tile.h, w: tile.w, h: tile.h, name, z, type };
      return { x, y, w: number(node, 'width'), h: number(node, 'height'), name, z, type };
    });
    if (type === 'decorations' || type === 'windanimated' || type === 'windskewable') {
      scenery.push(...objects);
    } else {
      (groups[type] ??= []).push(...objects);
    }
  }
  return {
    season, seasonIndex, levelIndex, background, columns, rows, size, tiles, gids,
    width: columns * size, height: rows * size,
    start: groups.start[0], goal: groups.end[0], scenery,
    coins: groups.coins ?? [],
    ...collisionLayers(groups, scenery),
    specials: groups.special ?? [], leaves: groups.physics ?? [],
  };
}

const spriteNames = {
  seed: 'dandelion', coin: 'coin', flower: 'dandelion-flower', petal: 'dandelion-particle',
  bird: 'swallow', snow: 'snow-particle', stars: 'stars',
};

export async function loadSprites() {
  const images = await Promise.all(Object.entries(spriteNames).map(async ([key, file]) =>
    [key, await loadImage(`gfx/wx/${file}.png`)]));
  const { seed, ...sprites } = Object.fromEntries(images);

  // Copy each pose into its own image so scaling cannot sample adjacent poses.
  const width = seed.width / 2;
  const height = seed.height / 3;
  const seedFrames = Array.from({ length: 6 }, (_, index) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(seed, index % 2 * width, Math.floor(index / 2) * height, width, height, 0, 0, width, height);
    return canvas;
  });
  return { ...sprites, seedFrames };
}

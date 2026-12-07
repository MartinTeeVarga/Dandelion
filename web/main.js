import { assets, levelsPerSeason, loadLevel, loadSprites, seasons } from './maps.js';
import { Flight } from './physics.js';
import { Renderer, viewHeight, zoom } from './render.js';
import { GameAudio } from './audio.js';

const byId = id => document.getElementById(id);
const game = byId('game');
const canvas = byId('landscape');
const renderer = new Renderer(canvas);
new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();

const storageKey = 'mr-dandelion-browser-v1';
function readSave() {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(data?.progress)) return data;
  } catch {
    // The game can still run when storage is disabled.
  }
  return { muted: false, progress: [] };
}

const save = readSave();
function writeSave() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(save));
  } catch {
    // Keep progress for the current session.
  }
}
const audio = new GameAudio(save.muted);
const totalLevels = levelsPerSeason * seasons.length;
const nextUnfinished = () => Array.from({ length: totalLevels }, (_, i) => i).find(i => !save.progress[i]) ?? totalLevels - 1;
const unlocked = index => index === 0 || Boolean(save.progress[index - 1]);
const gfx = file => new URL(`gfx/wx/${file}.png`, assets).href;
const make = (tag, className, content) => {
  const element = document.createElement(tag);
  element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
};

let mode = 'home';
let seasonIndex = 0;
let levelIndex = 0;
let backMap;
let sprites;
let flight;
let lastAttempt = 0;
let pointerId = null;
let stroke = null;
let trails = [];
let radar = false;
let lastFrame = performance.now() / 1000;
let clock = lastFrame;
const physicsStep = 1 / 120;
let accumulator = 0;
let reportAt = Infinity;
let lastHUD;
let restoreFocus;

function showScreen(screen) {
  mode = screen;
  byId('home').hidden = screen !== 'home';
  byId('levels').hidden = screen !== 'levels';
  byId('hud').hidden = screen !== 'playing';
  byId('overlay').hidden = !['paused', 'loading', 'error', 'result'].includes(screen);
  byId('gesture-tip').hidden = screen !== 'playing' || flight.started || flight.map.levelIndex !== 0;
  game.classList.toggle('in-flight', Boolean(flight) && screen !== 'home' && screen !== 'levels');
}

function click() {
  audio.activate();
  audio.effect('menu-click');
}

function trackEvent(name) {
  try {
    window.umami?.track(name)?.catch(() => {});
  } catch {
    // Keep the game running if the tracker fails.
  }
}

function showHome() {
  lastAttempt++;
  flight = undefined;
  showScreen('home');
  audio.track('wx-menu');
  byId('play').textContent = nextUnfinished() > 0 ? 'Continue' : 'Play';
}

function starStrip(element, count) {
  element.replaceChildren(...Array.from({ length: 3 }, (_, star) =>
    make('span', star < count ? 'star earned' : 'star')));
  element.setAttribute('aria-hidden', 'true');
}

function showLevels(index, focus = false) {
  lastAttempt++;
  flight = undefined;
  seasonIndex = index;
  showScreen('levels');
  audio.track('wx-menu');
  const first = index * levelsPerSeason;
  const cleared = save.progress.slice(first, first + levelsPerSeason).filter(Boolean).length;
  byId('season-progress').textContent = `${cleared} of ${levelsPerSeason} cleared`;
  byId('seasons').replaceChildren(...seasons.map((season, i) => {
    const button = make('button', `button glass${i === index ? ' active' : ''}`, season.title);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(i === index));
    button.onclick = () => {
      click();
      showLevels(i, true);
    };
    return button;
  }));

  const items = Array.from({ length: levelsPerSeason }, (_, i) => {
    const id = first + i;
    const available = unlocked(id);
    const record = save.progress[id];
    const button = make('button', `level${id === nextUnfinished() ? ' current' : ''}`);
    button.type = 'button';
    button.disabled = !available;
    button.append(make('span', 'level-number', String(i + 1).padStart(2, '0')));
    if (available) {
      const stars = make('span', 'stars');
      starStrip(stars, record?.stars ?? 0);
      button.append(stars);
    } else {
      const lock = make('img', 'lock');
      lock.alt = '';
      lock.src = gfx('lock');
      button.append(lock);
    }
    const description = record ? `, ${record.stars} stars, best score ${record.score}` : available ? '' : ', locked';
    button.setAttribute('aria-label', `${seasons[index].title} level ${i + 1}${description}`);
    button.onclick = () => {
      click();
      startLevel(id);
    };
    return button;
  });
  byId('level-grid').replaceChildren(...items);
  if (focus) byId('seasons').children[index].focus();
}

function panel(screen, { kicker, title, detail = '', art, result, buttons = [] }) {
  showScreen(screen);
  byId('overlay-kicker').textContent = kicker;
  byId('overlay-title').textContent = title;
  byId('overlay-copy').textContent = detail;
  byId('overlay-copy').hidden = !detail;
  const image = byId('result-art');
  image.hidden = !art;
  if (art) image.src = gfx(art);
  byId('result-stats').hidden = !result;
  if (result) {
    starStrip(byId('result-stars'), result.stars);
    byId('result-numbers').textContent = `${result.coins} coins · ${result.score} points · ${result.stars} / 3 stars`;
  }
  byId('overlay-actions').replaceChildren(...buttons.map(([name, action], i) => {
    const button = make('button', `button ${i === 0 ? 'primary' : 'glass'}`, name);
    button.type = 'button';
    button.onclick = () => {
      click();
      action();
    };
    return button;
  }));
  if (buttons.length) byId('overlay-actions').firstElementChild.focus({ preventScroll: true });
}

function updateHUD() {
  const seconds = flight.timeLimit === null ? null : Math.max(0, Math.ceil(flight.timeLimit - flight.time));
  const signature = [flight.count, flight.score, seconds, flight.started].join('/');
  if (lastHUD === signature) return;
  lastHUD = signature;
  byId('coins').textContent = `${flight.count} / ${flight.coins.length}`;
  byId('score').textContent = flight.score;
  byId('timer-chip').hidden = seconds === null;
  if (seconds !== null) {
    byId('timer').textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    byId('timer-chip').classList.toggle('urgent', seconds <= 10);
  }
  byId('gesture-tip').hidden = flight.started || levelIndex !== 0;
}

let spritesReady;
function getSprites() {
  spritesReady ??= loadSprites().catch(error => {
    spritesReady = undefined;
    throw error;
  });
  return spritesReady;
}

async function startLevel(index) {
  const attempt = ++lastAttempt;
  seasonIndex = Math.floor(index / levelsPerSeason);
  levelIndex = index % levelsPerSeason;
  const stage = `${seasons[seasonIndex].title} · Level ${levelIndex + 1}`;
  audio.track(`w${seasonIndex + 1}-${1 + Math.floor(Math.random() * 2)}`);
  clearStroke();
  reportAt = Infinity;
  radar = false;
  byId('radar').setAttribute('aria-pressed', 'false');
  panel('loading', { kicker: stage, title: 'Loading level…' });
  try {
    const [map, loadedSprites] = await Promise.all([loadLevel(seasonIndex, levelIndex), getSprites()]);
    if (attempt !== lastAttempt) return;
    sprites = loadedSprites;
    flight = new Flight(map, (name, variation) => audio.effect(`game-${name}-${variation}`), finish);
    accumulator = 0;
    renderer.camera = null;
    lastHUD = undefined;
    byId('stage').textContent = stage;
    showScreen('playing');
    updateHUD();
    byId('announcer').textContent = `${stage}. Drag and release to blow wind.`;
    if (document.hidden) pause();
  } catch (error) {
    if (attempt !== lastAttempt) return;
    console.error(error);
    panel('error', {
      kicker: stage, title: 'Level unavailable',
      detail: 'The level assets could not be loaded. Try again or return to the level menu.',
      buttons: [['Try again', () => startLevel(index)], ['Choose a level', () => showLevels(seasonIndex)]],
    });
  }
}

const failureText = {
  web: ['Caught in a web', 'Draw a gust around the webs to keep your seed moving.'],
  water: ['Into the water', 'Draw an upward gust to give the seed more lift.'],
  mushroom: ['Poisonous mushroom', 'Bounce off brown mushrooms and steer clear of red ones.'],
  swallow: ['Caught by a swallow', 'Change direction when you hear a swallow.'],
  frozen: ['Time’s up', 'Reach fertile soil before the Winter timer runs out.'],
  lost: ['Lost to the wind', 'Keep the seed above the bottom of the level.'],
};

function finish(outcome) {
  clearStroke();
  byId('hud').hidden = true;
  byId('gesture-tip').hidden = true;
  if (outcome.success) {
    trackEvent('level_completed');
    audio.effect('game-level-completed');
    audio.track('wx-level-completed', false);
  } else {
    audio.effect('game-over');
    audio.track(null);
  }
  reportAt = flight.sceneTime + (outcome.success ? 1.05 : 0.8);
}

function showResult() {
  reportAt = Infinity;
  const { outcome, coins, score, count } = flight;
  const index = seasonIndex * levelsPerSeason + levelIndex;
  const kicker = `${seasons[seasonIndex].title} · Level ${levelIndex + 1}`;
  const retry = ['Retry', () => startLevel(index)];
  const levels = ['Choose a level', () => showLevels(seasonIndex)];
  if (!outcome.success) {
    const [title, detail] = failureText[outcome.reason] ?? failureText.lost;
    audio.effect('game-success-1');
    panel('result', { kicker, title, detail, buttons: [retry, levels] });
    return;
  }

  const stars = [10, 15.1, 20.1].filter(rate => score >= Math.round(coins.length * rate)).length;
  const record = save.progress[index];
  save.progress[index] = { score: Math.max(score, record?.score ?? 0), stars: Math.max(stars, record?.stars ?? 0) };
  writeSave();
  audio.effect('game-success-1');
  setTimeout(() => {
    if (mode === 'result' && flight?.outcome === outcome) audio.effect('game-success-2');
  }, 420);
  const next = ['Next level', () => startLevel(index + 1)];
  panel('result', {
    kicker, title: 'Seed planted!', art: 'dandelion-flower',
    result: { coins: `${count} / ${coins.length}`, stars, score },
    detail: index === totalLevels - 1 ? 'You cleared the final level.' : '',
    buttons: index < totalLevels - 1 ? [next, retry, levels] : [levels, retry],
  });
}

function pause() {
  if (mode !== 'playing' || flight.outcome) return;
  restoreFocus = document.activeElement;
  clearStroke();
  panel('paused', {
    kicker: `${seasons[seasonIndex].title} · Level ${levelIndex + 1}`, title: 'Paused',
    buttons: [
      ['Resume', resume], ['Restart', () => startLevel(seasonIndex * levelsPerSeason + levelIndex)],
      ['Choose a level', () => showLevels(seasonIndex)],
    ],
  });
}

function resume() {
  showScreen('playing');
  if (restoreFocus && !restoreFocus.hidden) restoreFocus.focus({ preventScroll: true });
}

function updateSoundButton() {
  byId('mute').setAttribute('aria-pressed', String(audio.muted));
  byId('sound-label').textContent = audio.muted ? 'Sound off' : 'Sound on';
}

function clearStroke() {
  if (pointerId !== null && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
  pointerId = null;
  stroke = null;
  trails = [];
}

function point(event, bounds) {
  const scale = viewHeight / bounds.height;
  return {
    x: (event.clientX - bounds.left) * scale,
    y: (event.clientY - bounds.top) * scale,
    time: event.timeStamp,
  };
}

function addPoint(event, bounds, minSpacing = 2) {
  const next = point(event, bounds);
  const previous = stroke.at(-1);
  if (Math.hypot(next.x - previous.x, next.y - previous.y) <= minSpacing * viewHeight / bounds.height) return;
  if (stroke.length >= 128) stroke = stroke.filter((_, index) => index % 2 === 0);
  stroke.push(next);
}

function finishStroke(event) {
  const bounds = canvas.getBoundingClientRect();
  if (event) addPoint(event, bounds, 0);
  const minimumLength = 6 * viewHeight / bounds.height;
  if (flight.blow(stroke, zoom, minimumLength)) trails.push({ points: stroke, at: clock });
  pointerId = null;
  stroke = null;
}

canvas.addEventListener('pointerdown', event => {
  if (mode !== 'playing' || flight.outcome || event.button !== 0) return;
  if (pointerId !== null && pointerId !== event.pointerId) return;
  audio.activate();
  event.preventDefault();
  pointerId = event.pointerId;
  stroke = [point(event, canvas.getBoundingClientRect())];
  try {
    canvas.setPointerCapture(pointerId);
  } catch {
    // The window listeners still receive pointer events within the page.
  }
});

window.addEventListener('pointermove', event => {
  if (event.pointerId !== pointerId) return;
  if (event.pointerType === 'mouse' && !(event.buttons & 1)) {
    // A mouse button chord can release the primary button without pointerup.
    finishStroke(event.button === 0 ? event : null);
    return;
  }
  const bounds = canvas.getBoundingClientRect();
  const samples = event.getCoalescedEvents?.();
  for (const sample of samples ?? []) addPoint(sample, bounds);
  addPoint(event, bounds);
}, true);

window.addEventListener('pointerup', event => {
  if (event.pointerId === pointerId) finishStroke(event);
}, true);

window.addEventListener('pointercancel', event => {
  if (event.pointerId === pointerId) clearStroke();
}, true);
window.addEventListener('blur', clearStroke);
canvas.addEventListener('contextmenu', event => event.preventDefault());

byId('play').onclick = () => {
  trackEvent('play_clicked');
  click();
  startLevel(nextUnfinished());
};
byId('browse').onclick = () => { click(); showLevels(Math.floor(nextUnfinished() / levelsPerSeason)); };
const installButton = byId('install');
const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const showInstallGuide = appleMobile && !navigator.standalone
  && !window.matchMedia('(display-mode: standalone)').matches;
if (showInstallGuide) {
  installButton.hidden = false;
  installButton.setAttribute('aria-haspopup', 'dialog');
}

let installPrompt;
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
  installButton.hidden = false;
});
installButton.onclick = async () => {
  const prompt = installPrompt;
  if (!prompt) {
    if (showInstallGuide) {
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      byId('install-guide').showModal();
    }
    return;
  }
  installPrompt = undefined;
  installButton.hidden = true;
  try {
    await prompt.prompt();
  } catch {
    byId('announcer').textContent = 'Could not open the install prompt.';
  }
};
window.addEventListener('appinstalled', () => {
  installPrompt = undefined;
  installButton.hidden = true;
});
byId('back-home').onclick = () => { click(); showHome(); byId('browse').focus(); };
byId('pause').onclick = () => { click(); pause(); };
byId('radar').onclick = () => {
  click();
  radar = !radar;
  byId('radar').setAttribute('aria-pressed', String(radar));
};
byId('mute').onclick = () => {
  audio.muted = !audio.muted;
  audio.activate();
  if (!audio.muted) audio.effect('menu-click');
  save.muted = audio.muted;
  writeSave();
  updateSoundButton();
};
const fullscreenButton = byId('fullscreen');
let fullscreenPending = false;
fullscreenButton.hidden = !document.fullscreenEnabled;
fullscreenButton.onclick = async () => {
  if (fullscreenPending) return;
  fullscreenPending = true;
  try {
    click();
    if (document.fullscreenElement) await document.exitFullscreen();
    else {
      await document.body.requestFullscreen();
      screen.orientation?.lock?.('landscape').catch(() => {});
    }
  } catch {
    byId('announcer').textContent = 'Could not change fullscreen mode.';
  } finally {
    fullscreenPending = false;
  }
};
document.addEventListener('fullscreenchange', () => {
  const label = document.fullscreenElement ? 'Exit fullscreen' : 'Enter fullscreen';
  fullscreenButton.setAttribute('aria-label', label);
  fullscreenButton.title = label;
  clearStroke();
  renderer.resize();
});
document.addEventListener('visibilitychange', () => {
  audio.suspended = document.hidden;
  audio.sync();
  if (document.hidden) pause();
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.repeat || document.fullscreenElement) return;
  if (mode === 'playing') pause();
  else if (mode === 'paused') resume();
  else if (mode === 'levels') showHome();
});

function animate(timestamp) {
  requestAnimationFrame(animate);
  clock = timestamp / 1000;
  const dt = Math.max(0, Math.min(0.06, clock - lastFrame));
  lastFrame = clock;
  if (mode === 'playing' || mode === 'result') {
    accumulator += dt;
    while (accumulator >= physicsStep) {
      flight.tick(physicsStep);
      accumulator -= physicsStep;
    }
    if (mode === 'playing' && !flight.outcome) updateHUD();
    if (flight.sceneTime >= reportAt) showResult();
  }
  trails = trails.filter(trail => clock - trail.at < 0.55);
  renderer.draw(flight?.map ?? backMap, sprites, flight, accumulator / physicsStep, clock, dt, trails, stroke, radar);
}

updateSoundButton();
showHome();
loadLevel(0, 0).then(map => { backMap = map; }).catch(console.error);
getSprites().then(loaded => { sprites = loaded; }).catch(console.error);
requestAnimationFrame(animate);

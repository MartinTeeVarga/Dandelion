import { assets } from './maps.js';

const effects = [
  'menu-click', 'game-over', 'game-level-completed', 'game-success-1', 'game-success-2',
  'game-pickup-1', 'game-pickup-2', 'game-pickup-3', 'game-pickup-4', 'game-pickup-5',
  'game-swallow-1', 'game-swallow-2', 'game-wind-1', 'game-wind-2',
];

export class GameAudio {
  constructor(muted) {
    this.muted = muted;
    this.music = new Audio();
    this.music.volume = 0.48;
    this.extension = this.music.canPlayType('audio/ogg; codecs="vorbis"') ? 'ogg' : 'm4a';
    this.buffers = new Map();
  }

  url(path) {
    return new URL(`${path}.${this.extension}`, assets);
  }

  activate() {
    if (!this.active) {
      this.active = true;
      const AudioContext = window.AudioContext ?? window.webkitAudioContext;
      if (AudioContext) {
        this.context = new AudioContext();
        for (const name of effects) {
          const buffer = fetch(this.url(`sfx/${name}`))
            .then(response => response.arrayBuffer())
            .then(bytes => this.context.decodeAudioData(bytes))
            .catch(() => undefined);
          this.buffers.set(name, buffer);
        }
      }
    }
    this.sync();
  }

  track(name, loop = true) {
    if (this.current !== name) {
      this.music.pause();
      this.current = name;
      if (name) this.music.src = this.url(`mfx/music-${name}`);
      else this.music.removeAttribute('src');
    }
    this.music.loop = loop;
    this.sync();
  }

  sync() {
    const running = this.active && !this.muted && !this.suspended;
    if (running) this.context?.resume().catch(() => {});
    else this.context?.suspend().catch(() => {});
    if (running && this.current) this.music.play().catch(() => {});
    else this.music.pause();
  }

  async effect(name) {
    if (!this.active || this.muted || this.suspended) return;
    const started = performance.now();
    const volume = name.includes('wind') ? 0.48 : 0.72;
    const buffer = await this.buffers.get(name);
    if (this.muted || this.suspended || performance.now() - started > 550) return;
    if (buffer) {
      const sound = this.context.createBufferSource();
      const gain = this.context.createGain();
      sound.buffer = buffer;
      gain.gain.value = volume;
      sound.connect(gain).connect(this.context.destination);
      sound.start();
    } else {
      const sound = new Audio(this.url(`sfx/${name}`));
      sound.volume = volume;
      sound.play().catch(() => {});
    }
  }
}

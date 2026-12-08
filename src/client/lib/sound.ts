// Synthesized retro sound effects (WebAudio). Nothing is loaded from the
// network; audio starts only after a user gesture and can be switched off.

export type SoundName =
  | 'click'
  | 'hit'
  | 'crit'
  | 'hurt'
  | 'heavy'
  | 'block'
  | 'heal'
  | 'mana'
  | 'magic'
  | 'holy'
  | 'fire'
  | 'step'
  | 'trap'
  | 'reveal'
  | 'chest'
  | 'coin'
  | 'secret'
  | 'slain'
  | 'boss'
  | 'victory'
  | 'defeat'
  | 'potion'
  | 'escape'
  | 'windup'
  | 'guard'
  | 'revive'
  | 'door';

const STORAGE_KEY = 'lair-cycle:sound';

const readPref = (): boolean => {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
};

let enabled = readPref();
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;
const listeners = new Set<(on: boolean) => void>();

const audio = (): AudioContext | null => {
  if (!enabled) return null;
  if (!ctx) {
    try {
      ctx = new AudioContext();
      master = ctx.createGain();
      master.gain.value = 0.35;
      master.connect(ctx.destination);
      const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      noise = buffer;
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
};

type Tone = {
  type?: OscillatorType;
  from: number;
  to?: number;
  start?: number;
  dur: number;
  vol?: number;
};

const tone = (ac: AudioContext, t: Tone): void => {
  if (!master) return;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  const at = ac.currentTime + (t.start ?? 0);
  osc.type = t.type ?? 'square';
  osc.frequency.setValueAtTime(t.from, at);
  if (t.to !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(1, t.to), at + t.dur);
  gain.gain.setValueAtTime(t.vol ?? 0.25, at);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + t.dur);
  osc.connect(gain).connect(master);
  osc.start(at);
  osc.stop(at + t.dur + 0.02);
};

const hiss = (ac: AudioContext, dur: number, vol: number, freq: number, start = 0): void => {
  if (!master || !noise) return;
  const src = ac.createBufferSource();
  src.buffer = noise;
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  const gain = ac.createGain();
  const at = ac.currentTime + start;
  gain.gain.setValueAtTime(vol, at);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(filter).connect(gain).connect(master);
  src.start(at);
  src.stop(at + dur + 0.02);
};

const notes = (ac: AudioContext, freqs: number[], step: number, type: OscillatorType = 'square', vol = 0.18) =>
  freqs.forEach((f, i) => tone(ac, { type, from: f, dur: step * 1.6, start: i * step, vol }));

const RECIPES: Record<SoundName, (ac: AudioContext) => void> = {
  click: (ac) => tone(ac, { from: 660, to: 880, dur: 0.05, vol: 0.12 }),
  hit: (ac) => {
    hiss(ac, 0.12, 0.5, 1800);
    tone(ac, { from: 220, to: 90, dur: 0.12, vol: 0.2 });
  },
  crit: (ac) => {
    hiss(ac, 0.18, 0.6, 2600);
    tone(ac, { from: 880, to: 220, dur: 0.2, vol: 0.22 });
  },
  hurt: (ac) => tone(ac, { type: 'sawtooth', from: 180, to: 60, dur: 0.2, vol: 0.25 }),
  heavy: (ac) => {
    hiss(ac, 0.35, 0.7, 400);
    tone(ac, { type: 'sawtooth', from: 120, to: 40, dur: 0.4, vol: 0.3 });
  },
  block: (ac) => {
    tone(ac, { type: 'triangle', from: 900, to: 600, dur: 0.12, vol: 0.2 });
    hiss(ac, 0.06, 0.3, 3000);
  },
  heal: (ac) => notes(ac, [523, 659, 784, 1047], 0.06, 'triangle', 0.15),
  mana: (ac) => notes(ac, [440, 554, 659], 0.05, 'sine', 0.15),
  magic: (ac) => {
    tone(ac, { type: 'sawtooth', from: 300, to: 1400, dur: 0.25, vol: 0.12 });
    tone(ac, { type: 'sine', from: 1200, to: 300, dur: 0.3, start: 0.1, vol: 0.12 });
  },
  holy: (ac) => notes(ac, [784, 988, 1175, 1568], 0.07, 'triangle', 0.14),
  fire: (ac) => {
    hiss(ac, 0.45, 0.6, 700);
    tone(ac, { type: 'sawtooth', from: 90, to: 50, dur: 0.4, vol: 0.18 });
  },
  step: (ac) => tone(ac, { type: 'triangle', from: 140, to: 90, dur: 0.06, vol: 0.15 }),
  trap: (ac) => {
    hiss(ac, 0.2, 0.6, 2200);
    tone(ac, { type: 'square', from: 400, to: 100, dur: 0.2, vol: 0.18 });
  },
  reveal: (ac) => notes(ac, [392, 523, 659], 0.05, 'sine', 0.12),
  chest: (ac) => {
    tone(ac, { type: 'triangle', from: 120, to: 200, dur: 0.15, vol: 0.2 });
    notes(ac, [659, 784, 988, 1319], 0.07, 'square', 0.12);
  },
  coin: (ac) => {
    tone(ac, { from: 988, dur: 0.06, vol: 0.12 });
    tone(ac, { from: 1319, dur: 0.12, start: 0.06, vol: 0.12 });
  },
  secret: (ac) => notes(ac, [392, 494, 587, 784, 988, 1175], 0.08, 'triangle', 0.15),
  slain: (ac) => {
    tone(ac, { type: 'square', from: 440, to: 55, dur: 0.35, vol: 0.18 });
    hiss(ac, 0.3, 0.3, 900);
  },
  boss: (ac) => {
    tone(ac, { type: 'sawtooth', from: 55, to: 50, dur: 1.2, vol: 0.25 });
    tone(ac, { type: 'sawtooth', from: 82, to: 78, dur: 1.2, vol: 0.18 });
    hiss(ac, 0.6, 0.4, 200, 0.1);
  },
  victory: (ac) => notes(ac, [523, 523, 523, 659, 784, 659, 784, 1047], 0.11, 'square', 0.16),
  defeat: (ac) => notes(ac, [392, 370, 349, 330, 262], 0.18, 'triangle', 0.18),
  potion: (ac) => {
    for (let i = 0; i < 4; i++) tone(ac, { type: 'sine', from: 300 + i * 120, to: 600 + i * 150, dur: 0.07, start: i * 0.06, vol: 0.1 });
  },
  escape: (ac) => {
    hiss(ac, 0.3, 0.4, 1200);
    tone(ac, { type: 'triangle', from: 600, to: 200, dur: 0.3, vol: 0.12 });
  },
  windup: (ac) => tone(ac, { type: 'sawtooth', from: 80, to: 240, dur: 0.4, vol: 0.12 }),
  guard: (ac) => tone(ac, { type: 'triangle', from: 300, to: 500, dur: 0.15, vol: 0.15 }),
  revive: (ac) => {
    hiss(ac, 0.5, 0.4, 900);
    notes(ac, [262, 392, 523, 784], 0.09, 'sawtooth', 0.12);
  },
  door: (ac) => {
    tone(ac, { type: 'triangle', from: 90, to: 60, dur: 0.4, vol: 0.18 });
    hiss(ac, 0.4, 0.15, 300);
  },
};

export const sound = {
  play(name: SoundName): void {
    const ac = audio();
    if (!ac) return;
    try {
      RECIPES[name](ac);
    } catch {
      // Audio is optional; never let it break the game.
    }
  },
  isEnabled: (): boolean => enabled,
  setEnabled(on: boolean): void {
    enabled = on;
    try {
      localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
    } catch {
      // Storage may be unavailable in some web views.
    }
    if (!on && ctx) void ctx.suspend();
    listeners.forEach((fn) => fn(on));
  },
  subscribe(fn: (on: boolean) => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

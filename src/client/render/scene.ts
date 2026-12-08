// Canvas renderer for the dungeon. Draws at a 256x144 pixel-art resolution
// (scaled up with crisp pixels) and animates the events returned by the server.

import { createRng, hashString, type Rng } from '../../shared/game/rng';
import type {
  CellId,
  CellView,
  ChestView,
  GameEvent,
  RewardId,
  RunView,
  ThemeId,
  TrapId,
} from '../../shared/game/types';
import { REWARDS } from '../../shared/game/content';
import { sound, type SoundName } from '../lib/sound';
import { THEME_PALETTES, type ThemePalette } from './palette';
import { spriteCanvas, spriteSize } from './spriteCache';

export const VIEW_W = 256;
export const VIEW_H = 144;
const RES = 3;
const FLOOR_Y = 64;

type Layout = 'gate' | 'combat' | 'trap' | 'treasure';

type Actor = {
  sprite: string;
  x: number;
  y: number;
  scale: number;
  dx: number;
  dy: number;
  alpha: number;
  flash: number;
  rot: number;
  float: number;
};

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  color: string;
  size: number;
  gravity: number;
};

type FloatText = { text: string; x: number; y: number; life: number; max: number; color: string; big: boolean };
type Pop = { sprite: string; x: number; y: number; life: number; max: number; scale: number };

type Tween = {
  t: number;
  dur: number;
  from: number;
  to: number;
  set: (v: number) => void;
  ease: (t: number) => number;
  resolve: () => void;
  done: boolean;
};

const easeOut = (t: number) => 1 - (1 - t) * (1 - t);
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const linear = (t: number) => t;

const HERO_COMBAT = { x: 72, y: 124 };
const ENEMY_COMBAT = { x: 184, y: 124 };
const TILE = 24;
const GRID_X = Math.round((VIEW_W - TILE * 3) / 2);
const GRID_TOP = 18;

const tileCenter = (row: number, col: number): { x: number; y: number } =>
  row < 0
    ? { x: GRID_X + TILE * 1.5, y: GRID_TOP + TILE * 4 + 14 }
    : { x: GRID_X + col * TILE + TILE / 2, y: GRID_TOP + (3 - row) * TILE + TILE / 2 };

const chestPositions = (count: number): number[] =>
  count <= 1 ? [128] : count === 2 ? [100, 156] : [76, 128, 180];

const ELEMENT_COLORS: Record<string, string[]> = {
  phys: ['#ffffff', '#c9d3de', '#f2c14e'],
  arcane: ['#5ee3f0', '#c070ff', '#ffffff'],
  holy: ['#fff3b0', '#f2c14e', '#ffffff'],
  fire: ['#ff8a2a', '#ffd24a', '#c8323c'],
};

const TRAP_COLORS: Record<TrapId, string[]> = {
  spikes: ['#c9d3de', '#ffffff', '#7d8a9c'],
  darts: ['#7dff7a', '#c9d3de', '#2fa83a'],
  flame: ['#ff8a2a', '#ffd24a', '#c8323c'],
  rocks: ['#8a8494', '#5a5466', '#c9c0d8'],
  rune: ['#c070ff', '#f0d0ff', '#7a30c0'],
};

export class Scene {
  private readonly ctx: CanvasRenderingContext2D;
  private theme: ThemeId = 'crypt';
  private pal: ThemePalette = THEME_PALETTES.crypt;
  private layout: Layout = 'gate';
  private roomIndex = -1;
  private bg: HTMLCanvasElement | null = null;
  private vignette: HTMLCanvasElement | null = null;
  private view: RunView | null = null;
  private hero: Actor | null = null;
  private enemy: Actor | null = null;
  private particles: Particle[] = [];
  private ambient: Particle[] = [];
  private texts: FloatText[] = [];
  private pops: Pop[] = [];
  private tweens: Tween[] = [];
  private shake = 0;
  private flashColor = '#ffffff';
  private flashAlpha = 0;
  private fade = 1;
  private title: { text: string; sub: string; life: number; max: number } | null = null;
  private cellOverrides = new Map<string, { cell: CellId; triggered: boolean; visited: boolean }>();
  private openedChest: number | null = null;
  private pendingHero: { row: number; col: number } | null = null;
  private time = 0;
  private last = 0;
  private raf = 0;
  private destroyed = false;
  private rng: Rng = createRng(1);
  private readonly reducedMotion =
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = VIEW_W * RES;
    canvas.height = VIEW_H * RES;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = false;
    this.seedAmbient();
    this.raf = requestAnimationFrame(this.frame);
    void this.tween((v) => (this.fade = v), 1, 0, 500);
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.tweens.forEach((t) => t.resolve());
    this.tweens = [];
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  showGate(theme: ThemeId): void {
    this.setTheme(theme);
    this.layout = 'gate';
    this.roomIndex = -1;
    this.bg = null;
    this.hero = null;
    this.enemy = null;
    this.view = null;
  }

  /** Snap the scene to a run view without animation. */
  sync(view: RunView): void {
    this.setTheme(view.dungeon.theme);
    const layout: Layout = view.room.kind === 'combat' ? 'combat' : view.room.kind === 'trap' ? 'trap' : 'treasure';
    if (layout !== this.layout || view.roomIndex !== this.roomIndex) {
      this.layout = layout;
      this.roomIndex = view.roomIndex;
      this.bg = null;
    }
    this.view = view;
    this.cellOverrides.clear();
    this.openedChest = null;
    this.pendingHero = null;
    const heroSprite = `hero:${view.classId}`;
    const pos = this.heroHome(view);
    if (!this.hero || this.hero.sprite !== heroSprite) {
      this.hero = this.makeActor(heroSprite, pos.x, pos.y, layout === 'trap' ? 1 : 2);
    } else {
      this.hero.x = pos.x;
      this.hero.y = pos.y;
      this.hero.scale = layout === 'trap' ? 1 : 2;
      this.hero.dx = 0;
      this.hero.dy = 0;
      this.hero.rot = view.status === 'defeat' ? Math.PI / 2 : 0;
      this.hero.alpha = 1;
    }
    if (view.status === 'defeat') this.hero.rot = Math.PI / 2;
    const enemy = view.room.kind === 'combat' ? view.room.enemy : null;
    if (enemy && view.phase === 'active') {
      const sprite = `monster:${enemy.id}`;
      if (!this.enemy || this.enemy.sprite !== sprite || this.enemy.alpha < 0.5) {
        this.enemy = this.makeActor(sprite, ENEMY_COMBAT.x, ENEMY_COMBAT.y, 2);
        if (enemy.tier === 'boss') this.enemy.float = enemy.id === 'voidArchon' ? 4 : 1;
      } else {
        this.enemy.dx = 0;
        this.enemy.dy = 0;
        this.enemy.alpha = 1;
      }
    } else {
      this.enemy = null;
    }
  }

  /** Animate the events of one server turn, then settle on the new view. */
  async play(events: GameEvent[], next: RunView): Promise<void> {
    if (this.destroyed || document.hidden) {
      this.sync(next);
      return;
    }
    // Get the room title out of the way once the player acts.
    if (this.title && this.title.life > 0.3 && !events.some((e) => e.t === 'victory' || e.t === 'defeat')) {
      this.title.life = 0.3;
      this.title.max = Math.max(this.title.max, 0.3);
    }
    for (const event of events) {
      if (this.destroyed) return;
      await this.animate(event, next);
    }
    this.sync(next);
  }

  // -------------------------------------------------------------------------
  // Internals: setup
  // -------------------------------------------------------------------------

  private setTheme(theme: ThemeId): void {
    if (theme === this.theme && this.vignette) return;
    this.theme = theme;
    this.pal = THEME_PALETTES[theme];
    this.bg = null;
    this.seedAmbient();
  }

  private makeActor(sprite: string, x: number, y: number, scale: number): Actor {
    return { sprite, x, y, scale, dx: 0, dy: 0, alpha: 1, flash: 0, rot: 0, float: 0 };
  }

  private heroHome(view: RunView): { x: number; y: number } {
    if (view.room.kind === 'trap') {
      const c = tileCenter(view.room.row, view.room.col);
      return { x: c.x, y: c.y + 7 };
    }
    if (view.room.kind === 'treasure') return { x: 36, y: 126 };
    return HERO_COMBAT;
  }

  private seedAmbient(): void {
    this.ambient = [];
    for (let i = 0; i < 26; i++) this.ambient.push(this.ambientParticle(true));
  }

  private ambientParticle(anywhere: boolean): Particle {
    const motion = this.pal.motion;
    const colors = this.pal.particles;
    const x = Math.random() * VIEW_W;
    const y = anywhere ? Math.random() * VIEW_H : motion === 'rise' ? VIEW_H + 2 : motion === 'fall' ? -2 : Math.random() * VIEW_H;
    const max = 4 + Math.random() * 6;
    return {
      x,
      y,
      vx: (Math.random() - 0.5) * (motion === 'drift' ? 6 : 4),
      vy: motion === 'rise' ? -(6 + Math.random() * 10) : motion === 'fall' ? 6 + Math.random() * 10 : (Math.random() - 0.5) * 4,
      life: anywhere ? Math.random() * max : max,
      max,
      color: colors[Math.floor(Math.random() * colors.length)] ?? '#ffffff',
      size: Math.random() < 0.2 ? 2 : 1,
      gravity: 0,
    };
  }

  // -------------------------------------------------------------------------
  // Tweens and effects
  // -------------------------------------------------------------------------

  private tween(
    set: (v: number) => void,
    from: number,
    to: number,
    dur: number,
    ease: (t: number) => number = easeOut
  ): Promise<void> {
    return new Promise((resolve) => {
      const tw: Tween = { t: 0, dur, from, to, set, ease, resolve, done: false };
      this.tweens.push(tw);
      set(from);
      // Safety net so a paused animation frame loop can never stall the game.
      setTimeout(() => {
        if (!tw.done) {
          tw.done = true;
          set(to);
          resolve();
        }
      }, dur + 300);
    });
  }

  private wait(ms: number): Promise<void> {
    return this.tween(() => undefined, 0, 1, ms, linear);
  }

  private burst(
    x: number,
    y: number,
    colors: string[],
    count: number,
    speed: number,
    opts: { gravity?: number; life?: number; size?: number; up?: boolean } = {}
  ): void {
    for (let i = 0; i < count; i++) {
      const angle = opts.up ? -Math.PI / 2 + (Math.random() - 0.5) * 1.6 : Math.random() * Math.PI * 2;
      const v = speed * (0.4 + Math.random() * 0.8);
      const max = (opts.life ?? 0.6) * (0.6 + Math.random() * 0.6);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * v,
        vy: Math.sin(angle) * v,
        life: max,
        max,
        color: colors[Math.floor(Math.random() * colors.length)] ?? '#ffffff',
        size: opts.size ?? (Math.random() < 0.3 ? 2 : 1),
        gravity: opts.gravity ?? 60,
      });
    }
  }

  private say(text: string, x: number, y: number, color: string, big = false): void {
    this.texts.push({ text, x, y, life: big ? 1.4 : 1, max: big ? 1.4 : 1, color, big });
  }

  private pop(sprite: string, x: number, y: number, scale = 1, max = 0.9): void {
    this.pops.push({ sprite, x, y, life: max, max, scale });
  }

  private flash(color: string, alpha: number): void {
    this.flashColor = color;
    this.flashAlpha = Math.max(this.flashAlpha, this.reducedMotion ? alpha * 0.4 : alpha);
  }

  private head(a: Actor | null): { x: number; y: number } {
    if (!a) return { x: 128, y: 60 };
    const size = spriteSize(a.sprite);
    return { x: a.x + a.dx, y: a.y + a.dy - size.h * a.scale - 2 };
  }

  private middle(a: Actor | null): { x: number; y: number } {
    if (!a) return { x: 128, y: 80 };
    const size = spriteSize(a.sprite);
    return { x: a.x + a.dx, y: a.y + a.dy - (size.h * a.scale) / 2 };
  }

  private async lunge(a: Actor | null, distance: number): Promise<void> {
    if (!a) return;
    await this.tween((v) => (a.dx = v), 0, distance, 90, easeOut);
    void this.tween((v) => (a.dx = v), distance, 0, 160, easeInOut);
  }

  private hurt(a: Actor | null, amount: number, color: string, label?: string): void {
    if (!a) return;
    a.flash = 0.16;
    this.shake = Math.max(this.shake, amount > 20 ? 4 : 2);
    const h = this.head(a);
    this.say(label ?? `-${amount}`, h.x, h.y, color, amount > 20);
  }

  private sfx(name: SoundName): void {
    sound.play(name);
  }

  // -------------------------------------------------------------------------
  // Event animations
  // -------------------------------------------------------------------------

  private async animate(e: GameEvent, next: RunView): Promise<void> {
    const hero = this.hero;
    const enemy = this.enemy;
    switch (e.t) {
      case 'log':
        return;
      case 'roomEnter': {
        this.sfx('door');
        await this.tween((v) => (this.fade = v), 0, 1, 280);
        this.sync(next);
        const names = ['I', 'II', 'III', 'IV', 'V'];
        const label =
          e.roomType === 'encounter'
            ? 'MONSTER DEN'
            : e.roomType === 'trap'
              ? 'TRAP GAUNTLET'
              : e.roomType === 'treasure'
                ? 'TREASURY'
                : e.roomType === 'elite'
                  ? 'ELITE SANCTUM'
                  : 'THRONE OF THE BOSS';
        this.title = { text: label, sub: `ROOM ${names[e.index] ?? e.index + 1}`, life: 1.6, max: 1.6 };
        if (e.roomType === 'boss') this.sfx('boss');
        await this.tween((v) => (this.fade = v), 1, 0, 320);
        return;
      }
      case 'enemyAppears': {
        if (this.layout !== 'combat') return;
        const actor = this.makeActor(`monster:${e.monster}`, ENEMY_COMBAT.x, ENEMY_COMBAT.y, 2);
        if (e.monster === 'voidArchon') actor.float = 4;
        else if (e.monster === 'boneTyrant' || e.monster === 'infernalWyrm') actor.float = 1;
        this.enemy = actor;
        await Promise.all([
          this.tween((v) => (actor.alpha = v), 0, 1, 260),
          this.tween((v) => (actor.dx = v), 24, 0, 260),
        ]);
        return;
      }
      case 'heroStrike': {
        const element = e.element;
        this.sfx(e.crit ? 'crit' : element === 'arcane' ? 'magic' : element === 'holy' ? 'holy' : element === 'fire' ? 'fire' : 'hit');
        if (element === 'fire') {
          await this.throwBomb();
        } else if (element === 'arcane' || element === 'holy') {
          await this.bolt(element);
        } else {
          await this.lunge(hero, 14);
        }
        const m = this.middle(enemy);
        this.burst(m.x, m.y, ELEMENT_COLORS[element] ?? ['#ffffff'], e.crit ? 22 : 12, e.crit ? 90 : 60);
        this.hurt(enemy, e.dmg, e.crit ? '#ffd24a' : '#ffffff', e.crit ? `CRIT -${e.dmg}` : undefined);
        if (e.crit) this.flash('#ffffff', 0.25);
        if (e.reflected > 0) {
          await this.wait(120);
          this.flash('#7a5ac8', 0.3);
          this.hurt(hero, e.reflected, '#c070ff', `MIRROR -${e.reflected}`);
        }
        await this.wait(180);
        return;
      }
      case 'enemyStrike': {
        await this.lunge(enemy, -14);
        if (e.dodged) {
          const h = this.head(hero);
          this.say('DODGE!', h.x, h.y, '#5ee3f0');
          if (hero) void this.tween((v) => (hero.dx = v), 0, -10, 120).then(() => this.tween((v) => (hero.dx = v), -10, 0, 160));
          this.sfx('escape');
        } else {
          this.sfx(e.heavy ? 'heavy' : 'hurt');
          const m = this.middle(hero);
          this.burst(m.x, m.y, ['#d63a44', '#ff6a6a', '#ffffff'], e.heavy ? 20 : 10, e.heavy ? 90 : 55);
          this.hurt(hero, e.dmg, '#ff6a6a');
          if (e.heavy) {
            this.shake = 6;
            this.flash('#d63a44', 0.35);
          }
        }
        await this.wait(200);
        return;
      }
      case 'heroHeal': {
        this.sfx('heal');
        const m = this.middle(hero);
        this.burst(m.x, m.y + 8, ['#7dff7a', '#e0ffe0', '#fff3b0'], 14, 30, { gravity: -40, life: 0.9, up: true });
        const h = this.head(hero);
        this.say(`+${e.amount}`, h.x, h.y, '#7dff7a');
        await this.wait(220);
        return;
      }
      case 'heroMana': {
        const h = this.head(hero);
        this.say(`+${e.amount} MP`, h.x + 10, h.y + 6, '#5ee3f0');
        return;
      }
      case 'heroHurt': {
        this.sfx('hurt');
        const color = e.source === 'poison' ? '#7dff7a' : e.source === 'burn' ? '#ff8a2a' : '#ff6a6a';
        const m = this.middle(hero);
        this.burst(m.x, m.y, [color], 8, 30, { gravity: -20 });
        this.hurt(hero, e.amount, color);
        await this.wait(200);
        return;
      }
      case 'enemyHeal': {
        this.sfx('heal');
        const h = this.head(enemy);
        this.say(`+${e.amount}`, h.x, h.y, '#7dff7a');
        const m = this.middle(enemy);
        this.burst(m.x, m.y, ['#7dff7a', '#c070ff'], 10, 30, { gravity: -30, up: true });
        await this.wait(200);
        return;
      }
      case 'enemyGuard': {
        this.sfx('guard');
        const m = this.middle(enemy);
        this.pop(e.kind === 'guard' ? 'icon:shield' : 'icon:mirror', m.x - 18, m.y, 2);
        this.burst(m.x, m.y, e.kind === 'guard' ? ['#c9d3de', '#5ee3f0'] : ['#7a5ac8', '#5ee3f0', '#ffffff'], 12, 40);
        await this.wait(260);
        return;
      }
      case 'enemyWindup': {
        this.sfx('windup');
        const m = this.middle(enemy);
        this.pop('icon:windup', m.x, this.head(enemy).y - 6, 2);
        this.burst(m.x, m.y, ['#ffb04a', '#ffe14a'], 16, 20, { gravity: -30, life: 0.8 });
        await this.wait(320);
        return;
      }
      case 'enemyDebuff': {
        const m = this.middle(hero);
        this.burst(m.x, m.y, ['#c070ff', '#7a30c0', '#7dff7a'], 10, 25, { gravity: 30 });
        return;
      }
      case 'enemyDefeated': {
        this.sfx('slain');
        if (enemy) {
          const m = this.middle(enemy);
          this.burst(m.x, m.y, ['#ffffff', '#c9c0d8', this.pal.accent, '#f2c14e'], 30, 70, { life: 0.9 });
          enemy.flash = 0.3;
          await this.tween((v) => (enemy.alpha = v), 1, 0, 380);
          if (this.enemy === enemy) this.enemy = null;
        }
        return;
      }
      case 'enemyRevive': {
        this.sfx('revive');
        if (enemy) {
          const m = this.middle(enemy);
          this.burst(m.x, m.y, ['#ece6d4', '#aaa290'], 18, 50);
          this.say('REASSEMBLES!', this.head(enemy).x, this.head(enemy).y, '#ece6d4');
          this.shake = 3;
        }
        await this.wait(320);
        return;
      }
      case 'enemyEnrage': {
        this.sfx('heavy');
        this.flash('#d63a44', 0.4);
        this.shake = 6;
        if (enemy) this.say('ENRAGED!', this.head(enemy).x, this.head(enemy).y, '#ff4a3a', true);
        await this.wait(400);
        return;
      }
      case 'heroDefend': {
        this.sfx('block');
        const m = this.middle(hero);
        this.pop('icon:shield', m.x + 16, m.y, 2);
        await this.wait(160);
        return;
      }
      case 'ability': {
        const m = this.middle(hero);
        if (e.classId === 'warrior') {
          this.sfx('block');
          this.burst(m.x, m.y, ['#5ee3f0', '#c9d3de', '#ffffff'], 24, 50);
          this.pop('icon:shield', m.x, m.y - 10, 3, 1);
        } else if (e.classId === 'rogue') {
          this.sfx('escape');
          this.burst(m.x, m.y, ['#2f6b66', '#1a1424', '#5ee3f0'], 20, 60);
        } else if (e.classId === 'mage') {
          this.sfx('magic');
          this.burst(m.x, m.y, ['#5ee3f0', '#c070ff'], 24, 40, { gravity: -20 });
        } else {
          this.sfx('holy');
          this.burst(m.x, m.y - 20, ['#fff3b0', '#f2c14e'], 26, 30, { gravity: 40 });
        }
        this.flash(e.classId === 'cleric' ? '#fff3b0' : '#5ee3f0', 0.18);
        await this.wait(220);
        return;
      }
      case 'item': {
        if (e.item === 'fireBomb') return;
        this.sfx(e.item === 'smokeBomb' ? 'escape' : 'potion');
        const m = this.middle(hero);
        if (e.item === 'smokeBomb') {
          this.burst(m.x, m.y, ['#9aa3ad', '#c9d3de', '#6a6a78'], 40, 40, { gravity: -10, life: 1.2, size: 3 });
        } else {
          this.pop(`item:${e.item}`, m.x, this.head(hero).y - 4, 1, 0.8);
          this.burst(m.x, m.y, e.item === 'mpPotion' ? ['#3a7ae8', '#5ee3f0'] : ['#e0303c', '#ff9aa0', '#f2c14e'], 10, 25, {
            gravity: -40,
            up: true,
          });
        }
        await this.wait(200);
        return;
      }
      case 'inspect': {
        this.sfx('reveal');
        const target = this.layout === 'combat' ? this.head(enemy) : this.head(hero);
        this.pop(this.layout === 'combat' ? 'icon:eye' : 'icon:lantern', target.x, target.y - 4, 2, 0.9);
        await this.wait(240);
        return;
      }
      case 'escape': {
        this.sfx('escape');
        if (hero) {
          const m = this.middle(hero);
          this.burst(m.x, m.y, ['#9aa3ad', '#c9d3de'], 24, 40, { gravity: -10, life: 1, size: 2 });
          await this.tween((v) => (hero.dx = v), 0, -80, 380, easeInOut);
          hero.alpha = 0;
        }
        if (enemy) await this.tween((v) => (enemy.alpha = v), 1, 0, 200);
        this.enemy = null;
        return;
      }
      case 'step': {
        this.sfx('step');
        this.pendingHero = { row: e.row, col: e.col };
        const key = `${e.row},${e.col}`;
        const existing = this.cellOverrides.get(key);
        this.cellOverrides.set(key, {
          cell: existing?.cell ?? this.knownCell(e.row, e.col) ?? 'empty',
          triggered: existing?.triggered ?? false,
          visited: true,
        });
        if (hero) {
          const target = tileCenter(e.row, e.col);
          const fromX = hero.x;
          const fromY = hero.y;
          await Promise.all([
            this.tween((v) => (hero.x = v), fromX, target.x, 220, easeInOut),
            this.tween((v) => (hero.y = v), fromY, target.y + 7, 220, easeInOut),
            this.tween((v) => (hero.dy = -Math.sin(v * Math.PI) * 8), 0, 1, 220, linear),
          ]);
        }
        return;
      }
      case 'trap': {
        this.cellOverrides.set(`${e.row},${e.col}`, { cell: e.trap, triggered: true, visited: true });
        const c = tileCenter(e.row, e.col);
        this.sfx(e.negated ? 'block' : 'trap');
        this.burst(c.x, c.y, TRAP_COLORS[e.trap], 26, e.trap === 'flame' ? 50 : 70, {
          gravity: e.trap === 'flame' ? -60 : e.trap === 'rocks' ? 160 : 40,
          up: e.trap === 'flame' || e.trap === 'spikes',
        });
        if (e.negated) {
          this.pop('icon:shield', c.x, c.y - 18, 2);
          this.say('BLOCKED', c.x, c.y - 24, '#5ee3f0');
        } else {
          this.shake = 4;
          this.flash('#d63a44', 0.25);
          if (hero) hero.flash = 0.2;
          this.say(`-${e.dmg}`, c.x, c.y - 22, '#ff6a6a', e.dmg > 15);
        }
        await this.wait(300);
        return;
      }
      case 'reveal': {
        if (e.cells.length > 0) this.sfx('reveal');
        for (const cell of e.cells) {
          const key = `${cell.row},${cell.col}`;
          const existing = this.cellOverrides.get(key);
          this.cellOverrides.set(key, { cell: cell.cell, triggered: existing?.triggered ?? false, visited: existing?.visited ?? false });
          const c = tileCenter(cell.row, cell.col);
          this.burst(c.x, c.y, cell.cell === 'empty' ? ['#7dff7a', '#ffffff'] : ['#ffb04a', '#ff6a6a'], 6, 20, { gravity: -10 });
          await this.wait(60);
        }
        return;
      }
      case 'chest': {
        this.sfx('chest');
        this.openedChest = e.index;
        const xs = chestPositions(this.chestCount());
        const x = xs[e.index] ?? 128;
        this.flash('#fff3b0', 0.3);
        this.burst(x, 96, ['#f2c14e', '#fff3b0', '#ffffff'], 30, 70, { gravity: 40, up: true, life: 1 });
        this.pop(this.rewardSprite(e.reward), x, 70, 2, 1.4);
        await this.wait(420);
        return;
      }
      case 'gold': {
        this.sfx('coin');
        const anchor = this.layout === 'combat' && this.enemy ? this.middle(this.enemy) : this.middle(hero);
        this.burst(anchor.x, anchor.y, ['#f2c14e', '#fff6c0', '#a77a22'], 12, 50, { gravity: 120, up: true });
        this.say(`+${e.amount} gold`, anchor.x, anchor.y - 18, '#f2c14e');
        return;
      }
      case 'search': {
        this.sfx(e.found ? 'secret' : 'step');
        if (e.found) {
          this.flash('#f2c14e', 0.35);
          this.burst(160, 40, ['#f2c14e', '#fff3b0', '#ffffff', '#8a8494'], 40, 80, { life: 1.1 });
          this.say('SECRET PASSAGE!', 128, 40, '#f2c14e', true);
          await this.wait(600);
        } else {
          const h = this.head(hero);
          this.say('nothing...', h.x, h.y, '#9aa3ad');
          await this.wait(200);
        }
        return;
      }
      case 'roomCleared': {
        this.burst(VIEW_W - 24, 90, ['#f2c14e', '#fff3b0'], 10, 20, { gravity: -20 });
        return;
      }
      case 'revive': {
        this.sfx('revive');
        const m = this.middle(hero);
        this.flash('#ff8a2a', 0.5);
        this.burst(m.x, m.y, ['#ff8a2a', '#ffd24a', '#c8323c'], 40, 80, { gravity: -60, life: 1.2 });
        this.say('PHOENIX!', this.head(hero).x, this.head(hero).y, '#ffd24a', true);
        await this.wait(500);
        return;
      }
      case 'victory': {
        this.sfx('victory');
        this.flash('#f2c14e', 0.4);
        for (let i = 0; i < 5; i++) {
          this.burst(40 + i * 44, 30, ['#f2c14e', '#fff6c0', '#5ee3f0', '#d63a44'], 18, 80, { gravity: 90, life: 1.6 });
        }
        this.title = { text: 'VICTORY', sub: 'THE LAIR IS CONQUERED', life: 2.4, max: 2.4 };
        await this.wait(700);
        return;
      }
      case 'defeat': {
        this.sfx('defeat');
        this.flash('#d63a44', 0.5);
        if (hero) await this.tween((v) => (hero.rot = v), 0, Math.PI / 2, 420, easeOut);
        this.title = { text: 'DEFEATED', sub: 'THE LAIR CLAIMS ANOTHER SOUL', life: 2.4, max: 2.4 };
        await this.wait(500);
        return;
      }
    }
  }

  private chestCount(): number {
    return this.view?.room.kind === 'treasure' ? this.view.room.chests.length : 3;
  }

  private rewardSprite(reward: RewardId): string {
    const item = REWARDS[reward].item;
    return item ? `item:${item}` : 'item:gold';
  }

  private knownCell(row: number, col: number): CellId | null {
    const room = this.view?.room;
    if (!room || room.kind !== 'trap') return null;
    const cell = room.cells[row]?.[col];
    if (!cell) return null;
    if (cell.state === 'trap' && cell.trap) return cell.trap;
    if (cell.state === 'pit') return 'pit';
    if (cell.state === 'safe') return 'empty';
    return null;
  }

  private async throwBomb(): Promise<void> {
    const from = this.middle(this.hero);
    const to = this.middle(this.enemy);
    const bomb: Pop = { sprite: 'item:fireBomb', x: from.x, y: from.y, life: 10, max: 10, scale: 1 };
    this.pops.push(bomb);
    await this.tween(
      (t) => {
        bomb.x = from.x + (to.x - from.x) * t;
        bomb.y = from.y + (to.y - from.y) * t - Math.sin(t * Math.PI) * 30;
      },
      0,
      1,
      360,
      linear
    );
    bomb.life = 0;
    this.burst(to.x, to.y, ELEMENT_COLORS.fire ?? [], 40, 90, { life: 0.8 });
    this.flash('#ff8a2a', 0.35);
    this.shake = 5;
  }

  private async bolt(element: 'arcane' | 'holy'): Promise<void> {
    const from = this.middle(this.hero);
    const to = this.middle(this.enemy);
    const colors = ELEMENT_COLORS[element] ?? ['#ffffff'];
    await this.tween(
      (t) => {
        const x = from.x + (to.x - from.x) * t;
        const y = from.y + (to.y - from.y) * t;
        this.burst(x, y, colors, 2, 8, { gravity: 0, life: 0.3 });
      },
      0,
      1,
      220,
      linear
    );
  }

  // -------------------------------------------------------------------------
  // Frame loop
  // -------------------------------------------------------------------------

  private frame = (now: number): void => {
    if (this.destroyed) return;
    const dt = this.last === 0 ? 0 : Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.time += dt;
    this.update(dt);
    this.draw();
    this.raf = requestAnimationFrame(this.frame);
  };

  private update(dt: number): void {
    for (const tw of this.tweens) {
      if (tw.done) continue;
      tw.t += dt * 1000;
      const k = Math.min(1, tw.dur <= 0 ? 1 : tw.t / tw.dur);
      tw.set(tw.from + (tw.to - tw.from) * tw.ease(k));
      if (k >= 1) {
        tw.done = true;
        tw.resolve();
      }
    }
    this.tweens = this.tweens.filter((t) => !t.done);
    const step = (p: Particle) => {
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
    };
    this.particles.forEach(step);
    this.particles = this.particles.filter((p) => p.life > 0);
    if (this.particles.length > 600) this.particles.splice(0, this.particles.length - 600);
    this.ambient.forEach((p, i) => {
      step(p);
      if (this.pal.motion === 'drift') p.vx += (Math.random() - 0.5) * 4 * dt;
      if (p.life <= 0 || p.y < -4 || p.y > VIEW_H + 4) this.ambient[i] = this.ambientParticle(false);
    });
    this.texts.forEach((t) => {
      t.life -= dt;
      t.y -= dt * (t.big ? 10 : 16);
    });
    this.texts = this.texts.filter((t) => t.life > 0);
    this.pops.forEach((p) => (p.life -= dt));
    this.pops = this.pops.filter((p) => p.life > 0);
    for (const a of [this.hero, this.enemy]) if (a && a.flash > 0) a.flash -= dt;
    this.shake = Math.max(0, this.shake - dt * 20);
    this.flashAlpha = Math.max(0, this.flashAlpha - dt * 1.6);
    if (this.title) {
      this.title.life -= dt;
      if (this.title.life <= 0) this.title = null;
    }
  }

  private draw(): void {
    const g = this.ctx;
    g.setTransform(RES, 0, 0, RES, 0, 0);
    g.imageSmoothingEnabled = false;
    g.fillStyle = this.pal.void;
    g.fillRect(0, 0, VIEW_W, VIEW_H);
    const shake = this.reducedMotion ? 0 : this.shake;
    const sx = shake > 0 ? Math.round((Math.random() - 0.5) * shake) : 0;
    const sy = shake > 0 ? Math.round((Math.random() - 0.5) * shake) : 0;
    g.save();
    g.translate(sx, sy);

    if (!this.bg) this.bg = this.renderBackground();
    g.drawImage(this.bg, 0, 0);
    this.drawTorches(g);
    if (this.layout === 'trap') this.drawTrapGrid(g);
    if (this.layout === 'treasure') this.drawChests(g);
    if (this.layout === 'gate') this.drawGateGlow(g);
    this.drawClue(g);
    this.drawExit(g);
    this.drawStatusAuras(g);
    if (this.enemy) this.drawActor(g, this.enemy);
    if (this.hero) this.drawActor(g, this.hero);

    for (const p of [...this.ambient, ...this.particles]) {
      g.globalAlpha = Math.max(0, Math.min(1, p.life / p.max));
      g.fillStyle = p.color;
      g.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
    }
    g.globalAlpha = 1;
    for (const p of this.pops) {
      const img = spriteCanvas(p.sprite);
      if (!img) continue;
      const k = p.life / p.max;
      g.globalAlpha = Math.min(1, k * 2.5);
      const w = img.width * p.scale;
      const h = img.height * p.scale;
      g.drawImage(img, Math.round(p.x - w / 2), Math.round(p.y - h / 2 - (1 - k) * 8), w, h);
    }
    g.globalAlpha = 1;
    this.drawTexts(g);
    g.restore();

    if (this.vignette === null) this.vignette = this.renderVignette();
    g.drawImage(this.vignette, 0, 0);
    if (this.flashAlpha > 0) {
      g.globalAlpha = this.flashAlpha;
      g.fillStyle = this.flashColor;
      g.fillRect(0, 0, VIEW_W, VIEW_H);
      g.globalAlpha = 1;
    }
    if (this.title) this.drawTitle(g, this.title);
    if (this.fade > 0) {
      g.globalAlpha = this.fade;
      g.fillStyle = '#000000';
      g.fillRect(0, 0, VIEW_W, VIEW_H);
      g.globalAlpha = 1;
    }
  }

  private drawActor(g: CanvasRenderingContext2D, a: Actor): void {
    const img = spriteCanvas(a.sprite);
    if (!img || a.alpha <= 0) return;
    const w = img.width * a.scale;
    const h = img.height * a.scale;
    const bob = Math.round(Math.sin(this.time * 2.2 + a.x) * (a.float > 0 ? a.float : 0.6));
    const x = Math.round(a.x + a.dx - w / 2);
    const y = Math.round(a.y + a.dy - h + (a.rot > 0 ? 0 : bob));
    g.globalAlpha = a.alpha * 0.45;
    g.fillStyle = '#000000';
    g.beginPath();
    g.ellipse(a.x + a.dx, a.y + 1, w * 0.32, 3, 0, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = a.alpha;
    if (a.rot !== 0) {
      g.save();
      g.translate(x + w / 2, y + h);
      g.rotate(a.rot);
      g.drawImage(img, -w / 2, -h, w, h);
      g.restore();
    } else {
      g.drawImage(img, x, y, w, h);
      if (a.flash > 0) {
        const white = spriteCanvas(a.sprite, 'flash');
        if (white) {
          g.globalAlpha = a.alpha * Math.min(1, a.flash * 6);
          g.drawImage(white, x, y, w, h);
        }
      }
    }
    g.globalAlpha = 1;
  }

  private drawStatusAuras(g: CanvasRenderingContext2D): void {
    const view = this.view;
    if (!view || view.status !== 'active') return;
    const hero = this.hero;
    if (hero && view.hero.statuses.some((s) => s.id === 'shieldWall')) {
      const m = this.middle(hero);
      g.globalAlpha = 0.25 + Math.sin(this.time * 4) * 0.08;
      g.strokeStyle = '#5ee3f0';
      g.lineWidth = 1;
      g.beginPath();
      g.arc(m.x, m.y + 4, 22, Math.PI, 0);
      g.stroke();
      g.globalAlpha = 1;
    }
    if (hero && view.hero.statuses.some((s) => s.id === 'poison') && Math.random() < 0.15) {
      const m = this.middle(hero);
      this.particles.push({ x: m.x + (Math.random() - 0.5) * 16, y: m.y, vx: 0, vy: -12, life: 0.6, max: 0.6, color: '#7dff7a', size: 1, gravity: 0 });
    }
    if (hero && view.hero.statuses.some((s) => s.id === 'burn') && Math.random() < 0.2) {
      const m = this.middle(hero);
      this.particles.push({ x: m.x + (Math.random() - 0.5) * 16, y: m.y + 6, vx: 0, vy: -20, life: 0.5, max: 0.5, color: '#ff8a2a', size: 1, gravity: 0 });
    }
    const enemy = this.enemy;
    const enemyView = view.room.kind === 'combat' ? view.room.enemy : null;
    if (enemy && enemyView && enemy.alpha > 0.9) {
      const m = this.middle(enemy);
      const size = spriteSize(enemy.sprite);
      if (enemyView.intent.icon === 'heavy') {
        g.globalAlpha = 0.18 + Math.sin(this.time * 8) * 0.1;
        g.fillStyle = '#d63a44';
        g.beginPath();
        g.ellipse(m.x, m.y, (size.w * enemy.scale) / 2 + 6, (size.h * enemy.scale) / 2 + 6, 0, 0, Math.PI * 2);
        g.fill();
        g.globalAlpha = 1;
        const h = this.head(enemy);
        this.drawText(g, '!', h.x, h.y - 6 + Math.sin(this.time * 10), '#ff4a3a', true);
      }
      if (enemyView.statuses.some((s) => s.id === 'guard')) {
        g.globalAlpha = 0.35;
        g.fillStyle = '#c9d3de';
        g.fillRect(Math.round(m.x - (size.w * enemy.scale) / 2 - 6), Math.round(m.y - 14), 3, 28);
        g.globalAlpha = 1;
      }
      if (enemyView.statuses.some((s) => s.id === 'mirror')) {
        g.globalAlpha = 0.25 + Math.sin(this.time * 6) * 0.15;
        g.strokeStyle = '#c070ff';
        g.lineWidth = 2;
        g.strokeRect(
          Math.round(m.x - (size.w * enemy.scale) / 2 - 4),
          Math.round(m.y - (size.h * enemy.scale) / 2 - 4),
          size.w * enemy.scale + 8,
          size.h * enemy.scale + 8
        );
        g.globalAlpha = 1;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Backgrounds
  // -------------------------------------------------------------------------

  private renderBackground(): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = VIEW_W;
    canvas.height = VIEW_H;
    const g = canvas.getContext('2d');
    if (!g) return canvas;
    this.rng = createRng(hashString(`${this.theme}:${this.layout}:${this.roomIndex}`));
    if (this.layout === 'trap') this.paintTrapRoom(g);
    else if (this.layout === 'gate') this.paintGate(g);
    else this.paintHall(g);
    return canvas;
  }

  private paintBricks(g: CanvasRenderingContext2D, y0: number, y1: number): void {
    const p = this.pal;
    const rng = this.rng;
    g.fillStyle = p.mortar;
    g.fillRect(0, y0, VIEW_W, y1 - y0);
    const bw = 16;
    const bh = 8;
    for (let row = 0; y0 + row * bh < y1; row++) {
      const y = y0 + row * bh;
      const offset = row % 2 ? bw / 2 : 0;
      for (let x = -offset; x < VIEW_W; x += bw) {
        const r = rng.next();
        g.fillStyle = r < 0.2 ? p.wallDark : r > 0.85 ? p.wallLight : p.wall;
        g.fillRect(x + 1, y + 1, bw - 1, bh - 1);
        g.fillStyle = p.wallLight;
        g.globalAlpha = 0.4;
        g.fillRect(x + 1, y + 1, bw - 1, 1);
        g.globalAlpha = 1;
        if (rng.chance(0.35)) {
          g.fillStyle = p.wallDark;
          g.fillRect(x + rng.int(2, bw - 3), y + rng.int(2, bh - 3), 1, 1);
        }
      }
    }
  }

  private paintFloor(g: CanvasRenderingContext2D, y0: number, y1: number, x0 = 0, x1 = VIEW_W): void {
    const p = this.pal;
    const rng = this.rng;
    const t = 16;
    for (let y = y0; y < y1; y += t) {
      for (let x = x0; x < x1; x += t) {
        const r = rng.next();
        g.fillStyle = r < 0.25 ? p.floorDark : r > 0.8 ? p.floorLight : p.floor;
        g.fillRect(x, y, t, t);
        g.fillStyle = p.floorDark;
        g.fillRect(x, y, t, 1);
        g.fillRect(x, y, 1, t);
        if (rng.chance(0.3)) {
          g.fillStyle = p.floorLight;
          g.fillRect(x + rng.int(3, 12), y + rng.int(3, 12), 2, 1);
        }
      }
    }
  }

  private paintHall(g: CanvasRenderingContext2D): void {
    const p = this.pal;
    const rng = this.rng;
    this.paintBricks(g, 0, FLOOR_Y);
    g.fillStyle = p.wallDark;
    g.fillRect(0, FLOOR_Y - 4, VIEW_W, 4);
    g.fillStyle = '#000000';
    g.globalAlpha = 0.35;
    g.fillRect(0, FLOOR_Y, VIEW_W, 4);
    g.globalAlpha = 1;
    this.paintFloor(g, FLOOR_Y, VIEW_H);
    // Back doorway (exit) on the right wall.
    g.fillStyle = p.mortar;
    g.fillRect(VIEW_W - 34, FLOOR_Y - 34, 22, 34);
    g.fillStyle = '#000000';
    g.fillRect(VIEW_W - 32, FLOOR_Y - 32, 18, 32);
    g.fillStyle = p.wallLight;
    g.fillRect(VIEW_W - 34, FLOOR_Y - 36, 22, 2);

    switch (this.theme) {
      case 'crypt':
        for (let i = 0; i < 6; i++) this.bones(g, rng.int(8, VIEW_W - 16), rng.int(FLOOR_Y + 8, VIEW_H - 6));
        this.cobweb(g, 0, 0, 1);
        this.cobweb(g, VIEW_W, 0, -1);
        break;
      case 'forest':
        for (let i = 0; i < 40; i++) {
          g.fillStyle = rng.chance(0.5) ? '#3f7f2c' : '#2a5a20';
          g.fillRect(rng.int(0, VIEW_W), rng.int(0, FLOOR_Y), rng.int(1, 3), rng.int(1, 2));
        }
        for (let i = 0; i < 5; i++) this.roots(g, rng.int(0, VIEW_W), FLOOR_Y + rng.int(4, 60));
        for (let i = 0; i < 4; i++) this.mushroom(g, rng.int(10, VIEW_W - 10), rng.int(FLOOR_Y + 10, VIEW_H - 4));
        break;
      case 'volcano':
        for (let i = 0; i < 6; i++) this.lavaCrack(g, rng.int(0, VIEW_W), rng.int(FLOOR_Y + 6, VIEW_H - 4));
        g.fillStyle = '#ff6a2a';
        g.globalAlpha = 0.15;
        g.fillRect(0, VIEW_H - 10, VIEW_W, 10);
        g.globalAlpha = 1;
        break;
      case 'frozen':
        for (let x = 0; x < VIEW_W; x += rng.int(5, 11)) this.icicle(g, x, rng.int(3, 9));
        for (let i = 0; i < 60; i++) {
          g.fillStyle = '#d8f0ff';
          g.globalAlpha = 0.5;
          g.fillRect(rng.int(0, VIEW_W), rng.int(FLOOR_Y, VIEW_H), rng.int(1, 4), 1);
        }
        g.globalAlpha = 1;
        break;
      case 'temple':
        g.fillStyle = '#f2c14e';
        g.fillRect(0, 10, VIEW_W, 2);
        g.fillStyle = '#a77a22';
        g.fillRect(0, 12, VIEW_W, 1);
        this.pillar(g, 8);
        this.pillar(g, VIEW_W - 52);
        break;
      case 'shadow':
        for (let i = 0; i < 9; i++) this.rune(g, rng.int(8, VIEW_W - 12), rng.int(6, FLOOR_Y - 14));
        for (let i = 0; i < 4; i++) this.voidCrack(g, rng.int(0, VIEW_W), rng.int(FLOOR_Y + 10, VIEW_H - 6));
        break;
    }
  }

  private paintTrapRoom(g: CanvasRenderingContext2D): void {
    const p = this.pal;
    g.fillStyle = p.void;
    g.fillRect(0, 0, VIEW_W, VIEW_H);
    this.paintBricks(g, 0, VIEW_H);
    g.fillStyle = '#000000';
    g.globalAlpha = 0.45;
    g.fillRect(0, 0, VIEW_W, VIEW_H);
    g.globalAlpha = 1;
    // Corridor floor around the plate grid.
    this.paintFloor(g, 0, VIEW_H, GRID_X - 16, GRID_X + TILE * 3 + 16);
    g.fillStyle = p.wallDark;
    g.fillRect(GRID_X - 18, 0, 2, VIEW_H);
    g.fillRect(GRID_X + TILE * 3 + 16, 0, 2, VIEW_H);
    // Exit door at the top.
    const doorX = GRID_X + TILE * 1.5 - 12;
    g.fillStyle = '#6a4422';
    g.fillRect(doorX, 0, 24, GRID_TOP - 2);
    g.fillStyle = '#a8743a';
    for (let x = doorX + 2; x < doorX + 22; x += 5) g.fillRect(x, 0, 3, GRID_TOP - 3);
    g.fillStyle = '#f2c14e';
    g.fillRect(doorX + 16, 8, 2, 2);
    // Entrance mat at the bottom.
    g.fillStyle = p.floorLight;
    g.fillRect(GRID_X + TILE - 4, GRID_TOP + TILE * 4 + 4, TILE + 8, 20);
  }

  private paintGate(g: CanvasRenderingContext2D): void {
    const p = this.pal;
    this.paintBricks(g, 0, 104);
    this.paintFloor(g, 104, VIEW_H);
    // Arch
    const cx = VIEW_W / 2;
    g.fillStyle = p.mortar;
    g.fillRect(cx - 34, 26, 68, 80);
    g.beginPath();
    g.arc(cx, 34, 34, Math.PI, 0);
    g.fill();
    g.fillStyle = '#000000';
    g.fillRect(cx - 28, 32, 56, 74);
    g.beginPath();
    g.arc(cx, 36, 28, Math.PI, 0);
    g.fill();
    g.fillStyle = p.wallLight;
    for (let i = 0; i < 9; i++) {
      const a = Math.PI + (i / 8) * Math.PI;
      g.fillRect(Math.round(cx + Math.cos(a) * 32) - 2, Math.round(36 + Math.sin(a) * 32) - 2, 4, 4);
    }
    // Steps
    for (let i = 0; i < 3; i++) {
      g.fillStyle = i % 2 ? p.floorLight : p.floor;
      g.fillRect(cx - 40 - i * 6, 104 + i * 6, 80 + i * 12, 6);
    }
  }

  private renderVignette(): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = VIEW_W;
    canvas.height = VIEW_H;
    const g = canvas.getContext('2d');
    if (!g) return canvas;
    const grad = g.createRadialGradient(VIEW_W / 2, VIEW_H / 2, 50, VIEW_W / 2, VIEW_H / 2, 170);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.7)');
    g.fillStyle = grad;
    g.fillRect(0, 0, VIEW_W, VIEW_H);
    return canvas;
  }

  // -------------------------------------------------------------------------
  // Dynamic layers
  // -------------------------------------------------------------------------

  private torchSpots(): { x: number; y: number }[] {
    if (this.layout === 'trap') return [
      { x: GRID_X - 26, y: 40 },
      { x: GRID_X + TILE * 3 + 26, y: 40 },
      { x: GRID_X - 26, y: 100 },
      { x: GRID_X + TILE * 3 + 26, y: 100 },
    ];
    if (this.layout === 'gate') return [
      { x: 70, y: 50 },
      { x: 186, y: 50 },
    ];
    return [
      { x: 38, y: 26 },
      { x: 124, y: 26 },
      { x: 200, y: 26 },
    ];
  }

  private drawTorches(g: CanvasRenderingContext2D): void {
    for (const [i, t] of this.torchSpots().entries()) {
      const flicker = Math.sin(this.time * 9 + i * 2.1) * 0.5 + Math.sin(this.time * 23 + i) * 0.3;
      const glow = g.createRadialGradient(t.x, t.y, 2, t.x, t.y, 34 + flicker * 3);
      glow.addColorStop(0, `${this.pal.glow}55`);
      glow.addColorStop(1, `${this.pal.glow}00`);
      g.fillStyle = glow;
      g.fillRect(t.x - 40, t.y - 40, 80, 80);
      g.fillStyle = '#4a3a2a';
      g.fillRect(t.x - 1, t.y + 2, 3, 7);
      g.fillStyle = '#2a2018';
      g.fillRect(t.x - 2, t.y + 1, 5, 2);
      const flameH = 4 + Math.round(flicker * 1.5);
      g.fillStyle = '#ff8a2a';
      g.fillRect(t.x - 1, t.y - flameH + 1, 3, flameH);
      g.fillStyle = '#ffd24a';
      g.fillRect(t.x, t.y - flameH + 2, 1, flameH - 1);
      if (Math.random() < 0.05) {
        this.particles.push({ x: t.x, y: t.y - flameH, vx: (Math.random() - 0.5) * 6, vy: -14, life: 0.6, max: 0.6, color: '#ffb04a', size: 1, gravity: 0 });
      }
    }
  }

  private drawGateGlow(g: CanvasRenderingContext2D): void {
    const cx = VIEW_W / 2;
    const pulse = 0.25 + Math.sin(this.time * 1.5) * 0.08;
    const grad = g.createRadialGradient(cx, 80, 4, cx, 80, 40);
    grad.addColorStop(0, `${this.pal.accent}${Math.round(pulse * 255).toString(16).padStart(2, '0')}`);
    grad.addColorStop(1, `${this.pal.accent}00`);
    g.fillStyle = grad;
    g.fillRect(cx - 40, 34, 80, 72);
    const eyes = Math.sin(this.time * 0.7) > 0.2;
    if (eyes) {
      g.fillStyle = '#ff4a3a';
      g.fillRect(cx - 6, 70, 2, 1);
      g.fillRect(cx + 4, 70, 2, 1);
    }
  }

  private cellAt(row: number, col: number): CellView | null {
    const room = this.view?.room;
    if (!room || room.kind !== 'trap') return null;
    return room.cells[row]?.[col] ?? null;
  }

  private drawTrapGrid(g: CanvasRenderingContext2D): void {
    const view = this.view;
    if (!view || view.room.kind !== 'trap') return;
    const room = view.room;
    const pending = this.pendingHero;
    const heroRow = pending?.row ?? room.row;
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 3; c++) {
        const base = this.cellAt(r, c);
        const override = this.cellOverrides.get(`${r},${c}`);
        const x = GRID_X + c * TILE;
        const y = GRID_TOP + (3 - r) * TILE;
        const known: CellId | null = override?.cell ?? (base ? (base.state === 'trap' ? base.trap : base.state === 'pit' ? 'pit' : base.state === 'safe' ? 'empty' : null) : null);
        if (known === 'pit') {
          g.fillStyle = '#000000';
          g.fillRect(x + 1, y + 1, TILE - 2, TILE - 2);
          g.fillStyle = this.pal.wallDark;
          g.fillRect(x + 1, y + 1, TILE - 2, 3);
          continue;
        }
        g.fillStyle = this.pal.floorDark;
        g.fillRect(x, y, TILE, TILE);
        g.fillStyle = known === 'empty' ? this.pal.floorLight : this.pal.floor;
        g.fillRect(x + 2, y + 2, TILE - 4, TILE - 4);
        g.fillStyle = this.pal.wallLight;
        g.globalAlpha = 0.4;
        g.fillRect(x + 2, y + 2, TILE - 4, 1);
        g.globalAlpha = 1;
        const triggered = override?.triggered ?? base?.triggered ?? false;
        if (known && known !== 'empty') {
          const img = spriteCanvas(`trap:${known}`);
          if (img) {
            g.globalAlpha = triggered ? 0.55 : 1;
            g.drawImage(img, x + (TILE - img.width) / 2, y + (TILE - img.height) / 2);
            g.globalAlpha = 1;
          }
          if (!triggered) {
            g.strokeStyle = '#d63a44';
            g.lineWidth = 1;
            g.strokeRect(x + 2.5, y + 2.5, TILE - 5, TILE - 5);
          }
        } else if (known === 'empty') {
          g.fillStyle = '#7dff7a';
          g.globalAlpha = 0.5;
          g.fillRect(x + TILE / 2 - 1, y + TILE / 2 - 1, 2, 2);
          g.globalAlpha = 1;
        }
        const reachable =
          view.phase === 'active' && !pending && base?.reachable === true && r === heroRow + 1;
        if (reachable) {
          g.strokeStyle = '#5ee3f0';
          g.globalAlpha = 0.45 + Math.sin(this.time * 5) * 0.3;
          g.lineWidth = 1;
          g.strokeRect(x + 1.5, y + 1.5, TILE - 3, TILE - 3);
          g.globalAlpha = 1;
        }
      }
    }
    if (room.danger !== null && view.phase === 'active' && !pending && this.hero) {
      const h = this.head(this.hero);
      const color = room.danger === 0 ? '#7dff7a' : room.danger === 1 ? '#ffd24a' : '#ff6a6a';
      this.drawText(g, `${room.danger}`, h.x + 12, h.y + 6, color, false);
    }
  }

  private drawChests(g: CanvasRenderingContext2D): void {
    const view = this.view;
    if (!view || view.room.kind !== 'treasure') return;
    const chests: ChestView[] = view.room.chests;
    const xs = chestPositions(chests.length);
    const opened = this.openedChest ?? view.room.opened;
    chests.forEach((chest, i) => {
      const x = xs[i] ?? 128;
      const y = 112;
      const isOpen = opened === i;
      const faded = opened !== null && !isOpen;
      g.fillStyle = this.pal.wallLight;
      g.fillRect(x - 20, y, 40, 6);
      g.fillStyle = this.pal.wallDark;
      g.fillRect(x - 18, y + 6, 36, 4);
      if (!faded) {
        const glow = g.createRadialGradient(x, y - 10, 2, x, y - 10, 30);
        glow.addColorStop(0, chest.sealed && !chest.reward ? '#c070ff44' : '#f2c14e44');
        glow.addColorStop(1, '#00000000');
        g.fillStyle = glow;
        g.fillRect(x - 30, y - 40, 60, 50);
      }
      const img = spriteCanvas(isOpen ? 'prop:chestOpen' : 'prop:chestClosed');
      if (img) {
        g.globalAlpha = faded ? 0.4 : 1;
        g.drawImage(img, Math.round(x - img.width), y - img.height * 2, img.width * 2, img.height * 2);
        g.globalAlpha = 1;
      }
      if (chest.sealed && !isOpen) {
        g.strokeStyle = '#9aa3ad';
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(x - 14, y - 24);
        g.lineTo(x + 14, y - 4);
        g.moveTo(x + 14, y - 24);
        g.lineTo(x - 14, y - 4);
        g.stroke();
      }
      if (!isOpen && !faded) {
        const bob = Math.round(Math.sin(this.time * 2 + i) * 2);
        if (chest.reward) {
          const icon = spriteCanvas(this.rewardSprite(chest.reward));
          if (icon) g.drawImage(icon, x - icon.width / 2, y - 46 + bob);
        } else {
          this.drawText(g, '?', x, y - 36 + bob, '#c070ff', true);
        }
        this.drawText(g, `${i + 1}`, x, y + 18, '#f4efe6', false);
      }
    });
  }

  private drawClue(g: CanvasRenderingContext2D): void {
    if (!this.view?.clue || this.layout === 'gate') return;
    const x = this.layout === 'trap' ? GRID_X + TILE * 3 + 24 : 150;
    const y = this.layout === 'trap' ? 70 : 30;
    g.fillStyle = '#000000';
    g.globalAlpha = 0.7;
    g.fillRect(x, y, 1, 6);
    g.fillRect(x + 1, y + 5, 1, 4);
    g.fillRect(x - 1, y + 8, 1, 3);
    g.fillRect(x + 2, y + 2, 2, 1);
    g.globalAlpha = 1;
    if (Math.random() < 0.03) {
      this.particles.push({ x: x + 1, y: y + 8, vx: (Math.random() - 0.5) * 4, vy: 6, life: 1.2, max: 1.2, color: '#8a8494', size: 1, gravity: 10 });
    }
  }

  private drawExit(g: CanvasRenderingContext2D): void {
    const view = this.view;
    if (!view || view.phase !== 'cleared' || view.status !== 'active') return;
    const pulse = 0.4 + Math.sin(this.time * 4) * 0.3;
    g.globalAlpha = pulse;
    g.fillStyle = '#f2c14e';
    if (this.layout === 'trap') {
      g.fillRect(GRID_X + TILE * 1.5 - 12, GRID_TOP - 3, 24, 2);
    } else {
      g.fillRect(VIEW_W - 32, FLOOR_Y - 32, 18, 32);
    }
    g.globalAlpha = 1;
  }

  private drawText(g: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, big: boolean): void {
    g.font = `${big ? '16px' : '8px'} "Silkscreen", monospace`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 2;
    g.strokeStyle = '#0d0a12';
    g.strokeText(text, Math.round(x), Math.round(y));
    g.fillStyle = color;
    g.fillText(text, Math.round(x), Math.round(y));
  }

  private drawTexts(g: CanvasRenderingContext2D): void {
    for (const t of this.texts) {
      g.globalAlpha = Math.min(1, (t.life / t.max) * 2);
      this.drawText(g, t.text, t.x, t.y, t.color, t.big);
    }
    g.globalAlpha = 1;
  }

  private drawTitle(g: CanvasRenderingContext2D, title: { text: string; sub: string; life: number; max: number }): void {
    const k = title.life / title.max;
    const alpha = Math.min(1, k * 3, (1 - k) * 6 + 0.2);
    g.globalAlpha = alpha * 0.6;
    g.fillStyle = '#000000';
    g.fillRect(0, 52, VIEW_W, 40);
    g.globalAlpha = alpha;
    g.fillStyle = '#f2c14e';
    g.fillRect(0, 52, VIEW_W, 1);
    g.fillRect(0, 91, VIEW_W, 1);
    g.font = '8px "Silkscreen", monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#9aa3ad';
    g.fillText(title.sub, VIEW_W / 2, 62);
    g.font = '16px "Silkscreen", monospace';
    // Long titles fall back to the small size so they never run off the canvas.
    if (g.measureText(title.text).width > VIEW_W - 12) g.font = '8px "Silkscreen", monospace';
    g.lineWidth = 3;
    g.strokeStyle = '#0d0a12';
    g.strokeText(title.text, VIEW_W / 2, 78);
    g.fillStyle = '#f2c14e';
    g.fillText(title.text, VIEW_W / 2, 78);
    g.globalAlpha = 1;
  }

  // -------------------------------------------------------------------------
  // Decorations
  // -------------------------------------------------------------------------

  private bones(g: CanvasRenderingContext2D, x: number, y: number): void {
    g.fillStyle = '#c9c0b0';
    g.fillRect(x, y, 6, 1);
    g.fillRect(x - 1, y - 1, 2, 3);
    g.fillRect(x + 5, y - 1, 2, 3);
    if (this.rng.chance(0.4)) {
      g.fillRect(x + 10, y - 3, 4, 3);
      g.fillStyle = '#1a1424';
      g.fillRect(x + 11, y - 2, 1, 1);
    }
  }

  private cobweb(g: CanvasRenderingContext2D, x: number, y: number, dir: 1 | -1): void {
    g.strokeStyle = 'rgba(220,220,230,0.25)';
    g.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
      g.beginPath();
      g.moveTo(x, y + i * 6);
      g.lineTo(x + dir * i * 6, y);
      g.stroke();
    }
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + dir * 16, y + 16);
    g.stroke();
  }

  private roots(g: CanvasRenderingContext2D, x: number, y: number): void {
    g.fillStyle = '#3a2a1a';
    let cx = x;
    let cy = y;
    for (let i = 0; i < 18; i++) {
      g.fillRect(cx, cy, 2, 1);
      cx += 2;
      cy += this.rng.int(-1, 1);
    }
  }

  private mushroom(g: CanvasRenderingContext2D, x: number, y: number): void {
    g.fillStyle = '#e8e2d0';
    g.fillRect(x, y - 3, 1, 3);
    g.fillStyle = this.rng.chance(0.5) ? '#c070ff' : '#5ee3f0';
    g.fillRect(x - 2, y - 5, 5, 2);
  }

  private lavaCrack(g: CanvasRenderingContext2D, x: number, y: number): void {
    let cx = x;
    let cy = y;
    for (let i = 0; i < 12; i++) {
      g.fillStyle = i % 3 === 0 ? '#ffd24a' : '#ff6a2a';
      g.fillRect(cx, cy, 2, 1);
      cx += 2;
      cy += this.rng.int(-1, 1);
    }
  }

  private icicle(g: CanvasRenderingContext2D, x: number, length: number): void {
    for (let i = 0; i < length; i++) {
      g.fillStyle = i < 2 ? '#ffffff' : '#a8e0ff';
      g.fillRect(x, i, i < length - 2 ? 2 : 1, 1);
    }
  }

  private pillar(g: CanvasRenderingContext2D, x: number): void {
    g.fillStyle = '#8a6e44';
    g.fillRect(x, 14, 44, FLOOR_Y - 14);
    g.fillStyle = '#a8864e';
    for (let i = 4; i < 44; i += 8) g.fillRect(x + i, 16, 3, FLOOR_Y - 18);
    g.fillStyle = '#f2c14e';
    g.fillRect(x - 2, 14, 48, 3);
    g.fillRect(x - 2, FLOOR_Y - 4, 48, 3);
  }

  private rune(g: CanvasRenderingContext2D, x: number, y: number): void {
    g.fillStyle = '#5ee3f0';
    g.globalAlpha = 0.6;
    g.fillRect(x, y, 1, 5);
    g.fillRect(x + 1, y + 2, 2, 1);
    g.fillRect(x + 3, y, 1, 5);
    g.globalAlpha = 1;
  }

  private voidCrack(g: CanvasRenderingContext2D, x: number, y: number): void {
    let cx = x;
    let cy = y;
    for (let i = 0; i < 10; i++) {
      g.fillStyle = i % 2 ? '#7a5ac8' : '#2e1f52';
      g.fillRect(cx, cy, 2, 1);
      cx += 2;
      cy += this.rng.int(-1, 1);
    }
  }
}

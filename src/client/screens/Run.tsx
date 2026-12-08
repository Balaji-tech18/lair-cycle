import { useCallback, useEffect, useRef, useState } from 'react';
import type { RunResponse } from '../../shared/api';
import { CLASSES, ITEMS, MONSTERS, REWARDS, ROOM_INFO, TRAPS } from '../../shared/game/content';
import type {
  ActionOption,
  EnemyView,
  HeroStatus,
  PlayerAction,
  RunView,
  Tone,
} from '../../shared/game/types';
import { SceneCanvas } from '../components/SceneCanvas';
import { Bar, Modal, SoundToggle, Sprite } from '../components/ui';
import { api, ApiFailure, errorMessage } from '../lib/api';
import { sound } from '../lib/sound';
import { formatCountdown, formatDuration, useServerNow } from '../lib/time';
import type { Scene } from '../render/scene';

const TONE_CLASS: Record<Tone, string> = {
  info: 'text-mist',
  good: 'text-venom',
  bad: 'text-[#ff8a8a]',
  loot: 'text-gold',
  crit: 'text-[#ffd24a]',
  boss: 'text-crimson',
};

const STATUS_INFO: Record<string, { label: string; icon: string; good: boolean }> = {
  poison: { label: 'Poisoned', icon: 'icon:poison', good: false },
  burn: { label: 'Burning', icon: 'icon:burn', good: false },
  weak: { label: 'Weakened', icon: 'icon:debuff', good: false },
  shieldWall: { label: 'Shield Wall', icon: 'icon:shield', good: true },
  empowered: { label: 'Empowered', icon: 'icon:up', good: true },
  brace: { label: 'Braced', icon: 'icon:shield', good: true },
  defending: { label: 'Defending', icon: 'icon:shield', good: true },
  guard: { label: 'Guarded', icon: 'icon:shield', good: false },
  mirror: { label: 'Void Mirror', icon: 'icon:mirror', good: false },
  studied: { label: 'Weak spot found', icon: 'icon:eye', good: true },
};

const toAction = (o: ActionOption): PlayerAction | null => {
  switch (o.type) {
    case 'step':
      return o.col === undefined ? null : { type: 'step', col: o.col };
    case 'openChest':
      return o.index === undefined ? null : { type: 'openChest', index: o.index };
    case 'useItem':
      return o.item === undefined ? null : { type: 'useItem', item: o.item };
    default:
      return { type: o.type };
  }
};

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const StatusChips = ({ statuses }: { statuses: HeroStatus[] | EnemyView['statuses'] }) => {
  if (statuses.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Status effects">
      {statuses.map((s) => {
        const info = STATUS_INFO[s.id];
        if (!info) return null;
        const turns = s.turns < 100 ? ` ${s.turns}` : '';
        return (
          <li
            key={s.id}
            className={`flex items-center gap-1 rounded px-1.5 py-0.5 font-pixel text-[0.7rem] ${info.good ? 'bg-[#16302a] text-venom' : 'bg-[#3a1820] text-[#ff9a9a]'}`}
          >
            <Sprite id={info.icon} scale={2} />
            {info.label}
            {turns}
          </li>
        );
      })}
    </ul>
  );
};

const HeroHud = ({ view }: { view: RunView }) => {
  const h = view.hero;
  const cls = CLASSES[view.classId];
  return (
    <section className="panel p-3" aria-label="Your hero">
      <div className="flex items-center gap-3">
        <Sprite id={`hero:${view.classId}`} scale={2} label={cls.name} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between font-pixel text-sm">
            <span className="font-bold text-bone">{cls.name}</span>
            <span className="flex items-center gap-3 text-mist">
              <span title="Lanterns: light the way in trap rooms, search for secrets" className="flex items-center gap-1">
                <Sprite id="icon:lantern" scale={2} label="Lanterns" /> {view.insight}
              </span>
              <span title="Gold" className="flex items-center gap-1">
                <Sprite id="icon:coin" scale={2} label="Gold" /> {view.gold}
              </span>
            </span>
          </div>
          <div className="mt-1.5 grid grid-cols-[2rem_1fr_4.5rem] items-center gap-x-2 gap-y-1 font-pixel text-xs">
            <span className="text-crimson">HP</span>
            <Bar value={h.hp} max={h.maxHp} color="linear-gradient(180deg,#ff5a64,#b02a34)" label="Health" />
            <span className="text-right text-bone">
              {h.hp}/{h.maxHp}
            </span>
            <span className="text-cyan">MP</span>
            <Bar value={h.mp} max={h.maxMp} color="linear-gradient(180deg,#8af0f8,#2aa8b8)" label="Mana" />
            <span className="text-right text-bone">
              {h.mp}/{h.maxMp}
            </span>
          </div>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-[0.7rem] text-stone">
        <span>ATK {h.atk}</span>
        <span>DEF {h.def}</span>
        <span>MAG {h.mag}</span>
        {h.weapon ? <span className="text-gold">{ITEMS[h.weapon].name}</span> : null}
        {h.shield ? <span className="text-gold">{ITEMS[h.shield].name}</span> : null}
        {h.artifacts.map((a) => (
          <span key={a} className="text-[#c070ff]">
            {ITEMS[a].name}
            {a === 'phoenixFeather' && !h.phoenixReady ? ' (spent)' : ''}
          </span>
        ))}
      </div>
      <div className="mt-2">
        <StatusChips statuses={h.statuses} />
      </div>
    </section>
  );
};

const EnemyHud = ({ enemy, remaining }: { enemy: EnemyView; remaining: number }) => {
  const heavy = enemy.intent.icon === 'heavy';
  const tierLabel = enemy.tier === 'boss' ? 'BOSS' : enemy.elite ? 'ELITE' : enemy.tier === 'strong' ? 'STRONG' : 'MONSTER';
  return (
    <section className={`panel p-3 ${enemy.tier === 'boss' ? 'panel-crimson' : ''}`} aria-label="Enemy">
      <div className="flex items-center justify-between gap-2 font-pixel text-sm">
        <span className="flex items-center gap-2">
          <span className="font-bold text-bone">{enemy.name}</span>
          <span className="rounded bg-night px-1.5 text-[0.65rem] text-stone">{tierLabel}</span>
          {remaining > 0 ? <span className="text-[0.7rem] text-stone">+{remaining} more</span> : null}
        </span>
        <span className="text-bone">
          {enemy.hp}/{enemy.maxHp}
        </span>
      </div>
      <Bar
        className="mt-1.5"
        value={enemy.hp}
        max={enemy.maxHp}
        color="linear-gradient(180deg,#ff8a5a,#c8323c)"
        label={`${enemy.name} health`}
      />
      <div
        className={`mt-2 flex items-center gap-2 rounded px-2 py-1.5 ${heavy ? 'bg-[#3a1018] ring-2 ring-crimson' : 'bg-night'}`}
        aria-live="polite"
      >
        <Sprite id={`icon:${enemy.intent.icon}`} scale={3} />
        <div className="min-w-0 flex-1">
          <p className="font-pixel text-sm font-bold text-bone">
            Next: {enemy.intent.name}
            {enemy.intent.estimate !== null ? <span className="text-[#ff9a9a]"> · {enemy.intent.estimate} dmg</span> : null}
          </p>
          <p className="text-xs text-mist">{enemy.intent.hint}</p>
        </div>
      </div>
      <div className="mt-2">
        <StatusChips statuses={enemy.statuses} />
      </div>
      {enemy.details ? (
        <div className="mt-2 rounded bg-night p-2 text-xs text-mist">
          <p>
            <span className="font-pixel text-cyan">Pattern:</span> {enemy.details.pattern.join(' → ')}
          </p>
          <p className="mt-1">
            <span className="font-pixel text-cyan">ATK</span> {enemy.atk} · <span className="font-pixel text-cyan">DEF</span> {enemy.def}
            {enemy.undead ? ' · Undead' : ''}
          </p>
          <ul className="mt-1 list-disc pl-4">
            {enemy.details.traits.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
};

const RoomHud = ({ view }: { view: RunView }) => {
  const room = view.room;
  if (view.phase === 'cleared') {
    return (
      <section className="panel p-3 text-sm" aria-label="Room">
        <p className="font-pixel font-bold text-venom">Room cleared.</p>
        <p className="text-mist">
          {view.clue
            ? 'A cold draft seeps through a cracked stone in the wall...'
            : view.searched
              ? 'You have searched this room.'
              : 'Catch your breath, drink a potion, or spend a lantern to search for secrets.'}
        </p>
      </section>
    );
  }
  if (room.kind === 'combat') {
    return room.enemy ? <EnemyHud enemy={room.enemy} remaining={room.remaining} /> : null;
  }
  if (room.kind === 'trap') {
    const danger = room.danger;
    const traps = room.cells.flat().filter((c) => c.state === 'trap' && c.trap);
    return (
      <section className="panel p-3 text-sm" aria-label="Trap gauntlet">
        <p className="font-pixel font-bold text-bone">
          Danger sense:{' '}
          <span className={danger === 0 ? 'text-venom' : danger === 1 ? 'text-gold' : 'text-crimson'}>
            {danger === null ? '-' : `${danger} trap${danger === 1 ? '' : 's'}`}
          </span>{' '}
          among the plates you can reach.
        </p>
        <p className="mt-1 text-mist">
          Cross to the far door one row at a time. Spend lanterns to reveal the next row. Pits cannot be crossed.
        </p>
        {traps.length > 0 ? (
          <ul className="mt-2 flex flex-wrap gap-2 text-xs text-mist">
            {[...new Set(traps.map((c) => c.trap))].map((t) =>
              t ? (
                <li key={t} className="flex items-center gap-1">
                  <Sprite id={`trap:${t}`} scale={2} /> {TRAPS[t].desc}
                </li>
              ) : null
            )}
          </ul>
        ) : null}
      </section>
    );
  }
  return (
    <section className="panel p-3 text-sm" aria-label="Treasury">
      <p className="font-pixel font-bold text-gold">Choose one chest. The others seal forever.</p>
      <ul className="mt-2 space-y-1.5">
        {room.chests.map((c) => (
          <li key={c.index} className="flex items-center gap-2">
            <span className="font-pixel text-bone">{c.index + 1}.</span>
            {c.reward ? (
              <>
                <Sprite id={REWARDS[c.reward].item ? `item:${REWARDS[c.reward].item}` : 'item:gold'} scale={2} />
                <span className="text-bone">{REWARDS[c.reward].name}</span>
                <span className="text-xs text-mist">{REWARDS[c.reward].desc}</span>
              </>
            ) : (
              <span className="text-[#c070ff]">Sealed chest: contents unknown (a lantern reveals it)</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};

/** A big touch target with the icon above the label. 8px icons default to 3x (24px). */
const ActionButton = ({
  option,
  busy,
  onAct,
  label,
  variant = '',
  icon,
  iconScale = 3,
  glyph,
}: {
  option: ActionOption | undefined;
  busy: boolean;
  onAct: (o: ActionOption) => void;
  label?: string;
  variant?: string;
  icon?: string;
  iconScale?: number;
  glyph?: string;
}) => {
  if (!option) return null;
  return (
    <button
      type="button"
      className={`btn flex-col gap-1 px-2 py-2 text-sm leading-tight ${variant}`}
      disabled={busy || !option.enabled}
      title={option.hint}
      aria-label={`${label ?? option.label}. ${option.hint}`}
      onClick={() => onAct(option)}
    >
      {icon ? <Sprite id={icon} scale={iconScale} /> : null}
      {glyph ? (
        <span aria-hidden="true" className="font-sans text-2xl leading-none">
          {glyph}
        </span>
      ) : null}
      <span>{label ?? option.label}</span>
    </button>
  );
};

const ItemsButton = ({ count, busy, onOpen }: { count: number; busy: boolean; onOpen: () => void }) => (
  <button
    type="button"
    className="btn flex-col gap-1 px-2 py-2 text-sm leading-tight"
    disabled={busy || count === 0}
    onClick={onOpen}
  >
    <Sprite id="item:hpPotion" scale={2} />
    <span>Items ({count})</span>
  </button>
);

export const RunScreen = ({
  initial,
  closesAt,
  onExit,
  onFinished,
}: {
  initial: RunResponse;
  closesAt: number | null;
  onExit: () => void;
  onFinished: (res: RunResponse) => void;
}) => {
  const [view, setView] = useState<RunView>(initial.view);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [itemsOpen, setItemsOpen] = useState(false);
  const sceneRef = useRef<Scene | null>(null);
  const viewRef = useRef<RunView>(initial.view);
  const busyRef = useRef(false);
  const now = useServerNow();

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  const onReady = useCallback(
    (scene: Scene | null) => {
      sceneRef.current = scene;
      if (!scene) return;
      scene.sync(viewRef.current);
      if (initial.events.length > 0) void scene.play(initial.events, viewRef.current);
    },
    [initial]
  );

  const perform = useCallback(
    async (action: PlayerAction) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      setNotice(null);
      setItemsOpen(false);
      const current = viewRef.current;
      try {
        const res = await api.act({ runId: current.runId, turn: current.turn, action });
        const scene = sceneRef.current;
        if (scene) await scene.play(res.events, res.view);
        viewRef.current = res.view;
        setView(res.view);
        if (res.view.status !== 'active') {
          await wait(1200);
          onFinished(res);
        }
      } catch (error) {
        if (error instanceof ApiFailure && error.view) {
          sceneRef.current?.sync(error.view);
          viewRef.current = error.view;
          setView(error.view);
        }
        setNotice(errorMessage(error));
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [onFinished]
  );

  const onAct = useCallback(
    (option: ActionOption) => {
      const action = toAction(option);
      if (!action || !option.enabled) return;
      sound.play('click');
      void perform(action);
    },
    [perform]
  );

  const actions = view.actions;
  const find = (type: ActionOption['type'], pred?: (o: ActionOption) => boolean) =>
    actions.find((o) => o.type === type && (!pred || pred(o)));
  const items = actions.filter((o) => o.type === 'useItem');

  // Keyboard shortcuts for desktop players.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const list = viewRef.current.actions;
      const pick = (type: ActionOption['type'], pred?: (o: ActionOption) => boolean) =>
        list.find((o) => o.type === type && o.enabled && (!pred || pred(o)));
      const map: Record<string, ActionOption | undefined> = {
        a: pick('attack'),
        d: pick('defend'),
        s: pick('ability'),
        i: pick('inspect'),
        e: pick('escape'),
        l: pick('inspect'),
        f: pick('search'),
        Enter: pick('advance'),
        ArrowLeft: pick('step', (o) => o.col === 0),
        ArrowUp: pick('step', (o) => o.col === 1),
        ArrowRight: pick('step', (o) => o.col === 2),
        '1': pick('openChest', (o) => o.index === 0),
        '2': pick('openChest', (o) => o.index === 1),
        '3': pick('openChest', (o) => o.index === 2),
      };
      const option = map[e.key];
      if (option) {
        e.preventDefault();
        onAct(option);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onAct]);

  const roomType = view.dungeon.rooms[view.roomIndex] ?? 'encounter';
  const elapsed = (view.endedAt ?? now) - view.startedAt;
  const closingSoon = closesAt !== null && view.mode === 'scored' && closesAt - now < 15 * 60_000;
  const cls = CLASSES[view.classId];
  const room = view.room;

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-2 pb-6">
      <header className="sticky top-0 z-20 flex items-center gap-2 bg-ink/90 px-2 py-2 backdrop-blur">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onExit} aria-label="Back to menu (your run is saved)">
          ←
        </button>
        <ol className="flex flex-1 items-center justify-center gap-1" aria-label="Lair progress">
          {view.dungeon.rooms.map((type, i) => (
            <li
              key={i}
              title={ROOM_INFO[type].name}
              aria-current={i === view.roomIndex ? 'step' : undefined}
              className={`h-3 flex-1 rounded-sm ${i < view.roomIndex ? 'bg-gold' : i === view.roomIndex ? 'bg-cyan' : 'bg-edge'} ${type === 'boss' ? 'max-w-10' : 'max-w-8'}`}
            />
          ))}
        </ol>
        <span className="font-pixel text-sm text-gold" title="Current score">
          {view.score.total}
        </span>
        <span className="font-pixel text-xs text-stone" title="Run time">
          {formatDuration(elapsed)}
        </span>
        <SoundToggle />
      </header>

      <div className="relative">
        <SceneCanvas onReady={onReady} />
        <div className="pointer-events-none absolute left-2 top-2 flex gap-2">
          <span className="rounded bg-black/60 px-2 py-0.5 font-pixel text-[0.7rem] uppercase text-mist">
            Room {view.roomIndex + 1}: {ROOM_INFO[roomType].name}
          </span>
          {view.mode !== 'scored' ? (
            <span className="rounded bg-arcane/80 px-2 py-0.5 font-pixel text-[0.7rem] uppercase text-bone">
              {view.mode === 'preview' ? 'Forge test' : 'Practice'}
            </span>
          ) : null}
        </div>
      </div>

      {closingSoon ? (
        <p className="mx-2 rounded bg-[#3a1018] px-3 py-1.5 text-center font-pixel text-sm text-[#ff9a9a]" role="alert">
          Scored runs close in {formatCountdown((closesAt ?? now) - now)}. Unfinished runs are not scored.
        </p>
      ) : null}
      {notice ? (
        <p className="mx-2 rounded bg-[#3a1018] px-3 py-2 text-center text-sm text-bone" role="alert">
          {notice}
        </p>
      ) : null}

      <div className="grid gap-2 px-2 sm:grid-cols-2">
        <div className="sm:order-2">
          <RoomHud view={view} />
        </div>
        <div className="sm:order-1">
          <HeroHud view={view} />
        </div>
      </div>

      {view.status === 'active' ? (
        <section
          className="sticky bottom-0 z-20 grid grid-cols-3 gap-2 bg-gradient-to-t from-ink via-ink/95 to-ink/80 px-2 pb-3 pt-2"
          aria-label="Actions"
        >
          {view.phase === 'cleared' ? (
            <>
              <ActionButton option={find('advance')} busy={busy} onAct={onAct} icon="icon:door" variant="btn-gold col-span-3 text-base" />
              <ActionButton option={find('search')} busy={busy} onAct={onAct} icon="icon:lantern" label="Search (1 lantern)" variant="col-span-2" />
              <ItemsButton count={items.length} busy={busy} onOpen={() => setItemsOpen(true)} />
            </>
          ) : room.kind === 'combat' ? (
            <>
              <ActionButton option={find('attack')} busy={busy} onAct={onAct} icon="icon:sword" variant="btn-gold" />
              <ActionButton option={find('defend')} busy={busy} onAct={onAct} icon="icon:shield" />
              <ActionButton option={find('ability')} busy={busy} onAct={onAct} icon="icon:star" label={cls.ability.name} variant="btn-cyan" />
              <ItemsButton count={items.length} busy={busy} onOpen={() => setItemsOpen(true)} />
              <ActionButton option={find('inspect')} busy={busy} onAct={onAct} icon="icon:eye" />
              <ActionButton option={find('escape')} busy={busy} onAct={onAct} icon="icon:door" variant="btn-ghost" />
            </>
          ) : room.kind === 'trap' ? (
            <>
              <ActionButton option={find('step', (o) => o.col === 0)} busy={busy} onAct={onAct} glyph="↖" label="Left" />
              <ActionButton option={find('step', (o) => o.col === 1)} busy={busy} onAct={onAct} glyph="↑" label="Ahead" />
              <ActionButton option={find('step', (o) => o.col === 2)} busy={busy} onAct={onAct} glyph="↗" label="Right" />
              <ActionButton option={find('inspect')} busy={busy} onAct={onAct} icon="icon:lantern" label={`Lantern (${view.insight})`} />
              <ActionButton option={find('ability')} busy={busy} onAct={onAct} icon="icon:star" label={cls.ability.trapName} variant="btn-cyan" />
              <ItemsButton count={items.length} busy={busy} onOpen={() => setItemsOpen(true)} />
            </>
          ) : (
            <>
              {actions
                .filter((o) => o.type === 'openChest')
                .map((o) => (
                  <ActionButton
                    key={o.index}
                    option={o}
                    busy={busy}
                    onAct={onAct}
                    icon="prop:chestClosed"
                    iconScale={2}
                    variant="btn-gold"
                    label={`Chest ${(o.index ?? 0) + 1}`}
                  />
                ))}
              <ActionButton option={find('inspect')} busy={busy} onAct={onAct} icon="icon:lantern" label="Lantern" />
              <ItemsButton count={items.length} busy={busy} onOpen={() => setItemsOpen(true)} />
            </>
          )}
        </section>
      ) : (
        <div className="px-2">
          <button type="button" className="btn btn-gold w-full" onClick={() => onFinished({ ok: true, view, events: [], result: null })}>
            See results
          </button>
        </div>
      )}

      <section className="panel mx-2 p-3" aria-label="Combat log">
        <ol className="space-y-0.5 text-sm" aria-live="polite">
          {view.log.slice(-5).map((line, i) => (
            <li key={`${view.turn}-${i}`} className={TONE_CLASS[line.tone]}>
              {line.text}
            </li>
          ))}
        </ol>
      </section>

      <p className="px-3 text-center text-[0.7rem] text-stone">
        Shortcuts: A attack · D defend · S ability · I inspect · E escape · arrows step · 1-3 chests · Enter onward
      </p>

      <Modal open={itemsOpen} title="Your pack" onClose={() => setItemsOpen(false)}>
        {items.length === 0 ? <p className="text-sm text-mist">Nothing usable right now.</p> : null}
        <ul className="space-y-2">
          {items.map((o) => (
            <li key={o.item} className="flex items-center gap-3 rounded bg-night p-2">
              {o.item ? <Sprite id={`item:${o.item}`} scale={2} /> : null}
              <div className="min-w-0 flex-1">
                <p className="font-pixel text-sm font-bold text-bone">{o.label}</p>
                <p className="text-xs text-mist">{o.hint}</p>
              </div>
              <button type="button" className="btn btn-gold btn-sm" disabled={busy || !o.enabled} onClick={() => onAct(o)}>
                Use
              </button>
            </li>
          ))}
        </ul>
        <h3 className="mt-4 font-pixel text-sm font-bold text-gold">Equipment</h3>
        <ul className="mt-1 space-y-1 text-sm text-mist">
          <li>Weapon: {view.hero.weapon ? `${ITEMS[view.hero.weapon].name} (${ITEMS[view.hero.weapon].desc})` : 'standard issue'}</li>
          <li>Shield: {view.hero.shield ? `${ITEMS[view.hero.shield].name} (${ITEMS[view.hero.shield].desc})` : 'none'}</li>
          {view.hero.artifacts.map((a) => (
            <li key={a}>
              Artifact: {ITEMS[a].name}. {ITEMS[a].desc}
            </li>
          ))}
        </ul>
        {room.kind === 'combat' && room.enemy ? (
          <p className="mt-3 text-xs text-stone">
            Using an item in combat takes your turn. {MONSTERS[room.enemy.id].lore}
          </p>
        ) : (
          <p className="mt-3 text-xs text-stone">Out of combat, potions do not cost a turn.</p>
        )}
      </Modal>
    </div>
  );
};

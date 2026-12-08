import { useEffect, useState, type ReactNode } from 'react';
import type { ForgeStateResponse, RunResponse, ValidationSummary } from '../../shared/api';
import {
  BOSS_MONSTERS,
  BOUNTIES,
  BUDGET,
  CLASSES,
  CLASS_IDS,
  DESCRIPTION_MAX,
  DIFFICULTIES,
  DIFFICULTY_IDS,
  ELITE_MONSTERS,
  ELITE_SCALING,
  ENCOUNTER_MONSTERS,
  MAX_CHESTS,
  MAX_ENCOUNTER_MONSTERS,
  MAX_PITS,
  MAX_TRAPS,
  MONSTERS,
  NAME_MAX,
  PIT_COST,
  REWARDS,
  REWARD_IDS,
  ROOM_INFO,
  SECRET_COST,
  SECRET_REWARD_IDS,
  THEMES,
  THEME_IDS,
  TRAPS,
  TRAP_IDS,
} from '../../shared/game/content';
import type {
  CellId,
  ClassId,
  DungeonConfig,
  MonsterId,
  RewardId,
  RoomConfig,
} from '../../shared/game/types';
import { checkRules, dungeonCost, dungeonGold, parseDraft, roomCost, trapPathExists } from '../../shared/game/validate';
import { Bar, ErrorNote, Loading, Modal, ScreenHeader, Skulls, Sprite } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { sound } from '../lib/sound';
import { formatCountdown, formatUtcTime, useServerNow } from '../lib/time';

type Tool =
  | { kind: 'monster'; id: MonsterId }
  | { kind: 'cell'; id: CellId }
  | { kind: 'reward'; id: RewardId };

const rewardIcon = (id: RewardId): string => {
  const item = REWARDS[id].item;
  return item ? `item:${item}` : 'item:gold';
};

const ROOM_ICON: Record<RoomConfig['type'], string> = {
  encounter: 'icon:sword',
  trap: 'trap:spikes',
  treasure: 'item:gold',
  elite: 'icon:shield',
  boss: 'icon:skull',
};

const Threat = ({ rating }: { rating: number }) => (
  <span className="font-pixel text-[0.7rem] text-crimson" aria-label={`Threat ${rating} of 5`} title={`Threat ${rating} of 5`}>
    {'◆'.repeat(rating)}
    <span className="text-edge">{'◆'.repeat(5 - rating)}</span>
  </span>
);

const Card = ({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) => (
  <section className="panel p-3">
    <div className="mb-2 flex items-center justify-between gap-2">
      <h2 className="font-pixel text-base font-bold text-gold">{title}</h2>
      {right}
    </div>
    {children}
  </section>
);

const roomSummary = (room: RoomConfig): string => {
  switch (room.type) {
    case 'encounter':
      return room.monsters.map((m) => MONSTERS[m].name).join(', ') || 'No monsters';
    case 'trap': {
      const cells = room.grid.flat();
      const traps = cells.filter((c) => c !== 'empty' && c !== 'pit').length;
      const pits = cells.filter((c) => c === 'pit').length;
      return `${traps} trap${traps === 1 ? '' : 's'}, ${pits} pit${pits === 1 ? '' : 's'}`;
    }
    case 'treasure':
      return room.chests.map((c) => `${REWARDS[c.reward].name}${c.sealed ? ' (sealed)' : ''}`).join(', ') || 'No chests';
    case 'elite':
      return MONSTERS[room.monster].tier === 'strong' ? MONSTERS[room.monster].eliteName : MONSTERS[room.monster].name;
    case 'boss':
      return `${MONSTERS[room.boss].name}, ${room.bounty} gold bounty`;
  }
};

// ---------------------------------------------------------------------------
// Room editors
// ---------------------------------------------------------------------------

const EncounterEditor = ({
  room,
  tool,
  setTool,
  onChange,
}: {
  room: Extract<RoomConfig, { type: 'encounter' }>;
  tool: Tool | null;
  setTool: (t: Tool | null) => void;
  onChange: (monsters: MonsterId[]) => void;
}) => {
  const slots = Array.from({ length: MAX_ENCOUNTER_MONSTERS }, (_, i) => room.monsters[i] ?? null);
  const place = (i: number) => {
    const next = [...room.monsters];
    if (tool?.kind === 'monster') {
      if (i < next.length) next[i] = tool.id;
      else next.push(tool.id);
    } else if (i < next.length) {
      next.splice(i, 1);
    }
    sound.play('click');
    onChange(next);
  };
  return (
    <div className="space-y-3">
      <p className="text-xs text-mist">Pick a monster below, then tap a slot. Tap a filled slot with nothing selected to clear it. Monsters fight one at a time, left to right.</p>
      <div className="grid grid-cols-3 gap-2">
        {slots.map((m, i) => (
          <button key={i} type="button" className="tile flex-col gap-1 p-1" aria-label={m ? `Slot ${i + 1}: ${MONSTERS[m].name}` : `Slot ${i + 1}: empty`} onClick={() => place(i)}>
            {m ? (
              <>
                <Sprite id={`monster:${m}`} scale={2} />
                <span className="font-pixel text-[0.65rem] text-bone">{MONSTERS[m].name}</span>
              </>
            ) : (
              <span className="font-pixel text-xs text-stone">Empty</span>
            )}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2" role="toolbar" aria-label="Monster palette">
        {ENCOUNTER_MONSTERS.map((id) => (
          <button
            key={id}
            type="button"
            className="chip"
            aria-pressed={tool?.kind === 'monster' && tool.id === id}
            onClick={() => setTool(tool?.kind === 'monster' && tool.id === id ? null : { kind: 'monster', id })}
            title={`${MONSTERS[id].lore} HP ${MONSTERS[id].hp}, ATK ${MONSTERS[id].atk}, DEF ${MONSTERS[id].def}`}
          >
            <Sprite id={`monster:${id}`} scale={2} />
            {MONSTERS[id].name} <Threat rating={MONSTERS[id].rating} /> <span className="text-gold">{MONSTERS[id].cost}</span>
          </button>
        ))}
      </div>
    </div>
  );
};

const TrapEditor = ({
  room,
  tool,
  setTool,
  onChange,
}: {
  room: Extract<RoomConfig, { type: 'trap' }>;
  tool: Tool | null;
  setTool: (t: Tool | null) => void;
  onChange: (grid: CellId[][]) => void;
}) => {
  const cells = room.grid.flat();
  const traps = cells.filter((c) => c !== 'empty' && c !== 'pit').length;
  const pits = cells.filter((c) => c === 'pit').length;
  const pathOk = trapPathExists(room.grid);
  const paint = (r: number, c: number) => {
    const next = room.grid.map((row) => [...row]);
    const row = next[r];
    if (!row) return;
    const current = row[c] ?? 'empty';
    row[c] = tool?.kind === 'cell' ? (current === tool.id ? 'empty' : tool.id) : 'empty';
    sound.play('step');
    onChange(next);
  };
  const tools: { id: CellId; label: string; cost: number; icon: string | null }[] = [
    ...TRAP_IDS.map((id) => ({ id, label: TRAPS[id].name, cost: TRAPS[id].cost, icon: `trap:${id}` })),
    { id: 'pit', label: 'Pit (blocks)', cost: PIT_COST, icon: null },
    { id: 'empty', label: 'Erase', cost: 0, icon: null },
  ];
  return (
    <div className="space-y-3">
      <p className="text-xs text-mist">
        Adventurers enter at the bottom and step one row at a time to the exit. Traps stay hidden until revealed or stepped on. Pits are
        visible and impassable: leave at least one path.
      </p>
      <div className="mx-auto w-full max-w-[15rem]">
        <p className="mb-1 text-center font-pixel text-xs text-gold">▲ EXIT</p>
        <div className="grid grid-cols-3 gap-1.5">
          {[3, 2, 1, 0].map((r) =>
            [0, 1, 2].map((c) => {
              const cell = room.grid[r]?.[c] ?? 'empty';
              const kind = cell === 'pit' ? 'pit' : cell === 'empty' ? 'empty' : 'trap';
              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  className="tile"
                  data-kind={kind}
                  aria-label={`Row ${r + 1}, column ${c + 1}: ${cell === 'empty' ? 'safe plate' : cell === 'pit' ? 'pit' : TRAPS[cell].name}`}
                  onClick={() => paint(r, c)}
                >
                  {cell !== 'empty' && cell !== 'pit' ? <Sprite id={`trap:${cell}`} scale={2} /> : null}
                  {cell === 'pit' ? <span className="font-pixel text-xs text-stone">PIT</span> : null}
                </button>
              );
            })
          )}
        </div>
        <p className="mt-1 text-center font-pixel text-xs text-stone">▼ ENTRANCE</p>
      </div>
      <p className={`text-center text-xs ${pathOk ? 'text-venom' : 'text-crimson'}`}>
        {traps}/{MAX_TRAPS} traps · {pits}/{MAX_PITS} pits · {pathOk ? 'a path exists' : 'no path to the exit!'}
      </p>
      <div className="flex flex-wrap gap-2" role="toolbar" aria-label="Trap palette">
        {tools.map((t) => (
          <button
            key={t.id}
            type="button"
            className="chip"
            aria-pressed={tool?.kind === 'cell' && tool.id === t.id}
            title={t.id !== 'empty' && t.id !== 'pit' ? TRAPS[t.id].desc : t.label}
            onClick={() => setTool(tool?.kind === 'cell' && tool.id === t.id ? null : { kind: 'cell', id: t.id })}
          >
            {t.icon ? <Sprite id={t.icon} scale={2} /> : null}
            {t.label}
            {t.cost ? <span className="text-gold">{t.cost}</span> : null}
          </button>
        ))}
      </div>
    </div>
  );
};

const TreasureEditor = ({
  room,
  tool,
  setTool,
  onChange,
}: {
  room: Extract<RoomConfig, { type: 'treasure' }>;
  tool: Tool | null;
  setTool: (t: Tool | null) => void;
  onChange: (chests: Extract<RoomConfig, { type: 'treasure' }>['chests']) => void;
}) => {
  const slots = Array.from({ length: MAX_CHESTS }, (_, i) => room.chests[i] ?? null);
  const place = (i: number) => {
    const next = room.chests.map((c) => ({ ...c }));
    if (tool?.kind === 'reward') {
      const existing = next[i];
      if (existing) existing.reward = tool.id;
      else next.push({ reward: tool.id, sealed: false });
    } else if (i < next.length) {
      next.splice(i, 1);
    }
    sound.play('coin');
    onChange(next);
  };
  const toggleSeal = (i: number) => {
    const next = room.chests.map((c, j) => ({ ...c, sealed: j === i ? !c.sealed : false }));
    onChange(next);
  };
  return (
    <div className="space-y-3">
      <p className="text-xs text-mist">
        The adventurer may open only one chest, so make the choice interesting. You may seal one chest to hide its contents (a lantern
        reveals it).
      </p>
      <div className="grid grid-cols-3 gap-2">
        {slots.map((chest, i) => (
          <div key={i} className="flex flex-col gap-1">
            <button type="button" className="tile flex-col gap-1 p-1" aria-label={chest ? `Chest ${i + 1}: ${REWARDS[chest.reward].name}` : `Chest ${i + 1}: empty`} onClick={() => place(i)}>
              {chest ? (
                <>
                  <Sprite id={rewardIcon(chest.reward)} scale={2} />
                  <span className="text-center font-pixel text-[0.6rem] leading-tight text-bone">{REWARDS[chest.reward].name}</span>
                </>
              ) : (
                <span className="font-pixel text-xs text-stone">Empty</span>
              )}
            </button>
            {chest ? (
              <button type="button" className="chip justify-center text-xs" aria-pressed={chest.sealed} onClick={() => toggleSeal(i)}>
                {chest.sealed ? 'Sealed' : 'Seal'}
              </button>
            ) : null}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2" role="toolbar" aria-label="Reward palette">
        {REWARD_IDS.map((id) => (
          <button
            key={id}
            type="button"
            className="chip"
            aria-pressed={tool?.kind === 'reward' && tool.id === id}
            title={REWARDS[id].desc}
            onClick={() => setTool(tool?.kind === 'reward' && tool.id === id ? null : { kind: 'reward', id })}
          >
            <Sprite id={rewardIcon(id)} scale={2} />
            {REWARDS[id].name}
            <span className="text-gold">{REWARDS[id].cost}</span>
            {REWARDS[id].artifact ? <span className="text-[#c070ff]">★</span> : null}
          </button>
        ))}
      </div>
    </div>
  );
};

const MonsterCard = ({
  id,
  elite,
  selected,
  onSelect,
}: {
  id: MonsterId;
  elite: boolean;
  selected: boolean;
  onSelect: () => void;
}) => {
  const m = MONSTERS[id];
  const boost = elite && m.tier === 'strong';
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      className={`panel flex flex-col items-center gap-1 p-2 text-center ${selected ? 'panel-gold' : 'opacity-80'}`}
      onClick={onSelect}
    >
      <Sprite id={`monster:${id}`} scale={m.tier === 'boss' ? 1 : 2} />
      <span className="font-pixel text-sm font-bold text-bone">{boost ? m.eliteName : m.name}</span>
      <Threat rating={m.rating} />
      <span className="text-[0.7rem] text-stone">
        HP {Math.round(m.hp * (boost ? ELITE_SCALING.hp : 1))} · ATK {Math.round(m.atk * (boost ? ELITE_SCALING.atk : 1))} · DEF {m.def}
      </span>
      <span className="font-pixel text-xs text-gold">{elite ? m.eliteCost : m.cost} pts</span>
    </button>
  );
};

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export const ForgeScreen = ({ onBack, onTestRun }: { onBack: () => void; onTestRun: (res: RunResponse) => void }) => {
  const [state, setState] = useState<ForgeStateResponse | null>(null);
  const [draft, setDraft] = useState<DungeonConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState(0);
  const [tool, setTool] = useState<Tool | null>(null);
  const [check, setCheck] = useState<ValidationSummary | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [testClass, setTestClass] = useState<ClassId>('warrior');
  const [saveState, setSaveState] = useState<'idle' | 'pending' | 'saved' | 'error'>('idle');
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [sealedNow, setSealedNow] = useState(false);
  const now = useServerNow();

  useEffect(() => {
    let cancelled = false;
    api
      .forge()
      .then((res) => {
        if (cancelled) return;
        setState(res);
        setDraft(res.submitted?.config ?? res.draft);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(errorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const editable = state?.canForge === true && !sealedNow;

  useEffect(() => {
    if (!draft || !editable || saveState !== 'pending') return;
    const id = setTimeout(() => {
      api
        .saveDraft(draft)
        .then(() => setSaveState('saved'))
        .catch(() => setSaveState('error'));
    }, 1200);
    return () => clearTimeout(id);
  }, [draft, editable, saveState]);

  if (error) {
    return (
      <div className="mx-auto max-w-xl">
        <ScreenHeader title="Lair Forge" onBack={onBack} />
        <div className="p-3">
          <ErrorNote message={error} onRetry={() => setAttempt((a) => a + 1)} />
        </div>
      </div>
    );
  }
  if (!state || !draft) return <Loading label="Stoking the forge..." />;

  const update = (fn: (d: DungeonConfig) => void) => {
    if (!editable) return;
    const next = structuredClone(draft);
    fn(next);
    setDraft(next);
    setCheck(null);
    setSaveState('pending');
  };

  const setRoom = (index: number, room: RoomConfig) =>
    update((d) => {
      d.rooms[index] = room;
    });

  const moveRoom = (from: number, to: number) => {
    if (from === to || from > 3 || to > 3 || to < 0) return;
    sound.play('click');
    update((d) => {
      const [room] = d.rooms.splice(from, 1);
      if (room) d.rooms.splice(to, 0, room);
      if (d.secret && d.secret.roomIndex === from) d.secret.roomIndex = to;
      else if (d.secret) {
        const s = d.secret.roomIndex;
        if (from < s && to >= s) d.secret.roomIndex = s - 1;
        else if (from > s && to <= s) d.secret.roomIndex = s + 1;
      }
    });
    setSelected(to);
  };

  const cost = dungeonCost(draft);
  const remaining = BUDGET - cost.total;
  const gold = dungeonGold(draft);
  const parsed = parseDraft(draft);
  const rules = checkRules(draft);
  const liveErrors = [...parsed.errors, ...rules.errors];
  const room = draft.rooms[selected] ?? draft.rooms[0];

  const runCheck = async () => {
    setChecking(true);
    try {
      const res = await api.validate(draft);
      setCheck(res.result);
    } catch (e) {
      setCheck({ ok: false, errors: [errorMessage(e)], warnings: [], cost: cost.total, breakdown: [], sim: null });
    } finally {
      setChecking(false);
    }
  };

  const testRun = async () => {
    setBusy(true);
    try {
      if (editable) await api.saveDraft(draft);
      const res = await api.testRun(draft, testClass);
      onTestRun(res);
    } catch (e) {
      setCheck({ ok: false, errors: [errorMessage(e)], warnings: [], cost: cost.total, breakdown: [], sim: null });
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    setBusy(true);
    setConfirmOpen(false);
    try {
      const res = await api.submit(draft);
      setCheck(res.result);
      if (res.submitted) {
        sound.play('secret');
        setSealedNow(true);
      }
    } catch (e) {
      setCheck({ ok: false, errors: [errorMessage(e)], warnings: [], cost: cost.total, breakdown: [], sim: null });
    } finally {
      setBusy(false);
    }
  };

  const sealed = sealedNow || (state.submitted !== null && !state.submitted.generated);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-3 pb-16">
      <ScreenHeader
        title="Lair Forge"
        onBack={onBack}
        right={
          editable ? (
            <span className="font-pixel text-xs text-stone" aria-live="polite">
              {saveState === 'pending' ? 'Saving...' : saveState === 'saved' ? 'Draft saved' : saveState === 'error' ? 'Save failed' : ''}
            </span>
          ) : null
        }
      />

      <div className="sticky top-[52px] z-10 mx-3 rounded bg-ink/95 p-2 shadow-lg backdrop-blur">
        <div className="mb-1 flex items-center justify-between font-pixel text-sm">
          <span className="text-mist">
            Budget <span className="text-bone">{BUDGET.toLocaleString('en-US')}</span>
          </span>
          <span className="text-mist">
            Used <span className="text-bone">{cost.total}</span>
          </span>
          <span className={remaining < 0 ? 'text-crimson' : 'text-venom'}>Remaining {remaining}</span>
        </div>
        <Bar value={cost.total} max={BUDGET} color={remaining < 0 ? '#d63a44' : 'linear-gradient(90deg,#f2c14e,#ffd96a)'} label="Budget used" />
      </div>

      <div className="flex flex-col gap-3 px-3">
        {!editable ? (
          <div className={`panel p-3 text-sm ${sealed ? 'panel-gold' : ''}`}>
            <p className="font-pixel font-bold text-gold">{sealed ? 'Your lair is sealed.' : 'The forge is closed.'}</p>
            <p className="text-mist">
              {sealed ? `It opens to challengers when Day ${state.dayNumber} begins. You may still test it, but you can no longer change it.` : state.reason}
            </p>
          </div>
        ) : (
          <div className="panel panel-gold p-3 text-sm">
            <p className="font-pixel font-bold text-gold">Forge Day {state.dayNumber}&apos;s lair</p>
            <p className="text-mist">
              Deadline {formatUtcTime(state.deadline)} ({formatCountdown(state.deadline - now)} left). If you miss it, a fallback lair is
              generated in your name.
            </p>
          </div>
        )}

        <Card title="1 · Name and theme">
          <label className="block text-xs text-mist" htmlFor="lair-name">
            Lair name
          </label>
          <input
            id="lair-name"
            className="mt-1 w-full rounded bg-night px-3 py-2 font-fantasy text-lg text-bone outline-none ring-2 ring-edge focus:ring-cyan disabled:opacity-60"
            maxLength={NAME_MAX}
            placeholder="The Vault of ..."
            value={draft.name}
            disabled={!editable}
            onChange={(e) => update((d) => void (d.name = e.target.value))}
          />
          <label className="mt-3 block text-xs text-mist" htmlFor="lair-desc">
            Description (optional)
          </label>
          <textarea
            id="lair-desc"
            className="mt-1 w-full rounded bg-night px-3 py-2 text-sm text-bone outline-none ring-2 ring-edge focus:ring-cyan disabled:opacity-60"
            maxLength={DESCRIPTION_MAX}
            rows={2}
            placeholder="Warn the adventurers... or lure them in."
            value={draft.description}
            disabled={!editable}
            onChange={(e) => update((d) => void (d.description = e.target.value))}
          />
          <p className="mt-3 text-xs text-mist">Theme</p>
          <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Theme">
            {THEME_IDS.map((t) => (
              <button
                key={t}
                type="button"
                role="radio"
                aria-checked={draft.theme === t}
                aria-pressed={draft.theme === t}
                className="chip flex-col items-start text-left"
                disabled={!editable}
                onClick={() => update((d) => void (d.theme = t))}
              >
                <span className="font-bold">{THEMES[t].name}</span>
                <span className="text-[0.7rem] text-stone">{THEMES[t].blurb}</span>
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs text-mist">Difficulty</p>
          <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Difficulty">
            {DIFFICULTY_IDS.map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={draft.difficulty === id}
                aria-pressed={draft.difficulty === id}
                className="chip flex-col"
                disabled={!editable}
                onClick={() => update((d) => void (d.difficulty = id))}
                title={DIFFICULTIES[id].desc}
              >
                <Skulls difficulty={id} />
                {DIFFICULTIES[id].name}
              </button>
            ))}
          </div>
        </Card>

        <Card title="2 · Arrange the rooms">
          <p className="mb-2 text-xs text-mist">Drag a room or use the arrows to reorder. The boss always stays last.</p>
          <ol className="flex flex-col gap-2">
            {draft.rooms.map((r, i) => {
              const locked = r.type === 'boss';
              return (
                <li
                  key={`${r.type}-${i}`}
                  draggable={editable && !locked}
                  onDragStart={() => setDragIndex(i)}
                  onDragOver={(e) => {
                    if (dragIndex !== null && !locked) e.preventDefault();
                  }}
                  onDrop={() => {
                    if (dragIndex !== null) moveRoom(dragIndex, i);
                    setDragIndex(null);
                  }}
                  className={`flex items-center gap-2 rounded p-2 ${selected === i ? 'bg-[#3a2e14] ring-2 ring-gold' : 'bg-night/80'}`}
                >
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setSelected(i)} aria-label={`Edit room ${i + 1}: ${ROOM_INFO[r.type].name}`}>
                    <span className="font-pixel text-lg font-bold text-stone">{i + 1}</span>
                    <Sprite id={ROOM_ICON[r.type]} scale={2} />
                    <span className="min-w-0">
                      <span className="block font-pixel text-sm font-bold text-bone">{ROOM_INFO[r.type].name}</span>
                      <span className="block truncate text-xs text-mist">{roomSummary(r)}</span>
                    </span>
                  </button>
                  <span className="font-pixel text-xs text-gold">{roomCost(r)}</span>
                  {!locked && editable ? (
                    <span className="flex gap-1">
                      <button type="button" className="btn btn-ghost btn-sm" disabled={i === 0} onClick={() => moveRoom(i, i - 1)} aria-label="Move up">
                        ▲
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" disabled={i >= 3} onClick={() => moveRoom(i, i + 1)} aria-label="Move down">
                        ▼
                      </button>
                    </span>
                  ) : (
                    <span className="px-2 text-xs text-stone">{locked ? '🔒' : ''}</span>
                  )}
                </li>
              );
            })}
          </ol>
        </Card>

        {room ? (
          <Card title={`3 · Room ${selected + 1}: ${ROOM_INFO[room.type].name}`} right={<span className="font-pixel text-sm text-gold">{roomCost(room)} pts</span>}>
            <fieldset disabled={!editable} className="contents">
              {room.type === 'encounter' ? (
                <EncounterEditor room={room} tool={tool} setTool={setTool} onChange={(monsters) => setRoom(selected, { type: 'encounter', monsters })} />
              ) : room.type === 'trap' ? (
                <TrapEditor room={room} tool={tool} setTool={setTool} onChange={(grid) => setRoom(selected, { type: 'trap', grid })} />
              ) : room.type === 'treasure' ? (
                <TreasureEditor room={room} tool={tool} setTool={setTool} onChange={(chests) => setRoom(selected, { type: 'treasure', chests })} />
              ) : room.type === 'elite' ? (
                <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Elite">
                  {ELITE_MONSTERS.map((id) => (
                    <MonsterCard key={id} id={id} elite selected={room.monster === id} onSelect={() => setRoom(selected, { type: 'elite', monster: id })} />
                  ))}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Final boss">
                    {BOSS_MONSTERS.map((id) => (
                      <MonsterCard
                        key={id}
                        id={id}
                        elite={false}
                        selected={room.boss === id}
                        onSelect={() => setRoom(selected, { type: 'boss', boss: id, bounty: room.bounty })}
                      />
                    ))}
                  </div>
                  <p className="text-xs text-mist">{MONSTERS[room.boss].traits.join(' ')}</p>
                  <p className="text-xs text-mist">Boss bounty (gold reward)</p>
                  <div className="flex flex-wrap gap-2">
                    {BOUNTIES.map((b) => (
                      <button
                        key={b.gold}
                        type="button"
                        className="chip"
                        aria-pressed={room.bounty === b.gold}
                        onClick={() => setRoom(selected, { type: 'boss', boss: room.boss, bounty: b.gold })}
                      >
                        {b.gold} gold <span className="text-gold">{b.cost}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </fieldset>
          </Card>
        ) : null}

        <Card title="4 · Secret passage" right={<span className="font-pixel text-sm text-gold">{draft.secret ? SECRET_COST : 0} pts</span>}>
          <p className="text-xs text-mist">
            Hide a secret passage in one of the first four rooms. Adventurers who spend a lantern searching the right room earn +100 points and
            a hidden reward. A faint crack in the wall is the only clue.
          </p>
          <button
            type="button"
            className="chip mt-2"
            aria-pressed={draft.secret !== null}
            disabled={!editable}
            onClick={() => update((d) => void (d.secret = d.secret ? null : { roomIndex: 0, reward: 'elixir' }))}
          >
            {draft.secret ? 'Secret passage: on' : 'Secret passage: off'}
          </button>
          {draft.secret ? (
            <div className="mt-3 space-y-2">
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Secret room">
                {draft.rooms.slice(0, 4).map((r, i) => (
                  <button
                    key={i}
                    type="button"
                    className="chip"
                    role="radio"
                    aria-checked={draft.secret?.roomIndex === i}
                    aria-pressed={draft.secret?.roomIndex === i}
                    disabled={!editable}
                    onClick={() =>
                      update((d) => {
                        if (d.secret) d.secret.roomIndex = i;
                      })
                    }
                  >
                    Room {i + 1}: {ROOM_INFO[r.type].short}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Secret reward">
                {SECRET_REWARD_IDS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="chip"
                    role="radio"
                    aria-checked={draft.secret?.reward === id}
                    aria-pressed={draft.secret?.reward === id}
                    disabled={!editable}
                    onClick={() =>
                      update((d) => {
                        if (d.secret) d.secret.reward = id;
                      })
                    }
                  >
                    <Sprite id={rewardIcon(id)} scale={2} />
                    {REWARDS[id].name}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </Card>

        <Card title="5 · Preview and seal">
          <ol className="space-y-1 text-sm">
            {draft.rooms.map((r, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="font-pixel text-stone">{i + 1}.</span>
                <span>
                  <span className="font-bold text-bone">{ROOM_INFO[r.type].name}</span>
                  {draft.secret?.roomIndex === i ? <span className="text-gold"> (secret)</span> : null}
                  <span className="text-mist">: {roomSummary(r)}</span>
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-2 text-xs text-mist">
            {THEMES[draft.theme].name} · {DIFFICULTIES[draft.difficulty].name} · {gold} gold placed · {cost.total}/{BUDGET} points
          </p>

          {liveErrors.length > 0 ? (
            <ul className="mt-3 space-y-1 rounded bg-[#3a1018] p-2 text-sm text-[#ffb0b0]" role="alert">
              {liveErrors.map((e) => (
                <li key={e}>✗ {e}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 rounded bg-[#16302a] p-2 text-sm text-venom">✓ The blueprint follows every rule. Run the server check to test its balance.</p>
          )}
          {rules.warnings.length > 0 ? (
            <ul className="mt-2 space-y-1 text-xs text-gold">
              {rules.warnings.map((w) => (
                <li key={w}>! {w}</li>
              ))}
            </ul>
          ) : null}

          <button type="button" className="btn mt-3 w-full" disabled={checking || liveErrors.length > 0} onClick={() => void runCheck()}>
            {checking ? 'Simulating 32 adventurers...' : 'Server check: simulate adventurers'}
          </button>
          {check ? (
            <div className={`mt-3 rounded p-2 text-sm ${check.ok ? 'bg-[#16302a]' : 'bg-[#3a1018]'}`} aria-live="polite">
              {check.errors.map((e) => (
                <p key={e} className="text-[#ffb0b0]">
                  ✗ {e}
                </p>
              ))}
              {check.sim ? (
                <div className="space-y-1.5">
                  <p className="font-pixel text-bone">Simulated clear rate by class</p>
                  {check.sim.classes.map((c) => (
                    <div key={c.classId} className="grid grid-cols-[4.5rem_1fr_3rem] items-center gap-2 text-xs">
                      <span className="text-mist">{CLASSES[c.classId].name}</span>
                      <Bar value={Math.round(c.winRate * 100)} max={100} color={c.winRate < 0.25 ? '#d63a44' : c.winRate > 0.9 ? '#5ee3f0' : '#7dff7a'} label={`${CLASSES[c.classId].name} clear rate`} />
                      <span className="text-right font-pixel text-bone">{Math.round(c.winRate * 100)}%</span>
                    </div>
                  ))}
                  <p className="text-xs text-mist">
                    {check.sim.overallWinRate > 0.9
                      ? 'Very forgiving: The Architect is likely, The Merciless is not.'
                      : check.sim.overallWinRate < 0.35
                        ? 'Brutal: expect few victories. The Merciless awaits.'
                        : 'A fair fight. Real players often beat the simulation.'}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="mt-3 rounded bg-night p-2">
            <p className="text-xs text-mist">Test run (practice, never scored)</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {CLASS_IDS.map((id) => (
                <button key={id} type="button" className="chip" aria-pressed={testClass === id} onClick={() => setTestClass(id)}>
                  <Sprite id={`hero:${id}`} scale={2} />
                  {CLASSES[id].name}
                </button>
              ))}
            </div>
            <button type="button" className="btn mt-2 w-full" disabled={busy} onClick={() => void testRun()}>
              Test run as {CLASSES[testClass].name}
            </button>
          </div>

          {editable ? (
            <button type="button" className="btn btn-gold mt-3 w-full text-lg" disabled={busy || liveErrors.length > 0} onClick={() => setConfirmOpen(true)}>
              Seal and submit lair
            </button>
          ) : null}
        </Card>
      </div>

      <Modal open={confirmOpen} title="Seal this lair?" onClose={() => setConfirmOpen(false)}>
        <p className="text-sm text-bone">
          The server will validate <b>{draft.name || 'your lair'}</b> one last time. Once sealed it cannot be changed, and you will not
          be able to play it for a score.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <button type="button" className="btn" onClick={() => setConfirmOpen(false)}>
            Keep editing
          </button>
          <button type="button" className="btn btn-gold" disabled={busy} onClick={() => void submit()}>
            Seal it
          </button>
        </div>
      </Modal>
    </div>
  );
};

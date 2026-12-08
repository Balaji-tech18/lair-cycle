import { useState } from 'react';
import type { DungeonSummary } from '../../shared/api';
import { CLASSES, CLASS_IDS, MONSTERS } from '../../shared/game/content';
import type { ClassId } from '../../shared/game/types';
import { Bar, Modal, ScreenHeader, Sprite } from '../components/ui';
import { sound } from '../lib/sound';

const STAT_MAX = { hp: 130, mp: 60, atk: 16, def: 8, mag: 18 };

type StatRow = [label: string, value: number, max: number, color: string];

const statRows = (cls: (typeof CLASSES)[ClassId]): StatRow[] => [
  ['HP', cls.hp, STAT_MAX.hp, '#d63a44'],
  ['MP', cls.mp, STAT_MAX.mp, '#5ee3f0'],
  ['ATK', cls.atk, STAT_MAX.atk, '#f2c14e'],
  ['DEF', cls.def, STAT_MAX.def, '#8a8494'],
  ['MAG', cls.mag, STAT_MAX.mag, '#c070ff'],
];

/** Short, honest hints about how each class matches today's dungeon. */
const matchups = (dungeon: DungeonSummary): Partial<Record<ClassId, string>> => {
  const monsters = dungeon.rooms.flatMap((r) => r.monsters);
  const undead = monsters.filter((m) => MONSTERS[m].undead).length;
  const armored = monsters.filter((m) => MONSTERS[m].def >= 7).length;
  const traps = dungeon.rooms.reduce((sum, r) => sum + r.traps, 0);
  const tips: Partial<Record<ClassId, string>> = {};
  if (undead > 0) tips.cleric = `${undead} undead foe${undead > 1 ? 's' : ''}: Holy Wrath deals +50%.`;
  if (armored > 0) tips.mage = `Armored foes ahead: Arcane Blast ignores armor.`;
  if (traps >= 3) tips.rogue = `${traps} traps: extra lanterns light the way.`;
  if (monsters.some((m) => m === 'orc' || m === 'guardian' || MONSTERS[m].tier === 'boss')) {
    tips.warrior = 'Heavy hitters ahead: Shield Wall blunts telegraphed blows.';
  }
  return tips;
};

export const ClassSelectScreen = ({
  mode,
  dungeon,
  preferred,
  busy,
  onBack,
  onStart,
}: {
  mode: 'scored' | 'practice';
  dungeon: DungeonSummary;
  preferred: ClassId | null;
  busy: boolean;
  onBack: () => void;
  onStart: (classId: ClassId) => void;
}) => {
  const [selected, setSelected] = useState<ClassId>(preferred ?? 'warrior');
  const [confirming, setConfirming] = useState(false);
  const tips = matchups(dungeon);
  const cls = CLASSES[selected];

  const begin = () => {
    sound.play('click');
    if (mode === 'scored') setConfirming(true);
    else onStart(selected);
  };

  return (
    <div className="mx-auto flex max-w-2xl flex-col pb-28">
      <ScreenHeader title={mode === 'scored' ? 'Choose your hero' : 'Practice: choose a hero'} onBack={onBack} />
      <p className="px-3 text-sm text-mist">
        {mode === 'scored'
          ? 'One scored attempt today. Your class is locked in once you enter.'
          : 'Practice runs are unranked. Try any class as often as you like.'}
      </p>
      <div className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-4" role="radiogroup" aria-label="Hero class">
        {CLASS_IDS.map((id) => {
          const c = CLASSES[id];
          const active = id === selected;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              className={`panel flex flex-col items-center gap-2 p-3 text-center transition ${active ? 'panel-gold -translate-y-1' : 'opacity-80'}`}
              onClick={() => {
                sound.play('click');
                setSelected(id);
              }}
            >
              <Sprite id={`hero:${id}`} scale={4} label={c.name} />
              <span className="font-pixel text-lg font-bold text-gold">{c.name}</span>
              <span className="text-xs text-mist">{c.tagline}</span>
              {tips[id] ? <span className="rounded bg-night px-2 py-1 text-[0.7rem] text-venom">{tips[id]}</span> : null}
            </button>
          );
        })}
      </div>

      <section className="panel mx-3 p-4" aria-live="polite">
        <h2 className="font-pixel text-xl font-bold text-gold">{cls.name}</h2>
        <dl className="mt-3 grid grid-cols-[3.5rem_1fr_2.5rem] items-center gap-x-2 gap-y-2 text-sm">
          {statRows(cls).map(([label, value, max, color]) => (
            <div key={label} className="contents">
              <dt className="font-pixel text-stone">{label}</dt>
              <dd>
                <Bar value={value} max={max} color={color} label={`${label} ${value}`} />
              </dd>
              <dd className="text-right font-pixel text-bone">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-4 space-y-2 text-sm">
          <p>
            <span className="font-pixel font-bold text-cyan">{cls.ability.name}</span>{' '}
            <span className="text-stone">({cls.ability.cost} MP)</span>
            <br />
            <span className="text-bone">{cls.ability.desc}</span>
          </p>
          <p>
            <span className="font-pixel font-bold text-cyan">In trap rooms: {cls.ability.trapName}</span>
            <br />
            <span className="text-bone">{cls.ability.trapDesc}</span>
          </p>
          <p className="text-mist">{cls.passive}</p>
        </div>
      </section>

      <div className="fixed inset-x-0 bottom-0 z-30 bg-gradient-to-t from-ink via-ink/95 to-transparent p-3 pt-6">
        <div className="mx-auto max-w-2xl">
          <button type="button" className="btn btn-gold w-full text-lg" disabled={busy} onClick={begin}>
            {busy ? 'Opening the gate...' : `Enter as ${cls.name}`}
          </button>
        </div>
      </div>

      <Modal open={confirming} title="Enter the lair?" onClose={() => setConfirming(false)}>
        <div className="flex items-center gap-3">
          <Sprite id={`hero:${selected}`} scale={4} />
          <p className="text-sm text-bone">
            This is your <span className="font-bold text-gold">only scored attempt</span> today. You will enter as a{' '}
            <span className="font-bold text-gold">{cls.name}</span>, and the choice is permanent for this run.
          </p>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <button type="button" className="btn" onClick={() => setConfirming(false)}>
            Not yet
          </button>
          <button
            type="button"
            className="btn btn-gold"
            disabled={busy}
            onClick={() => {
              setConfirming(false);
              onStart(selected);
            }}
          >
            Enter
          </button>
        </div>
      </Modal>
    </div>
  );
};

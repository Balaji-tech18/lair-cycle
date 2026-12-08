import type { ReactNode } from 'react';
import type { ScheduleConfig } from '../../shared/game/schedule';
import {
  BASE_INSIGHT,
  BUDGET,
  CLASSES,
  CLASS_IDS,
  DEFEND_MP,
  ESCAPE_GOLD,
  MAX_DM_GOLD,
  SCORE,
} from '../../shared/game/content';
import { TITLES, TITLE_IDS } from '../../shared/game/titles';
import { ScreenHeader, Sprite } from '../components/ui';

const Section = ({ title, icon, children }: { title: string; icon: string; children: ReactNode }) => (
  <section className="panel p-4">
    <h2 className="flex items-center gap-2 font-pixel text-lg font-bold text-gold">
      <Sprite id={icon} scale={2} />
      {title}
    </h2>
    <div className="mt-2 space-y-2 text-sm text-bone">{children}</div>
  </section>
);

export const HowToScreen = ({ schedule, onBack }: { schedule: ScheduleConfig; onBack: () => void }) => (
  <div className="mx-auto flex max-w-xl flex-col gap-3 pb-12">
    <ScreenHeader title="How to play" onBack={onBack} />
    <div className="flex flex-col gap-3 px-3">
      <Section title="The cycle" icon="prop:emblem">
        <p>
          Every day a new lair opens at 00:00 UTC. Everyone gets <b>one scored run</b>. At{' '}
          <b>{String(schedule.closeHourUtc).padStart(2, '0')}:00 UTC</b> the leaderboard closes and the top scorer is crowned
          champion.
        </p>
        <p>
          The champion becomes <b>tomorrow&apos;s Warden</b>: they have until{' '}
          <b>{String(schedule.deadlineHourUtc).padStart(2, '0')}:00 UTC</b> to build the next lair in the Lair Forge. If they
          don&apos;t, the Ancient Spirits generate a balanced one. Either way the champion sits out the day their lair runs.
        </p>
        <p className="text-mist">Practice runs are unlimited and never touch the leaderboard.</p>
      </Section>

      <Section title="Five rooms" icon="icon:door">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <b>Monster Den</b>: one to three monsters, fought one at a time.
          </li>
          <li>
            <b>Trap Gauntlet</b>: cross a 3x4 floor of plates. Hidden traps hurt; pits block the way.
          </li>
          <li>
            <b>Treasury</b>: open one chest. The others seal forever.
          </li>
          <li>
            <b>Elite Sanctum</b>: a single empowered guardian.
          </li>
          <li>
            <b>Throne of the Boss</b>: the final boss. There is no escape.
          </li>
        </ul>
        <p className="text-mist">Wardens may reorder the first four rooms; the boss is always last.</p>
      </Section>

      <Section title="Combat: read the intent" icon="icon:heavy">
        <p>
          Every enemy shows what it will do <b>this turn</b>. A wind-up is always followed by a heavy attack, so plan ahead.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <b>Attack</b> with your basic strike.
          </li>
          <li>
            <b>Defend</b> halves damage (75% against heavy attacks) and restores {DEFEND_MP} MP.
          </li>
          <li>
            <b>Ability</b> spends MP on your class power.
          </li>
          <li>
            <b>Items</b> use a potion or bomb (takes your turn in combat).
          </li>
          <li>
            <b>Inspect</b> spends a turn to reveal the enemy&apos;s pattern and find a weak spot (+20% damage).
          </li>
          <li>
            <b>Escape</b> leaves a non-boss fight for {ESCAPE_GOLD} gold (or 10% HP), forfeiting its rewards.
          </li>
        </ul>
        <p className="text-mist">Guarded enemies blunt your next hit; never attack into a Void Mirror.</p>
      </Section>

      <Section title="Traps and lanterns" icon="icon:lantern">
        <p>
          You carry {BASE_INSIGHT} lanterns (Rogues carry more). Spend one to reveal the next row of plates, to see inside a
          sealed chest, or to search a cleared room for a secret passage.
        </p>
        <p>
          <b>Danger sense</b> counts the hidden traps among the plates you can reach next. Combine it with what you have revealed
          to find a safe path.
        </p>
      </Section>

      <Section title="Heroes" icon="hero:warrior">
        <ul className="space-y-2">
          {CLASS_IDS.map((id) => (
            <li key={id} className="flex gap-2">
              <Sprite id={`hero:${id}`} scale={2} />
              <span>
                <b className="text-gold">{CLASSES[id].name}</b>: {CLASSES[id].ability.name}. {CLASSES[id].passive}
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Scoring" icon="icon:star">
        <table className="w-full">
          <tbody className="[&_td]:py-0.5">
            <tr>
              <td>Normal monster slain</td>
              <td className="text-right font-pixel">+{SCORE.normalKill}</td>
            </tr>
            <tr>
              <td>Elite slain</td>
              <td className="text-right font-pixel">+{SCORE.eliteKill}</td>
            </tr>
            <tr>
              <td>Boss slain</td>
              <td className="text-right font-pixel">+{SCORE.bossKill}</td>
            </tr>
            <tr>
              <td>Secret passage found</td>
              <td className="text-right font-pixel">+{SCORE.secret}</td>
            </tr>
            <tr>
              <td>Each treasure collected</td>
              <td className="text-right font-pixel">+{SCORE.treasure}</td>
            </tr>
            <tr>
              <td>Lair completed</td>
              <td className="text-right font-pixel">+{SCORE.completion}</td>
            </tr>
            <tr>
              <td>Remaining HP (on completion)</td>
              <td className="text-right font-pixel">up to +{SCORE.vitalityMax}</td>
            </tr>
          </tbody>
        </table>
        <p className="text-mist">
          Scores are calculated on the server from your actual run. Ties go to boss completion, then remaining HP, then the faster
          time.
        </p>
      </Section>

      <Section title="Warden rules" icon="icon:crown">
        <ul className="list-disc space-y-1 pl-5">
          <li>A fixed budget of {BUDGET.toLocaleString('en-US')} points for monsters, traps and treasure.</li>
          <li>Exactly five rooms, one of each type, with the boss last.</li>
          <li>Pits may not block every path; at most one rare artifact; at most {MAX_DM_GOLD} gold.</li>
          <li>The server simulates adventurers: a lair that no class can reliably clear is rejected.</li>
          <li>Once submitted, the lair is locked.</li>
        </ul>
      </Section>

      <Section title="Warden titles" icon="icon:crown">
        <ul className="space-y-1">
          {TITLE_IDS.map((t) => (
            <li key={t}>
              <b className="text-gold">{TITLES[t].name}</b>: <span className="text-mist">{TITLES[t].criteria}</span>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  </div>
);

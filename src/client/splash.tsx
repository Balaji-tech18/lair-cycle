import './index.css';
import '@fontsource/silkscreen/latin-400.css';
import '@fontsource/cinzel/latin-700.css';

import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { requestExpandedMode } from '@devvit/web/client';
import type { SplashResponse } from '../shared/api';
import { DIFFICULTIES, MONSTERS, THEMES } from '../shared/game/content';
import { Sprite } from './components/ui';
import { api } from './lib/api';
import { formatCountdown, syncServerClock, useServerNow } from './lib/time';

export const Splash = () => {
  const [data, setData] = useState<SplashResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const now = useServerNow();

  useEffect(() => {
    let cancelled = false;
    api
      .splash()
      .then((res) => {
        if (cancelled) return;
        syncServerClock(res.serverNow);
        setData(res);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const open = data?.phase === 'open';
  const countdown = data ? formatCountdown((open ? data.close : data.end) - now) : '--:--:--';
  const forgedBy = data
    ? data.dmUsername
      ? data.generated
        ? `the Ancient Spirits for u/${data.dmUsername}`
        : `u/${data.dmUsername}`
      : 'the Ancient Spirits'
    : '';

  return (
    <div className="splash relative flex h-full flex-col items-center justify-center gap-3 overflow-hidden px-4 py-3 text-center">
      <div className="pointer-events-none absolute inset-0 opacity-40" aria-hidden="true">
        <div className="absolute -left-10 top-6 h-32 w-32 rounded-full bg-arcane blur-3xl" />
        <div className="absolute -right-10 bottom-4 h-32 w-32 rounded-full bg-crimson blur-3xl" />
      </div>
      <div className="relative flex items-center gap-3">
        <span className="splash-art">
          <Sprite id="prop:emblem" scale={2} />
        </span>
        <h1 className="splash-logo logo-text font-pixel text-3xl font-bold leading-none">
          LAIR
          <br />
          CYCLE
        </h1>
        {data ? (
          <span className="splash-art">
            <Sprite id={`monster:${data.bossId}`} scale={1} label={MONSTERS[data.bossId].name} />
          </span>
        ) : null}
      </div>

      {data ? (
        <div className="relative">
          <p className="splash-meta font-pixel text-xs uppercase tracking-widest text-stone">
            Day {data.dayNumber} · {THEMES[data.theme].name} · {DIFFICULTIES[data.difficulty].name}
          </p>
          <h2 className="splash-title font-fantasy text-xl font-bold text-bone">{data.dungeonName}</h2>
          <p className="splash-meta text-sm text-mist">
            Forged by <span className="font-bold text-gold">{forgedBy}</span> · {data.entrants} entered
          </p>
          <p className="mt-1 font-pixel text-sm text-gold">
            {open ? `Scored runs close in ${countdown}` : `Next lair in ${countdown}`}
          </p>
        </div>
      ) : (
        <p className="relative font-fantasy text-sm text-mist">
          {failed ? 'The champion builds. The community survives.' : 'Lighting the torches...'}
        </p>
      )}

      <button
        type="button"
        className="btn btn-gold relative px-8 text-lg"
        onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}
      >
        ⚔ Enter the lair
      </button>
      <p className="splash-tip relative max-w-xs text-xs text-stone">
        One scored run a day. The top score becomes tomorrow&apos;s Warden.
      </p>
    </div>
  );
};

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Splash />
    </StrictMode>
  );
}

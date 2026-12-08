import { useCallback, useEffect, useState } from 'react';
import { showToast } from '@devvit/web/client';
import type { InitResponse, RunResponse } from '../shared/api';
import type { ClassId } from '../shared/game/types';
import { ErrorNote, Loading } from './components/ui';
import { api, ApiFailure, errorMessage } from './lib/api';
import { syncServerClock } from './lib/time';
import { ClassSelectScreen } from './screens/ClassSelect';
import { ForgeScreen } from './screens/Forge';
import { HallScreen } from './screens/Hall';
import { HowToScreen } from './screens/HowTo';
import { LeaderboardScreen } from './screens/Leaderboard';
import { MenuScreen, type MenuActions } from './screens/Menu';
import { ResultsScreen } from './screens/Results';
import { RunScreen } from './screens/Run';

type Screen =
  | { name: 'menu' }
  | { name: 'classSelect'; mode: 'scored' | 'practice' }
  | { name: 'run'; response: RunResponse }
  | { name: 'results'; response: RunResponse }
  | { name: 'leaderboard'; day: string | null }
  | { name: 'hall' }
  | { name: 'howto' }
  | { name: 'forge' };

export const App = () => {
  const [init, setInit] = useState<InitResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>({ name: 'menu' });
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .init()
      .then((data) => {
        if (cancelled) return;
        syncServerClock(data.serverNow);
        setInit(data);
        setLoadError(null);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(errorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const refresh = useCallback(() => setReload((n) => n + 1), []);
  const toMenu = useCallback(() => {
    setScreen({ name: 'menu' });
    refresh();
  }, [refresh]);

  const showRun = useCallback((response: RunResponse) => {
    setScreen(response.view.status === 'active' ? { name: 'run', response } : { name: 'results', response });
  }, []);

  const startRun = async (mode: 'scored' | 'practice', classId: ClassId) => {
    setBusy(true);
    try {
      showRun(await api.startRun({ mode, classId }));
    } catch (error) {
      showToast(errorMessage(error));
      if (error instanceof ApiFailure && (error.code === 'dm_cooldown' || error.code === 'closed')) toMenu();
    } finally {
      setBusy(false);
    }
  };

  const resume = async (runId: string) => {
    setBusy(true);
    try {
      showRun(await api.getRun(runId));
    } catch (error) {
      showToast(errorMessage(error));
      refresh();
    } finally {
      setBusy(false);
    }
  };

  const onFinished = useCallback(
    (response: RunResponse) => {
      setScreen({ name: 'results', response });
      refresh();
    },
    [refresh]
  );

  if (!init) {
    return loadError ? (
      <div className="mx-auto max-w-md p-4">
        <ErrorNote message={loadError} onRetry={refresh} />
      </div>
    ) : (
      <Loading />
    );
  }

  const actions: MenuActions = {
    play: () => setScreen({ name: 'classSelect', mode: 'scored' }),
    practice: () => setScreen({ name: 'classSelect', mode: 'practice' }),
    resume: (runId) => void resume(runId),
    leaderboard: () => setScreen({ name: 'leaderboard', day: null }),
    hall: () => setScreen({ name: 'hall' }),
    howTo: () => setScreen({ name: 'howto' }),
    forge: () => setScreen({ name: 'forge' }),
    refresh,
  };

  switch (screen.name) {
    case 'menu':
      return <MenuScreen init={init} actions={actions} />;
    case 'classSelect':
      return (
        <ClassSelectScreen
          mode={screen.mode}
          dungeon={init.day.dungeon}
          preferred={init.profile?.preferredClass ?? null}
          busy={busy}
          onBack={() => setScreen({ name: 'menu' })}
          onStart={(classId) => void startRun(screen.mode, classId)}
        />
      );
    case 'run':
      return (
        <RunScreen
          key={screen.response.view.runId}
          initial={screen.response}
          closesAt={screen.response.view.mode === 'scored' ? init.day.close : null}
          onExit={screen.response.view.mode === 'preview' ? () => setScreen({ name: 'forge' }) : toMenu}
          onFinished={onFinished}
        />
      );
    case 'results': {
      const preview = screen.response.view.mode === 'preview';
      return (
        <ResultsScreen
          response={screen.response}
          me={preview ? null : init.me}
          dayNumber={init.day.dayNumber}
          onMenu={toMenu}
          onLeaderboard={() => setScreen({ name: 'leaderboard', day: preview ? null : screen.response.view.day })}
          onPractice={() => setScreen({ name: 'classSelect', mode: 'practice' })}
          onForge={preview ? () => setScreen({ name: 'forge' }) : null}
          onRated={refresh}
        />
      );
    }
    case 'leaderboard':
      return <LeaderboardScreen initialDay={screen.day} onBack={() => setScreen({ name: 'menu' })} />;
    case 'hall':
      return <HallScreen onBack={() => setScreen({ name: 'menu' })} />;
    case 'howto':
      return <HowToScreen schedule={init.schedule} onBack={() => setScreen({ name: 'menu' })} />;
    case 'forge':
      return <ForgeScreen onBack={toMenu} onTestRun={showRun} />;
  }
};

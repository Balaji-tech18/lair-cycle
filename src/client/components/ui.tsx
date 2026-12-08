import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { DIFFICULTIES } from '../../shared/game/content';
import type { DifficultyId } from '../../shared/game/types';
import { sound } from '../lib/sound';
import { spriteCanvas, spriteSize } from '../render/spriteCache';

/**
 * Pixel-art sprite drawn on a tiny canvas (no image URLs, so web view
 * content security policies cannot block it).
 */
export const Sprite = ({
  id,
  scale = 3,
  className = '',
  label,
}: {
  id: string;
  scale?: number;
  className?: string;
  label?: string;
}) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = useMemo(() => spriteSize(id), [id]);
  useEffect(() => {
    const canvas = ref.current;
    const source = spriteCanvas(id);
    const ctx = canvas?.getContext('2d');
    if (!canvas || !source || !ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  }, [id, scale]);
  if (size.w === 0) return null;
  return (
    <canvas
      ref={ref}
      width={size.w * scale}
      height={size.h * scale}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`pixel-img inline-block shrink-0 select-none align-middle ${className}`}
      style={{ width: size.w * scale, height: size.h * scale }}
    />
  );
};

export const Bar = ({
  value,
  max,
  color,
  label,
  className = '',
}: {
  value: number;
  max: number;
  color: string;
  label: string;
  className?: string;
}) => {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div
      className={`bar ${className}`}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
    >
      <span style={{ width: `${pct}%`, background: color }} />
    </div>
  );
};

export const Skulls = ({ difficulty }: { difficulty: DifficultyId }) => {
  const d = DIFFICULTIES[difficulty];
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${d.name} difficulty`} title={d.desc}>
      {Array.from({ length: 4 }, (_, i) => (
        <span key={i} className={i < d.skulls ? '' : 'opacity-20 grayscale'}>
          <Sprite id="icon:skull" scale={2} />
        </span>
      ))}
    </span>
  );
};

const useSoundEnabled = () =>
  useSyncExternalStore(
    (notify) => sound.subscribe(notify),
    () => sound.isEnabled(),
    () => true
  );

export const SoundToggle = () => {
  const on = useSoundEnabled();
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      aria-pressed={on}
      aria-label={on ? 'Turn sound off' : 'Turn sound on'}
      onClick={() => {
        sound.setEnabled(!on);
        if (!on) sound.play('click');
      }}
    >
      {on ? '♪ On' : '♪ Off'}
    </button>
  );
};

export const ScreenHeader = ({
  title,
  onBack,
  right,
}: {
  title: string;
  onBack?: () => void;
  right?: ReactNode;
}) => (
  <header className="sticky top-0 z-20 flex items-center gap-2 bg-ink/90 px-3 py-2 backdrop-blur">
    {onBack ? (
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => {
          sound.play('click');
          onBack();
        }}
        aria-label="Back"
      >
        ←
      </button>
    ) : null}
    <h1 className="font-pixel flex-1 truncate text-lg font-bold text-gold">{title}</h1>
    {right}
  </header>
);

export const Modal = ({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 sm:items-center"
      onClick={onClose}
      role="presentation"
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="panel enter max-h-[85vh] w-full max-w-md overflow-y-auto p-4 outline-none scroll-thin"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-pixel text-lg font-bold text-gold">{title}</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};

export const Stat = ({ label, value, icon }: { label: string; value: ReactNode; icon?: string }) => (
  <div className="flex min-w-0 flex-col items-center rounded bg-night/70 px-2 py-1.5">
    <span className="flex items-center gap-1 font-pixel text-base font-bold text-bone">
      {icon ? <Sprite id={icon} scale={2} /> : null}
      {value}
    </span>
    <span className="text-[0.65rem] uppercase tracking-wider text-stone">{label}</span>
  </div>
);

/** Small inline error banner. */
export const ErrorNote = ({ message, onRetry }: { message: string; onRetry?: () => void }) => (
  <div className="panel panel-crimson flex items-center gap-3 p-3 text-sm" role="alert">
    <Sprite id="icon:skull" scale={2} />
    <p className="flex-1 text-bone">{message}</p>
    {onRetry ? (
      <button type="button" className="btn btn-sm" onClick={onRetry}>
        Retry
      </button>
    ) : null}
  </div>
);

export const Loading = ({ label = 'Lighting the torches...' }: { label?: string }) => (
  <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4" role="status">
    <div className="flicker">
      <Sprite id="prop:emblem" scale={4} />
    </div>
    <p className="font-pixel text-mist">{label}</p>
  </div>
);

/** Typewriter-free count-up for score reveals. */
export const CountUp = ({ value, duration = 900 }: { value: number; duration?: number }) => {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - start) / duration);
      setShown(Math.round(value * (1 - (1 - k) * (1 - k))));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <>{shown.toLocaleString('en-US')}</>;
};

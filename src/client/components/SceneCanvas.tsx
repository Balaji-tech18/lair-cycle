import { useEffect, useRef } from 'react';
import { Scene } from '../render/scene';

/** Hosts a Scene on a canvas. `onReady` must be stable (wrap it in useCallback). */
export const SceneCanvas = ({
  onReady,
  className = '',
}: {
  onReady: (scene: Scene | null) => void;
  className?: string;
}) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let scene: Scene | null = null;
    try {
      scene = new Scene(canvas);
    } catch (error) {
      console.error('Canvas unavailable', error);
      return;
    }
    onReady(scene);
    return () => {
      onReady(null);
      scene?.destroy();
    };
  }, [onReady]);
  return <canvas ref={ref} className={`pixel-canvas ${className}`} aria-hidden="true" />;
};

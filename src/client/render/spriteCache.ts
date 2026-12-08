import { ALL_SPRITES, type SpriteDef } from './sprites';

const cache = new Map<string, HTMLCanvasElement>();

const paint = (sprite: SpriteDef, override?: string): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  canvas.width = sprite.w;
  canvas.height = sprite.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  sprite.rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (!ch || ch === '.') continue;
      const color = override ?? sprite.palette[ch];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, 1, 1);
    }
  });
  return canvas;
};

/**
 * Returns the sprite as a 1x canvas. `variant` 'flash' is a white silhouette
 * and 'shadow' a dark one, both used for hit flashes and drop shadows.
 */
export const spriteCanvas = (
  id: string,
  variant: 'normal' | 'flash' | 'shadow' = 'normal'
): HTMLCanvasElement | null => {
  const key = `${id}|${variant}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const sprite = ALL_SPRITES[id];
  if (!sprite) return null;
  const canvas = paint(sprite, variant === 'flash' ? '#ffffff' : variant === 'shadow' ? '#000000' : undefined);
  cache.set(key, canvas);
  return canvas;
};

export const spriteSize = (id: string): { w: number; h: number } => {
  const sprite = ALL_SPRITES[id];
  return sprite ? { w: sprite.w, h: sprite.h } : { w: 0, h: 0 };
};

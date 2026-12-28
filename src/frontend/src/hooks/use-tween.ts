import { useLayoutEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '@/lib/motion';
import { easeOut, type Mix } from '@/lib/tween';

/**
 * Moves from the value on screen to `target` whenever `target` changes, and does nothing in
 * between. The first value, and any value after an undefined one, shows at once. `mix` must be a
 * stable function.
 */
export function useTween<T>(target: T, mix: Mix<NonNullable<T>>, duration = 550): T {
  const [shown, setShown] = useState(target);
  const current = useRef(target);

  useLayoutEffect(() => {
    const from = current.current;
    if (from === target) return;
    const show = (value: T) => {
      current.current = value;
      setShown(value);
    };
    if (from === undefined || from === null || target === undefined || target === null || prefersReducedMotion()) {
      show(target);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const tick = (time: number) => {
      const progress = Math.min(1, Math.max(0, (time - start) / duration));
      if (progress < 1) {
        show(mix(from, target, easeOut(progress)));
        frame = requestAnimationFrame(tick);
      } else {
        show(target);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, mix, duration]);

  return shown;
}

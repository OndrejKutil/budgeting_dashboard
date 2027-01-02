import { useEffect, useState } from 'react';

/**
 * How much of the layout viewport the on-screen keyboard (or pinch zoom) currently hides, from the
 * top and from the bottom. iOS doesn't shrink the layout viewport for the keyboard -- only the
 * visual viewport -- so without this the popover is placed as if the keyboard weren't there and
 * ends up underneath it. Both are 0 on desktop.
 */
export function useHiddenViewportInsets(active: boolean) {
  const [insets, setInsets] = useState({ top: 0, bottom: 0 });

  useEffect(() => {
    const vv = window.visualViewport;
    if (!active || !vv) return;

    const update = () => {
      const top = Math.max(0, Math.round(vv.offsetTop));
      const bottom = Math.max(0, Math.round(window.innerHeight - vv.offsetTop - vv.height));
      setInsets((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
    };

    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [active]);

  return insets;
}

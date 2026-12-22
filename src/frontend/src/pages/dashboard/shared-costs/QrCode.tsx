import { useMemo } from 'react';
import { encodeQr } from '@/lib/qr';
import { QUIET_ZONE } from './qr-image';

/** A QR code. Always black on white, in both themes: many banking apps can't read an inverted one. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { path, size } = useMemo(() => {
    const modules = encodeQr(text);
    const dark = modules.flatMap((row, y) =>
      row.flatMap((on, x) => (on ? [`M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z`] : [])));
    return { path: dark.join(''), size: modules.length + QUIET_ZONE * 2 };
  }, [text]);

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="mx-auto block h-[16.5rem] w-[16.5rem] max-w-full rounded-[1.125rem] bg-white fill-black"
    >
      <path d={path} />
    </svg>
  );
}

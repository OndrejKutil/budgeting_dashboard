import { encodeQr } from '@/lib/qr';

/** Light modules a scanner needs around the code. */
export const QUIET_ZONE = 4;
const MODULE_PX = 16;

/** The QR code as a PNG file, for sharing. */
export async function qrImage(text: string, fileName: string): Promise<File> {
  const modules = encodeQr(text);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = (modules.length + QUIET_ZONE * 2) * MODULE_PX;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas');
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = 'black';
  modules.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) context.fillRect((x + QUIET_ZONE) * MODULE_PX, (y + QUIET_ZONE) * MODULE_PX, MODULE_PX, MODULE_PX);
  }));
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('No image');
  return new File([blob], fileName, { type: 'image/png' });
}

/** Whether this device can share an image file. Desktop browsers often can't. */
export function canShareImage(): boolean {
  const probe = new File([], 'qr.png', { type: 'image/png' });
  return typeof navigator.share === 'function' && !!navigator.canShare?.({ files: [probe] });
}

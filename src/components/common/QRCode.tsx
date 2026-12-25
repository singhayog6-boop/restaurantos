/**
 * Real, scannable QR code renderer (replaces the old decorative Lucide icon).
 * Generates a PNG data URL client-side via the `qrcode` package and exposes a
 * download helper so owners can print table standees.
 */

import { useEffect, useState } from 'react';
import QRCodeLib from 'qrcode';

type Props = {
  value: string;
  /** Pixel size of the rendered square (default 220). */
  size?: number;
  alt?: string;
  /** Renders a "download PNG" affordance under the code. */
  downloadable?: boolean;
  downloadName?: string;
  className?: string;
};

export function QRCodeImage({
  value,
  size = 220,
  alt = 'QR code',
  downloadable = false,
  downloadName = 'qrcode.png',
  className = '',
}: Props) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    QRCodeLib.toDataURL(value, {
      width: Math.max(size, 64),
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#064e3b', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch((e) => {
        if (!cancelled) setError(e?.message || 'Could not generate QR code');
      });
    return () => {
      cancelled = true;
    };
  }, [value, size]);

  if (error) {
    return (
      <div
        className={`grid place-items-center text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-4 text-center ${className}`}
        style={{ width: size, height: size }}
      >
        {error}
      </div>
    );
  }

  if (!dataUrl) {
    return (
      <div
        className={`grid place-items-center text-[11px] text-neutral-400 bg-neutral-50 border border-neutral-200 rounded-xl ${className}`}
        style={{ width: size, height: size }}
      >
        Generating&hellip;
      </div>
    );
  }

  return (
    <div className={`flex flex-col items-center gap-2 ${className}`}>
      <img
        src={dataUrl}
        alt={alt}
        width={size}
        height={size}
        className="rounded-lg bg-white border border-neutral-200 shadow-xs"
        style={{ imageRendering: 'pixelated' }}
      />
      {downloadable && (
        <a
          href={dataUrl}
          download={downloadName}
          className="text-[11px] font-semibold text-emerald-800 hover:underline cursor-pointer"
        >
          Download PNG
        </a>
      )}
    </div>
  );
}

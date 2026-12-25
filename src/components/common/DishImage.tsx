import { useEffect, useState } from 'react';
import { ImageIcon } from 'lucide-react';

/**
 * Dish photo with a graceful placeholder.
 *
 * Owners paste photo links from anywhere on the internet, and some of those hosts
 * later go offline or block hotlinking. The old markup rendered a broken-image icon
 * in that case (and a 502 in the console). This component swaps in a neutral
 * placeholder the moment the browser cannot load the file, and keeps the layout
 * identical so the table/grid never jumps.
 */
export function DishImage({
  src,
  alt,
  className = '',
  placeholderClassName = '',
  iconClassName = 'w-5 h-5',
  loading = 'lazy',
}: {
  src?: string | null;
  alt: string;
  className?: string;
  placeholderClassName?: string;
  iconClassName?: string;
  loading?: 'lazy' | 'eager';
}) {
  const [failed, setFailed] = useState(false);

  // A new URL deserves a fresh attempt.
  useEffect(() => { setFailed(false); }, [src]);

  if (!src || failed) {
    return (
      <div
        className={`${placeholderClassName || className} flex items-center justify-center bg-neutral-100 text-neutral-400`}
        role="img"
        aria-label={alt ? `${alt} photo unavailable` : 'Photo unavailable'}
      >
        <ImageIcon className={iconClassName} aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      className={className}
      loading={loading}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

export default DishImage;

import { useState } from 'react';
import { Music2 } from 'lucide-react';
import { DEFAULT_COVER_ART } from '../services/musicSearch';

interface CoverImageProps {
  src?: string;
  alt: string;
  className?: string;
}

export function CoverImage({ src, alt, className = '' }: CoverImageProps) {
  const [failed, setFailed] = useState(false);
  const resolvedSrc = !failed && src ? src : DEFAULT_COVER_ART;

  if (failed && resolvedSrc === DEFAULT_COVER_ART) {
    return (
      <div
        className={`flex items-center justify-center bg-gradient-to-br from-zinc-800 to-zinc-950 text-zinc-400 ${className}`}
        aria-label={alt}
      >
        <Music2 className="w-1/3 h-1/3 opacity-60" aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover bg-zinc-900 ${className}`}
      loading="lazy"
    />
  );
}

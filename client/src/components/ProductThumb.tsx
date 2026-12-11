import { useEffect, useState } from 'react';
import { Package } from 'lucide-react';

interface ProductThumbProps {
  src?: string | null;
  alt: string;
  size?: number;
  className?: string;
}

function normalizeImageUrl(raw?: string | null): string {
  const s = (raw || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) return `https:${s}`;
  return s;
}

export function ProductThumb({
  src,
  alt,
  size = 46,
  className = '',
}: ProductThumbProps) {
  const normalized = normalizeImageUrl(src);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setBroken(false);
  }, [normalized]);

  const showImg = Boolean(normalized) && !broken;

  return (
    <div
      className={`product-thumb ${showImg ? '' : 'is-empty'} ${className}`.trim()}
      style={{ width: size, height: size }}
      title={alt}
    >
      {showImg ? (
        <img
          src={normalized}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
        />
      ) : (
        <Package size={Math.max(16, Math.round(size * 0.42))} color="var(--ink-muted)" />
      )}
    </div>
  );
}

'use client';
import { useEffect, useRef, useState } from 'react';

/**
 * <img> that reliably shows `fallback` when the image can't load. An image that fails before React hydrates never
 * fires React's onError, so it is also checked once mounted. Alt text is kept for screen readers but never painted
 * over the layout (text-transparent). Lazy by default (loading="lazy", decoding="async"): screenshots below the fold
 * load only when scrolled near; pass loading="eager" for one that must show at once.
 */
export default function SafeImg({ fallback = null, className = '', loading = 'lazy', decoding = 'async', ...props }) {
  const ref = useRef(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    const el = ref.current;
    // Only for eager images: a lazy one that hasn't started loading can also report complete with no width.
    if (loading !== 'lazy' && el && el.complete && el.naturalWidth === 0) setBroken(true);
  }, [props.src, loading]);
  useEffect(() => { setBroken(false); }, [props.src]);
  if (broken || !props.src) return fallback;
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  return <img ref={ref} loading={loading} decoding={decoding} {...props} onError={() => setBroken(true)} className={`${className} text-transparent`} />;
}

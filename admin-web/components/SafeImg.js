'use client';
import { useEffect, useRef, useState } from 'react';

/**
 * <img> that reliably shows `fallback` when the image can't load. An image that fails before React hydrates never
 * fires React's onError, so it is also checked once mounted. Alt text is kept for screen readers but never painted
 * over the layout (text-transparent).
 */
export default function SafeImg({ fallback = null, className = '', ...props }) {
  const ref = useRef(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (el && el.complete && el.naturalWidth === 0) setBroken(true);
  }, [props.src]);
  useEffect(() => { setBroken(false); }, [props.src]);
  if (broken || !props.src) return fallback;
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  return <img ref={ref} {...props} onError={() => setBroken(true)} className={`${className} text-transparent`} />;
}

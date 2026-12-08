'use client';
import { Printer } from 'lucide-react';

export default function PrintButton({ className }) {
  return (
    <button type="button" onClick={() => window.print()} className={className}>
      <Printer className="w-base h-base text-light-text-muted" aria-hidden="true" /><span>Print</span>
    </button>
  );
}

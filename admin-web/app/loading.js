// Shown at once while the next page loads (every page reads the database on the server): a click never looks dead,
// and old and new content are never mixed.
export default function Loading() {
  const bar = 'rounded-md bg-light-surface-muted animate-pulse';
  return (
    <main className="flex-1 w-full max-w-[1600px] mx-auto px-base md:px-2xl py-xl flex flex-col gap-lg" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading…</span>
      <div className="flex flex-col gap-sm">
        <span className={`${bar} h-[32px] w-[220px]`} />
        <span className={`${bar} h-[16px] w-[360px] max-w-full`} />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-lg">
        {[0, 1, 2, 3].map((i) => <span key={i} className={`${bar} h-[104px]`} />)}
      </div>
      <span className={`${bar} h-[360px]`} />
    </main>
  );
}

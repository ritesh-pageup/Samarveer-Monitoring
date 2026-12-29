// One random id per browser tab (page load), sent with live requests: the server lets an admin keep live view open on
// up to 4 screens at once, and a new start replaces only the same tab's previous one. Client-side only.
let id = null;

export function screenId() {
  if (id) return id;
  const raw = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  id = raw.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  return id;
}

/** What to show when the server ended a live view, by its end reason. */
export function liveEndMessage(reason) {
  switch (reason) {
    case 'screen_limit': return 'Live moved to your newer screen (live can be open on up to 4 screens at once).';
    case 'daily_cap': return "Today's live-view limit is used up.";
    case 'replaced': return 'Live view was opened again in this tab.';
    case 'disabled': return 'Live view was turned off in Settings.';
    default: return null;
  }
}

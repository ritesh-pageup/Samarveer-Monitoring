import 'server-only';

/**
 * Checks an admin's Samarveer username/password with the Samarveer backend's own login API, so its rules
 * (active login, active employee, portal assignment, role) apply unchanged and the panel never reads
 * password hashes. Allowed: PANEL_ROLES (default superadmin, admin) in PANEL_PORTAL (default HRMS).
 * @returns {Promise<{ ok: true, admin: object } | { ok: false, message: string }>}
 */
export async function verifySamarveerLogin(username, password) {
  const base = (process.env.SAMARVEER_API_URL || '').replace(/\/+$/, '');
  if (!base) return { ok: false, message: 'SAMARVEER_API_URL is not configured' };
  const portal = process.env.PANEL_PORTAL || 'HRMS';
  const roles = (process.env.PANEL_ROLES || 'superadmin,admin').split(',').map((r) => r.trim()).filter(Boolean);

  let res;
  try {
    res = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, portal, device: 'Web' }),
      // 20 s: an Azure container can take ~20 s to wake from scale-to-zero (measured Dec 5); the VPS backend answers in < 1 s.
      signal: AbortSignal.timeout(20000),
      cache: 'no-store',
    });
  } catch (err) {
    // fetch's own message is just "fetch failed": the reason (ECONNREFUSED, ENOTFOUND, certificate, ...) is in cause.
    const c = err?.cause;
    console.warn(`[login] Samarveer login service failed (${base}): ${err?.name || ''} ${err?.message || err}${c ? ` <- ${c.code || c.name || ''} ${c.message || ''}` : ''}`);
    return err?.name === 'TimeoutError'
      ? { ok: false, message: 'The Samarveer login service took too long to answer. Try again in a minute.' }
      : { ok: false, message: 'The Samarveer login service is not reachable. Try again in a minute.' };
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Say why, in Samarveer's own words where they are safe to show (never the password; usernames are case-sensitive).
    const reason = String(body?.error?.message || body?.message || '').slice(0, 200); // Samarveer: { error: { message } }
    console.warn(`[login] Samarveer refused "${String(username).slice(0, 80)}": HTTP ${res.status} ${reason}`);
    if (res.status === 401 && /inactive/i.test(reason)) {
      return { ok: false, message: 'This Samarveer login is inactive (the login or its employee is switched off in Samarveer)' };
    }
    if (res.status === 401) return { ok: false, message: 'Invalid username or password (the username is case-sensitive)' };
    if (res.status === 400) return { ok: false, message: reason ? `Login refused: ${reason}` : 'Invalid username or password' };
    if (res.status === 403) return { ok: false, message: `This login has no ${portal} access${reason ? ` (${reason})` : ''}` };
  }
  if (!res.ok || !body?.data?.user) return { ok: false, message: 'Login failed. Try again shortly.' };

  const u = body.data.user;
  if (!roles.includes(u.role)) {
    return { ok: false, message: `Only ${portal} ${roles.join(' / ')} users can open the monitoring panel` };
  }
  return { ok: true, admin: { employeeId: u.employee_id, username: u.username, name: u.name || u.username, role: u.role } };
}

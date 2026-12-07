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
      // 30 s: the Samarveer container can take ~20 s to wake from scale-to-zero (measured Dec 5).
      signal: AbortSignal.timeout(30000),
      cache: 'no-store',
    });
  } catch {
    return { ok: false, message: 'Samarveer login service is not reachable. Try again shortly.' };
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 400) return { ok: false, message: 'Invalid username or password' };
  if (res.status === 403) return { ok: false, message: `This login has no ${portal} access` };
  if (!res.ok || !body?.data?.user) return { ok: false, message: 'Login failed. Try again shortly.' };

  const u = body.data.user;
  if (!roles.includes(u.role)) {
    return { ok: false, message: `Only ${portal} ${roles.join(' / ')} users can open the monitoring panel` };
  }
  return { ok: true, admin: { employeeId: u.employee_id, username: u.username, name: u.name || u.username, role: u.role } };
}

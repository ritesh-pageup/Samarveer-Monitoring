import 'server-only';
import { clientIp, getAdmin } from '@/lib/session';

/** For admin JSON routes: the signed-in admin as an audit actor, or a 401 Response to return. */
export async function adminOr401() {
  const admin = await getAdmin();
  if (!admin) return { error: Response.json({ success: false, message: 'Sign in first' }, { status: 401 }) };
  return { admin: { ...admin, ip: await clientIp() } };
}

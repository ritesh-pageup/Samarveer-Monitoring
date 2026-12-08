import { redirect } from 'next/navigation';

// Old live-view URL (before the UI redesign).
export default async function MovedLive({ params }) {
  const { deviceId } = await params;
  redirect(`/devices/${encodeURIComponent(deviceId)}/live`);
}

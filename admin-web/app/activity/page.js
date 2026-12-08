import { redirect } from 'next/navigation';

// Moved into the device detail page (UI redesign).
export default function Moved() {
  redirect('/devices');
}

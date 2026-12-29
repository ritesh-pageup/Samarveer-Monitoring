import Link from 'next/link';
import { BookOpen, ChevronRight, Download, HelpCircle, LifeBuoy, Monitor, ShieldCheck, Timer } from 'lucide-react';
import { HEARTBEAT_SECONDS, IDLE_ALERT_MINUTES, LOW_PRODUCTIVITY, OFFLINE_AFTER_SECONDS, PRODUCTIVITY_TARGET, dayEndMinutes, lateAfterMinutes, liveSettings, screenshotSettings } from '@monitoring/core';
import { Card } from '../_dashboard/ui';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Help centre · Samarveer Monitoring' };

// Help centre: short guides for admins. Numbers come from the current settings, so the text stays true after a
// change in Settings.

const hm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

function Section({ id, icon: Icon, title, children }) {
  return (
    <Card className="p-lg flex flex-col gap-base scroll-mt-xl" id={id}>
      <h2 className="flex items-center gap-sm font-title text-[19px] font-semibold text-light-text">
        <span className="inline-flex items-center justify-center w-[32px] h-[32px] rounded-md bg-light-primary-soft text-light-on-primary-soft"><Icon className="w-[18px] h-[18px]" aria-hidden="true" /></span>{title}
      </h2>
      <div className="flex flex-col gap-md font-body text-body-md text-light-text [&_p]:leading-[22px] [&_li]:leading-[22px]">{children}</div>
    </Card>
  );
}
const Q = ({ q, children }) => (
  <details className="group rounded-md border border-light-border">
    <summary className="list-none [&::-webkit-details-marker]:hidden cursor-pointer flex items-center justify-between gap-sm px-base py-md font-label text-label-lg text-light-text">
      {q}<ChevronRight className="w-base h-base text-light-text-muted transition-transform group-open:rotate-90" aria-hidden="true" />
    </summary>
    <div className="px-base pb-md font-body text-body-md text-light-text-muted flex flex-col gap-sm">{children}</div>
  </details>
);
const Steps = ({ items }) => (
  <ol className="flex flex-col gap-sm">
    {items.map((t, i) => (
      <li key={i} className="flex gap-md"><span className="inline-flex items-center justify-center w-[24px] h-[24px] rounded-full bg-light-surface-muted border border-light-border font-label text-label-sm text-light-text shrink-0">{i + 1}</span><span>{t}</span></li>
    ))}
  </ol>
);

export default function HelpPage() {
  const shots = screenshotSettings(); const live = liveSettings();
  const late = hm(lateAfterMinutes()); const end = hm(dayEndMinutes());
  const idleSec = Number(process.env.IDLE_THRESHOLD_SECONDS) || 120;
  const idleText = idleSec < 120 ? `${idleSec} seconds` : `${Math.round(idleSec / 60)} minutes`;
  const toc = [['start', 'Getting started'], ['agent', 'Installing the agent'], ['numbers', 'What the numbers mean'], ['alerts', 'Alerts'], ['privacy', 'Privacy and live view'], ['trouble', 'Troubleshooting'], ['faq', 'FAQ']];
  return (
    <main className="flex-1 w-full max-w-[1200px] mx-auto px-base md:px-2xl py-xl flex flex-col gap-lg">
      <div>
        <h1 className="font-display text-[30px] leading-[38px] font-bold tracking-[-0.5px] text-light-text">Help centre</h1>
        <p className="font-body text-body-md text-light-text-muted">How Samarveer Monitoring works and how to use the panel</p>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-[220px_1fr] gap-lg items-start">
        <nav aria-label="Topics" className="lg:sticky lg:top-xl bg-light-surface border border-light-border rounded-lg p-sm flex flex-col">
          {toc.map(([id, l]) => <a key={id} href={`#${id}`} className="px-md py-sm rounded-md font-label text-label-md text-light-text-muted hover:bg-light-surface-muted hover:text-light-text">{l}</a>)}
        </nav>
        <div className="flex flex-col gap-lg min-w-0">
          <Section id="start" icon={BookOpen} title="Getting started">
            <Steps items={[
              <>Install the agent on each PC (next section). The PC appears under <Link href="/devices" className="text-light-primary hover:underline">Devices</Link> as <b>Not assigned</b>.</>,
              <>Open the PC and choose <b>Assign employee</b>. From then on its time counts for that person, and screenshots and live view start.</>,
              <>Follow the day on the <Link href="/" className="text-light-primary hover:underline">Dashboard</Link>; open a person under <Link href="/people" className="text-light-primary hover:underline">People</Link> for their day, performance and screenshots.</>,
              <>Use <Link href="/reports" className="text-light-primary hover:underline">Reports</Link> for weeks and months (Excel / PDF), and <Link href="/alerts" className="text-light-primary hover:underline">Alerts</Link> for what needs attention.</>,
            ]} />
          </Section>
          <Section id="agent" icon={Download} title="Installing the agent">
            <p>Copy <b>SamarveerMonitoringAgent-&lt;version&gt;.msi</b> and <b>install-agent.cmd</b> (with the enrollment key filled in) into one folder on the PC, double-click <b>install-agent.cmd</b> and approve the administrator prompt. It installs silently and ends with <i>DONE</i>.</p>
            <p>Running the same file with a newer MSI upgrades the agent and keeps the PC&apos;s registration and employee. For many PCs use Intune or another tool: <code className="font-mono text-[13px] bg-light-surface-muted px-xs rounded">msiexec /i SamarveerMonitoringAgent-&lt;version&gt;.msi /qn SERVER=&lt;panel address&gt; ENROLLMENTKEY=&lt;key&gt;</code></p>
            <p><b>Uninstalling</b> needs a one-time code: open the PC under Devices → … → <b>Uninstall code</b> (valid 60 minutes), then run <b>uninstall-agent.cmd</b> on the PC and enter the code. Without a code the agent can&apos;t be removed.</p>
          </Section>
          <Section id="numbers" icon={Timer} title="What the numbers mean">
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-md">
              {[
                ['Active', 'Keyboard or mouse used, or in a call / meeting (microphone or camera in use) or watching a video (agent 0.5.3+).'],
                ['Idle', `No input, meeting or video for ${idleText} or more (the whole gap counts as idle).`],
                ['Time at work', 'Active + idle.'],
                ['Productivity', `Active ÷ time at work. Target: ${PRODUCTIVITY_TARGET}%.`],
                ['Break', 'Locked or signed out between the first and last moment at work that day.'],
                ['Asleep / shut down', 'PC sleeping, hibernated or off. Not counted as work or break.'],
                ['First in / last active', 'First and last moment at work that day (IST).'],
                ['Unassigned PC', 'Time on a PC while no one was assigned: recorded, but counted for nobody.'],
              ].map(([t, d]) => <li key={t} className="rounded-md bg-light-surface-muted/60 p-md"><p className="font-label text-label-lg text-light-text">{t}</p><p className="text-light-text-muted">{d}</p></li>)}
            </ul>
          </Section>
          <Section id="alerts" icon={HelpCircle} title="Alerts">
            <ul className="flex flex-col gap-sm">
              <li><b>Late start</b>: {`first activity after ${late} on a work day`} (Monday–Saturday, not an HRMS holiday).</li>
              <li><b>Left early</b>: last activity before {end} on a finished work day.</li>
              <li><b>Absent</b>: no activity at all on a finished work day.</li>
              <li><b>Idle over the limit</b>: one idle stretch of {IDLE_ALERT_MINUTES} minutes or more.</li>
              <li><b>Low productivity</b>: a day below {LOW_PRODUCTIVITY}% with at least 30 minutes at work.</li>
              <li><b>PC stopped reporting</b>: no check-in for {OFFLINE_AFTER_SECONDS} seconds while the PC was on. <b>Agent stopped</b>: the monitoring service was stopped (not by a shutdown).</li>
            </ul>
            <p className="text-light-text-muted">Acknowledge an alert (with a note) on the <Link href="/alerts" className="text-light-primary hover:underline">Alerts</Link> page or on the person&apos;s or PC&apos;s page. Limits are in <Link href="/settings" className="text-light-primary hover:underline">Settings</Link>.</p>
          </Section>
          <Section id="privacy" icon={ShieldCheck} title="Privacy and live view">
            <ul className="flex flex-col gap-sm">
              <li>The employee always sees a tray icon while monitored, and a <b>red banner</b> on screen while someone watches live.</li>
              <li>Screenshots: {shots.screenshotsEnabled ? `one every ~${Math.round(shots.screenshotIntervalSeconds / 60)} min while someone is working` : 'turned off'}; never while the PC is locked, signed out or asleep; deleted after 24 hours.</li>
              <li>Live view: {live.liveEnabled ? `up to ${Math.round(live.dailyCapSeconds / 60)} minutes a day for all admins together, one at a time` : 'turned off'}.</li>
              <li>Every live view, screenshot request, assignment, setting change and sign-in is in the <Link href="/audit" className="text-light-primary hover:underline">Audit log</Link>.</li>
              <li>Employees must be informed of monitoring under the company monitoring policy.</li>
            </ul>
          </Section>
          <Section id="trouble" icon={LifeBuoy} title="Troubleshooting">
            <Q q="A PC shows “Not reporting”">
              <p>No check-in for more than {OFFLINE_AFTER_SECONDS} seconds while it should be on. Check that the PC is on and has internet. If it is, restart it; the agent starts with Windows and resends anything it couldn&apos;t send.</p>
            </Q>
            <Q q="A PC shows “Agent update needed”">
              <p>It runs an older agent than other PCs. Run <b>install-agent.cmd</b> with the newest MSI on it; the employee and history are kept.</p>
            </Q>
            <Q q="An employee's time is missing">
              <p>Time counts only while the PC is assigned to them. Open the PC under Devices → Device info → <b>Assignment history</b>. Time while nobody was assigned shows as “Unassigned PC”.</p>
            </Q>
            <Q q="Live view doesn't start">
              <p>The PC must be online and assigned, live view must be on in Settings, today&apos;s minutes must not be used up, and no other live view may be running (see <Link href="/live" className="text-light-primary hover:underline">Live view</Link>).</p>
            </Q>
          </Section>
          <Section id="faq" icon={Monitor} title="FAQ">
            <Q q="Does renaming a PC lose its history?"><p>No. A PC is identified by its Windows installation (MachineGuid), so a new name, an agent reinstall or a Windows update keep its record and employee. Reinstalling Windows makes it a new PC.</p></Q>
            <Q q="How fast does the panel update?"><p>PCs check in every {HEARTBEAT_SECONDS} seconds; pages refresh themselves every 15–30 seconds. Totals for a day are final shortly after the day ends.</p></Q>
            <Q q="Why is shutdown sometimes shown as “Shut down” after “Signed out”?"><p>With Windows Fast Startup, “Shut down” signs the user out and then hibernates. The panel recognises this and shows it as a shutdown.</p></Q>
            <Q q="Who can use this panel?"><p>Admins of the Samarveer HRMS, with their HRMS username and password.</p></Q>
          </Section>
        </div>
      </div>
    </main>
  );
}

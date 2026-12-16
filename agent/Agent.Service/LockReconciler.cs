using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Agent;

/// <summary>
/// Safety net for a missed Windows unlock / sign-in notification. Session changes reach the service as
/// one-off SCM notifications; if one is lost, the agent believes the PC is locked until the next lock/unlock,
/// sends no idle/active and takes no screenshots, and the panel shows "On break" while the person works.
///
/// While the agent thinks the PC is locked (or signed out), this asks Windows every 15 s for the real state of
/// the session: the one that locked, or after a sign-out the console session. When that session is in use
/// and unlocked on two checks in a row, it records the missing unlock (or logon), marked reconciled.
/// Only this direction is corrected: a missed lock is already covered by idle detection.
/// </summary>
public sealed class LockReconciler(SessionTracker session, ILogger<LockReconciler> log) : BackgroundService
{
    private static readonly TimeSpan Poll = TimeSpan.FromSeconds(15);
    private static readonly TimeSpan MinLockAge = TimeSpan.FromSeconds(30);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var seen = 0;
        var version = -1;
        using var timer = new PeriodicTimer(Poll);
        while (await timer.WaitForNextTickAsync(stoppingToken).AsTask().ContinueWith(t => !t.IsCanceled && t.Result))
        {
            try
            {
                // Any real lock/unlock/sleep/resume since the last check starts the count over.
                if (session.StateVersion != version) { version = session.StateVersion; seen = 0; }
                if (!session.IsLocked || session.SystemShuttingDown || DateTimeOffset.UtcNow - session.StateChangedAt < MinLockAge)
                {
                    seen = 0;
                    continue;
                }

                var lockedId = session.LockedWindowsSessionId;
                var target = lockedId >= 0 ? lockedId : ActiveUser.ConsoleSessionId();
                var user = ActiveUser.ForSession(target);
                var (active, locked) = ActiveUser.LockState(target);
                if (user is null || !active || locked != false) { seen = 0; continue; }
                if (++seen < 2) continue;

                var type = lockedId >= 0 ? EventTypes.Unlock : EventTypes.Logon;
                log.LogWarning("Windows did not report the {Type} of session {SessionId} ({User}); recording it now", type, target, user);
                session.Record(type, new() { ["windowsSessionId"] = target, ["windowsUser"] = user, ["reconciled"] = true });
                version = session.StateVersion;
                seen = 0;
            }
            catch (Exception ex)
            {
                log.LogWarning("Lock check failed: {Error}", ex.Message);
            }
        }
    }
}

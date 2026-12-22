using Microsoft.Extensions.Hosting.WindowsServices;
using Samarveer.Monitoring.Agent;
using Samarveer.Monitoring.Shared;

var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings
{
    Args = args,
    ContentRootPath = AppContext.BaseDirectory,
});

builder.Services.AddWindowsService(o => o.ServiceName = AgentPaths.ServiceName);
if (WindowsServiceHelpers.IsWindowsService())
{
    // Replaces the stock lifetime so we also get shutdown, session (lock/unlock/logon) and power events.
    builder.Services.AddSingleton<IHostLifetime, MonitorServiceLifetime>();
}
builder.Services.Configure<HostOptions>(o => o.ShutdownTimeout = TimeSpan.FromSeconds(15));
// Event Viewer (Application, source "Samarveer.Monitoring.Agent"): the agent's own Information messages too
// (connection lost / restored, settings, live sessions), not only warnings - needed to diagnose pilot PCs.
builder.Logging.AddFilter<Microsoft.Extensions.Logging.EventLog.EventLogLoggerProvider>("Samarveer.Monitoring", LogLevel.Information);

var dataDir = builder.Configuration["DataDir"] ?? AgentPaths.DataDir; // --DataDir=... for console testing
builder.Services.AddSingleton(new AgentFiles(dataDir));
builder.Services.AddSingleton<DeviceRegistrar>();
builder.Services.AddSingleton<Outbox>();
builder.Services.AddSingleton<SessionTracker>();
builder.Services.AddSingleton<AgentSettingsStore>();
builder.Services.AddSingleton<ScreenshotSpool>();
builder.Services.AddSingleton<ScreenshotTrigger>();
builder.Services.AddSingleton<NetworkWatcher>();
builder.Services.AddSingleton<HelperHost>();
builder.Services.AddSingleton<LiveCoordinator>();
builder.Services.AddSingleton<PreviewCoordinator>();

// Stop order is the reverse of this: SessionTracker queues session_end, the screenshot timer stops, the
// helper is closed, the uploader stops (unsent shots stay spooled), EventSender flushes, and Heartbeat
// sends 'stopping' last so the panel marks the PC offline without a disconnect alert.
builder.Services.AddHostedService<HeartbeatWorker>();
builder.Services.AddHostedService<EventSender>();
builder.Services.AddHostedService<ScreenshotUploader>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<HelperHost>());
builder.Services.AddHostedService<ScreenshotWorker>();
builder.Services.AddHostedService<IdleMonitor>();
builder.Services.AddHostedService<LockReconciler>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<LiveCoordinator>());
builder.Services.AddHostedService(sp => sp.GetRequiredService<PreviewCoordinator>());
builder.Services.AddHostedService(sp => sp.GetRequiredService<SessionTracker>());

var host = builder.Build();

// Dev/smoke-test only: --StopAfterSeconds=N stops the host through the same path as a service stop.
if (int.TryParse(builder.Configuration["StopAfterSeconds"], out var stopAfter) && stopAfter > 0)
{
    var lifetime = host.Services.GetRequiredService<IHostApplicationLifetime>();
    _ = Task.Delay(TimeSpan.FromSeconds(stopAfter)).ContinueWith(_ => lifetime.StopApplication());
}

host.Run();

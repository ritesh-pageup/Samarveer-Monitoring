using System.Text.Json;
using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Agent;

/// <summary>
/// Captured screenshots waiting for upload, on disk under the data folder (SYSTEM/Admins only), so they
/// survive network outages and restarts. {id}.jpg is written first and {id}.json last: the json is the
/// commit marker. Items past the server's 24 h retention are dropped, as is anything beyond MaxItems.
/// </summary>
public sealed class ScreenshotSpool
{
    private const int MaxItems = 720; // 24 h at 2 min
    private static readonly TimeSpan MaxAge = TimeSpan.FromHours(23);
    private readonly string _dir;
    private readonly SemaphoreSlim _signal = new(0);
    private readonly ILogger<ScreenshotSpool> _log;

    public sealed record Item(Guid Id, Guid SessionId, DateTimeOffset CapturedAt, int Width, int Height, int Bytes);

    public ScreenshotSpool(AgentFiles files, ILogger<ScreenshotSpool> log)
    {
        _log = log;
        _dir = Path.Combine(files.DataDir, "spool");
        Directory.CreateDirectory(_dir);
        foreach (var tmp in Directory.EnumerateFiles(_dir, "*.tmp")) File.Delete(tmp);
    }

    public void Add(Guid sessionId, CaptureResponse shot)
    {
        var item = new Item(Guid.NewGuid(), sessionId, shot.CapturedAt, shot.Width, shot.Height, shot.Jpeg.Length);
        WriteAtomic(JpgPath(item.Id), shot.Jpeg);
        WriteAtomic(MetaPath(item.Id), JsonSerializer.SerializeToUtf8Bytes(item, MonitoringApiClient.Json));
        Prune();
        _signal.Release();
    }

    /// <summary>Committed items, oldest first.</summary>
    public List<Item> List()
    {
        var items = new List<Item>();
        foreach (var meta in Directory.EnumerateFiles(_dir, "*.json"))
        {
            try
            {
                var item = JsonSerializer.Deserialize<Item>(File.ReadAllBytes(meta), MonitoringApiClient.Json);
                if (item is not null && File.Exists(JpgPath(item.Id))) items.Add(item);
                else File.Delete(meta);
            }
            catch (Exception ex) when (ex is JsonException or IOException)
            {
                _log.LogWarning("Removing unreadable spool entry {File}: {Error}", meta, ex.Message);
                TryDelete(meta);
            }
        }
        items.Sort((a, b) => a.CapturedAt.CompareTo(b.CapturedAt));
        return items;
    }

    public byte[] ReadJpeg(Item item) => File.ReadAllBytes(JpgPath(item.Id));

    public void Remove(Item item)
    {
        TryDelete(MetaPath(item.Id)); // marker first, so a crash never leaves a marker without its image
        TryDelete(JpgPath(item.Id));
    }

    public Task WaitAsync(TimeSpan timeout, CancellationToken ct) => _signal.WaitAsync(timeout, ct);

    private void Prune()
    {
        var items = List();
        var cutoff = DateTimeOffset.UtcNow - MaxAge;
        var drop = items.Where(i => i.CapturedAt < cutoff).ToList();
        var keep = items.Count - drop.Count;
        if (keep > MaxItems) drop.AddRange(items.Where(i => i.CapturedAt >= cutoff).Take(keep - MaxItems));
        foreach (var i in drop) Remove(i);
        if (drop.Count > 0) _log.LogWarning("Dropped {Count} screenshots that could not be uploaded in time", drop.Count);
    }

    private string JpgPath(Guid id) => Path.Combine(_dir, $"{id}.jpg");
    private string MetaPath(Guid id) => Path.Combine(_dir, $"{id}.json");

    private static void WriteAtomic(string path, byte[] bytes)
    {
        var tmp = path + ".tmp";
        File.WriteAllBytes(tmp, bytes);
        File.Move(tmp, path, overwrite: true);
    }

    private static void TryDelete(string path)
    {
        try { File.Delete(path); } catch (IOException) { }
    }
}

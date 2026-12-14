using System.Text.Json;
using Microsoft.Data.Sqlite;
using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Agent;

/// <summary>
/// Local SQLite outbox. Every event is written here first and deleted only after the server accepts it,
/// so events survive network gaps, server downtime and agent restarts.
/// </summary>
public sealed class Outbox : IDisposable
{
    private const int MaxRows = 50_000; // ~2 months of a busy PC offline; oldest dropped beyond this
    private readonly SqliteConnection _db;
    private readonly Lock _lock = new();
    private readonly SemaphoreSlim _signal = new(0);
    private readonly ILogger<Outbox> _log;

    public Outbox(AgentFiles files, ILogger<Outbox> log)
    {
        _log = log;
        Directory.CreateDirectory(files.DataDir);
        _db = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = files.OutboxFile, Pooling = false }.ToString());
        _db.Open();
        Exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
        Exec("CREATE TABLE IF NOT EXISTS outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL UNIQUE, body TEXT NOT NULL, created_at TEXT NOT NULL)");
    }

    public void Enqueue(AgentEvent e)
    {
        lock (_lock)
        {
            using var cmd = _db.CreateCommand();
            cmd.CommandText = "INSERT OR IGNORE INTO outbox (event_id, body, created_at) VALUES ($id, $body, $at)";
            cmd.Parameters.AddWithValue("$id", e.EventId.ToString());
            cmd.Parameters.AddWithValue("$body", JsonSerializer.Serialize(e, MonitoringApiClient.Json));
            cmd.Parameters.AddWithValue("$at", DateTimeOffset.UtcNow.ToString("O"));
            cmd.ExecuteNonQuery();

            var dropped = Exec($"DELETE FROM outbox WHERE seq <= (SELECT MAX(seq) FROM outbox) - {MaxRows}");
            if (dropped > 0) _log.LogWarning("Outbox full: dropped {Count} oldest events", dropped);
        }
        _signal.Release();
    }

    public IReadOnlyList<(long Seq, AgentEvent Event)> Peek(int max)
    {
        lock (_lock)
        {
            using var cmd = _db.CreateCommand();
            cmd.CommandText = "SELECT seq, body FROM outbox ORDER BY seq LIMIT $n";
            cmd.Parameters.AddWithValue("$n", max);
            using var r = cmd.ExecuteReader();
            var list = new List<(long, AgentEvent)>();
            while (r.Read()) list.Add((r.GetInt64(0), JsonSerializer.Deserialize<AgentEvent>(r.GetString(1), MonitoringApiClient.Json)!));
            return list;
        }
    }

    public void Delete(IEnumerable<long> seqs)
    {
        lock (_lock)
        {
            using var tx = _db.BeginTransaction();
            using var cmd = _db.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "DELETE FROM outbox WHERE seq = $s";
            var p = cmd.Parameters.Add("$s", SqliteType.Integer);
            foreach (var s in seqs) { p.Value = s; cmd.ExecuteNonQuery(); }
            tx.Commit();
        }
    }

    public long Count()
    {
        lock (_lock)
        {
            using var cmd = _db.CreateCommand();
            cmd.CommandText = "SELECT COUNT(*) FROM outbox";
            return (long)cmd.ExecuteScalar()!;
        }
    }

    /// <summary>Wait until something is enqueued or the timeout passes.</summary>
    public Task WaitAsync(TimeSpan timeout, CancellationToken ct) => _signal.WaitAsync(timeout, ct);

    private int Exec(string sql)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = sql;
        return cmd.ExecuteNonQuery();
    }

    public void Dispose() => _db.Dispose();
}

using System.Net;
using System.Net.Http;
using System.Net.Sockets;

namespace Samarveer.Monitoring.Shared;

/// <summary>
/// "Happy eyeballs" (RFC 8305) TCP connect for the agent's HTTP and WebSocket connections.
/// .NET tries a name's addresses one after another, IPv6 first. On a network where IPv6 is half-working (the PC has an
/// IPv6 address but packets to the server never arrive) every connection then waits for the whole connect timeout on
/// the IPv6 address and never reaches IPv4: registration failed with "A connection could not be established within the
/// configured ConnectTimeout" while the same server answered over IPv4 at once. Browsers race the address families;
/// so does this: the first address starts at once, the next one 300 ms later (or as soon as the previous one fails),
/// alternating IPv6 / IPv4, and the first connection that succeeds wins.
/// </summary>
public static class FastConnect
{
    private static readonly TimeSpan Stagger = TimeSpan.FromMilliseconds(300);

    /// <summary>For SocketsHttpHandler.ConnectCallback.</summary>
    public static async ValueTask<Stream> ConnectAsync(SocketsHttpConnectionContext context, CancellationToken ct)
        => new NetworkStream(await ConnectSocketAsync(context.DnsEndPoint.Host, context.DnsEndPoint.Port, ct), ownsSocket: true);

    /// <summary>A handler for HTTP / WebSocket connections that uses <see cref="ConnectAsync"/>.</summary>
    public static SocketsHttpHandler Handler(TimeSpan connectTimeout) => new()
    {
        ConnectCallback = ConnectAsync,
        ConnectTimeout = connectTimeout,
    };

    public static async Task<Socket> ConnectSocketAsync(string host, int port, CancellationToken ct)
    {
        var addresses = IPAddress.TryParse(host, out var literal) ? [literal] : await Dns.GetHostAddressesAsync(host, ct);
        return await ConnectSocketAsync(addresses, port, ct);
    }

    /// <summary>Race these addresses (in RFC 8305 order). Public for tests.</summary>
    public static async Task<Socket> ConnectSocketAsync(IPAddress[] addresses, int port, CancellationToken ct)
    {
        if (addresses.Length == 0) throw new SocketException((int)SocketError.HostNotFound);
        var ordered = Interleave(addresses);

        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        var pending = new List<Task<Socket>>();
        Exception? lastError = null;
        var next = 0;
        try
        {
            while (true)
            {
                if (next < ordered.Count) pending.Add(AttemptAsync(ordered[next++], port, cts.Token));
                if (pending.Count == 0) throw lastError ?? new SocketException((int)SocketError.HostUnreachable);

                // Wait for an attempt to finish, or (while addresses remain) for the stagger to start the next one.
                var waitFor = new List<Task>(pending);
                if (next < ordered.Count) waitFor.Add(Task.Delay(Stagger, cts.Token));
                var finished = await Task.WhenAny(waitFor);
                ct.ThrowIfCancellationRequested();
                if (finished is not Task<Socket> attempt) continue; // stagger elapsed: start the next address

                pending.Remove(attempt);
                if (attempt.IsCompletedSuccessfully) return attempt.Result;
                lastError = attempt.Exception?.GetBaseException() ?? lastError;
                // Failed: loop starts the next address at once.
            }
        }
        finally
        {
            cts.Cancel();
            // Losing attempts that still connect are closed.
            foreach (var p in pending)
                _ = p.ContinueWith(t => { if (t.IsCompletedSuccessfully) t.Result.Dispose(); }, TaskScheduler.Default);
        }
    }

    private static async Task<Socket> AttemptAsync(IPAddress address, int port, CancellationToken ct)
    {
        var socket = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
        try
        {
            await socket.ConnectAsync(new IPEndPoint(address, port), ct);
            return socket;
        }
        catch
        {
            socket.Dispose();
            throw;
        }
    }

    /// <summary>RFC 8305 order: the system's preferred family first, then alternate the two families.</summary>
    private static List<IPAddress> Interleave(IPAddress[] addresses)
    {
        var preferred = addresses[0].AddressFamily;
        var first = addresses.Where(a => a.AddressFamily == preferred).ToList();
        var second = addresses.Where(a => a.AddressFamily != preferred).ToList();
        var ordered = new List<IPAddress>(addresses.Length);
        for (var i = 0; i < Math.Max(first.Count, second.Count); i++)
        {
            if (i < first.Count) ordered.Add(first[i]);
            if (i < second.Count) ordered.Add(second[i]);
        }
        return ordered;
    }
}

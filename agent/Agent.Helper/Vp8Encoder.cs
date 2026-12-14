using System.Runtime.InteropServices;
using SIPSorceryMedia.Abstractions;
using SIPSorceryMedia.Encoders.Codecs;
using vpxmd;

namespace Samarveer.Monitoring.Helper;

/// <summary>
/// VP8 encoder on libvpx (vpxmd.dll and the generated "vpxmd" bindings shipped in SIPSorceryMedia.Encoders),
/// with real rate control (plan change C2: standard 10 FPS at ~0.9 Mbps, high quality 15 FPS).
///
/// Why not SIPSorcery's VpxVideoEncoder / Vp8Codec: Vp8Codec.InitialiseEncoder sets rc_target_bitrate and
/// then calls vpx_codec_enc_config_default, which resets it, and it encodes every frame with pts = duration
/// = 1 - so the bitrate setting had no effect (measured: identical output at 300, 900 and 3000 kbps). This
/// class sets the config in the right order, uses a 1/fps timebase with increasing timestamps, and VBR at
/// the target bitrate. Keyframes only when asked (every 10 s and on viewer request, plan change C3).
/// Talking to libvpx directly also avoids the codec-enum mismatch between Encoders 10.0.4 and SIPSorcery 10.x.
/// Not thread-safe: the caller serialises Encode/Dispose (see LivePublisher).
/// </summary>
public sealed class Vp8Encoder : IDisposable
{
    private const int VpxEncoderAbiVersion = 23;
    private const int VpxDlRealtime = 1;
    private const int VpxEflagForceKf = 1;

    private readonly int _fps;
    private readonly uint _targetKbps;
    private VpxCodecCtx? _ctx;
    private VpxImage? _img;
    private uint _width, _height;
    private long _pts;
    private bool _forceKeyFrame = true;

    /// <summary>Format to announce in SDP (payload 96, 90 kHz clock).</summary>
    public static VideoFormat SdpFormat => new(VideoCodecsEnum.VP8, 96);

    public Vp8Encoder(int targetKbps, int fps = 10)
    {
        _targetKbps = (uint)Math.Clamp(targetKbps, 100, 8000);
        _fps = Math.Clamp(fps, 1, 30);
    }

    public void ForceKeyFrame() => _forceKeyFrame = true;

    /// <summary>Encode one BGRA frame (tightly packed). Returns the VP8 frame, or null if the encoder held it back.</summary>
    public unsafe byte[]? Encode(int width, int height, byte[] bgra)
    {
        if (_ctx is null || width != _width || height != _height)
        {
            Release();
            Initialise((uint)width, (uint)height);
        }
        var i420 = PixelConverter.BGRAtoI420(bgra, width, height, width * 4);
        var flags = _forceKeyFrame ? VpxEflagForceKf : 0;
        _forceKeyFrame = false;
        byte[]? encoded = null;
        fixed (byte* p = i420)
        {
            VpxImage.VpxImgWrap(_img, VpxImgFmt.VPX_IMG_FMT_I420, _width, _height, 1, p);
            // pts in timebase units (1/fps): rate control sees the real frame rate.
            var res = vpx_encoder.VpxCodecEncode(_ctx, _img, _pts++, 1, flags, VpxDlRealtime);
            if (res != VpxCodecErrT.VPX_CODEC_OK) throw new InvalidOperationException($"VP8 encode failed: {vpx_codec.VpxCodecErrToString(res)}");
            var iter = IntPtr.Zero;
            for (var pkt = vpx_encoder.VpxCodecGetCxData(_ctx, (void**)&iter); pkt is not null; pkt = vpx_encoder.VpxCodecGetCxData(_ctx, (void**)&iter))
            {
                if (pkt.Kind != VpxCodecCxPktKind.VPX_CODEC_CX_FRAME_PKT) continue;
                encoded = new byte[pkt.data.Raw.Sz];
                Marshal.Copy(pkt.data.Raw.Buf, encoded, 0, encoded.Length);
            }
        }
        return encoded;
    }

    private void Initialise(uint width, uint height)
    {
        var cfg = new VpxCodecEncCfg();
        var res = vpx_encoder.VpxCodecEncConfigDefault(vp8cx.VpxCodecVp8Cx(), cfg, 0);
        if (res != VpxCodecErrT.VPX_CODEC_OK) throw new InvalidOperationException($"VP8 default config failed: {res}");
        // After the defaults (the order matters), WebRTC-style real-time settings:
        cfg.GW = width;
        cfg.GH = height;
        var tb = cfg.GTimebase;
        tb.Num = 1;
        tb.Den = _fps;
        cfg.GTimebase = tb;
        cfg.RcEndUsage = VpxRcMode.VPX_VBR;
        cfg.RcTargetBitrate = _targetKbps;
        cfg.RcMinQuantizer = 2;
        cfg.RcMaxQuantizer = 63;          // full range, so very busy screens can still meet the bitrate
        cfg.RcDropframeThresh = 30;       // drop a frame rather than blow the budget (WebRTC-style)
        cfg.RcUndershootPct = 100;
        cfg.RcOvershootPct = 5;           // keep close to the target (plan C2: 0.8-1.0 Mbps)
        cfg.RcBufInitialSz = 500;
        cfg.RcBufOptimalSz = 600;
        cfg.RcBufSz = 1000;
        cfg.GLagInFrames = 0;            // real time: no look-ahead
        cfg.GErrorResilient = 1;         // tolerate packet loss
        cfg.KfMode = VpxKfMode.VPX_KF_DISABLED; // keyframes only when we ask (10 s / viewer request)
        cfg.GThreads = (uint)Math.Clamp(Environment.ProcessorCount / 2, 1, 4);

        _ctx = new VpxCodecCtx();
        res = vpx_encoder.VpxCodecEncInitVer(_ctx, vp8cx.VpxCodecVp8Cx(), cfg, 0, VpxEncoderAbiVersion);
        if (res != VpxCodecErrT.VPX_CODEC_OK) throw new InvalidOperationException($"VP8 encoder init failed: {vpx_codec.VpxCodecErrToString(res)}");
        _img = new VpxImage();
        VpxImage.VpxImgAlloc(_img, VpxImgFmt.VPX_IMG_FMT_I420, width, height, 1);
        _width = width;
        _height = height;
        _pts = 0;
        _forceKeyFrame = true;
    }

    private void Release()
    {
        if (_ctx is not null) { vpx_codec.VpxCodecDestroy(_ctx); _ctx = null; }
        if (_img is not null) { VpxImage.VpxImgFree(_img); _img = null; }
    }

    /// <summary>Encode a frame and decode it back (libvpx decoder). Returns null when OK, else the reason.</summary>
    public static string? SelfTest()
    {
        try
        {
            using var enc = new Vp8Encoder(500);
            var px = new byte[320 * 240 * 4];
            for (var i = 0; i < px.Length; i++) px[i] = (byte)(i * 7);
            var frame = enc.Encode(320, 240, px);
            if (frame is null || frame.Length == 0) return "encoder produced no data";
            using var dec = new Vp8Codec();
            dec.InitialiseDecoder();
            dec.Decode(frame, frame.Length, out var w, out var h);
            return w == 320 && h == 240 ? null : $"decoded {w}x{h}, expected 320x240";
        }
        catch (Exception ex)
        {
            return $"{ex.GetType().Name}: {ex.Message}";
        }
    }

    public void Dispose() => Release();
}

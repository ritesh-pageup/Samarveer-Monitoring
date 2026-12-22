import {
  agentSettings, authenticateDevice, HEARTBEAT_SECONDS, liveCommandForAgent, liveSettings, mergeAgentCommands, previewCommandForAgent,
  recordHeartbeat, takeCaptureRequest, refreshSettings,
} from '@monitoring/core';
import { handle, live, pool, readJson } from '@/lib/server';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * POST /api/agent/heartbeat  (every heartbeatSeconds; Authorization: Bearer <deviceToken>)
 * Body { windowsUser?, agentVersion?, state?: 'running' | 'stopping', liveSessionId?: uuid | null, livePreviewId?: uuid | null }
 * -> { heartbeatSeconds, screenshotsEnabled, screenshotIntervalSeconds, screenshotMaxWidth, screenshotJpegQuality,
 *      idleThresholdSeconds, liveEnabled, startLive?: { sessionId, signalingUrl, iceServers, maxWidth, fps, targetKbps },
 *      stopLive?: { sessionId }, captureNow?: true,
 *      startPreview?: { previewId, signalingUrl, iceServers, maxWidth, fps, targetKbps }, stopPreview?: { previewId } }
 * startPreview / stopPreview: the Devices page's card stream (240p), independent of startLive (agent 0.5.4+).
 * captureNow: an admin pressed "Request screenshot" - take one screenshot now (agent 0.4+; older agents ignore it).
 * Goes straight to Postgres (one-row update), not through SQS: it's liveness, so it must be current.
 * Until an admin assigns the PC to an employee, screenshotsEnabled is false (status only) and assigned: false.
 * The response is also how commands reach the agent (plan change C1): SQS is never used for commands.
 */
export async function POST(request) {
  return handle(async () => {
    const device = await authenticateDevice(pool, request.headers.get('authorization'));
    const body = await readJson(request);
    await recordHeartbeat(pool, device.id, body);

    await refreshSettings(pool); // panel Settings (cached 15 s)
    const settings = agentSettings();
    const data = {
      heartbeatSeconds: HEARTBEAT_SECONDS,
      ...settings,
      screenshotsEnabled: settings.screenshotsEnabled && device.assigned,
      liveEnabled: liveSettings().liveEnabled,
      assigned: device.assigned,
    };
    if (body?.state !== 'stopping') {
      const agentSession = typeof body?.liveSessionId === 'string' && UUID.test(body.liveSessionId) ? body.liveSessionId.toLowerCase() : null;
      const agentPreview = typeof body?.livePreviewId === 'string' && UUID.test(body.livePreviewId) ? body.livePreviewId.toLowerCase() : null;
      let liveCmd = {};
      let previewCmd = {};
      try {
        liveCmd = await liveCommandForAgent(pool, live, device.id, agentSession);
      } catch (err) {
        // A live-view server problem must never break the heartbeat; the next one retries.
        console.error('[heartbeat] live command failed:', err.message);
      }
      try {
        previewCmd = await previewCommandForAgent(pool, live, device.id, agentPreview);
      } catch (err) {
        console.error('[heartbeat] card preview command failed:', err.message);
      }
      Object.assign(data, mergeAgentCommands(liveCmd, previewCmd));
      if (device.assigned && await takeCaptureRequest(pool, device.id)) data.captureNow = true;
    }
    return Response.json({ success: true, data });
  });
}

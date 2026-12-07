// DEV: create/find a device's KVS signaling channel and write a MASTER and a VIEWER connection config
// (presigned URLs valid 5 min) for the live-view prototype.
//   node scripts/kvs-probe.mjs <channelName> <outDir>
import fs from 'node:fs';
import path from 'node:path';
import { connectionConfig, createKvsClient, ensureChannel } from '../src/kvs.js';

const [channelName, outDir] = process.argv.slice(2);
if (!channelName || !outDir) { console.error('usage: kvs-probe.mjs <channelName> <outDir>'); process.exit(1); }
const kvs = createKvsClient();
const arn = await ensureChannel(kvs, channelName);
console.log('channel', arn.replace(/:\d{12}:/, ':************:'));
const master = await connectionConfig(kvs, arn, 'MASTER');
const viewer = await connectionConfig(kvs, arn, 'VIEWER', `probe-viewer-${Date.now()}`);
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'master.json'), JSON.stringify(master, null, 2));
fs.writeFileSync(path.join(outDir, 'viewer.json'), JSON.stringify(viewer, null, 2));
console.log('ice servers:', master.iceServers.map((s) => s.urls.join(' ')).join(' | '));

// Phase 5 reports: periods, the three report specs, Excel/PDF output. Scratch *_test database.
// pdfmake needs Node >= 20.19: run this suite with Node 22 (as in production).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import * as core from '../src/index.js';
import { renderPdf, renderXlsx } from '../src/export.js';
import { setupDb } from './helpers.js';

let admin, pool, empA, empB;
const ist = (day, hhmm) => `${day}T${hhmm}:00+05:30`;
const ev = (sessionId, type, at, data) => ({ eventId: crypto.randomUUID(), type, sessionId, at, data });
const drain = async () => { for (let i = 0; i < 20; i += 1) if ((await core.runRollups(pool)) === 0) return; throw new Error('rollups never settled'); };

before(async () => {
  ({ admin, pool, empA, empB } = await setupDb());
  const a = await core.registerDevice(pool, { machineGuid: 'g-ra', machineName: 'PC-A', employeeId: empA });
  const b = await core.registerDevice(pool, { machineGuid: 'g-rb', machineName: 'PC-B', employeeId: empB });
  // Backdate the assignments so the test days (in the past) belong to them.
  await pool.query(`UPDATE monitoring.device_assignments SET valid_from = '2026-01-01'`);
  const day = async (deviceId, d, evs) => {
    const s = crypto.randomUUID();
    await core.applyEvents(pool, deviceId, core.parseEventBatch({ events: evs(s, d) }));
  };
  // A: Mon 2026-11-02 two sessions; Tue 2026-11-03 one session.   B: Mon one session, mostly idle.
  await day(a.deviceId, '2026-11-02', (s, d) => [ev(s, 'session_start', ist(d, '09:00'), {}), ev(s, 'idle', ist(d, '10:00')), ev(s, 'active', ist(d, '10:30')), ev(s, 'session_end', ist(d, '13:00'), { reason: 'shutdown' })]);
  await day(a.deviceId, '2026-11-02', (s, d) => [ev(s, 'session_start', ist(d, '14:00'), {}), ev(s, 'lock', ist(d, '15:00')), ev(s, 'unlock', ist(d, '15:30')), ev(s, 'session_end', ist(d, '18:00'), { reason: 'shutdown' })]);
  await day(a.deviceId, '2026-11-03', (s, d) => [ev(s, 'session_start', ist(d, '09:30'), {}), ev(s, 'session_end', ist(d, '17:30'), { reason: 'shutdown' })]);
  await day(b.deviceId, '2026-11-02', (s, d) => [ev(s, 'session_start', ist(d, '10:00'), {}), ev(s, 'idle', ist(d, '11:00')), ev(s, 'session_end', ist(d, '14:00'), { reason: 'service_stop' })]);
  await drain();
});
after(async () => { await pool.end(); await admin.end(); });

test('periods: day, ISO week, month, custom range, limits', () => {
  assert.deepEqual(core.resolvePeriod({ period: 'day', date: '2026-11-04' }).from, '2026-11-04');
  const w = core.resolvePeriod({ period: 'week', date: '2026-11-04' }); // a Wednesday
  assert.deepEqual([w.from, w.to, w.days], ['2026-11-02', '2026-11-08', 7]);
  const m = core.resolvePeriod({ period: 'month', date: '2026-02-10' });
  assert.deepEqual([m.from, m.to], ['2026-02-01', '2026-02-28']);
  assert.equal(core.resolvePeriod({ period: 'range', from: '2026-11-01', to: '2026-11-03' }).days, 3);
  // A reversed range is read the right way round (QA: it used to show "this week" instead).
  assert.deepEqual(['from', 'to'].map((k) => core.resolvePeriod({ period: 'range', from: '2026-11-05', to: '2026-11-01' })[k]), ['2026-11-01', '2026-11-05']);
  assert.throws(() => core.resolvePeriod({ period: 'range', from: '2026-01-01', to: '2026-12-31' }), /at most/);
  assert.throws(() => core.resolvePeriod({ period: 'year' }), { statusCode: 400 });
  assert.equal(core.resolvePeriod({ period: 'day' }, '2026-12-04').from, '2026-12-04');
});

test('filters are validated', () => {
  assert.deepEqual(core.parseFilters({}), { employeeId: null, designationId: null, noDesignation: false, status: 'active' });
  assert.throws(() => core.parseFilters({ employee: 'x' }), { statusCode: 400 });
  assert.throws(() => core.parseFilters({ status: 'gone' }), { statusCode: 400 });
  assert.equal(core.parseFilters({ department: 'none' }).noDesignation, true);
});

test('working hours: per day rows, per-employee subtotals, grand total', async () => {
  const spec = await core.buildReport(pool, { report: 'working-hours', period: 'week', date: '2026-11-04' });
  const rows = spec.rows.filter((r) => r.kind === 'row');
  assert.equal(rows.length, 3);
  const aMon = rows.find((r) => r.values.name === 'Asha Verma' && r.values.day === '2026-11-02').values;
  assert.equal(aMon.active, (60 + 150 + 60 + 150) * 60);      // 09-10, 10:30-13, 14-15, 15:30-18
  assert.equal(aMon.idle, 30 * 60);
  assert.equal(aMon.locked, 30 * 60);
  assert.equal(aMon.working, aMon.active + aMon.idle);
  assert.equal(aMon.sessions, 2);
  assert.equal(new Date(aMon.first_active_at).toISOString(), new Date(ist('2026-11-02', '09:00')).toISOString());
  assert.equal(new Date(aMon.last_active_at).toISOString(), new Date(ist('2026-11-02', '18:00')).toISOString());
  const sub = spec.rows.find((r) => r.kind === 'subtotal' && r.values.name.startsWith('Asha')).values;
  assert.equal(sub.working, aMon.working + 8 * 3600);
  const total = spec.rows.at(-1);
  assert.equal(total.kind, 'total');
  assert.equal(total.values.working, rows.reduce((a, r) => a + r.values.working, 0));
});

test('productivity: per employee over the range + summary notes', async () => {
  const spec = await core.buildReport(pool, { report: 'productivity', period: 'range', from: '2026-11-02', to: '2026-11-03' });
  const a = spec.rows.find((r) => r.values.name === 'Asha Verma').values;
  const b = spec.rows.find((r) => r.values.name === 'Ravi Kumar').values;
  assert.equal(a.days_worked, 2);
  assert.equal(a.productivity, Math.round(((420 + 480) * 60 * 1000) / ((450 + 480) * 60)) / 10);
  assert.equal(b.productivity, 25); // 1 h active of 4 h working (10:00-11:00 active, then idle until 14:00)
  assert.match(spec.notes[1], /Highest: Asha Verma .* Lowest: Ravi Kumar/);
});

test('daily activity: sessions per day with how they ended, then a daily summary', async () => {
  const spec = await core.buildReport(pool, { report: 'daily-activity', period: 'day', date: '2026-11-02', employee: empA });
  assert.deepEqual(spec.rows.map((r) => r.kind), ['row', 'row', 'subtotal']);
  assert.equal(spec.rows[0].values.ended_by, 'Shutdown');
  assert.equal(spec.rows[1].values.locked, 30 * 60);
  assert.match(spec.rows[2].values.session, /2 sessions/);
  assert.equal(spec.rows[2].values.working, spec.rows[0].values.working + spec.rows[1].values.working);
});

test('department and active/inactive filters', async () => {
  const none = await core.buildReport(pool, { report: 'productivity', period: 'week', date: '2026-11-04', department: 'none' });
  assert.equal(none.rows.length, 0); // both test employees have a designation
  await admin.query('UPDATE employees SET is_active = false WHERE id = $1', [empB]);
  const active = await core.buildReport(pool, { report: 'productivity', period: 'week', date: '2026-11-04' });
  const inactive = await core.buildReport(pool, { report: 'productivity', period: 'week', date: '2026-11-04', status: 'inactive' });
  assert.deepEqual(active.rows.filter((r) => r.kind === 'row').map((r) => r.values.name), ['Asha Verma']);
  assert.deepEqual(inactive.rows.filter((r) => r.kind === 'row').map((r) => r.values.name), ['Ravi Kumar']);
  await admin.query('UPDATE employees SET is_active = true WHERE id = $1', [empB]);
});

// exceljs reads time-formatted numbers back as Dates (Excel epoch 1899-12-30); turn them into day fractions.
const frac = (v) => (v instanceof Date ? (v.getTime() - Date.UTC(1899, 11, 30)) / 86400000 : v);

test('Excel export holds real numbers with [h]:mm formats; PDF is a PDF', async () => {
  const spec = await core.buildReport(pool, { report: 'working-hours', period: 'week', date: '2026-11-04' });
  const subtitle = core.describeFilters(spec);
  const xlsx = await renderXlsx(spec, subtitle);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(xlsx);
  const ws = wb.worksheets[0];
  assert.equal(ws.getCell('A1').value, 'Working hours');
  assert.equal(ws.getRow(4).getCell(12).value, 'Total working');
  const first = ws.getRow(5);
  assert.equal(first.getCell(12).numFmt, '[h]:mm');
  assert.equal(Math.round(frac(first.getCell(12).value) * 86400), spec.rows[0].values.working);
  assert.equal(first.getCell(5).numFmt, 'hh:mm');
  assert.ok(Math.abs(frac(first.getCell(5).value) - 9 / 24) < 1e-6, 'first login 09:00 IST as an Excel time');

  const pdf = await renderPdf(spec, subtitle);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.length > 1500);
  const empty = await renderPdf({ ...spec, rows: [] }, subtitle);
  assert.equal(empty.subarray(0, 5).toString(), '%PDF-');
});

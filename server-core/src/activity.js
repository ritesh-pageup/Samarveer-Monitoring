import { istDay } from './timeline.js';

export const todayIst = () => istDay(Date.now());

/** daily_summary rows for an IST day (optionally one employee), with employee/device names. */
export async function dailySummary(pool, { day, employeeId } = {}) {
  const { rows } = await pool.query(
    `SELECT ds.*, e.name AS employee_name, e.employee_no, des.name AS designation, d.machine_name
       FROM monitoring.daily_summary ds
       JOIN public.employees e ON e.id = ds.employee_id
       LEFT JOIN public.designations des ON des.id = e.designation_id
       JOIN monitoring.devices d ON d.id = ds.device_id
      WHERE ds.day = $1 AND ($2::uuid IS NULL OR ds.employee_id = $2)
      ORDER BY e.name, d.machine_name`,
    [day, employeeId || null]
  );
  return rows;
}

/** Intervals of the given devices clipped to an IST day, for timelines. */
export async function dayIntervals(pool, { day, deviceIds }) {
  if (!deviceIds?.length) return [];
  const { rows } = await pool.query(
    `WITH b AS (SELECT ($1::date)::timestamp AT TIME ZONE 'Asia/Kolkata' AS ds,
                       ($1::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata' AS de)
     SELECT i.device_id, i.employee_id, i.session_id, i.state,
            GREATEST(i.started_at, b.ds) AS started_at, LEAST(i.ended_at, b.de) AS ended_at
       FROM monitoring.status_intervals i, b
      WHERE i.device_id = ANY($2::uuid[]) AND i.started_at < b.de AND i.ended_at > b.ds
      ORDER BY i.device_id, i.started_at`,
    [day, deviceIds]
  );
  return rows;
}

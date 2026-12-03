// netlify/functions/cron-attendance-dropouts.js
//
// Thin SCHEDULED wrapper for attendance-dropouts.js (Neal, 2026-12-03). Netlify 403s HTTP calls to a scheduled
// function, so the schedule lives here (netlify.toml) and the worker stays callable for dry runs.
// Fires daily 12:00 UTC = 7 AM EST, before CCG's morning "JobNimbus setup needed" text.

const SITE = process.env.URL || process.env.DEPLOY_PRIME_URL || 'https://trainingmanagementsys.netlify.app'

export const handler = async () => {
  try {
    const r = await fetch(`${SITE}/.netlify/functions/attendance-dropouts`, { headers: { 'x-cron-secret': process.env.CRON_SECRET || '' } })
    return { statusCode: r.ok ? 200 : 502, headers: { 'Content-Type': 'application/json' }, body: await r.text() }
  } catch (e) {
    return { statusCode: 500, body: JSON.stringify({ ok: false, error: e.message || 'wrapper failed' }) }
  }
}

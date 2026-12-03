// netlify/functions/attendance-dropouts.js
//
// 🚪 DAILY DROPOUT CHECK BY ATTENDANCE (Neal, 2026-12-03: "let's figure out why it's not already doing that").
// Robert Sciriha + Vanel Beltinord came Mon 11/16 + Tue 11/17 and never again, but TMS kept them "in training" for
// two weeks, so CCG's morning "JobNimbus setup needed" text kept naming them. Why nothing caught them:
//   • notify-trainee-dropout (same-day no-show) skips VIRTUAL classes (app_settings virtual_class_ids), and their
//     11/16 class is one: Zoom attendance is marked by hand, so silence isn't a no-show there.
//   • mark-class-dropouts (by final test) was never scheduled, and its rule would drop active reps who never took
//     the test (Rebecca Sweney, Austin Wood, Kenneth Walker in a 12/3 dry run).
// This check goes by attendance only, after the class is over:
//   still marked IN TRAINING (is_field_trainee, what rep-zones calls in_training/pregrad: the flag that kept them on
//   CCG's text; old records that are merely "enrolled" aren't touched), enrolled, not dropped/declined, class (non-meeting, not cancelled) ended, NOT an active rep (is_active_sales_rep,
//   became_active_rep_at, or a manager), no week_b_force "keep them" override, and no attendance in the last 7 days
//   → marked dropped out exactly like ClassDetail's "Mark as dropout" (reversible there with Re-enroll), with the
//     reason "Stopped attending after <last day>".
// Quiet: no texts. Its first run (12/3) was approved by Neal for the five it found (Fred Leon, Douglas Diershow, Sara
// Molenda, Kelly Baer, William Schlusemeyer).
//
//   GET ?secret=<CRON_SECRET>[&dry_run=1]   (daily via cron-attendance-dropouts; dry_run lists without writing)
//   → { ok, dry_run, dropped:[{ id, name, class_week, last_attended }] }
// Env: SUPABASE_URL, SUPABASE_SECRET_KEY, CRON_SECRET.
import { createClient } from '@supabase/supabase-js'

const QUIET_DAYS = 7

export const handler = async (event) => {
  const q = event.queryStringParameters || {}
  const provided = event.headers['x-cron-secret'] || event.headers['X-Cron-Secret'] || q.secret
  if (!process.env.CRON_SECRET || provided !== process.env.CRON_SECRET) return json(401, { ok: false, error: 'Unauthorized' })
  const dryRun = q.dry_run === '1' || q.dry_run === 'true'
  const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY)

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  const cutoff = new Date(`${today}T12:00:00Z`); cutoff.setUTCDate(cutoff.getUTCDate() - QUIET_DAYS)
  const quietSince = cutoff.toISOString().slice(0, 10)

  const { data, error } = await sb.from('trainees')
    .select('id, first_name, last_name, is_active_sales_rep, became_active_rep_at, managed_region, week_b_force, classes!class_id(week_start_date, week_end_date, attendance_only, cancelled_at), attendance(attendance_date, confirmed)')
    .eq('enrolled', true).eq('is_field_trainee', true).is('dropped_out_at', null).is('declined_at', null)
  if (error) return json(500, { ok: false, error: error.message })

  const out = []
  for (const t of data || []) {
    const c = t.classes
    if (!c || c.attendance_only || c.cancelled_at || !c.week_end_date || c.week_end_date >= today) continue // class still on
    if (t.is_active_sales_rep || t.became_active_rep_at || t.managed_region || t.week_b_force) continue      // keep
    const days = (t.attendance || []).filter((a) => a.confirmed).map((a) => a.attendance_date).sort()
    const last = days[days.length - 1] || null
    if (last && last > quietSince) continue // came in the last 7 days
    out.push({ id: t.id, name: `${t.first_name} ${t.last_name}`, class_week: c.week_start_date, last_attended: last })
  }

  if (!dryRun) {
    const now = new Date().toISOString()
    for (const p of out) {
      const when = p.last_attended ? new Date(`${p.last_attended}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric', timeZone: 'UTC' }) : null
      const reason = when ? `Stopped attending after ${when} (auto, daily attendance check)` : 'Never attended (auto, daily attendance check)'
      const { error: uErr } = await sb.from('trainees').update({
        dropped_out_at: now, dropped_out_reason: reason, enrolled: false, unenrolled_at: now,
        unenrolled_reason: `Dropout: ${reason}`, is_active_sales_rep: false, is_field_trainee: false,
      }).eq('id', p.id).eq('enrolled', true)
      p.ok = !uErr
      if (uErr) p.error = uErr.message
    }
  }
  return json(200, { ok: true, dry_run: dryRun, today, quiet_since: quietSince, dropped: out })
}

function json(status, body) {
  return { statusCode: status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) }
}

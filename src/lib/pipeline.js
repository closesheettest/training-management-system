// TRAINING PIPELINE RULE (Neal, 2026-11-30): "anybody that doesn't show up for today's training, anybody else comes off
// the training pipeline unless they're scheduled for another training in the future."
//   - In a class that is running now: once its FIRST DAY is over (5 PM ET on the start date), anyone with no attendance
//     on that first day is off the pipeline (shown with the dropouts instead). Moving them to a future class puts them back.
//   - No class at all: not scheduled for anything, so off the pipeline too.
// Display rule only: no trainee record is changed, and nobody is unenrolled or locked out of class.
// Used by Active Reps and the Rep Map so both show the same people.
import { supabase } from './supabase.js'

function etParts(d = new Date()) {
  const p = {}
  for (const x of new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d)) p[x.type] = x.value
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) }
}

/** ids of trainees in a running class whose first day is over and who did not attend it. Needs t.id, t.class_id,
 *  t.classes.{week_start_date, week_end_date, attendance_only}. */
export async function dayOneNoShowIds(trainees) {
  const { day: today, hour } = etParts()
  const starts = new Map() // class_id -> first day
  for (const t of trainees || []) {
    const c = t.classes
    if (!t.class_id || !c || c.attendance_only || !c.week_start_date || !c.week_end_date) continue
    const start = String(c.week_start_date).slice(0, 10), end = String(c.week_end_date).slice(0, 10)
    if (start > today || end < today) continue
    if (start === today && hour < 17) continue // first day not over yet
    starts.set(t.class_id, start)
  }
  if (!starts.size) return new Set()
  const { data, error } = await supabase.from('attendance').select('trainee_id, class_id, attendance_date')
    .in('class_id', [...starts.keys()]).in('attendance_date', [...new Set(starts.values())])
  if (error) return new Set() // can't see attendance: leave everyone where they are
  const came = new Set((data || []).filter((r) => starts.get(r.class_id) === String(r.attendance_date).slice(0, 10)).map((r) => r.trainee_id))
  return new Set((trainees || []).filter((t) => starts.has(t.class_id) && !came.has(t.id)).map((t) => t.id))
}

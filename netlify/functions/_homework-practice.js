import { randomBytes } from 'crypto'

// netlify/functions/_homework-practice.js
//
// AI PRACTICE LINK IN THE HOMEWORK (Neal, 2026-12-01: "make sure that today in the homework ... they get access to
// the trainer as well", meaning the AI practice homeowner, Sales Training Customer). On these days each trainee's
// homework carries their own /practice/<token> link: one practice run, good for 48 hours, same as a trainer's
// "Send practice link" (practice-api invite). The trainer sees the run and its grade on /sales-practice.
export const PRACTICE_BY_DAY = {
  2: { section: 'full', persona_key: 'welcome' }, // Day 2 = the full presentation; Very easy homeowner (Bob & Joyce)
}
const PRACTICE_HOURS = 48
async function makePracticeLink(supabase, siteUrl, t, classId, cfg) {
  try {
    const token = randomBytes(18).toString('base64url')
    const { error } = await supabase.from('sales_practice_sessions').insert({
      trainee_id: t.id, trainee_name: `${t.first_name || ''} ${t.last_name || ''}`.trim() || 'Trainee', class_id: classId || null,
      trainer_name: 'Homework', persona_key: cfg.persona_key, section: cfg.section, grade_status: 'invited', transcript: [],
      report: { invite: { token, expires_at: new Date(Date.now() + PRACTICE_HOURS * 3600 * 1000).toISOString(), phone: t.phone || null, email: t.email || null, sent_by: 'Day homework' } },
    })
    if (error) return null
    return `${siteUrl}/practice/${token}`
  } catch { return null }
}

// The text added to a day's homework: "" on days without practice, or if the link couldn't be made (homework still goes).
export async function practiceLine(supabase, siteUrl, t, classId, dayNumber) {
  const cfg = PRACTICE_BY_DAY[dayNumber]
  if (!cfg || !t) return ''
  const link = await makePracticeLink(supabase, siteUrl, t, classId, cfg)
  return link ? `\n\nThen practice it OUT LOUD with our AI homeowner, who talks back and gives you feedback. Use a laptop or tablet in Chrome, with headphones, somewhere quiet. One run, good for 48 hours:\n${link}` : ''
}

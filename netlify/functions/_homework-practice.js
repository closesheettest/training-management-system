import { randomBytes } from 'crypto'

// netlify/functions/_homework-practice.js
//
// AI PRACTICE LINK IN THE HOMEWORK (Neal, 2026-12-01: "make sure that today in the homework ... they get access to
// the trainer as well", meaning the AI practice homeowner, Sales Training Customer). On these days each trainee's
// homework carries their own /practice/<token> link: one practice run, good for 48 hours, same as a trainer's
// "Send practice link" (practice-api invite). The trainer sees the run and its grade on /sales-practice.
// Neal, 2026-12-01: Day 2 night = Slides 1-5 only, one run. Day 3 = the full presentation, as many runs as they want
// (repeat: the same link opens a fresh practice after each one; practice-invite.js save).
export const PRACTICE_BY_DAY = {
  2: { section: 'slides_1_5', persona_key: 'welcome', hours: 48 },
  // Neal, 2026-12-02 (to Jada + Brian): "you can either do one slide or do slides 1 through 5 or the whole presentation
  // ... as many times as you want." pick: the rep chooses on the link each run (practice-invite.js PICKS).
  3: { section: 'full', persona_key: 'welcome', hours: 7 * 24, repeat: true, pick: true },
}
export async function makePracticeLink(supabase, siteUrl, t, classId, cfg) {
  try {
    const token = randomBytes(18).toString('base64url')
    const { error } = await supabase.from('sales_practice_sessions').insert({
      trainee_id: t.id, trainee_name: `${t.first_name || ''} ${t.last_name || ''}`.trim() || 'Trainee', class_id: classId || null,
      trainer_name: 'Homework', persona_key: cfg.persona_key, section: cfg.section, grade_status: 'invited', transcript: [],
      report: { invite: { token, expires_at: new Date(Date.now() + cfg.hours * 3600 * 1000).toISOString(), phone: t.phone || null, email: t.email || null, sent_by: 'Day homework', ...(cfg.repeat ? { repeat: true } : {}), ...(cfg.pick ? { pick: true } : {}) } },
    })
    // Keep WHY it failed (Neal, 2026-12-02: Jada + Brian's Day 3 homework went out with no practice link, silently).
    if (error) { lastPracticeError = error.message || String(error); console.error('homework practice link:', lastPracticeError); return null }
    return `${siteUrl}/practice/${token}`
  } catch (e) { lastPracticeError = String(e?.message || e); return null }
}
export let lastPracticeError = ''

// The text added to a day's homework: "" on days without practice, or if the link couldn't be made (homework still goes).
export async function practiceLine(supabase, siteUrl, t, classId, dayNumber) {
  const cfg = PRACTICE_BY_DAY[dayNumber]
  if (!cfg || !t) return ''
  const link = await makePracticeLink(supabase, siteUrl, t, classId, cfg)
  if (!link) return ''
  const what = cfg.pick ? 'one slide, Slides 1-5, or the full presentation (you pick each time)' : cfg.section === 'slides_1_5' ? 'Slides 1-5' : cfg.section === 'full' ? 'the full presentation' : 'it'
  const runs = cfg.repeat ? `Run it as many times as you want this week` : `One run, good for ${cfg.hours} hours`
  return `\n\nThen practice ${what} OUT LOUD with our AI homeowner, who talks back and gives you feedback. Use a laptop or tablet in Chrome, with headphones, somewhere quiet. ${runs}:\n${link}`
}

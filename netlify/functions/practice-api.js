// Sales Training Customer: save and read practice sessions (trainer-only).
//
// POST { pin, action:'save', session:{ trainee_id, trainee_name, class_id,
//        persona_key, section, started_at, ended_at, transcript, close_silence } }
//        → { ok, id }   and kicks off grading (practice-grade-background)
// POST { pin, action:'get', id }                 → { ok, session }
// POST { pin, action:'list', trainee_id? }       → { ok, sessions }   (newest 60)
//
// Env: SUPABASE_URL, SUPABASE_SECRET_KEY, CRON_SECRET (authorizes the grader call).
import { createClient } from '@supabase/supabase-js'
import { verifyTrainerPin, json } from './_practice-auth.js'
import { liveCost } from './_practice-prices.js'
import { randomBytes } from 'crypto'
import { sendSmsViaGhl } from './_ghl.js'
import { sendEmail } from './_email.js'
import { personaByKey, sectionByKey } from '../../src/lib/salesPractice.js'

const SITE = 'https://trainingmanagementsys.netlify.app'
const INVITE_HOURS = 48

const LIST_COLS = 'id, trainee_id, trainee_name, class_id, trainer_name, persona_key, section, started_at, duration_sec, grade_status, score, cost:report->cost, draft:report->draft'

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { ok: false, error: 'POST only' })
  let body
  try { body = JSON.parse(event.body || '{}') } catch { return json(400, { ok: false, error: 'bad JSON' }) }
  const who = await verifyTrainerPin(body.pin)
  if (!who) return json(401, { ok: false, error: 'Sign in again (PIN not recognized).' })
  const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY)

  if (body.action === 'save') {
    const s = body.session || {}
    const transcript = Array.isArray(s.transcript) ? s.transcript.slice(0, 4000) : []
    const started = s.started_at ? new Date(s.started_at) : new Date()
    const ended = s.ended_at ? new Date(s.ended_at) : new Date()
    const row = {
      trainee_id: s.trainee_id || null,
      trainee_name: String(s.trainee_name || '').slice(0, 120) || null,
      class_id: s.class_id || null,
      trainer_name: who.name || null,
      persona_key: String(s.persona_key || ''),
      section: String(s.section || 'full'),
      started_at: started.toISOString(),
      ended_at: ended.toISOString(),
      duration_sec: Math.max(0, Math.round((ended - started) / 1000)),
      transcript,
      close_silence: s.close_silence || null,
      // Cost rides on the report; the grader keeps it and adds its own share.
      // The FIGS impulse the homeowner was given + the rep's guess ride on the report too.
      report: { ...(s.usage ? { usage: { live: s.usage }, cost: Math.round(liveCost(s.usage) * 10000) / 10000 } : {}), ...(['fear', 'indifference', 'greed', 'urgency'].includes(s.impulse?.actual) ? { impulse: { actual: s.impulse.actual, guess: String(s.impulse.guess || 'unsure').slice(0, 20) } } : {}) },
      grade_status: transcript.some((t) => t.who === 'rep') ? 'pending' : 'failed',
      grade_error: transcript.some((t) => t.who === 'rep') ? null : 'Nothing the rep said was picked up, so there is nothing to grade.',
    }
    const { data, error } = await sb.from('sales_practice_sessions').insert(row).select('id').single()
    if (error) return json(500, { ok: false, error: error.message })
    if (row.grade_status === 'pending') {
      const base = (process.env.URL || 'https://trainingmanagementsys.netlify.app').replace(/\/$/, '')
      // Background function: returns 202 at once and grades for up to 15 min.
      await fetch(`${base}/.netlify/functions/practice-grade-background`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: data.id, secret: process.env.CRON_SECRET }),
      }).catch(() => {})
    }
    return json(200, { ok: true, id: data.id })
  }

  // PRACTICE LINK (Neal, 25 Sep): the trainer sets up a session and texts +
  // emails someone a private link to do it on their own device (the owner, a rep
  // on Zoom). The session row is created now as 'invited'; the link's token lives
  // on report.invite. It works for INVITE_HOURS and until the practice is saved.
  if (body.action === 'invite') {
    const v = body.invite || {}
    // PICK-EACH-TIME link from the trainer page (Neal, 2026-12-03: he wanted to see the pick-your-part page himself and
    // only the Day 3 homework could make one). pick → the rep chooses one slide / control drill / Slides 1-5 / full on
    // every run, as many runs as they want for 7 days (same as the Day 3 homework link).
    const pick = !!v.pick
    if (pick) v.section = 'full'
    const sec = sectionByKey(v.section)
    if (!v.section || (!sec.range && v.section !== 'survey')) return json(400, { ok: false, error: 'Pick what they are practicing.' })
    let name = String(v.name || '').trim(), phone = String(v.phone || '').trim(), email = String(v.email || '').trim()
    if (v.trainee_id) {
      const { data: t } = await sb.from('trainees').select('first_name, last_name, phone, email, company_email').eq('id', v.trainee_id).maybeSingle()
      if (t) {
        name = name || `${t.first_name} ${t.last_name}`.trim()
        phone = phone || t.phone || ''
        email = email || t.company_email || t.email || ''
      }
    }
    if (!name) return json(400, { ok: false, error: 'Who is it for? Enter their name.' })
    if (!phone && !email) return json(400, { ok: false, error: 'Enter a cell number or an email to send the link to.' })
    const token = randomBytes(18).toString('base64url')
    const hours = pick ? 7 * 24 : INVITE_HOURS
    const expires = new Date(Date.now() + hours * 3600 * 1000).toISOString()
    const { data: row, error } = await sb.from('sales_practice_sessions').insert({
      trainee_id: v.trainee_id || null, trainee_name: name, class_id: v.class_id || null,
      trainer_name: who.name || null, persona_key: String(v.persona_key || ''), section: v.section,
      grade_status: 'invited', transcript: [],
      report: { invite: { token, expires_at: expires, phone: phone || null, email: email || null, sent_by: who.name || null, ...(pick ? { pick: true, repeat: true } : {}), ...(['fear','indifference','greed','urgency'].includes(v.impulse) ? { impulse: v.impulse } : {}) } },
    }).select('id').single()
    if (error) return json(500, { ok: false, error: error.message })
    const link = `${SITE}/practice/${token}`
    const first = name.split(/\s+/)[0]
    const persona = personaByKey(v.persona_key)
    const what = pick ? 'one slide, the control drill, Slides 1-5 or the full presentation (you pick each time)' : sec.label.toLowerCase()
    const good = pick ? 'practice as many times as you want for 7 days' : 'good for 48 hours'
    const sms = `${first}, ${who.name || 'your trainer'} set you up a sales practice: present ${what} to an AI homeowner (${persona.tagline.toLowerCase()}). Use a laptop or tablet in Chrome, ideally with headphones. Your link (${good}): ${link}`
    const html = `${first},\n\n${who.name || 'Your trainer'} set you up a sales practice with Sales Training Customer.\n\nYou'll present ${pick ? what : sec.label} out loud to an AI homeowner (${persona.name}, ${persona.tagline.toLowerCase()}), who talks back. When you finish you get feedback on how it went.\n\nUse a laptop or tablet in Chrome, ideally with headphones, somewhere quiet. Your private link (${good}):\n\n${link}\n\nU.S. Shingle & Metal`
    const [smsR, emailR] = await Promise.all([
      phone ? sendSmsViaGhl(phone, sms, { firstName: first, lastName: name.split(/\s+/).slice(1).join(' ') || 'Practice' }) : Promise.resolve({ ok: false, error: 'no phone' }),
      email ? sendEmail(email, 'Your sales practice link — U.S. Shingle & Metal', html) : Promise.resolve({ ok: false, error: 'no email' }),
    ])
    return json(200, { ok: true, id: row.id, link, sms: !!smsR?.ok, email: !!emailR?.ok, sms_error: smsR?.ok ? undefined : smsR?.error, email_error: emailR?.ok ? undefined : emailR?.error })
  }

  if (body.action === 'regrade') {
    if (!body.id) return json(400, { ok: false, error: 'id required' })
    await sb.from('sales_practice_sessions').update({ grade_status: 'pending', grade_error: null }).eq('id', body.id)
    const base = (process.env.URL || 'https://trainingmanagementsys.netlify.app').replace(/\/$/, '')
    await fetch(`${base}/.netlify/functions/practice-grade-background`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: body.id, secret: process.env.CRON_SECRET }),
    }).catch(() => {})
    return json(200, { ok: true })
  }

  // GRADE AN UNFINISHED RUN (Neal, 2026-11-16): a practice link run that was never ended with
  // "End & grade" (tab closed, phone locked, connection lost) is kept as a draft. The trainer
  // decides to grade what was said; the link then counts as used.
  if (body.action === 'grade_draft') {
    const { data: row } = await sb.from('sales_practice_sessions').select('id, grade_status, transcript, report').eq('id', body.id).maybeSingle()
    if (!row) return json(404, { ok: false, error: 'Not found' })
    if (row.grade_status !== 'invited' || !row.report?.draft) return json(400, { ok: false, error: 'There is no unfinished run to grade.' })
    if (!(row.transcript || []).some((t) => t.who === 'rep')) return json(400, { ok: false, error: 'Nothing the rep said was picked up.' })
    const { draft, ...rest } = row.report
    const report = { ...rest, unfinished: { ...draft, graded_by: who.name || null, graded_at: new Date().toISOString() }, invite: { ...(rest.invite || {}), used_at: draft.saved_at } }
    const { error } = await sb.from('sales_practice_sessions').update({ grade_status: 'pending', grade_error: null, report }).eq('id', row.id).eq('grade_status', 'invited')
    if (error) return json(500, { ok: false, error: error.message })
    const base = (process.env.URL || 'https://trainingmanagementsys.netlify.app').replace(/\/$/, '')
    await fetch(`${base}/.netlify/functions/practice-grade-background`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: row.id, secret: process.env.CRON_SECRET }),
    }).catch(() => {})
    return json(200, { ok: true })
  }

  if (body.action === 'get') {
    const { data, error } = await sb.from('sales_practice_sessions').select('*').eq('id', body.id).maybeSingle()
    if (error) return json(500, { ok: false, error: error.message })
    if (!data) return json(404, { ok: false, error: 'Not found' })
    return json(200, { ok: true, session: data })
  }

  // Delete one practice run (Neal, 2026-09-28): the trainer clears try-outs and
  // bad runs from Past practice. Trainer PIN required, like everything here.
  // THE AUDIO REPORT (2026-10-09): signed links to the spoken rep + manager summaries.
  if (body.action === 'audio') {
    const { data } = await sb.from('sales_practice_sessions').select('grade_status, report').eq('id', body.id).maybeSingle()
    const au = data?.report?.audio
    if (!data || data.grade_status !== 'done' || !au) return json(200, { ok: true, status: au?.error ? 'error' : 'making' })
    if (au.error) return json(200, { ok: true, status: 'error', error: au.error })
    const sign = async (p) => (p ? (await sb.storage.from('practice-audio').createSignedUrl(p, 3600)).data?.signedUrl || null : null)
    return json(200, { ok: true, status: 'ready', manager: await sign(au.manager), rep: await sign(au.rep) })
  }

  if (body.action === 'delete') {
    const id = String(body.id || '').trim()
    if (!id) return json(400, { ok: false, error: 'id required' })
    const { error } = await sb.from('sales_practice_sessions').delete().eq('id', id)
    if (error) return json(500, { ok: false, error: error.message })
    return json(200, { ok: true })
  }

  if (body.action === 'list') {
    let q = sb.from('sales_practice_sessions').select(LIST_COLS).order('started_at', { ascending: false }).limit(60)
    if (body.trainee_id) q = q.eq('trainee_id', body.trainee_id)
    const { data, error } = await q
    if (error) return json(500, { ok: false, error: error.message })
    return json(200, { ok: true, sessions: data || [] })
  }

  return json(400, { ok: false, error: 'unknown action' })
}

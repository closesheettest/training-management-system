// Sales Training Customer, PRACTICE LINK side (/practice/<token>). No PIN: the
// link's own token is the permission, and it only opens the ONE session it was
// made for. Valid while the row is still 'invited' and under 48 hours old; once
// the practice is saved it can only show its own report card.
//
// POST { token, action:'load' }   → { ok, name, persona_key, section, status }
// POST { token, action:'live' }   → { ok, token, model }   one-use Gemini token
// POST { token, action:'save', session } → { ok }            then grading starts
// POST { token, action:'get' }    → { ok, session }         their report card
import { createClient } from '@supabase/supabase-js'
import { randomBytes } from 'crypto'
import { json } from './_practice-auth.js'
import { mintToken, liveModel } from './_practice-gemini.js'
import { liveCost } from './_practice-prices.js'

// PICK-YOUR-PART LINK (Neal, 2026-12-02: "do one slide or do slides 1 through 5 or the whole presentation ... as
// many times as you want"). An invite with pick:true lets the rep choose each run; the choice comes with each draft/save
// and becomes that run's section, so the grade covers what they actually practiced.
const pickedSection = (inv, v) => {
  if (!inv.pick) return null
  const k = String(v || '')
  if (k === 'full' || k === 'slides_1_5') return k
  // Control drill on one slide added to the link's choices (Neal, 2026-12-03).
  const m = k.match(/^(slide|control):(\d+)$/)
  return m && +m[2] >= 1 && +m[2] <= 23 ? `${m[1]}:${+m[2]}` : null
}

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { ok: false, error: 'POST only' })
  let body
  try { body = JSON.parse(event.body || '{}') } catch { return json(400, { ok: false, error: 'bad JSON' }) }
  const token = String(body.token || '').trim()
  if (token.length < 20) return json(404, { ok: false, error: 'This practice link is not valid.' })
  const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY)
  const { data: row } = await sb.from('sales_practice_sessions').select('*').filter('report->invite->>token', 'eq', token).maybeSingle()
  if (!row) return json(404, { ok: false, error: 'This practice link is not valid.' })
  const inv = row.report?.invite || {}
  const open = row.grade_status === 'invited' && Date.parse(inv.expires_at) > Date.now()
  const status = row.grade_status === 'invited' ? (open ? 'ready' : 'expired') : 'done'

  if (body.action === 'load') {
    return json(200, { ok: true, name: row.trainee_name, persona_key: row.persona_key, section: row.section, status, sent_by: inv.sent_by || null, impulse: inv.impulse || null, repeat: !!inv.repeat, pick: !!inv.pick, expires_at: inv.expires_at || null })
  }
  if (body.action === 'get') {
    if (status !== 'done') return json(400, { ok: false, error: 'This practice has not been done yet.' })
    // The rep sees NO grade (Neal, 25 Sep): send only the encouraging write-up,
    // never the score or the detailed grading, so it can't be dug out of the page.
    const r = row.report || {}
    return json(200, { ok: true, session: {
      trainee_name: row.trainee_name, persona_key: row.persona_key, section: row.section,
      started_at: row.started_at, duration_sec: row.duration_sec, transcript: row.transcript,
      grade_status: row.grade_status === 'failed' ? 'failed' : row.grade_status,
      grade_error: row.grade_status === 'failed' ? 'Your feedback could not be written this time. Your trainer can see your practice.' : null,
      encouragement: r.encouragement || null,
      impulse: r.impulse || null,
      impulse_read: r.impulse_read ? { clues: r.impulse_read.clues || [], tip: r.impulse_read.tip || '' } : null,
      // Missed points DO go to the rep (Neal: "those are important"), per part,
      // covered and missed, but with no per-part score. Drill: each exchange's
      // verdict and the question to come back with, but no percentage.
      parts: (r.parts || []).map((x) => ({ part: x.part, covered: x.covered || [], missed: x.missed || [], off_script: x.off_script || [] })),
      not_reached: r.not_reached || null,
      drill: !!r.drill,
      pairs: r.drill ? (r.pairs || []).map((x) => ({ homeowner: x.homeowner, rep: x.rep, verdict: x.verdict, better_question: x.better_question })) : undefined,
    } })
  }
  // THE AUDIO REPORT (2026-10-09): the rep's spoken summary only — never the manager's.
  if (body.action === 'audio') {
    const au = row.report?.audio
    if (status !== 'done' || row.grade_status !== 'done') return json(200, { ok: true, status: 'making' })
    if (au?.rep) { const { data } = await sb.storage.from('practice-audio').createSignedUrl(au.rep, 3600); return json(200, { ok: true, status: 'ready', url: data?.signedUrl || null }) }
    return json(200, { ok: true, status: au?.error ? 'error' : 'making' })
  }
  // A practice that STARTED before the link ran out gets 2 hours to finish: its voice
  // reconnects and its save must not be refused because the clock passed expires_at mid-run
  // (Neal, 2026-10-01: Chad's link ran out at 9:22 — a run started at 9:15 would have been
  // thrown away). Opening a NEW practice on an expired link is still refused.
  const graceOpen = row.grade_status === 'invited' && Date.parse(inv.expires_at) + 2 * 3600000 > Date.now() && (body.action === 'save' || body.action === 'draft' || (body.action === 'live' && body.resume === true))
  if (!open && !graceOpen) return json(410, { ok: false, error: status === 'expired' ? 'This practice link has expired. Ask your trainer for a new one.' : 'This practice has already been done.' })

  if (body.action === 'live') {
    if (!process.env.GEMINI_API_KEY) return json(500, { ok: false, error: 'Practice is not set up yet.' })
    try { return json(200, { ok: true, token: await mintToken(process.env.GEMINI_API_KEY), model: liveModel() }) }
    catch (e) { return json(502, { ok: false, error: e.message }) }
  }

  // UNFINISHED-RUN DRAFT (Neal, 2026-11-16: Eli did his practice but the trainer screen still said
  // "waiting", because nothing was kept until End & grade). The page sends what's been said every
  // 30 seconds and when it closes. The row stays 'invited' (the link still works and a proper
  // End & grade replaces it); the trainer sees "started, not finished" and can grade it.
  // A short restart never wipes a longer earlier run: a different run keeps the one with more said.
  if (body.action === 'draft') {
    const s = body.session || {}
    const transcript = Array.isArray(s.transcript) ? s.transcript.slice(0, 4000) : []
    const repLines = transcript.filter((t) => t.who === 'rep').length
    if (!repLines) return json(200, { ok: true, kept: false })
    const runId = String(s.run_id || '').slice(0, 20)
    const prev = row.report?.draft
    if (prev && prev.run_id !== runId && (prev.rep_lines || 0) > repLines) return json(200, { ok: true, kept: false })
    const started = s.started_at ? new Date(s.started_at) : new Date()
    const ended = s.ended_at ? new Date(s.ended_at) : new Date()
    const pickD = pickedSection(inv, body.section)
    const { error } = await sb.from('sales_practice_sessions').update({
      started_at: started.toISOString(), ended_at: ended.toISOString(),
      duration_sec: Math.max(0, Math.round((ended - started) / 1000)),
      transcript, close_silence: s.close_silence || null, ...(pickD ? { section: pickD } : {}),
      report: { ...(row.report || {}), draft: { run_id: runId, saved_at: new Date().toISOString(), lines: transcript.length, rep_lines: repLines },
        ...(s.usage ? { usage: { live: s.usage }, cost: Math.round(liveCost(s.usage) * 10000) / 10000 } : {}),
        ...(['fear', 'indifference', 'greed', 'urgency'].includes(s.impulse?.actual) ? { impulse: { actual: s.impulse.actual, guess: 'unsure' } } : {}) },
    }).eq('id', row.id).eq('grade_status', 'invited')
    if (error) return json(500, { ok: false, error: error.message })
    return json(200, { ok: true, kept: true })
  }

  if (body.action === 'save') {
    const s = body.session || {}
    const transcript = Array.isArray(s.transcript) ? s.transcript.slice(0, 4000) : []
    const started = s.started_at ? new Date(s.started_at) : new Date()
    const ended = s.ended_at ? new Date(s.ended_at) : new Date()
    const spoke = transcript.some((t) => t.who === 'rep')
    // RE-RUNNABLE LINK (Neal, 2026-12-01: Day 3 homework, "rerun the full presentation as many times as they want").
    // A repeat invite's finished run moves to its own token (the page shows its report card with that), and a fresh
    // 'invited' row takes over the link's token, so the same link opens a new practice until it expires.
    const doneToken = inv.repeat ? randomBytes(18).toString('base64url') : null
    const pickS = pickedSection(inv, body.section)
    const { error } = await sb.from('sales_practice_sessions').update({
      started_at: started.toISOString(), ended_at: ended.toISOString(),
      duration_sec: Math.max(0, Math.round((ended - started) / 1000)),
      transcript, close_silence: s.close_silence || null, ...(pickS ? { section: pickS } : {}),
      grade_status: spoke ? 'pending' : 'failed',
      grade_error: spoke ? null : 'Nothing the presenter said was picked up, so there is nothing to grade.',
      // Keep the retraining tags (retrain / day / opened_at) — dropping them hid finished homework from
      // the retraining reports (Neal, 2026-10-06: Cheri, Chris, Rebecca, Robert showed as not done).
      report: { ...(row.report?.retrain ? { retrain: row.report.retrain, day: row.report.day, opened_at: row.report.opened_at || null } : {}), invite: { ...inv, used_at: new Date().toISOString(), ...(inv.repeat ? { token: doneToken, series: inv.token } : {}) }, ...(s.usage ? { usage: { live: s.usage }, cost: Math.round(liveCost(s.usage) * 10000) / 10000 } : {}), ...(['fear', 'indifference', 'greed', 'urgency'].includes(s.impulse?.actual) ? { impulse: { actual: s.impulse.actual, guess: String(s.impulse.guess || 'unsure').slice(0, 20) } } : {}) },
    }).eq('id', row.id)
    if (error) return json(500, { ok: false, error: error.message })
    if (inv.repeat) {
      const { error: nErr } = await sb.from('sales_practice_sessions').insert({
        trainee_id: row.trainee_id || null, trainee_name: row.trainee_name, class_id: row.class_id || null,
        trainer_name: row.trainer_name || null, persona_key: row.persona_key, section: inv.pick ? 'full' : row.section,
        grade_status: 'invited', transcript: [],
        report: { invite: { token: inv.token, expires_at: inv.expires_at, phone: inv.phone || null, email: inv.email || null, sent_by: inv.sent_by || null, repeat: true, ...(inv.pick ? { pick: true } : {}), ...(inv.impulse ? { impulse: inv.impulse } : {}) } },
      })
      if (nErr) console.warn('repeat practice: next run row failed', nErr.message)
    }
    if (spoke) {
      const base = (process.env.URL || 'https://trainingmanagementsys.netlify.app').replace(/\/$/, '')
      await fetch(`${base}/.netlify/functions/practice-grade-background`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: row.id, secret: process.env.CRON_SECRET }),
      }).catch(() => {})
    }
    return json(200, { ok: true, report_token: doneToken || undefined })
  }
  return json(400, { ok: false, error: 'unknown action' })
}

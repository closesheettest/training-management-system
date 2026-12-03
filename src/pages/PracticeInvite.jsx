// /practice/:token — Sales Training Customer from a PRACTICE LINK. A trainer set
// the session up on /sales-practice and texted + emailed this link (the owner, a
// rep on Zoom). No PIN: the token opens this one session only, for 48 hours and
// until it is done; after that it shows the person their own report card.
// Everything else is the trainer page's LiveSession and Report.
import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { LiveSession, ImpulseCard } from './SalesPractice.jsx'
import { personaByKey, sectionByKey } from '../lib/salesPractice.js'
import PracticeAudio from '../components/PracticeAudio.jsx'

const call = (token, payload) => fetch('/.netlify/functions/practice-invite', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ token, ...payload }),
}).then((r) => r.json()).catch(() => ({ ok: false, error: 'Network error. Check the connection and try again.' }))

export default function PracticeInvite() {
  const { token } = useParams()
  const [inv, setInv] = useState(null)
  const [err, setErr] = useState('')
  const [stage, setStage] = useState('intro') // intro | live | report
  // A re-runnable link (Day 3 homework, Neal 2026-12-01): each finished run gets its own token for its report card.
  const [reportToken, setReportToken] = useState(null)
  // Pick-your-part link (Neal, 2026-12-02): one slide, Slides 1-5 or the full presentation, chosen each run.
  // + Control drill on a slide they pick (Neal, 2026-12-03: "make sure that the control drill is an option").
  const [pick, setPick] = useState('full')
  const [pickSlide, setPickSlide] = useState(1)

  useEffect(() => { document.title = 'Sales practice — U.S. Shingle & Metal' }, [])
  useEffect(() => {
    call(token, { action: 'load' }).then((d) => {
      if (!d.ok) { setErr(d.error || 'This practice link is not valid.'); return }
      setInv(d)
      if (d.status === 'done') setStage('report')
    })
  }, [token])

  // A rep's own practice (from their Personal Dashboard) gets a way back there (Neal, 2026-10-09).
  const back = inv?.sent_by === 'Self practice' && stage !== 'live'
    ? <div className="mx-auto mb-3 max-w-lg"><a href="https://free-roof-inspections.netlify.app/?mode=rep" className="text-sm font-bold text-slate-700">← Back to your Personal Dashboard</a></div> : null
  const wrap = (children) => <div className="min-h-screen bg-slate-50 px-4 py-6">{back}{children}</div>
  if (err) return wrap(<div className="mx-auto max-w-lg rounded-xl border border-slate-200 bg-white p-6 text-center text-slate-700">{err}</div>)
  if (!inv) return wrap(<div className="p-6 text-center text-slate-500">Loading…</div>)

  const persona = personaByKey(inv.persona_key)
  const chosen = inv.pick ? (pick === 'slide' || pick === 'control' ? `${pick}:${pickSlide}` : pick) : inv.section
  const section = sectionByKey(chosen)

  if (stage === 'report') {
    return wrap(<>
      <RepReport token={reportToken || token} persona={persona} section={section} name={inv.name} />
      {inv.repeat && (
        <div className="mx-auto mt-4 max-w-2xl">
          <button type="button" onClick={() => { window.__practiceStarted = false; setReportToken(null); setStage('intro') }}
            className="w-full rounded-lg bg-brand-red px-6 py-3 text-lg font-bold text-white shadow hover:bg-brand-red-dark">🔁 Practice it again</button>
        </div>
      )}
    </>)
  }
  if (stage === 'live') {
    return wrap(
      <LiveSession
        persona={persona} section={section} trainee={{ id: null, name: inv.name, class_id: null }} impulseKey={inv.impulse || null}
        fetchToken={async () => {
          // The first token starts the practice; every later one is a reconnect of a practice
          // already under way, which may run past the link's expiry.
          const resume = !!window.__practiceStarted
          window.__practiceStarted = true
          const d = await call(token, { action: 'live', resume })
          if (!d.ok) throw new Error(d.error || 'Could not start the practice.')
          return d
        }}
        saveSession={async (session) => { const d = await call(token, { action: 'save', session, section: chosen }); if (d && d.report_token) setReportToken(d.report_token); return d }}
        // Unfinished-run drafts (Neal, 2026-11-16). When the page is closing, a beacon is the only
        // request the browser still lets through.
        saveDraft={(session, beacon) => {
          const body = JSON.stringify({ token, action: 'draft', session, section: chosen })
          if (beacon && navigator.sendBeacon) { navigator.sendBeacon('/.netlify/functions/practice-invite', new Blob([body], { type: 'application/json' })); return }
          fetch('/.netlify/functions/practice-invite', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {})
        }}
        onDone={(saved) => setStage(saved === null ? 'intro' : 'report')}
      />,
    )
  }
  if (inv.status === 'expired') {
    return wrap(<div className="mx-auto max-w-lg rounded-xl border border-slate-200 bg-white p-6 text-center text-slate-700">This practice link has expired. Ask {inv.sent_by || 'your trainer'} for a new one.</div>)
  }

  const first = String(inv.name || '').split(/\s+/)[0]
  return wrap(
    <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">U.S. Shingle &amp; Metal · Sales practice</div>
      <h1 className="mt-1 text-2xl font-bold text-brand-navy">Hi {first}, you’re up.</h1>
      <p className="mt-3 text-slate-700">
        {inv.sent_by ? `${inv.sent_by} set this up for you. ` : ''}You’ll present <b>{section.label}</b> out loud to an AI homeowner,
        <b> {persona.name}</b> ({persona.tagline.toLowerCase()}). They can hear you and they talk back.
        {section.seconds ? ` It runs for ${Math.round(section.seconds / 60)} minutes, then ends on its own.` : ''} When you’re done you get feedback on how it went.
      </p>
      <p className="mt-2 text-sm text-slate-600">{persona.blurb}</p>
      {inv.pick && (
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div className="text-sm font-bold text-brand-navy">What do you want to practice this time?</div>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[['slide', 'One slide'], ['control', 'Control drill (5 min)'], ['slides_1_5', 'Slides 1–5'], ['full', 'Full presentation']].map(([k, label]) => (
              <button key={k} type="button" onClick={() => setPick(k)}
                className={`rounded-lg border px-3 py-2 text-sm font-bold ${pick === k ? 'border-brand-red bg-brand-red text-white' : 'border-slate-300 bg-white text-slate-700'}`}>{label}</button>
            ))}
          </div>
          {pick === 'control' && <p className="mt-3 text-sm text-slate-600">The homeowner keeps asking questions for 5 minutes. Keep control: if a question isn’t about the slide you’re on, park it. Scored on how often you keep control.</p>}
          {(pick === 'slide' || pick === 'control') && (
            <label className="mt-3 flex items-center gap-2 text-sm text-slate-700">Slide
              <select value={pickSlide} onChange={(e) => setPickSlide(+e.target.value)} className="rounded border border-slate-300 px-2 py-1">
                {Array.from({ length: 23 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-slate-700">
        <li>Use <b>Chrome</b> on a laptop or tablet, somewhere quiet. <b>Headphones</b> work best.</li>
        <li>When Chrome asks to use the <b>microphone</b>, click <b>Allow</b>.</li>
        {section.door
          ? <li>You’re at their <b>front door</b>: {section.iq ? <>they got our Instant Roof Quote flyer and a rough quote by email, but weren’t expecting you. Set an appointment for tomorrow or the next day.</> : <>they got our mailer but weren’t expecting you. Get a yes to the free roof inspection.</>} When you finish, click <b>End &amp; grade</b>.</li>
          : <>
            <li>The slides are on screen: use <b>Next / Back</b> (or the arrow keys) as you present.</li>
            <li>Talk to them like you’re at their kitchen table. When you finish, click <b>End &amp; grade</b>.</li>
          </>}
      </ul>
      <button type="button" onClick={() => setStage('live')} className="mt-6 w-full rounded-lg bg-brand-red px-6 py-3 text-lg font-bold text-white shadow hover:bg-brand-red-dark">
        🏠 Start the practice
      </button>
      <p className="mt-2 text-center text-xs text-slate-400">{inv.repeat
        ? `This link is just for you. Practice as many times as you want${inv.expires_at ? ` until ${new Date(inv.expires_at).toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'numeric', day: 'numeric' })}` : ''}.`
        : 'This link is just for you and works once.'}</p>
    </div>,
  )
}

// What the REP sees after a practice from a link (Neal, 25 Sep): no score, no
// grade, written to build them up. Their missed points ARE shown ("those are
// important"), in red, but with no numbers. The trainer's page has the full
// graded report and a coaching plan.
function RepReport({ token, persona, section, name }) {
  const [s, setS] = useState(null)
  const [showT, setShowT] = useState(false)
  useEffect(() => {
    let stop = false, timer, misses = 0
    const tick = async () => {
      const d = await call(token, { action: 'get' })
      if (stop) return
      if (!d.ok) { if (++misses < 40) timer = setTimeout(tick, 4000); return }
      setS(d.session)
      if (d.session.grade_status === 'pending') timer = setTimeout(tick, 3000)
    }
    tick()
    return () => { stop = true; clearTimeout(timer) }
  }, [token])

  const first = String(name || '').split(/\s+/)[0]
  if (!s || s.grade_status === 'pending') {
    return <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center text-slate-600">📝 Nice work, {first}! Putting your feedback together… (a minute or two)</div>
  }
  if (s.grade_status === 'failed') {
    return <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-6 text-center text-slate-700">{s.grade_error}</div>
  }
  const e = s.encouragement || {}
  const missedAny = (s.parts || []).some((p) => p.missed.length)
  const box = 'mt-4 rounded-2xl border bg-white p-5'
  return (
    <div className="mx-auto max-w-2xl">
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">U.S. Shingle &amp; Metal · Your practice: {section.label} with {persona.tagline.toLowerCase()}</div>
      <h1 className="mt-1 text-2xl font-bold text-brand-navy">Great work, {first}! 🎉</h1>
      {e.opening && <p className="mt-2 text-lg text-slate-800">{e.opening}</p>}
      <PracticeAudio fileName={`${String(name || 'My').replace(/[^A-Za-z0-9]+/g, '-')}-practice-feedback`} title="Listen to your feedback" sub="About a minute — what went well and what to try next." fetchAudio={() => call(token, { action: 'audio' })} />

      {(e.wins || []).length > 0 && (
        <section className={`${box} border-emerald-200`}>
          <h2 className="font-bold text-emerald-700">💪 What you did well</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-800">{e.wins.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </section>
      )}

      {(e.level_up || []).length > 0 && (
        <section className={`${box} border-sky-200`}>
          <h2 className="font-bold text-sky-700">🚀 To make it even better</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-800">{e.level_up.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </section>
      )}

      {s.impulse && <ImpulseCard imp={s.impulse} read={s.impulse_read} forRep />}

      {missedAny && (
        <section className={`${box} border-slate-200`}>
          <h2 className="font-bold text-brand-navy">📋 Points to bring out next time</h2>
          <p className="text-sm text-slate-500">What landed ✓, and what to add next time (in red).</p>
          <div className="mt-2 space-y-3">
            {s.parts.map((p, i) => (
              <div key={i}>
                <div className="font-semibold text-slate-800">{p.part}</div>
                {p.covered.map((c, j) => <div key={'c' + j} className="text-sm text-emerald-700">✓ {c}</div>)}
                {p.missed.map((m, j) => <div key={'m' + j} className="text-sm font-semibold text-red-600">✗ {m}</div>)}
                {(p.off_script || []).map((m, j) => <div key={'o' + j} className="text-sm text-amber-700">📜 Bring it back to the script’s angle: {m}</div>)}
              </div>
            ))}
          </div>
          {s.not_reached && <p className="mt-2 text-xs text-slate-500">Not reached this time: {s.not_reached}.</p>}
        </section>
      )}

      {s.drill && (s.pairs || []).some((x) => x.verdict !== 'kept') && (
        <section className={`${box} border-slate-200`}>
          <h2 className="font-bold text-brand-navy">🎯 Taking control back</h2>
          <p className="text-sm text-slate-500">A straight answer is fine; these are the moments to lead back with a question soon after.</p>
          <div className="mt-2 space-y-3">
            {s.pairs.filter((x) => x.verdict !== 'kept').map((x, i) => (
              <div key={i} className="text-sm">
                <div className="text-slate-600"><b>{persona.speaker}:</b> “{x.homeowner}”</div>
                <div className="font-semibold text-red-600">✗ Control drifted to the homeowner here</div>
                {x.better_question && <div className="text-slate-900"><b>Try:</b> {x.better_question}</div>}
              </div>
            ))}
          </div>
        </section>
      )}

      {e.closing && <p className="mt-5 text-lg font-semibold text-brand-navy">{e.closing}</p>}

      <div className="mt-4">
        <button type="button" onClick={() => setShowT((v) => !v)} className="text-sm font-semibold text-brand-navy">{showT ? 'Hide' : 'Show'} the conversation</button>
        {showT && (
          <div className="mt-2 space-y-1 rounded-xl border border-slate-200 bg-white p-4 text-sm">
            {(s.transcript || []).filter((t) => t.who !== 'slide').map((t, i) => <div key={i}><b>{t.who === 'rep' ? 'You' : persona.speaker}:</b> {t.text}</div>)}
          </div>
        )}
      </div>
    </div>
  )
}

// Harvester's Pay: the Harvester Comp Plan (Neal, 2026-11-04). $100 per harvested sit (an appointment the harvester
// booked that sat), plus $500 at each of 10, 15, 20 and 25 sits in a Monday–Sunday week, paid the Friday after.
// NEW PLAN from the Fri 11/27 payday (Neal, 2026-11-23): $150 a sit; bonus at 10, 15, 20 and every 5 after, $500 each
// when the week's sit rate is over 50%, $200 each at 50% or under. Each week's numbers come from CCG with its own plan.
// Was "William IQ Pay"; renamed and listed by rep (Neal, 2026-11-05: "It's going to be harvesting pay... listed by rep.
// Right now, William is the only harvester."). Numbers come from CCG harvester-pay.
// Knock priority: IQ, No Sit Need to Reschedule, BTR Go Backs, IQ Not Interested.
import { Fragment, useState } from 'react'

const CCG = 'https://free-roof-inspections.netlify.app/.netlify/functions/harvester-pay'
// 🚫 Rep no-show override (Neal, 2026-11-12: Rob Sexton never went to two of Mark's appointments. "the harvester needs to
// get paid on those, and we're going to charge that appointment to the sales rep"). A manager marks it here: the
// harvester gets it as a sit, the rep is charged $500, and the charge comes off by itself once that job is sold.
export const OVR = 'https://free-roof-inspections.netlify.app/.netlify/functions/rep-noshow-override'
function adminPin() {
  let pin = ''
  try { pin = sessionStorage.getItem('rm_admin_ok_pin') || '' } catch { /* */ }
  if (!pin) { pin = window.prompt('Admin PIN:') || ''; if (pin) { try { sessionStorage.setItem('rm_admin_ok_pin', pin) } catch { /* */ } } }
  return pin
}
export async function ovrPost(body) {
  const pin = adminPin(); if (!pin) return { ok: false, error: 'PIN needed' }
  const d = await fetch(OVR, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, pin }) }).then((x) => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
  if (d && /PIN/i.test(d.error || '')) { try { sessionStorage.removeItem('rm_admin_ok_pin') } catch { /* */ } }
  return d
}
// 📝 Tap an appointment to read its JobNimbus notes (Neal, 2026-11-12: "click on each appointment, and then it would show
// the notes that were put in the system, if any, about the appointment"). CCG deal-notes = typed notes + status changes.
const NOTES = 'https://free-roof-inspections.netlify.app/.netlify/functions/deal-notes'
const fmtAt = (iso) => iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''
const fmtDay = (ymd) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const payday = (ymd) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 11); return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) }
const money = (n) => `$${Number(n || 0).toLocaleString()}`

// 📋 HARVESTER'S REPORT CARD (Neal, 2026-12-07): everything the pay card used to show (booked, sits, no sits, sit %, every
// appointment, the status / no-show / pay-harvester / reversal tools) moved here, into its own section BELOW Pay reports.
// The 🌾 Harvester's Pay card (default export, further down) now shows only the pay day and the appointments being paid.
export function HarvesterReportCard() {
  const [data, setData] = useState(null)
  const [who, setWho] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [wk, setWk] = useState('')
  const [shown, setShown] = useState(true)
  const [ovBusy, setOvBusy] = useState('')
  const [openRow, setOpenRow] = useState('')
  const [notes, setNotes] = useState({})   // jn_job_id → { busy, list, err }
  // ✏️ Change the JobNimbus status right here (Neal, 2026-11-18: "I want to have the ability to change the status from
  // here"). Tap the status → the job's own statuses load from JobNimbus → pick one → saved to JobNimbus with a note.
  const [stEdit, setStEdit] = useState(null)   // { key, jnid, busy, list, err }
  async function openStatus(key, jnid) {
    if (stEdit?.key === key) { setStEdit(null); return }
    setStEdit({ key, jnid, busy: true })
    const d = await ovrPost({ action: 'statuses', jn_job_id: jnid })
    setStEdit(d.ok ? { key, jnid, list: d.statuses, current: d.current } : { key, jnid, err: d.error || 'Could not load the statuses' })
  }
  async function saveStatus(a, status) {
    if (!status || status === stEdit?.current) { setStEdit(null); return }
    if (!window.confirm(`Change ${a.customer || 'this job'} to "${status}" in JobNimbus?`)) return
    setStEdit((v) => ({ ...v, busy: true }))
    const d = await ovrPost({ action: 'set_status', jn_job_id: a.jn_job_id, status })
    if (!d.ok) { setStEdit((v) => ({ ...v, busy: false, err: d.error || 'Could not save' })); return }
    setStEdit(null)
    load()
  }
  async function openNotes(key, jnid) {
    if (openRow === key) { setOpenRow(''); return }
    setOpenRow(key)
    if (!jnid || (notes[jnid] && !notes[jnid].err)) return
    setNotes((m) => ({ ...m, [jnid]: { busy: true } }))
    const d = await fetch(`${NOTES}?jnid=${encodeURIComponent(jnid)}`).then((x) => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
    setNotes((m) => ({ ...m, [jnid]: d.ok ? { list: d.notes || [] } : { err: d.error || 'Could not load notes' } }))
  }
  const toggle = () => { if (!data) { setShown(true); if (!busy) load() } else setShown((v) => !v) }

  async function load() {
    setBusy(true); setErr('')
    try {
      const d = await fetch(`${CCG}?weeks_back=12`).then((x) => x.json())
      if (!d.ok) throw new Error(d.error || 'Could not load')
      setData(d)
    } catch (x) { setErr(x.message || 'Could not load') }
    setBusy(false)
  }
  async function markNoShow(a) {
    if (!window.confirm(`${a.rep} didn't go to ${a.customer} (${a.when})?\n\n${rep?.display || rep?.name || 'The harvester'} gets paid it as a sit, and ${a.rep} is charged $500. The charge comes off if the job is sold.`)) return
    setOvBusy(a.jn_job_id)
    const d = await ovrPost({ action: 'add', jn_job_id: a.jn_job_id, appt_iso: a.appt_iso, harvester: rep?.name, customer: a.customer, address: a.address, rep: a.rep, rep_jn: a.rep_jn })
    setOvBusy('')
    if (!d.ok) { window.alert(d.error || 'Could not save'); return }
    load()
  }
  // ✏️ EDIT THE NOTE on a credit (Neal, 2026-11-19: "I want to be able to go in here and edit the note").
  async function editReason(o) {
    const why = window.prompt('Why is the harvester paid on this one?', o.reason || '')
    if (why === null || why.trim() === (o.reason || '')) return
    if (!why.trim()) { window.alert('The note can\'t be blank.'); return }
    setOvBusy(o.id)
    const d = await ovrPost({ action: 'edit_reason', id: o.id, reason: why.trim() })
    setOvBusy('')
    if (!d.ok) { window.alert(d.error || 'Could not save'); return }
    load()
  }
  // ✅ PAY HARVESTER, NO CHARGE (Neal, 2026-11-17: Bob Watson, the homeowner was home but the rep chose not to present.
  // "That should not count against the harvester, but the rep shouldn't be charged for it either.")
  async function markHarvesterPay(a) {
    // WHY (Neal, 2026-11-19: "let's have a note there to say why we put it as the harvester should be paid"). Required;
    // saved as the override's reason and shown under "Credited as sat".
    const why = window.prompt(`Pay ${rep?.display || rep?.name || 'the harvester'} for ${a.customer} (${a.when}) as a sit. ${a.rep || 'The rep'} is NOT charged.\n\nWhy is the harvester being paid on this one?`, '')
    if (why === null) return
    if (!why.trim()) { window.alert('Please say why, so everyone can see the reason later.'); return }
    setOvBusy(a.jn_job_id)
    const d = await ovrPost({ action: 'add', kind: 'harvester_pay', jn_job_id: a.jn_job_id, appt_iso: a.appt_iso, harvester: rep?.name, customer: a.customer, address: a.address, rep: a.rep, rep_jn: a.rep_jn, reason: why.trim() })
    setOvBusy('')
    if (!d.ok) { window.alert(d.error || 'Could not save'); return }
    load()
  }
  // ↩ REVERSAL (Neal, 2026-11-17: "just in case the office says, no, they shouldn't be paid on this one"). On a sit, or on
  // one paid by "Rep didn't go" / "Pay harvester" (that mark is replaced). Undo puts it back.
  async function reverse(a) {
    if (!window.confirm(`Reverse ${a.customer} (${a.when})?\n\n${rep?.display || rep?.name || 'The harvester'} is NOT paid for this one. No charge to the rep.`)) return
    setOvBusy(a.jn_job_id)
    if (a.override?.id) { const u = await ovrPost({ action: 'remove', id: a.override.id }); if (!u.ok) { setOvBusy(''); window.alert(u.error || 'Could not save'); return } }
    const d = await ovrPost({ action: 'add', kind: 'reverse', jn_job_id: a.jn_job_id, appt_iso: a.appt_iso, harvester: rep?.name, customer: a.customer, address: a.address, rep: a.rep, rep_jn: a.rep_jn })
    setOvBusy('')
    if (!d.ok) { window.alert(d.error || 'Could not save'); return }
    load()
  }
  // ↩ REVERSAL only where WE paid it (Neal, 2026-11-19: on real Sit - Pending / Sit - No Sale rows it "makes it look like
  // we manipulated all of them"). Shown on a manual Pay harvester / Rep didn't go credit only, never on a real sit.
  const revBtn = (a) => a.jn_job_id ? <div><button type="button" disabled={!!ovBusy} onClick={() => reverse(a)} title="The office says the harvester isn't paid on this one" className="mt-0.5 whitespace-nowrap rounded border border-slate-300 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">↩ Reversal</button></div> : null
  async function undoNoShow(id) {
    if (!window.confirm('Undo this? The harvester loses the sit (and any $500 charge to the rep is removed).')) return
    setOvBusy(id)
    const d = await ovrPost({ action: 'remove', id })
    setOvBusy('')
    if (!d.ok) { window.alert(d.error || 'Could not undo'); return }
    load()
  }
  // Harvesters listed by name like the leaderboard; tap a name to open their pay below it (Neal, 2026-11-12: "instead of
  // having the drop-down where you pick the harvester, just have the harvester's name in the report... when you click on
  // the harvester's name, then the details drop down below it").
  function openRep(r) {
    if (who === r.name) { setWho(''); return }
    setWho(r.name); setOpenRow('')
    const done = (r.weeks || []).find((x) => !x.in_progress && !x.upcoming) || r.weeks?.[0]
    setWk(done?.week_start || '')
  }
  const rep = data?.reps?.find((r) => r.name === who) || null
  const weeks = rep?.weeks || []
  const w = weeks.find((x) => x.week_start === wk) || weeks.find((x) => !x.in_progress) || weeks[0]
  const repFirst = (rep?.name || '').split(' ')[0]

  return (
    <div className="rounded-lg border border-slate-200">
      <button type="button" onClick={toggle} className="flex w-full items-center justify-between gap-2 rounded-t-lg bg-slate-50 px-3 py-2 text-left">
        <span className="font-bold text-slate-800">📋 Harvester's Report Card <span className="text-xs font-normal text-slate-500">(every appointment, sits, sit %)</span></span>
        {/* "Load report" on the right, like the other pay reports (Neal, 2026-11-07). */}
        {data && !busy
          ? <span className="text-xs text-slate-500">{shown ? '▾' : '▸'}</span>
          : <span className="rounded-md bg-brand-navy px-3 py-1.5 text-sm font-bold text-white">{busy ? 'Loading…' : 'Load report'}</span>}
      </button>
      {err && <div className="px-3 py-2 text-sm text-red-700">{err}</div>}
      {data && shown && (
        <div className="space-y-3 p-3 text-sm">
          <div className="rounded bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            {money(data.plan.per_sit)} per harvested sit, plus a bonus at each of 10, 15, 20 and every 5 sits after in a week: {money(data.plan.bonus)} each when the week's sit rate is over 50%, {money(data.plan.bonus_low)} each at 50% or under. Weeks run Monday–Sunday and are paid the Friday after. (Paydays before Fri, Nov 27: $100 a sit + $500 at 10, 15, 20, 25.)
            <div className="mt-1 text-emerald-800">Knock priority: IQ → No Sit Need to Reschedule → BTR Go Backs → IQ Not Interested.</div>
          </div>
          {(data.reps || []).length === 0 && <div className="text-slate-500">No harvesters yet.</div>}
          {(data.reps || []).map((r) => { const open = who === r.name
            const cur = (r.weeks || []).find((x) => x.in_progress), last = (r.weeks || []).find((x) => !x.in_progress && !x.upcoming)
            return (
            <div key={r.name} className={`rounded-lg border ${open ? 'border-brand-navy' : 'border-slate-200'}`}>
              <button type="button" onClick={() => openRep(r)} className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-50">
                <span className="font-bold text-slate-800">{open ? '▾' : '▸'} {r.display || r.name}</span>
                <span className="flex flex-wrap gap-3 text-xs text-slate-600">
                  {/* Named by PAY DAY, not by the week the sits happened (Neal 2026-11-20: DeWayne was confused by "Nov 9 – Nov 15"). */}
                  {last && <span>Paid {payday(last.week_start)}: <b>{last.sits}</b> sit{last.sits === 1 ? '' : 's'} · <b>{money(last.total)}</b></span>}
                  {cur && <span>Paid {payday(cur.week_start)} (so far): <b>{cur.sits}</b> sit{cur.sits === 1 ? '' : 's'} · <b>{money(cur.total)}</b></span>}
                </span>
              </button>
              {open && rep && (
              <div className="space-y-3 border-t border-slate-200 p-3">
          {rep.starts && <div className="text-xs text-slate-500">{repFirst}: counts bookings made from {fmtDay(rep.starts)}, {rep.starts.slice(0, 4)} on. Earlier bookings are on the regular commission report.</div>}
          {/* 📅 EVERY WEEK AT ONCE (Neal, 2026-12-07: "I still want it to show each week so I can see"). One row per pay
              week: booked, sat, sit %, then the confirmed / not-confirmed split. Tap a row to open that week's details below. */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500">
                  <th className="py-1 pr-2">Date paid</th><th className="pr-2">Booked</th><th className="pr-2">Sat</th><th className="pr-2">Sit %</th>
                  <th className="pr-2 text-emerald-700">✅ Confirmed</th><th className="pr-2">Not confirmed</th><th className="text-right">Pay</th>
                </tr>
              </thead>
              <tbody>
                {weeks.map((x) => { const pc = (c) => (c && c.sit_rate != null ? `${Math.round(100 * c.sit_rate)}%` : '—'); const bc = x.by_confirm || {}; return (
                  <tr key={x.week_start} onClick={() => setWk(x.week_start)} className={`cursor-pointer border-t border-slate-100 hover:bg-slate-50 ${w?.week_start === x.week_start ? 'bg-blue-50 font-semibold' : ''}`}>
                    <td className="py-1 pr-2 whitespace-nowrap">{payday(x.week_start)}{x.upcoming ? ' (sits next week)' : x.in_progress ? ' (so far)' : ''}</td>
                    <td className="pr-2">{x.booked}</td>
                    <td className="pr-2">{x.sits} of {x.ran}</td>
                    <td className="pr-2">{pc(x)}</td>
                    <td className="pr-2 whitespace-nowrap text-emerald-800">{bc.confirmed ? `${bc.confirmed.booked} booked · ${bc.confirmed.sits} of ${bc.confirmed.ran} sat · ${pc(bc.confirmed)}` : '—'}</td>
                    <td className="pr-2 whitespace-nowrap">{bc.not_confirmed ? `${bc.not_confirmed.booked} booked · ${bc.not_confirmed.sits} of ${bc.not_confirmed.ran} sat · ${pc(bc.not_confirmed)}` : '—'}</td>
                    <td className="text-right whitespace-nowrap">{money(x.total)}</td>
                  </tr>) })}
              </tbody>
            </table>
            <div className="mt-1 text-[11px] text-slate-500">Tap a week to see its appointments below. Door confirm started 11/24, so earlier weeks show no confirmed appointments.</div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">Pay day
            <select value={w?.week_start || ''} onChange={(e) => setWk(e.target.value)} className="rounded border border-slate-300 px-2 py-1 text-sm">
              {weeks.map((x) => <option key={x.week_start} value={x.week_start}>Paid {payday(x.week_start)}{x.upcoming ? ' (sits next week)' : x.in_progress ? ' (so far)' : ''} · {x.sits} sit{x.sits === 1 ? '' : 's'} · {money(x.total)} · sits {fmtDay(x.week_start)}–{fmtDay(x.week_end)}</option>)}
            </select>
          </label>
          </div>
          {w && (
            <Fragment>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                <Stat label="Booked" v={w.booked} />
                <Stat label="Sits" v={w.sits} />
                {/* NO SITS + STILL TO COME (Neal, 2026-11-19: "put a no sit number in there too, because then it will give us an
                    indication of how many are left for the week"). No sits = appointments already run that didn't sit;
                    still to come = upcoming ones this week. Booked = sits + no sits + still to come + moved to another week. */}
                {(() => { const ran = (w.appts || []).filter((a) => !a.upcoming && !a.rescheduled_to).length
                  const left = (w.appts || []).filter((a) => a.upcoming && !a.rescheduled_to).length
                  return <Stat label={`No sits · ${left} still to come`} v={Math.max(0, ran - w.sits)} /> })()}
                {/* SIT % (Neal, 2026-11-12): sits ÷ appointments that have already happened this week. Upcoming ones and
                    ones moved to another week don't count against it. */}
                {/* Sit % now comes from CCG (Neal 11/23: it sets the bonus size, $500 over 50%, $200 at 50% or under). */}
                {(() => { const ran = w.ran ?? (w.appts || []).filter((a) => !a.upcoming && !a.rescheduled_to).length
                  const pct = w.sit_rate !== undefined ? (w.sit_rate == null ? null : Math.round(100 * w.sit_rate)) : (ran ? Math.round((100 * w.sits) / ran) : null)
                  return <Stat label={`Sit % (${w.sits} of ${ran} so far)`} v={pct == null ? '—' : `${pct}%`} /> })()}
                <Stat label={`Sits × ${money(w.plan?.per_sit ?? data.plan.per_sit)}`} v={money(w.per_sit_pay)} />
                <Stat label={w.bonuses ? `Bonuses (${w.bonuses} × ${money(w.plan?.bonus_each ?? data.plan.bonus)})` : `Bonuses (0)${w.plan?.next_bonus_at ? ` · next at ${w.plan.next_bonus_at}` : ''}`} v={money(w.bonus_pay)} />
              </div>
              {/* ✅ CONFIRMED vs NOT CONFIRMED (Neal, 2026-12-07): booked, sat and sit % for appointments the homeowner confirmed
                  at the door (tapped the door-confirm text), and the same for the rest. From CCG harvester-pay by_confirm.
                  The door-confirm step started 11/24; earlier bookings are all "not confirmed". */}
              {w.by_confirm && (
                <div className="grid gap-2 sm:grid-cols-2">
                  {[['✅ Confirmed at the door', w.by_confirm.confirmed, 'border-emerald-300 bg-emerald-50'], ['Not confirmed', w.by_confirm.not_confirmed, 'border-slate-200 bg-slate-50']].map(([label, c, cls]) => (
                    <div key={label} className={`rounded border px-3 py-2 ${cls}`}>
                      <div className="text-xs font-semibold text-slate-700">{label}</div>
                      <div className="text-sm text-slate-800">Booked <b>{c.booked}</b> · Sat <b>{c.sits}</b> · Sit % <b>{c.sit_rate == null ? '—' : `${Math.round(100 * c.sit_rate)}%`}</b> <span className="text-xs text-slate-500">({c.sits} of {c.ran} run)</span></div>
                    </div>
                  ))}
                </div>
              )}
              {/* ⏱ HOW FAR AHEAD IT WAS BOOKED (Neal, 2026-12-07: "out of the 16, how many were booked the next day? And then
                  what was the sit percentage? ... the day after and what percentage, so on"). This week, plus every week shown
                  added together so the pattern is easier to trust. From CCG harvester-pay by_lead. */}
              {w.by_lead && (() => {
                const all = {}
                for (const x of weeks) for (const b of (x.by_lead || [])) { const t = all[b.days] || (all[b.days] = { label: b.label, booked: 0, sits: 0, ran: 0 }); t.booked += b.booked; t.sits += b.sits; t.ran += b.ran }
                const days = [...new Set([...w.by_lead.map((b) => b.days), ...Object.keys(all).map(Number)])].sort((a, b) => a - b)
                const pct = (s, r) => (r ? `${Math.round((100 * s) / r)}%` : '—')
                return (
                  <div className="overflow-x-auto rounded border border-slate-200 px-3 py-2">
                    <div className="mb-1 text-xs font-semibold text-slate-700">⏱ How far ahead it was booked</div>
                    <table className="w-full text-xs">
                      <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2">Appointment was</th><th className="pr-2">This week</th><th>All weeks shown</th></tr></thead>
                      <tbody>{days.map((d) => { const b = w.by_lead.find((x) => x.days === d), t = all[d]; return (
                        <tr key={d} className="border-t border-slate-100">
                          <td className="py-1 pr-2 whitespace-nowrap font-semibold">{(b || t).label}{d === 0 ? '' : ' later'}</td>
                          <td className="pr-2 whitespace-nowrap">{b ? <>{b.booked} booked · {b.sits} of {b.ran} sat · <b>{pct(b.sits, b.ran)}</b>{b.booked > b.ran ? <span className="text-slate-400"> ({b.booked - b.ran} not run yet)</span> : null}</> : '—'}</td>
                          <td className="whitespace-nowrap">{t ? <>{t.booked} booked · {t.sits} of {t.ran} sat · <b>{pct(t.sits, t.ran)}</b>{t.booked > t.ran ? <span className="text-slate-400"> ({t.booked - t.ran} not run yet)</span> : null}</> : '—'}</td>
                        </tr>) })}</tbody>
                    </table>
                    <div className="mt-1 text-[11px] text-slate-500">Days from when the harvester booked it to the appointment date. Sit % = sat ÷ appointments that have already happened (ones still to come or moved to another day don't count yet). (Neal, 12/7)</div>
                  </div>
                )
              })()}
              <div className="flex items-center justify-between rounded bg-slate-800 px-3 py-2 text-white">
                <span className="font-semibold">Total{w.in_progress ? ' so far' : ''} · paid {payday(w.week_start)}</span>
                <span className="text-lg font-bold">{money(w.total)}</span>
              </div>
              {w.appts.length === 0 ? <div className="text-slate-500">No appointments booked by {repFirst || 'them'} this week.</div> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2">Booked</th><th className="pr-2">Appointment</th><th className="pr-2">Homeowner</th><th className="pr-2">Assigned to</th><th className="pr-2">Type</th><th className="pr-2">JobNimbus status</th><th>Sit?</th></tr></thead>
                    <tbody>
                      {w.appts.map((a, i) => { const key = `${w.week_start}_${i}`, nn = notes[a.jn_job_id]; return (
                        <Fragment key={i}>
                        <tr onClick={(e) => { if (!e.target.closest('button, select')) openNotes(key, a.jn_job_id) }} title="Tap to see the JobNimbus notes" className={`cursor-pointer border-t border-slate-100 hover:bg-slate-50 ${openRow === key ? 'bg-slate-50' : ''}`}>
                          {/* Booked + Assigned to (Neal, 2026-11-07): when William made it, and which rep runs it. */}
                          <td className="py-1 pr-2 whitespace-nowrap">{a.booked_when || '—'}</td>
                          <td className="pr-2 whitespace-nowrap">{a.when}{a.rescheduled_to && <div className="text-amber-700">rescheduled → {a.rescheduled_to}</div>}{a.rescheduled_from && <div className="text-slate-400">rescheduled from {a.rescheduled_from}</div>}</td>
                          <td className="pr-2">{a.customer}{a.door_confirm === 'confirmed' && <span className="ml-1 text-[11px] font-semibold text-emerald-700">✅ confirmed</span>}<div className="text-slate-400">{a.address}</div></td>
                          <td className="pr-2 whitespace-nowrap">{a.rep || <span className="font-semibold text-amber-700">Not assigned</span>}</td>
                          <td className="pr-2">{a.source}</td>
                          <td className="pr-2">
                            {stEdit?.key === key ? (
                              stEdit.busy ? <span className="text-slate-400">…</span>
                              : stEdit.err ? <div><span className="text-red-600">{stEdit.err}</span> <button type="button" onClick={() => setStEdit(null)} className="text-[11px] underline">close</button></div>
                              : <div className="flex items-center gap-1">
                                  <select autoFocus defaultValue={stEdit.current} onChange={(e) => saveStatus(a, e.target.value)} className="max-w-[11rem] rounded border border-slate-300 px-1 py-0.5 text-xs">
                                    {stEdit.list.map((x) => <option key={x} value={x}>{x}</option>)}
                                  </select>
                                  <button type="button" onClick={() => setStEdit(null)} className="text-[11px] text-slate-500 underline">cancel</button>
                                </div>
                            ) : (
                              <div>{a.status}{a.jn_job_id && <div><button type="button" onClick={() => openStatus(key, a.jn_job_id)} title="Change this job's status in JobNimbus" className="mt-0.5 text-[11px] text-blue-700 underline">✏️ change</button></div>}</div>
                            )}
                          </td>
                          <td>{a.reversed ? <div><span className="font-bold text-slate-500">Reversed</span><div className="text-[11px] text-slate-500">not paid{a.override?.by ? ` · by ${a.override.by}` : ''}</div>{a.override?.id && <button type="button" disabled={!!ovBusy} onClick={() => undoNoShow(a.override.id)} className="text-[11px] text-slate-500 underline">undo</button>}</div>
                            : a.sat_earlier ? <span className="text-slate-400">{a.upcoming ? 'go-back · ' : ''}sat earlier, paid then</span>
                            : a.rescheduled_to && !a.sat && !a.override ? <span className="text-slate-400">moved to {a.rescheduled_to}, see that row</span>
                            : a.paid_on_override ? <span className="text-slate-400">already paid as a sit earlier{a.rescheduled_from ? ` (${a.rescheduled_from})` : ''}, not paid again</span>
                            : a.upcoming ? <span className="text-slate-400">upcoming</span>
                            : a.override ? <div><span className="font-bold text-emerald-700">✓ Credited as sat</span>{a.override.kind === 'harvester_pay' ? <div className="text-[11px] text-slate-600">harvester paid · no charge to the rep</div> : <div className="text-[11px] text-red-700">rep no-show: $500 to {a.override.rep || 'rep'}</div>}{a.override.reason && <div className="max-w-[14rem] text-[11px] italic text-slate-600">💬 {a.override.reason}{a.override.by ? ` (${a.override.by})` : ''}</div>}<button type="button" disabled={!!ovBusy} onClick={() => editReason(a.override)} className="mr-2 text-[11px] text-blue-700 underline">✏️ edit note</button><button type="button" disabled={!!ovBusy} onClick={() => undoNoShow(a.override.id)} className="text-[11px] text-slate-500 underline">undo</button>{revBtn(a)}</div>
                            : a.sat ? <div><span className="font-bold text-emerald-700">✓ Sat</span>{a.sat_note && <div className="text-[11px] text-slate-500">{a.sat_note}</div>}</div>
                            : a.paid_on_override ? <span className="text-slate-400">counted as a sit earlier</span>
                            : <div><span className="text-red-600">No</span>{a.jn_job_id && a.rep && <div><button type="button" disabled={!!ovBusy} onClick={() => markNoShow(a)} className="mt-0.5 whitespace-nowrap rounded border border-red-300 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">{ovBusy === a.jn_job_id ? 'Saving…' : '🚫 Rep didn\'t go'}</button></div>}{a.jn_job_id && <div><button type="button" disabled={!!ovBusy} onClick={() => markHarvesterPay(a)} title="Homeowner was home, the rep didn't present: pay the harvester, no charge to the rep" className="mt-0.5 whitespace-nowrap rounded border border-emerald-300 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700">✅ Pay harvester</button></div>}</div>}</td>
                        </tr>
                        {openRow === key && (
                          <tr className="bg-slate-50"><td colSpan={7} className="px-3 pb-2 pt-1">
                            <div className="mb-1 font-semibold text-slate-700">📝 JobNimbus notes: {a.customer}</div>
                            {!a.jn_job_id ? <div className="text-slate-500">No JobNimbus job linked to this appointment.</div>
                              : !nn || nn.busy ? <div className="text-slate-500">Loading notes…</div>
                              : nn.err ? <div className="text-red-600">{nn.err}</div>
                              : nn.list.length === 0 ? <div className="text-slate-500">No notes on this job in JobNimbus.</div>
                              : <ul className="space-y-1">{nn.list.map((n, j) => (
                                  <li key={j} className={n.type === 'status' ? 'text-slate-500' : 'text-slate-800'}>
                                    <span className="whitespace-nowrap text-slate-400">{fmtAt(n.at)} · {n.by}: </span>
                                    {n.type === 'status' ? <i>status → {n.text}</i> : n.text}
                                  </li>))}</ul>}
                          </td></tr>
                        )}
                        </Fragment>
                      ) })}
                    </tbody>
                  </table>
                </div>
              )}
            </Fragment>
          )}
              </div>
              )}
            </div>
          ) })}
          {/* A rescheduled appointment's ORIGINAL time no longer says "No" + pay buttons (Neal, 2026-12-07: Christopher Loretta
              moved Fri 12/4 → Sat 12/5 and looked unpaid; the Sat row is the sit). Paying the old row would double-pay. */}
          {/* "Already paid" is checked BEFORE "upcoming" (Neal, 2026-12-07: DeWayne Alexander's 12/8 follow-up said "upcoming" on the
              Dec 18 pay week though its 11/16 appointment was already paid via Pay harvester). */}
          {/* Rep no-show CHARGES moved to their own card (RepNoShowChargesCard) (Neal, 2026-11-12: "Why would it show rep
              no-show charges with William there?"). Here a harvester only sees the sit it paid them. */}
        </div>
      )}
    </div>
  )
}

// 🌾 HARVESTER'S PAY, trimmed (Neal, 2026-12-07: "all I want to show is date paid, such as December 11th, and just show the
// appointments that are being paid for"). Paid = sat or credited as sat, not reversed, not already paid in an earlier week;
// that is the same rule CCG harvester-pay uses for the sit count, so the list always matches the total.
const isPaid = (a) => !a.reversed && !a.sat_earlier && !a.upcoming && !!(a.override || a.sat)
export default function HarvesterPayCard() {
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [shown, setShown] = useState(true)
  const [who, setWho] = useState('')
  const [wk, setWk] = useState('')
  async function load() {
    setBusy(true); setErr('')
    try {
      const d = await fetch(`${CCG}?weeks_back=12`).then((x) => x.json())
      if (!d.ok) throw new Error(d.error || 'Could not load')
      setData(d)
    } catch (x) { setErr(x.message || 'Could not load') }
    setBusy(false)
  }
  const toggle = () => { if (!data) { setShown(true); if (!busy) load() } else setShown((v) => !v) }
  function openRep(r) {
    if (who === r.name) { setWho(''); return }
    setWho(r.name)
    const done = (r.weeks || []).find((x) => !x.in_progress && !x.upcoming) || r.weeks?.[0]
    setWk(done?.week_start || '')
  }
  return (
    <div className="rounded-lg border border-slate-200">
      <button type="button" onClick={toggle} className="flex w-full items-center justify-between gap-2 rounded-t-lg bg-slate-50 px-3 py-2 text-left">
        <span className="font-bold text-slate-800">🌾 Harvester's Pay</span>
        {data && !busy
          ? <span className="text-xs text-slate-500">{shown ? '▾' : '▸'}</span>
          : <span className="rounded-md bg-brand-navy px-3 py-1.5 text-sm font-bold text-white">{busy ? 'Loading…' : 'Load report'}</span>}
      </button>
      {err && <div className="px-3 py-2 text-sm text-red-700">{err}</div>}
      {data && shown && (
        <div className="space-y-3 p-3 text-sm">
          {(data.reps || []).length === 0 && <div className="text-slate-500">No harvesters yet.</div>}
          {(data.reps || []).map((r) => {
            const open = who === r.name
            const weeks = r.weeks || []
            const w = open ? (weeks.find((x) => x.week_start === wk) || weeks[0]) : null
            const paid = w ? (w.appts || []).filter(isPaid) : []
            return (
              <div key={r.name} className={`rounded-lg border ${open ? 'border-brand-navy' : 'border-slate-200'}`}>
                <button type="button" onClick={() => openRep(r)} className="w-full px-3 py-2 text-left font-bold text-slate-800 hover:bg-slate-50">{open ? '▾' : '▸'} {r.display || r.name}</button>
                {open && w && (
                  <div className="space-y-2 border-t border-slate-200 p-3">
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">Date paid
                      <select value={w.week_start} onChange={(e) => setWk(e.target.value)} className="rounded border border-slate-300 px-2 py-1 text-sm">
                        {weeks.map((x) => <option key={x.week_start} value={x.week_start}>{payday(x.week_start)}{x.in_progress || x.upcoming ? ' (so far)' : ''}</option>)}
                      </select>
                    </label>
                    <div className="flex items-center justify-between rounded bg-slate-800 px-3 py-2 text-white">
                      <span className="font-semibold">Paid {payday(w.week_start)}{w.in_progress || w.upcoming ? ' (so far)' : ''} · {paid.length} appointment{paid.length === 1 ? '' : 's'}</span>
                      <span className="text-lg font-bold">{money(w.total)}</span>
                    </div>
                    {paid.length === 0 ? <div className="text-slate-500">No appointments paid on this date.</div> : (
                      <table className="w-full text-xs">
                        <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2">Appointment</th><th className="pr-2">Homeowner</th><th>Rep</th></tr></thead>
                        <tbody>{paid.map((a, i) => (
                          <tr key={i} className="border-t border-slate-100">
                            <td className="py-1 pr-2 whitespace-nowrap">{a.when}</td>
                            <td className="pr-2">{a.customer}<div className="text-slate-400">{a.address}</div></td>
                            <td className="whitespace-nowrap">{a.rep || '—'}</td>
                          </tr>))}</tbody>
                      </table>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function Stat({ label, v }) {
  return <div className="rounded border border-slate-200 px-2 py-1.5"><div className="text-[11px] text-slate-500">{label}</div><div className="text-base font-bold text-slate-800">{v}</div></div>
}

// 🔎 GOOGLE ACTIVITY (Neal, 2026-12-21): "put some kind of tracker on it and put it on the regional manager's dashboard,
// the admin page there for Dwayne and I, that just says Google activity. So we can click it and just see if there's
// been any activity on it. It will be a good checks and balance."
// The page is CCG's Google Ads booking page (sign.shingleusa.com/?mode=book, Prime Marketing's ads). CCG logs every
// step (doorcard.js, kind 'ads'); this reads it with the admin PIN: visitors, Prime form hand-offs, address checks,
// bookings, call-backs, plus the JobNimbus "Web Search" jobs from the same days as the check that bookings landed.
import { useState } from 'react'

const CCG = 'https://free-roof-inspections.netlify.app/.netlify/functions/doorcard'
const PIN_KEY = 'rm_admin_ok_pin'
const fmt = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const dayLabel = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'numeric', day: 'numeric' })
const phoneFmt = (p) => (p && p.length === 10 ? `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}` : p || '')

export default function GoogleActivity() {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [days, setDays] = useState(30)
  const [needPin, setNeedPin] = useState(false)
  const [pinInput, setPinInput] = useState('')

  const load = async (p, d = days) => {
    const pin = p || (() => { try { return sessionStorage.getItem(PIN_KEY) || '' } catch { return '' } })()
    if (!pin) { setNeedPin(true); return }
    setBusy(true); setErr('')
    try {
      const j = await (await fetch(CCG, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ads: true, action: 'report', pin, days: d }) })).json()
      if (!j.ok) {
        if (/PIN/i.test(j.error || '')) { try { sessionStorage.removeItem(PIN_KEY) } catch { /* */ } setNeedPin(true) }
        setErr(j.error || 'Could not load.')
      } else { setData(j); setNeedPin(false) }
    } catch { setErr('Could not reach CCG.') }
    setBusy(false)
  }
  const toggle = () => { setOpen((o) => !o); if (!open && !data) load() }
  const submitPin = () => { const p = pinInput.trim(); if (!p) return; try { sessionStorage.setItem(PIN_KEY, p) } catch { /* */ } setPinInput(''); load(p) }
  const t = data?.total || {}
  const jnCount = data?.jn_web_search ? data.jn_web_search.length : null
  const tiles = [
    ['Visitors', t.visitors, 'people who opened the booking page'],
    ['From a Google ad', t.from_google, 'arrived with a Google ad click id'],
    ['From Prime\'s form', t.handoffs, 'leads Prime\'s form handed to us'],
    ['Entered an address', t.lookups, `${t.no_times || 0} got no times`],
    ['Booked', t.booked, 'appointments booked'],
    ['Asked for a call', t.calls, 'office got a text to call'],
    ['In JobNimbus', jnCount, 'jobs with source "Web Search"'],
  ]

  return (
    <section className="mb-4 rounded-xl border-2 border-sky-700 bg-white">
      <button type="button" onClick={toggle} className="flex w-full items-center justify-between gap-2 rounded-t-lg bg-sky-700 px-4 py-3 text-left text-white">
        <span className="text-lg font-bold">🔎 Google activity</span>
        <span className="text-sm opacity-90">{open ? '▾ Hide' : '▸ The Google Ads booking page: visits, bookings, call-backs'}</span>
      </button>
      {open && (
        <div className="space-y-4 p-3">
          {needPin && (
            <div className="flex flex-wrap items-center gap-2">
              <input type="password" value={pinInput} onChange={(e) => setPinInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submitPin()} placeholder="Admin PIN" className="rounded-md border border-slate-300 px-3 py-1.5 text-sm" />
              <button type="button" onClick={submitPin} className="rounded-md bg-sky-700 px-3 py-1.5 text-sm font-bold text-white">Show</button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-slate-600">Last</span>
            {[7, 30, 90].map((n) => (
              <button key={n} type="button" onClick={() => { setDays(n); load(null, n) }} className={`rounded-md border px-2.5 py-1 font-semibold ${days === n ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-300 text-slate-700'}`}>{n} days</button>
            ))}
            <button type="button" onClick={() => load()} disabled={busy} className="rounded-md border border-slate-300 px-2.5 py-1 font-semibold text-slate-600 disabled:opacity-60">{busy ? 'Loading…' : '↻ Refresh'}</button>
            {data && <span className="text-xs text-slate-500">Last activity: {data.last_activity ? fmt(data.last_activity) : 'none yet'} · as of {fmt(data.at)} ET</span>}
          </div>
          {err && <div className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div>}
          {data && (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                {tiles.map(([k, v, sub]) => (
                  <div key={k} className="rounded-lg border border-slate-200 p-2">
                    <div className="text-xs font-semibold text-slate-500">{k}</div>
                    <div className="text-2xl font-bold text-brand-navy">{v == null ? '—' : v}</div>
                    <div className="text-[11px] leading-tight text-slate-500">{sub}</div>
                  </div>
                ))}
              </div>
              {jnCount != null && (t.booked || 0) + (t.calls || 0) > 0 && jnCount < (t.booked || 0) && (
                <div className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">⚠️ {t.booked} booked on the page but only {jnCount} "Web Search" job{jnCount === 1 ? '' : 's'} in JobNimbus. Check the bookings below.</div>
              )}
              {!data.by_day.length && <div className="rounded-md bg-slate-50 px-3 py-4 text-center text-sm text-slate-600">No activity on the Google Ads page in the last {data.days} days.</div>}
              {!!data.by_day.length && (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="border-b text-left text-xs text-slate-500">
                      <th className="py-1 pr-3">Day</th><th className="px-2">Visitors</th><th className="px-2">Google ad</th><th className="px-2">Prime form</th><th className="px-2">Address</th><th className="px-2">No times</th><th className="px-2">Booked</th><th className="px-2">Call</th>
                    </tr></thead>
                    <tbody>
                      {data.by_day.map((d) => (
                        <tr key={d.date} className="border-b last:border-0">
                          <td className="py-1 pr-3 font-semibold">{dayLabel(d.date)}</td><td className="px-2">{d.visitors}</td><td className="px-2">{d.from_google}</td><td className="px-2">{d.handoffs}</td><td className="px-2">{d.lookups}</td><td className="px-2">{d.no_times}</td><td className="px-2 font-bold text-emerald-700">{d.booked || ''}</td><td className="px-2 font-bold text-sky-700">{d.calls || ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {!!data.people.length && (
                <div>
                  <div className="mb-1 text-sm font-bold text-brand-navy">Bookings and call-backs</div>
                  <div className="space-y-1">
                    {data.people.map((p, i) => (
                      <div key={i} className="rounded-md border border-slate-200 px-3 py-1.5 text-sm">
                        <span className={`mr-2 rounded px-1.5 py-0.5 text-xs font-bold ${p.kind === 'booked' ? 'bg-emerald-100 text-emerald-800' : 'bg-sky-100 text-sky-800'}`}>{p.kind === 'booked' ? 'BOOKED' : 'CALL'}</span>
                        <b>{p.name}</b> · {phoneFmt(p.phone)} · {[p.city, p.zip].filter(Boolean).join(' ')}{p.county ? ` (${p.county} Co.)` : ''}
                        {p.appt ? <> · appt <b>{p.appt}</b></> : p.best_time ? <> · best time {p.best_time}</> : null}
                        <span className="ml-2 text-xs text-slate-500">{fmt(p.at)}{p.from_google ? ' · Google ad' : ''}{p.source && p.source !== 'google-ads' ? ` · ${p.source}` : ''}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div>
                <div className="mb-1 text-sm font-bold text-brand-navy">JobNimbus check: "Web Search" jobs created in these {data.days} days</div>
                {data.jn_web_search == null ? <div className="text-sm text-slate-500">Couldn't reach JobNimbus just now.</div>
                  : !data.jn_web_search.length ? <div className="text-sm text-slate-500">None.</div>
                    : (
                      <div className="space-y-1">
                        {data.jn_web_search.map((j) => (
                          <div key={j.jnid} className="rounded-md border border-slate-200 px-3 py-1.5 text-sm"><b>{j.name}</b>{j.number ? ` #${j.number}` : ''} · {j.status}{j.rep ? ` · ${j.rep}` : ''}<span className="ml-2 text-xs text-slate-500">{fmt(j.at)}</span></div>
                        ))}
                      </div>
                    )}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}

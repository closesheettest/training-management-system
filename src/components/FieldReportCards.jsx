// 🚪 HANGER'S PAY, 🚪 HANGER'S REPORT CARD and 🧭 SCOUT'S REPORT CARD (Neal, 2026-12-29: "we have harvester's pay right
// under it, we need to put hangers pay and have it be the same setup. And then under there, you have harvester's report
// card. Then you need Scout's report, hangers report card."). Same look as HarvesterPayCard.jsx: Load report, tap a name,
// pick the date paid. A Hanger hangs notices ($0.40 each) on inspection-needed homes; a Scout signs free inspections and
// books the results appointment that a Sales Rep runs. Numbers: CCG harvester-pay?report=… (_field-reports.js).
import { createContext, Fragment, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import HangerRoute from './HangerRoute.jsx'

const CCG = 'https://free-roof-inspections.netlify.app/.netlify/functions/harvester-pay'
// Only answers somebody signed in to this page, so the sign-in goes along in a header (never in the address).
async function ask(params) {
  let cred = ''
  try { cred = sessionStorage.getItem('rm_admin_ok_pin') || '' } catch { /* private mode */ }
  const d = await fetch(`${CCG}?${new URLSearchParams(params)}`, { headers: { 'X-Signin': cred } }).then((x) => x.json()).catch(() => ({ ok: false, error: "Couldn't load. Check the internet and try again." }))
  if (!d.ok) throw new Error(d.error || 'Could not load')
  return d
}
const TZ = 'America/New_York'
const ymdText = (ymd, o) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' })
const day = (ymd) => ymdText(ymd, { weekday: 'short', month: 'short', day: 'numeric' })
const short = (ymd) => ymdText(ymd, { month: 'short', day: 'numeric' })
// Monday–Sunday weeks, paid the Friday after, the same as the harvesters.
const payday = (mon) => { const d = new Date(`${mon}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 11); return day(d.toISOString().slice(0, 10)) }
const clock = (iso) => new Date(iso).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' })
const when = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const money = (n) => Number(n || 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const num = (n) => Number(n || 0).toLocaleString('en-US')
// How far the phone was from the house when they tapped Placed (Neal, 2026-12-30: "when I'm in the report card, it's not showing how
// many feet away"). Slips with no GPS have none.
const feet = (n) => (n == null ? '—' : `${num(n)} ft`)
const many = (n, w) => `${num(n)} ${w}${Number(n) === 1 ? '' : 's'}`

// The shared card: a title with "Load report" on the right, then whatever the report shows.
// live = the Hanger cards ask again every minute while they're open (Neal, 2026-12-30: Mark had hung 5 more and the open card still
// said 6, so it looked broken). Fresh tells the parts below, one Hanger's weeks and one day's houses, to ask again too.
const Fresh = createContext(0)
const EVERY = 60000
function Card({ title, note, params, live, children }) {
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [shown, setShown] = useState(true)
  const [at, setAt] = useState(0)          // when these numbers came in
  const [again, setAgain] = useState('')   // '' | 'busy' | 'failed': asking again with the numbers still on screen
  const asking = useRef(false)
  async function load() {
    setBusy(true); setErr('')
    try { setData(await ask(params)); setAt(Date.now()); setAgain('') } catch (x) { setErr(x.message) }
    setBusy(false)
  }
  async function refresh() {
    if (asking.current) return
    asking.current = true; setAgain('busy')
    try { setData(await ask(params)); setAt(Date.now()); setAgain('') } catch { setAgain('failed') }
    asking.current = false
  }
  const latest = useRef(refresh); latest.current = refresh
  const on = !!(live && data && shown)
  useEffect(() => {
    if (!on) return undefined
    const look = () => { if (!document.hidden && Date.now() - at >= EVERY) latest.current() }
    look()                                 // opened again, or back on this tab, after a while
    const t = setInterval(look, 10000)
    document.addEventListener('visibilitychange', look)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', look) }
  }, [on, at])
  const toggle = () => { if (!data) { setShown(true); if (!busy) load() } else setShown((v) => !v) }
  return (
    <div className="rounded-lg border border-slate-200">
      <button type="button" onClick={toggle} className="flex w-full items-center justify-between gap-2 rounded-t-lg bg-slate-50 px-3 py-2 text-left">
        <span className="font-bold text-slate-800">{title}{note && <span className="text-xs font-normal text-slate-500"> ({note})</span>}</span>
        {data && !busy
          ? <span className="text-xs text-slate-500">{shown ? '▾' : '▸'}</span>
          : <span className="shrink-0 rounded-md bg-brand-navy px-3 py-1.5 text-sm font-bold text-white">{busy ? 'Loading…' : 'Load report'}</span>}
      </button>
      {err && <div className="px-3 py-2 text-sm text-red-700">{err}</div>}
      {data && shown && (
        <div className="space-y-3 p-3 text-sm">
          <div className="flex items-center justify-end gap-2 text-xs text-slate-500">
            <span className={again === 'failed' ? 'text-amber-700' : ''}>{again === 'failed' ? `Couldn't refresh. These are from ${clock(at)}` : `Updated ${clock(at)}`}</span>
            <button type="button" onClick={refresh} disabled={again === 'busy'} className="rounded border border-slate-300 bg-white px-2 py-1 font-bold text-brand-navy hover:bg-slate-50 disabled:opacity-50">{again === 'busy' ? 'Refreshing…' : 'Refresh'}</button>
          </div>
          <Fresh.Provider value={at}>{children(data)}</Fresh.Provider>
        </div>)}
    </div>
  )
}
function Person({ name, right, open, onClick, children }) {
  return (
    <div className={`rounded-lg border ${open ? 'border-brand-navy' : 'border-slate-200'}`}>
      <button type="button" onClick={onClick} className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-50">
        <span className="font-bold text-slate-800">{open ? '▾' : '▸'} {name}</span>
        <span className="flex flex-wrap gap-3 text-xs text-slate-600">{right}</span>
      </button>
      {open && <div className="space-y-3 border-t border-slate-200 p-3">{children}</div>}
    </div>
  )
}
function Stat({ label, v }) {
  return <div className="rounded border border-slate-200 px-2 py-1.5"><div className="text-[11px] text-slate-500">{label}</div><div className="text-base font-bold text-slate-800">{v}</div></div>
}

// One Hanger's 12 weeks, read when their name is tapped (a full week is 2,500 doors, so not everybody's at once).
function useHanger() {
  const [who, setWho] = useState('')
  const [weeks, setWeeks] = useState({})   // id → { busy } | { err } | { list }
  const [wk, setWk] = useState('')
  async function open(p) {
    if (who === p.id) { setWho(''); return }
    setWho(p.id); setWk('')
    if (weeks[p.id]?.list) return
    setWeeks((m) => ({ ...m, [p.id]: { busy: true } }))
    try { const d = await ask({ report: 'hangers', person: p.id }); setWeeks((m) => ({ ...m, [p.id]: { list: d.weeks } })) }
    catch (x) { setWeeks((m) => ({ ...m, [p.id]: { err: x.message } })) }
  }
  // The card got new numbers: this Hanger's weeks again, on top of the ones showing. The others are read fresh when tapped.
  const at = useContext(Fresh), first = useRef(at)
  useEffect(() => {
    if (at === first.current) return undefined
    first.current = at
    let mine = true
    setWeeks((m) => (m[who]?.list ? { [who]: m[who] } : {}))
    if (who) ask({ report: 'hangers', person: who }).then((d) => mine && setWeeks((m) => ({ ...m, [who]: { list: d.weeks } })), (x) => mine && setWeeks((m) => (m[who]?.list ? m : { ...m, [who]: { err: x.message } })))
    return () => { mine = false }
  }, [at, who])
  const got = weeks[who] || {}
  // Opens on the last finished week, the one being paid next; a brand-new Hanger only has this week.
  const w = (got.list || []).find((x) => x.week_start === wk) || (got.list || []).find((x) => !x.in_progress) || got.list?.[0]
  return { who, open, got, w, setWk }
}
const wait = (got) => got.busy ? <div className="text-slate-500">Loading…</div> : got.err ? <div className="text-red-700">{got.err}</div> : null
const hangerRight = (p) => { const [now, last] = p.weeks || []; return (
  <>
    {last?.placed > 0 && <span>Paid {payday(last.week_start)}: <b>{num(last.placed)}</b> hung · <b>{money(last.pay)}</b></span>}
    {now && <span>Paid {payday(now.week_start)} (so far): <b>{num(now.placed)}</b> hung{now.waiting > 0 && ` (${num(now.waiting)} waiting on a check)`} · <b>{money(now.pay)}</b>{lastOne(now)}</span>}
  </>) }
// ALL of them, and when the last one went up (Neal, 2026-12-30: "I still need an answer on why they're not showing up"). It said "13 hung"
// for the 15 Mark had hung, because it only counted the paid ones, and nothing said the last one was at 1:27.
const lastOne = (w) => { const d = (w.days || [])[(w.days || []).length - 1]; return d ? <> · last one <b>{d.day === new Date().toLocaleDateString('en-CA', { timeZone: TZ }) ? '' : `${day(d.day)}, `}{clock(d.last)}</b></> : null }
const hangerName = (p) => <>{p.name}{!p.active && <span className="font-normal text-slate-500"> (stopped)</span>}</>

// The houses of one day, opened by tapping the day.
function useHouses(person) {
  const [openDay, setOpenDay] = useState('')
  const [houses, setHouses] = useState({})
  async function tap(d) {
    const k = `${person}|${d}`
    if (openDay === k) { setOpenDay(''); return }
    setOpenDay(k)
    if (houses[k]?.list) return
    setHouses((m) => ({ ...m, [k]: { busy: true } }))
    try { const r = await ask({ report: 'hangers', person, day: d }); setHouses((m) => ({ ...m, [k]: { list: r.houses } })) }
    catch (x) { setHouses((m) => ({ ...m, [k]: { err: x.message } })) }
  }
  const at = useContext(Fresh), first = useRef(at)
  useEffect(() => {
    if (at === first.current) return undefined
    first.current = at
    let mine = true
    const k = openDay, d = k.split('|').pop()
    setHouses((m) => (m[k]?.list ? { [k]: m[k] } : {}))
    if (k) ask({ report: 'hangers', person, day: d }).then((r) => mine && setHouses((m) => ({ ...m, [k]: { list: r.houses } })), (x) => mine && setHouses((m) => (m[k]?.list ? m : { ...m, [k]: { err: x.message } })))
    return () => { mine = false }
  }, [at, person, openDay])
  return { isOpen: (d) => openDay === `${person}|${d}`, got: (d) => houses[`${person}|${d}`] || {}, tap }
}
function Houses({ got, onlyPaid }) {
  const [pic, setPic] = useState(null)   // the stop whose photo is open
  if (!got.list) return wait(got)
  // Newest on top (Neal, 2026-12-30): the day's first house was on top and the newest was out of sight at the bottom of the box, so an
  // 11:45 AM on the first line read as the last one hung.
  const list = (onlyPaid ? got.list.filter((h) => h.paid) : got.list).slice().reverse()
  if (!list.length) return <div className="text-slate-500">None.</div>
  return (
    <div className="max-h-96 overflow-auto rounded border border-slate-200 bg-white">
      <table className="w-full text-xs">
        <thead><tr className="text-left text-slate-500"><th className="px-2 py-1">Time (newest first)</th><th className="pr-2">House</th><th className="pr-2">Phone was</th><th className="pr-2">Photo</th><th className="px-2 text-right">Pay</th></tr></thead>
        <tbody>{list.map((h, i) => (
          <tr key={i} className="border-t border-slate-100">
            <td className="whitespace-nowrap px-2 py-1">{clock(h.at)}</td>
            <td className="pr-2">{h.address}{h.city && <span className="text-slate-400">, {h.city}</span>}</td>
            <td className="whitespace-nowrap pr-2">{h.ft == null ? 'no GPS' : `${num(h.ft)} ft away`}</td>
            <td className="whitespace-nowrap py-1 pr-2">{h.pic ? <button type="button" onClick={() => setPic(h)} className="rounded border border-slate-300 bg-white px-2 py-1 font-bold text-brand-navy hover:bg-slate-50">📷 Photo</button> : <span className="text-slate-400">None</span>}</td>
            <td className="px-2 text-right">{h.paid ? money(h.pay) : <span className="text-amber-700">{h.waiting ? 'Waiting on a check' : 'Not paid'}{h.why ? `: ${h.why}` : ''}</span>}</td>
          </tr>))}</tbody>
      </table>
      {pic && <Photo stops={list.filter((h) => h.pic)} at={pic} go={setPic} />}
    </div>
  )
}
// The picture of the notice on the door (Neal, 2026-12-30: "where it lists all of the stops, that's where I wanted to be able to look at
// the photo"). Back and Next walk the day, so a manager doesn't open 300 one at a time. Pictures started 12/30 at 9 AM.
const links = new Map()   // stop id → its link; one works for 10 minutes
async function photoLink(id) {
  const had = links.get(id)
  if (had && Date.now() - had.at < 8 * 60000) return had.url
  const { url } = await ask({ report: 'hangers', photo: id })
  if (url) links.set(id, { url, at: Date.now() })
  return url
}
function Photo({ stops, at, go }) {
  const [got, setGot] = useState({})   // { id, url } | { id, err }
  const i = stops.findIndex((h) => h.id === at.id), prev = stops[i - 1], next = stops[i + 1]
  useEffect(() => {
    let on = true
    photoLink(at.id).then((url) => on && setGot(url ? { id: at.id, url } : { id: at.id, err: "There's no photo for this one." }), (x) => on && setGot({ id: at.id, err: x.message }))
    if (next) photoLink(next.id).then((url) => { if (url) new Image().src = url }, () => {})   // so Next is quick
    return () => { on = false }
  }, [at.id, next?.id])
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') go(null); if (e.key === 'ArrowLeft' && prev) go(prev); if (e.key === 'ArrowRight' && next) go(next) }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
  })
  const now = got.id === at.id ? got : {}
  const step = 'rounded-lg bg-white px-4 py-2 text-sm font-bold text-slate-800 disabled:opacity-40'
  return createPortal(
    <div role="dialog" aria-label="Photo" onClick={() => go(null)} className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/80 p-3">
      <div className="text-center text-white"><div className="font-bold">{at.address}{at.city && `, ${at.city}`}</div><div className="text-sm text-slate-300">{clock(at.at)} · {at.ft == null ? 'no GPS' : `${num(at.ft)} ft away`} · {at.paid ? money(at.pay) : at.waiting ? 'Waiting on a check' : 'Not paid'}</div></div>
      {now.url ? <img src={now.url} alt={`The notice at ${at.address}`} onClick={(e) => e.stopPropagation()} className="max-h-[72vh] max-w-full rounded-lg object-contain" /> : <div className="flex h-[50vh] items-center text-white">{now.err || 'Loading…'}</div>}
      <div className="flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
        <button type="button" disabled={!prev} onClick={() => go(prev)} className={step}>‹ Back</button><span className="text-sm text-white">{i + 1} of {stops.length}</span><button type="button" disabled={!next} onClick={() => go(next)} className={step}>Next ›</button><button type="button" onClick={() => go(null)} className={step}>Close</button>
      </div>
    </div>, document.body)
}

// 🗺 One day on the map, opened with the Route button next to it (Neal, 2026-12-30: "a way to be able to look at their routes"). It asks
// again whenever the card does, so today's keeps up while it's open.
function RouteMap({ person, name, d, close }) {
  const [got, setGot] = useState({}), [pic, setPic] = useState(null), at = useContext(Fresh)
  useEffect(() => {
    let on = true
    ask({ report: 'hangers', person, day: d, left: 1 }).then((r) => on && setGot({ houses: r.houses, left: r.left, road: r.road }), (x) => on && setGot((g) => (g.houses ? g : { err: x.message })))
    return () => { on = false }
  }, [person, d, at])
  return <><HangerRoute title={`${name} · ${day(d)}`} got={got} close={close} onPhoto={setPic} photoOpen={!!pic} clock={clock} />{pic && <Photo stops={got.houses.filter((h) => h.pic)} at={pic} go={setPic} />}</>
}

// 🚪 HANGER'S PAY: the date paid, the total, and what's being paid for. Same setup as 🌾 Harvester's Pay.
export default function HangerPayCard() {
  return (
    <Card title="🚪 Hanger's Pay" params={{ report: 'hangers' }} live>{(data) => <HangerPay data={data} />}</Card>
  )
}
function HangerPay({ data }) {
  const h = useHanger()
  return (
    <>
      {!data.people.length && <div className="text-slate-500">No Hangers yet.</div>}
      {data.people.map((p) => (
        <Person key={p.id} name={hangerName(p)} open={h.who === p.id} onClick={() => h.open(p)}>
          {wait(h.got)}
          {h.w && <PayWeek key={h.w.week_start} person={p.id} w={h.w} weeks={h.got.list} pick={h.setWk} />}
        </Person>
      ))}
    </>
  )
}
function PayWeek({ person, w, weeks, pick }) {
  const o = useHouses(person)
  const days = w.days.filter((d) => d.paid)
  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">Date paid
        <select value={w.week_start} onChange={(e) => pick(e.target.value)} className="rounded border border-slate-300 px-2 py-1 text-sm">
          {weeks.map((x) => <option key={x.week_start} value={x.week_start}>{payday(x.week_start)}{x.in_progress ? ' (so far)' : ''}</option>)}
        </select>
      </label>
      <div className="flex items-center justify-between rounded bg-slate-800 px-3 py-2 text-white">
        <span className="font-semibold">Paid {payday(w.week_start)}{w.in_progress ? ' (so far)' : ''} · {many(w.paid, 'notice')} hung</span>
        <span className="text-lg font-bold">{money(w.pay)}</span>
      </div>
      {w.waiting > 0 && <div className="rounded bg-amber-50 px-3 py-2 text-xs text-amber-900">{many(w.waiting, 'more notice')} waiting on a check, not in the total. Approve them on the Hangers page in My Tools.</div>}
      {!days.length ? <div className="text-slate-500">Nothing paid on this date.</div> : (
        <table className="w-full text-xs">
          <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2">Day (tap for the houses)</th><th className="pr-2">Hung</th><th className="text-right">Pay</th></tr></thead>
          <tbody>{days.map((d) => (
            <Fragment key={d.day}>
              <tr onClick={() => o.tap(d.day)} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50">
                <td className="whitespace-nowrap py-1 pr-2">{o.isOpen(d.day) ? '▾' : '▸'} {day(d.day)}</td><td className="pr-2">{num(d.paid)}</td><td className="text-right">{money(d.pay)}</td>
              </tr>
              {o.isOpen(d.day) && <tr><td colSpan={3} className="pb-2"><Houses got={o.got(d.day)} onlyPaid /></td></tr>}
            </Fragment>))}</tbody>
        </table>
      )}
    </div>
  )
}

// 🚪 HANGER'S REPORT CARD: how they're doing. Every week at once, then the picked week day by day.
export function HangerReportCard() {
  return (
    <Card title="🚪 Hanger's Report Card" note="every day out, doors an hour, goal" params={{ report: 'hangers' }} live>{(data) => <HangerCard data={data} />}</Card>
  )
}
function HangerCard({ data }) {
  const h = useHanger()
  return (
    <>
      <div className="rounded bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
        {money(data.rate)} for each notice hung at the door. The goal is {num(data.goal)} a day, five days a week, which is {money(data.goal * 5 * data.rate)}. Weeks run Monday–Sunday and are paid the Friday after.
      </div>
      {!data.people.length && <div className="text-slate-500">No Hangers yet.</div>}
      {data.people.map((p) => (
        <Person key={p.id} name={hangerName(p)} right={hangerRight(p)} open={h.who === p.id} onClick={() => h.open(p)}>
          {wait(h.got)}
          {h.w && (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2">Date paid</th><th className="pr-2">Hung</th><th className="pr-2">Days out</th><th className="pr-2">A day</th><th className="pr-2">Of the goal</th><th className="pr-2">Waiting on a check</th><th className="text-right">Pay</th></tr></thead>
                  <tbody>{h.got.list.map((x) => (
                    <tr key={x.week_start} onClick={() => h.setWk(x.week_start)} className={`cursor-pointer border-t border-slate-100 hover:bg-slate-50 ${h.w.week_start === x.week_start ? 'bg-blue-50 font-semibold' : ''}`}>
                      <td className="whitespace-nowrap py-1 pr-2">{payday(x.week_start)}{x.in_progress ? ' (so far)' : ''}</td><td className="pr-2">{num(x.placed)}</td><td className="pr-2">{x.days_out}</td><td className="pr-2">{num(x.per_day)}</td>
                      <td className="pr-2">{x.days_out ? `${Math.round((100 * x.per_day) / p.goal)}%` : '—'}</td><td className="pr-2">{num(x.waiting)}</td><td className="whitespace-nowrap text-right">{money(x.pay)}</td>
                    </tr>))}</tbody>
                </table>
                <div className="mt-1 text-[11px] text-slate-500">Tap a week to see its days below. The goal is {num(p.goal)} a day.</div>
              </div>
              <HangerDays key={h.w.week_start} person={p.id} name={p.name} w={h.w} />
            </>
          )}
        </Person>
      ))}
    </>
  )
}
function HangerDays({ person, name, w }) {
  const o = useHouses(person)
  const [route, setRoute] = useState('')   // the day whose map is open
  return (
    <div className="space-y-2">
      <div className="font-semibold text-slate-700">Week of {short(w.week_start)}–{short(w.week_end)}{w.in_progress ? ' (so far)' : ''}</div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Stat label="Hung" v={num(w.placed)} /><Stat label="Days out" v={w.days_out} /><Stat label="Average a day" v={num(w.per_day)} /><Stat label="Best day" v={num(w.best_day)} /><Stat label="Pay" v={money(w.pay)} />
      </div>
      {!w.days.length ? <div className="text-slate-500">Nothing hung this week.</div> : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2">Day (tap for the houses)</th><th className="pr-2">Map</th><th className="pr-2">Hung</th><th className="pr-2">First door</th><th className="pr-2">Last door</th><th className="pr-2">Hours</th><th className="pr-2">Doors an hour</th><th className="pr-2">Phone to the house</th><th className="pr-2">Waiting on a check</th><th className="text-right">Pay</th></tr></thead>
            <tbody>{w.days.map((d) => (
              <Fragment key={d.day}>
                <tr onClick={() => o.tap(d.day)} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50">
                  <td className="whitespace-nowrap py-1 pr-2">{o.isOpen(d.day) ? '▾' : '▸'} {day(d.day)}</td><td className="whitespace-nowrap py-1 pr-2"><button type="button" onClick={(e) => { e.stopPropagation(); setRoute(d.day) }} className="rounded border border-slate-300 bg-white px-2 py-1 font-bold text-brand-navy hover:bg-slate-50">🗺 Route</button></td><td className="pr-2">{num(d.placed)}</td><td className="whitespace-nowrap pr-2">{clock(d.first)}</td><td className="whitespace-nowrap pr-2">{clock(d.last)}</td>
                  <td className="pr-2">{d.hours}</td><td className="pr-2">{d.per_hour ?? '—'}</td><td className="whitespace-nowrap pr-2">{feet(d.ft)}</td><td className="pr-2">{num(d.waiting)}</td><td className="text-right">{money(d.pay)}</td>
                </tr>
                {o.isOpen(d.day) && <tr><td colSpan={10} className="pb-2"><Houses got={o.got(d.day)} /></td></tr>}
              </Fragment>))}</tbody>
          </table>
          <div className="mt-1 text-[11px] text-slate-500">Phone to the house is the middle one of the day: half of their doors were closer than that, half were farther. Tap a day to see it house by house, or Route to see it on a map.</div>
        </div>
      )}
      {route && <RouteMap person={person} name={name} d={route} close={() => setRoute('')} />}
    </div>
  )
}

// 🧭 SCOUT'S REPORT CARD: signed, inspected, results appointments booked, how many of those sat, and sold.
const RESULT = { damage: 'Damage', no_damage: 'No damage', retail: 'Retail' }
const OUT = { sold: ['Sold', 'text-emerald-700 font-bold'], sat: ['Sat', 'text-emerald-700'], no_sit: ['No sit', 'text-red-600'], canceled: ['Canceled', 'text-slate-500'] }
const pct = (r) => (r == null ? '—' : `${Math.round(100 * r)}%`)
export function ScoutReportCard() {
  return (
    <Card title="🧭 Scout's Report Card" note="signed, inspected, results appointments, sits, sold" params={{ report: 'scouts' }}>{(data) => <ScoutCard data={data} />}</Card>
  )
}
function ScoutCard({ data }) {
  const [who, setWho] = useState('')
  const [wk, setWk] = useState('')
  const open = (s) => { setWho(who === s.name ? '' : s.name); setWk('') }
  return (
    <>
      <div className="rounded bg-emerald-50 px-3 py-2 text-xs text-emerald-900">A Scout signs the free inspection and books the results appointment. A Sales Rep runs it. Each deal stays in the week it was signed (Monday–Sunday). What a Scout is paid is on Inspection pay, above.</div>
      {!data.people.length && <div className="text-slate-500">No Scouts yet.</div>}
      {data.people.map((s) => { const w = s.weeks.find((x) => x.week_start === wk) || s.weeks[0], now = s.weeks.find((x) => x.in_progress); return (
        <Person key={s.name} name={s.name} open={who === s.name} onClick={() => open(s)} right={now && <span>This week: <b>{now.signed}</b> signed · <b>{now.booked}</b> results {now.booked === 1 ? 'appointment' : 'appointments'}</span>}>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2">Week signed</th><th className="pr-2">Signed</th><th className="pr-2">Inspected</th><th className="pr-2">Results appts</th><th className="pr-2">Sat</th><th className="pr-2">Sit %</th><th>Sold</th></tr></thead>
              <tbody>{s.weeks.map((x) => (
                <tr key={x.week_start} onClick={() => setWk(x.week_start)} className={`cursor-pointer border-t border-slate-100 hover:bg-slate-50 ${w?.week_start === x.week_start ? 'bg-blue-50 font-semibold' : ''}`}>
                  <td className="whitespace-nowrap py-1 pr-2">{short(x.week_start)}–{short(x.week_end)}{x.in_progress ? ' (so far)' : ''}</td><td className="pr-2">{x.signed}</td><td className="pr-2">{x.inspected}</td><td className="pr-2">{x.booked}</td>
                  <td className="whitespace-nowrap pr-2">{x.sat} of {x.ran}</td><td className="pr-2">{pct(x.sit_rate)}</td><td>{x.sold}</td>
                </tr>))}</tbody>
            </table>
            <div className="mt-1 text-[11px] text-slate-500">Tap a week to see its homes below. Sit % is out of the results appointments that have already happened; one with nothing put in yet counts as not sat.</div>
          </div>
          {w && (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                <Stat label={`Signed${w.canceled ? ` · ${w.canceled} canceled` : ''}`} v={w.signed} /><Stat label="Roof inspected" v={w.inspected} /><Stat label={`Results appts · ${w.upcoming} to come`} v={w.booked} />
                <Stat label="Sat" v={w.sat} /><Stat label={`Sit % (${w.sat} of ${w.ran} so far)`} v={pct(w.sit_rate)} /><Stat label="Sold" v={w.sold} />
              </div>
              {!w.deals.length ? <div className="text-slate-500">Nothing signed this week.</div> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2">Signed</th><th className="pr-2">Homeowner</th><th className="pr-2">Roof</th><th className="pr-2">Results appointment</th><th className="pr-2">Sales Rep</th><th>How it went</th></tr></thead>
                    <tbody>{w.deals.map((d, i) => { const [t, c] = OUT[d.outcome] || [d.upcoming ? 'To come' : d.ran ? 'Nothing put in yet' : '—', d.ran ? 'text-amber-700' : 'text-slate-500']; return (
                      <tr key={i} className="border-t border-slate-100 align-top">
                        <td className="whitespace-nowrap py-1 pr-2">{when(d.signed)}</td><td className="pr-2">{d.customer}<div className="text-slate-400">{d.address}</div></td>
                        <td className="whitespace-nowrap pr-2">{RESULT[d.result] || (d.inspected ? 'Inspected' : 'Not inspected yet')}</td><td className="whitespace-nowrap pr-2">{d.appt ? when(d.appt) : 'None picked'}</td>
                        <td className="whitespace-nowrap pr-2">{d.rep || '—'}</td><td className={c}>{t}{d.status && <div className="font-normal text-slate-400">{d.status}</div>}</td>
                      </tr>) })}</tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </Person>) })}
    </>
  )
}

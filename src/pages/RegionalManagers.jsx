import { useEffect, useState, Fragment } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase.js'
import { teamLabel, ZONE_COLORS } from '../lib/zones.js'
import ManagerPayReport from '../components/ManagerPayReport.jsx'
import InspectionPayReport from '../components/InspectionPayReport.jsx'
import WilliamPayCard from '../components/WilliamPayCard.jsx'
import HarvesterPayCard, { HarvesterReportCard } from '../components/HarvesterPayCard.jsx'
import HangerPayCard, { HangerReportCard, ScoutReportCard } from '../components/FieldReportCards.jsx'
import RepNoShowChargesCard from '../components/RepNoShowChargesCard.jsx'
import BtrCommissionReport from '../components/BtrCommissionReport.jsx'
import PresentationActivity from '../components/PresentationActivity.jsx'
import RepAttendance from '../components/RepAttendance.jsx'
import NealPayCard from '../components/NealPayCard.jsx'
import InspectionLookup from '../components/InspectionLookup.jsx'
import CompanyCalendar from '../components/CompanyCalendar.jsx'
import ApptOpenings from '../components/ApptOpenings.jsx'
import MailResponseReport from '../components/MailResponseReport.jsx'
import CompAgreementAudit from '../components/CompAgreementAudit.jsx'
import GoogleActivity from '../components/GoogleActivity.jsx'

// Admin hub for the regional-manager program. One place to grab any
// manager's private dashboard link ("where do I go again?") and to see,
// at a glance, every tool we build for them and whether each manager's
// configurable piece (Zone Zoom URL) is filled in.
//
// This page is read-only on purpose. The URLs themselves are edited on
// Active Reps → Edit Info (the manager record is the source of truth);
// here we just surface what's set and link out to fix what isn't.

// Everything a manager gets on their /regional-manager/:token dashboard.
// The three "configurable" tools map to admin-set URL columns; the rest
// are always on and need no setup.
const TOOLS = [
  { icon: '📹', name: 'Join Zone Zoom', field: 'manager_zoom_url',
    desc: "One tap into their zone's daily 9:30 AM sales-training room." },
  { icon: '👔', name: 'Managers Meeting', field: null,
    desc: 'One-tap join for the company managers meeting (Mon–Thu 8:30 AM ET). Same link for every manager. Always on.' },
  { icon: '✉️', name: 'Message your team', field: null,
    desc: 'Pick one, several, or all of their reps and text them; each reply lands in Team Replies. Always on.' },
  { icon: '📄', name: 'Roof Inspection Records', field: null,
    desc: 'Their deal board — Pending Signatures, per-deal status, Push to Job Nimbus. Auto-linked by zone (no setup). Always on.' },
  { icon: '🗺️', name: 'Zone Map', field: null,
    desc: 'Map of every rep in their zone, pinned by home address. Always on.' },
  { icon: '📣', name: 'Team Broadcast', field: null,
    desc: 'Text the whole zone. Reps can reply — replies land in Team Replies and the manager gets a heads-up text. Always on.' },
  { icon: '💬', name: 'Team Replies', field: null,
    desc: 'Inbox of rep replies, grouped per rep, with reply-from-here. Mirrored from GoHighLevel every minute. Always on.' },
  { icon: '👥', name: 'Roster + Edit info', field: null,
    desc: 'See their active reps, edit a rep’s phone / email / home address (office auto-texted the change), and mark anyone departed. Always on.' },
]

const CONFIG_TOOLS = TOOLS.filter((t) => t.field)

// CCG functions origin (same one the per-manager dashboard uses).
const LB_ORIGIN = 'https://free-roof-inspections.netlify.app/.netlify/functions/'

// These reports only answer someone signed in here (Nikki asked, Neal 2026-12-29), so each request carries the sign-in
// that opened this page. It goes in a header, never in the address. If the CCG side isn't updated yet the browser refuses
// the header, so it asks once more the old way.
const report = async (path, opts = {}) => {
  let cred = ''
  try { cred = sessionStorage.getItem('rm_admin_ok_pin') || '' } catch { /* private mode */ }
  try { return await fetch(LB_ORIGIN + path, { ...opts, headers: { ...opts.headers, 'X-Signin': cred } }) }
  catch { return fetch(LB_ORIGIN + path, opts) }
}

// "Go back" label for review_availability. When the homeowner is open to
// MULTIPLE days, collapse to the FIRST AVAILABLE upcoming day at that hour (ET) —
// matches the JN go-back task rule. A single preferred day is left as entered.
function firstAvailableGoBack(s) {
  if (!s) return s
  const [daysPart, timePart] = String(s).split(' · ').map((x) => (x || '').trim())
  if (!timePart) return s
  const tm = timePart.match(/(\d+)\s*(am|pm)/i)
  if (!tm) return s
  let hour = parseInt(tm[1], 10) % 12; if (/pm/i.test(tm[2])) hour += 12
  const WMAP = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 }
  const days = /any/i.test(daysPart)
    ? [0, 1, 2, 3, 4, 5, 6]
    : daysPart.split(',').map((d) => WMAP[d.trim().slice(0, 3).toLowerCase()]).filter((x) => x != null)
  if (days.length <= 1) return s
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', hour12: false })
  const now = Date.now()
  for (let d = 0; d < 14; d++) {
    const p = {}; for (const x of fmt.formatToParts(new Date(now + d * 864e5))) p[x.type] = x.value
    const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday]
    if (!days.includes(wd)) continue
    if (d === 0 && Number(p.hour) >= hour) continue
    const h12 = (hour % 12) || 12, ap = hour >= 12 ? 'PM' : 'AM'
    return `${p.weekday} ${p.month}/${p.day} · ${h12} ${ap}`
  }
  return s
}

// Human date range from a report's { start, end } (end is exclusive — the last
// second of the period — so it formats to the final included day in ET).
const fmtRange = (range) => {
  if (!range) return ''
  const f = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })
  return `${f(range.start)} – ${f(range.end)}`
}

export default function RegionalManagers() {
  const [managers, setManagers] = useState(null)
  const [error, setError] = useState(null)

  const [visits, setVisits] = useState({})

  useEffect(() => {
    load()
  }, [])

  async function load() {
    const { data, error } = await supabase
      .from('trainees')
      .select(
        'id, first_name, last_name, phone, managed_region, manager_access_token, manager_link_sent_at, manager_zoom_url',
      )
      .not('managed_region', 'is', null)
      .order('managed_region', { ascending: true })
    if (error) {
      setError(error.message)
      return
    }
    setManagers(data || [])
    loadVisits()
  }

  // Dashboard usage — are they actually opening it? One row per SESSION (see
  // sql/manager_dashboard_visits.sql); regional-manager-api won't log a second
  // visit inside 30 minutes, so this is "times they came back", not page loads.
  async function loadVisits() {
    const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)
    const { data, error } = await supabase
      .from('manager_dashboard_visits')
      .select('manager_id, et_day, visited_at')
      .gte('et_day', since)
    if (error) return                       // table not created yet → just don't show it
    const etToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
    const d7 = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10)
    const by = {}
    for (const r of (data || [])) {
      const v = (by[r.manager_id] = by[r.manager_id] || { today: 0, week: 0, month: 0, days7: new Set(), last: null })
      v.month++
      if (r.et_day === etToday) v.today++
      if (r.et_day >= d7) { v.week++; v.days7.add(r.et_day) }
      if (!v.last || r.visited_at > v.last) v.last = r.visited_at
    }
    setVisits(by)
  }

  return (
    <div>
      <header className="mb-6">
        <h1 className="text-2xl font-bold text-brand-navy">Regional Managers</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-600">
          The control center for the regional-manager program. Grab any manager's private
          dashboard link, and see every tool they have plus what still needs setting up. Edit the
          URLs themselves on{' '}
          <Link to="/active-reps" className="font-semibold text-brand-navy underline">
            Active sales reps
          </Link>{' '}
          → Edit Info.
        </p>
      </header>

      <div className="mb-4"><InspectionLookup /></div>

      <ApptOpenings />

      <PayReports />
      <GoogleActivity />{/* 🔎 Google Ads booking page tracker (Neal, 2026-12-21) */}
      <HarvesterReportSection />
      <ReportSection name="scout" title="🧭 Scout's Report Card" tone="border-sky-700" bar="bg-sky-700"><ScoutReportCard /></ReportSection>
      <ReportSection name="hanger" title="🚪 Hanger's Report Card" tone="border-orange-700" bar="bg-orange-700"><HangerReportCard /></ReportSection>
      <YearCompare />
      <InspSigningsAverage />
      <PresentationActivity />
      <RepAttendance />
      <CompanyCalendar />

      <CompAgreementAudit />

      <MailResponseReport />

      {/* Contest Report (points audit) hidden from this page (Neal, 2026-10-12). Still on each manager's dashboard. */}

      <ResultsFollowups />

      <AllDealsToFix />

      <PendingToSales />

      <AllApptConversion />

      <AllNoSits />

      <SalesToInstall />

      <ToolsetReference />

      {error && (
        <div className="mt-6 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
      )}

      {managers === null ? (
        <p className="mt-6 text-sm text-slate-400">Loading managers…</p>
      ) : managers.length === 0 ? (
        <p className="mt-6 text-sm text-slate-500">
          No regional managers yet. Assign one on Active sales reps.
        </p>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
          {managers.map((m) => (
            <ManagerCard key={m.id} m={m} usage={visits[m.id]} />
          ))}
        </div>
      )}
    </div>
  )
}

// Sales trends by week — a collapsible line graph. Overlays up to four
// toggleable series (IQ / Harvested / BTR / Insulation-Radiant Barrier) so a
// manager can compare how each is trending. Data: CCG admin-sales-metrics.
const TREND_SERIES = [
  { key: 'all', label: 'All sales', color: '#334155' },
  { key: 'iq', label: 'IQ sales', color: '#2563eb' },
  { key: 'harvested', label: 'Harvested', color: '#16a34a' },
  { key: 'btr', label: 'BTR sales', color: '#ea580c' },
  { key: 'irb', label: 'Insulation / RB', color: '#7c3aed' },
]
const TREND_BY_KEY = Object.fromEntries(TREND_SERIES.map((s) => [s.key, s]))
const YEAR_PALETTE = ['#94a3b8', '#2563eb', '#16a34a', '#f59e0b', '#7c3aed', '#ec4899']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
// Compact value formatter — counts as-is, dollars as $12k / $1.2M.
const fmtVal = (v, unit) => {
  if (v == null) return '—'
  if (unit !== 'dollars') return String(v)
  if (v >= 1e6) return '$' + (v / 1e6).toFixed(v >= 1e7 ? 0 : 1) + 'M'
  if (v >= 1e3) return '$' + Math.round(v / 1e3) + 'k'
  return '$' + Math.round(v)
}
function SalesTrend() {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState('trend')     // 'trend' | 'yoy' | 'zone'
  const [range, setRange] = useState('year')    // 'year' | 'all' (trend & zone)
  const [unit, setUnit] = useState('count')     // 'count' | 'dollars'
  const [bucket, setBucket] = useState('week')  // 'week' | 'month' (trend & zone)
  const [active, setActive] = useState({ all: true, iq: true, harvested: true, btr: true, irb: true })
  const [soloMetric, setSoloMetric] = useState('all') // yoy & zone: one metric to compare
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')
  const [hoverI, setHoverI] = useState(null)

  const single = mode !== 'trend'   // yoy & zone show one metric, lines are years/zones

  const load = async (m = mode, r = range, b = bucket) => {
    const params = m === 'yoy'
      ? 'range=all&bucket=month'                                   // yoy is always all-time monthly
      : `range=${r}&bucket=${b}${m === 'zone' ? '&by=zone' : m === 'region' ? '&by=region' : ''}`
    setLoading(true); setErr(''); setHoverI(null)
    try {
      const res = await fetch(`${LB_ORIGIN}admin-sales-metrics?${params}`)
      const d = await res.json()
      if (d && d.ok) setData(d); else setErr(d?.error || 'Could not load.')
    } catch { setErr('Network error.') }
    setLoading(false)
  }
  const toggleOpen = () => { const willOpen = !open; setOpen(willOpen); if (willOpen && !data) load(mode, range, bucket) }
  const pickMode = (m) => { setMode(m); load(m, range, bucket) }
  const pickRange = (r) => { setRange(r); load(mode, r, bucket) }
  const pickBucket = (b) => { setBucket(b); load(mode, range, b) }

  const src = data?.[unit] || {}   // count{} or dollars{}

  // Build the x-axis labels + the lines, depending on the mode.
  let xLabels, lines
  if (mode === 'yoy') {
    // Year-over-year: 12 months across, one line per year, for one metric.
    xLabels = MONTHS
    const mv = src[soloMetric] || []
    const byYear = {}
    ;(data?.weeks || []).forEach((w, i) => {
      const yr = w.key.slice(0, 4), mi = +w.key.slice(5, 7) - 1
      ;(byYear[yr] = byYear[yr] || Array(12).fill(null))[mi] = mv[i]
    })
    lines = Object.keys(byYear).sort().map((yr, idx) => ({
      id: yr, label: yr, color: YEAR_PALETTE[idx % YEAR_PALETTE.length], values: byYear[yr],
    }))
  } else if (mode === 'zone' || mode === 'region') {
    // By zone (selling TEAM) or by region (property LOCATION in FL): one line
    // per zone/region, for one metric, over the timeline.
    xLabels = (data?.weeks || []).map((w) => w.label)
    const zones = data?.zones || {}
    const ZORDER = ['Zone 1', 'Zone 2', 'Zone 3', 'Zone 4']
    const REGION_LABEL = { 'Zone 1': 'North FL', 'Zone 2': 'Tampa / Central', 'Zone 3': 'West Coast / SW', 'Zone 4': 'Southeast', 'Unknown': 'Unknown' }
    lines = Object.keys(zones)
      .filter((z) => !(mode === 'region' && z === 'Unknown'))   // tiny bucket — hide from the geo view
      .sort((a, b) => (ZORDER.indexOf(a) + 1 || 99) - (ZORDER.indexOf(b) + 1 || 99))
      .map((z) => ({ id: z, label: mode === 'region' ? (REGION_LABEL[z] || z) : (teamLabel(z) || z), color: ZONE_COLORS[z]?.deep || '#64748b', values: zones[z]?.[unit]?.[soloMetric] || [] }))
  } else {
    // Timeline: the toggled metrics, week or month across.
    xLabels = (data?.weeks || []).map((w) => w.label)
    lines = TREND_SERIES.filter((s) => active[s.key]).map((s) => ({
      id: s.key, label: s.label, color: s.color, values: src[s.key] || [],
    }))
  }
  const n = xLabels.length
  const max = Math.max(1, ...lines.flatMap((l) => l.values.filter((v) => v != null)))

  // geometry
  const W = 780, H = 300, padL = unit === 'dollars' ? 52 : 30, padR = 14, padT = 12, padB = 30
  const plotW = W - padL - padR, plotH = H - padT - padB
  const xAt = (i) => padL + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW)
  const yAt = (v) => padT + plotH - (v / max) * plotH
  const yTicks = [0, Math.ceil(max / 2), max]
  const labelEvery = mode === 'yoy' ? 1 : (n > 26 ? Math.ceil(n / 12) : n > 13 ? 2 : 1)

  return (
    <section className="mb-6">
      <button type="button" onClick={toggleOpen}
        className="w-full rounded-lg bg-[#4f46e5] px-4 py-3 text-left font-semibold text-white shadow hover:opacity-95">
        📈 Sales trends {open ? '▾' : '▸'}
        <div className="text-xs font-normal opacity-90">
          Trends by metric · year-over-year · or by zone — toggle lines to compare. Tap to {open ? 'hide' : 'open'}.
        </div>
      </button>

      {open && (
        <div className="mt-3 rounded-lg border border-slate-200 bg-white p-4">
          {/* controls */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {TREND_SERIES.map((s) => {
                const on = single ? soloMetric === s.key : active[s.key]
                const tot = (src[s.key] || []).reduce((a, b) => a + (b || 0), 0)
                return (
                  <button key={s.key} type="button"
                    onClick={() => (single ? setSoloMetric(s.key) : setActive((p) => ({ ...p, [s.key]: !p[s.key] })))}
                    className="flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold"
                    style={{ borderColor: on ? s.color : '#e2e8f0', background: on ? s.color : '#fff', color: on ? '#fff' : '#94a3b8' }}>
                    <span className="inline-block h-2 w-2 rounded-full" style={{ background: on ? '#fff' : s.color }} />
                    {s.label}{data ? ` (${fmtVal(tot, unit)})` : ''}
                  </button>
                )
              })}
            </div>
            <div className="flex flex-wrap gap-3">
              <div className="flex gap-1">
                {[['trend', 'Trends'], ['yoy', 'Year / year'], ['zone', 'By zone'], ['region', 'By region']].map(([k, lbl]) => (
                  <button key={k} type="button" onClick={() => pickMode(k)}
                    className={'rounded-full px-3 py-1 text-xs font-semibold ' + (mode === k ? 'bg-[#4f46e5] text-white' : 'bg-slate-100 text-slate-600')}>
                    {lbl}
                  </button>
                ))}
              </div>
              <div className="flex gap-1">
                {[['count', '# Deals'], ['dollars', '$ Revenue']].map(([k, lbl]) => (
                  <button key={k} type="button" onClick={() => setUnit(k)}
                    className={'rounded-full px-3 py-1 text-xs font-semibold ' + (unit === k ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600')}>
                    {lbl}
                  </button>
                ))}
              </div>
              {mode !== 'yoy' && (
                <div className="flex gap-1">
                  {[['week', 'Weekly'], ['month', 'Monthly']].map(([k, lbl]) => (
                    <button key={k} type="button" onClick={() => pickBucket(k)}
                      className={'rounded-full px-3 py-1 text-xs font-semibold ' + (bucket === k ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600')}>
                      {lbl}
                    </button>
                  ))}
                </div>
              )}
              {mode !== 'yoy' && (
                <div className="flex gap-1">
                  {[['year', 'This year'], ['all', 'All time']].map(([k, lbl]) => (
                    <button key={k} type="button" onClick={() => pickRange(k)}
                      className={'rounded-full px-3 py-1 text-xs font-semibold ' + (range === k ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600')}>
                      {lbl}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* legend — lines are years (yoy) or zones (zone) */}
          {single && !loading && lines.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-3 text-xs font-semibold text-slate-600">
              {lines.map((l) => (
                <span key={l.id} className="flex items-center gap-1.5">
                  <span className="inline-block h-1.5 w-5 rounded-full" style={{ background: l.color }} />{l.label}
                </span>
              ))}
            </div>
          )}

          {err && <div className="text-xs text-red-600">{err}</div>}
          {loading ? (
            <div className="flex h-56 items-center justify-center text-sm text-slate-400">Loading…</div>
          ) : n === 0 ? (
            <div className="flex h-56 items-center justify-center text-sm text-slate-400">No data.</div>
          ) : (
            <div className="relative">
              <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block' }}>
                {yTicks.map((t, i) => (
                  <g key={i}>
                    <line x1={padL} y1={yAt(t)} x2={W - padR} y2={yAt(t)} stroke="#eef2f7" strokeWidth="1" />
                    <text x={padL - 5} y={yAt(t) + 3} textAnchor="end" fontSize="10" fill="#94a3b8">{fmtVal(t, unit)}</text>
                  </g>
                ))}
                {xLabels.map((lbl, i) => (i % labelEvery === 0 ? (
                  <text key={i} x={xAt(i)} y={H - 9} textAnchor="middle" fontSize="9.5" fill="#94a3b8">{lbl}</text>
                ) : null))}
                {hoverI != null && <line x1={xAt(hoverI)} y1={padT} x2={xAt(hoverI)} y2={padT + plotH} stroke="#cbd5e1" strokeWidth="1" strokeDasharray="3 3" />}
                {lines.map((l) => {
                  const pts = l.values.map((v, i) => (v == null ? null : `${xAt(i)},${yAt(v)}`)).filter(Boolean).join(' ')
                  return (
                    <g key={l.id}>
                      <polyline points={pts} fill="none" stroke={l.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                      {n <= 40 && l.values.map((v, i) => (v == null ? null : <circle key={i} cx={xAt(i)} cy={yAt(v)} r={hoverI === i ? 3.5 : 2} fill={l.color} />))}
                    </g>
                  )
                })}
                {xLabels.map((lbl, i) => (
                  <rect key={i} x={xAt(i) - (plotW / Math.max(n, 1)) / 2} y={padT} width={plotW / Math.max(n, 1)} height={plotH}
                    fill="transparent" onMouseEnter={() => setHoverI(i)} onMouseLeave={() => setHoverI(null)} />
                ))}
              </svg>
              {hoverI != null && (
                <div className="pointer-events-none absolute z-10 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs text-white shadow-lg"
                  style={{ left: `${(xAt(hoverI) / W) * 100}%`, top: 0, transform: 'translate(-50%,-6px)' }}>
                  <div className="font-semibold">
                    {mode === 'yoy'
                      ? `${xLabels[hoverI]} · ${TREND_BY_KEY[soloMetric].label}`
                      : `${bucket === 'month' ? xLabels[hoverI] : 'Week of ' + xLabels[hoverI]}${(mode === 'zone' || mode === 'region') ? ' · ' + TREND_BY_KEY[soloMetric].label : ''}`}
                  </div>
                  {lines.filter((l) => l.values[hoverI] != null).map((l) => (
                    <div key={l.id} className="flex items-center gap-1.5">
                      <span className="inline-block h-2 w-2 rounded-full" style={{ background: l.color }} />
                      {l.label}: <b>{fmtVal(l.values[hoverI], unit)}</b>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {data?.truncated && <div className="mt-2 text-[11px] text-amber-600">⚠ Large history — some older weeks may be capped.</div>}
        </div>
      )}
    </section>
  )
}

// "Inspection done — go back to review results." When a rep signs a free
// inspection they ask the homeowner the best day/time to come back and go over
// the results (review_availability). Once inspected, this lists every deal the
// rep still needs to go back on, by zone → rep, with that day/time. Drops off
// once the rep has gone back and handled it. (CCG all-results-followups.)
function ResultsFollowups() {
  const [loading, setLoading] = useState(false)
  const [data, setData] = useState(null)
  const [openZones, setOpenZones] = useState(() => new Set())
  const toggleZone = (z) => setOpenZones((s) => { const n = new Set(s); n.has(z) ? n.delete(z) : n.add(z); return n })
  const [openRep, setOpenRep] = useState(null)
  const [err, setErr] = useState('')
  const load = async () => {
    setLoading(true); setErr('')
    try {
      const res = await fetch(LB_ORIGIN + 'all-results-followups')
      const d = await res.json()
      if (d && d.ok) { setData(d); setOpenZones(new Set()); setOpenRep(null) }
      else setErr(d?.error || 'Could not load.')
    } catch { setErr('Network error.') }
    setLoading(false)
  }
  const BADGE = { damage: ['BTPA', 'bg-rose-100 text-rose-700'], no_damage: ['ND', 'bg-emerald-100 text-emerald-700'], retail: ['BTR', 'bg-amber-100 text-amber-700'] }
  const fmtDate = (iso) => { try { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) } catch { return '' } }
  return (
    <section className="mb-6">
      <button type="button" onClick={load} disabled={loading}
        className="w-full rounded-lg bg-[#0e7490] px-4 py-3 text-left font-semibold text-white shadow hover:opacity-95 disabled:opacity-60">
        🔁 Go back to review results{data ? ` (${data.total})` : ''}
        <div className="text-xs font-normal opacity-90">
          {loading ? 'Loading…' : `Inspected deals whose homeowner picked a best day/time to go over results — the rep hasn't gone back yet. By zone → rep. Tap to ${data ? 'refresh' : 'load'}.`}
        </div>
      </button>
      {err && <div className="mt-2 text-xs text-red-600">{err}</div>}
      {data && (
        <div className="mt-3 space-y-3">
          {data.zones.length === 0 ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">✅ No pending result-review visits right now.</div>
          ) : data.zones.map((z) => {
            const zoneOpen = openZones.has(z.zone)
            return (
              <div key={z.zone} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                <button type="button" onClick={() => { toggleZone(z.zone); setOpenRep(null) }}
                  className="flex w-full items-center justify-between gap-3 p-3 text-left"
                  style={{ background: (ZONE_COLORS[z.zone]?.light) || '#f8fafc' }}>
                  <span className="flex items-center gap-2">
                    <span className="font-bold" style={{ color: (ZONE_COLORS[z.zone]?.deep) || '#0f172a' }}>{teamLabel(z.zone) || z.zone}</span>
                    <span className="text-xs text-slate-500">{z.zone}</span>
                  </span>
                  <span className="text-sm text-slate-700"><span className="font-bold text-[#0e7490]">{z.count}</span> to visit {zoneOpen ? '▾' : '▸'}</span>
                </button>
                {zoneOpen && (
                  <div className="space-y-2 border-t border-slate-100 p-3">
                    {z.reps.map((r) => {
                      const key = `${z.zone}|${r.rep}`
                      const repOpen = openRep === key
                      return (
                        <div key={key} className="rounded-lg border border-slate-200">
                          <button type="button" onClick={() => setOpenRep(repOpen ? null : key)}
                            className="flex w-full items-center justify-between p-3 text-left">
                            <span className="font-semibold text-slate-800">{r.rep}</span>
                            <span className="text-sm text-slate-600"><span className="font-bold text-[#0e7490]">{r.deals.length}</span> to visit {repOpen ? '▾' : '▸'}</span>
                          </button>
                          {repOpen && (
                            <div className="space-y-2 border-t border-slate-100 p-3">
                              {r.deals.map((dl, i) => {
                                const [label, cls] = BADGE[dl.result] || [dl.result, 'bg-slate-100 text-slate-700']
                                return (
                                  <div key={i} className="rounded bg-slate-50 p-2.5">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-semibold text-slate-800">{dl.homeowner}</span>
                                      <span className={'rounded px-1.5 py-0.5 text-[10px] font-bold ' + cls}>{label}</span>
                                    </div>
                                    <div className="mt-1 text-sm font-bold text-[#0e7490]">🗓 Go over results: {firstAvailableGoBack(dl.review_availability)}</div>
                                    {dl.address && <div className="text-xs text-slate-500">📍 {dl.address}</div>}
                                    <div className="text-[11px] text-slate-400">Inspected {fmtDate(dl.inspected_at)}{dl.mobile ? ` · 📞 ${dl.mobile}` : ''}</div>
                                  </div>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

// Company-wide "needs to be fixed" — every flagged JN sale across ALL
// zones, grouped by region → rep → deal. Same scan + checklist as the
// per-manager "Deals need to be fixed" button and the morning audit
// (CCG all-deals-to-fix → _sales-audit.js). Admin-only view at the top of
// this hub so the whole company's data-hygiene backlog is one tap away.
function AllDealsToFix() {
  const [loading, setLoading] = useState(false)
  const [data, setData] = useState(null) // { zones, total_flagged } | null
  const [openZones, setOpenZones] = useState(() => new Set())
  const toggleZone = (z) => setOpenZones((s) => { const n = new Set(s); n.has(z) ? n.delete(z) : n.add(z); return n })
  const [openRep, setOpenRep] = useState(null) // `${zone}|${rep}`
  const [err, setErr] = useState('')

  const load = async () => {
    setLoading(true); setErr('')
    try {
      const res = await fetch(LB_ORIGIN + 'all-deals-to-fix')
      const d = await res.json()
      if (d && d.ok) { setData(d); setOpenZones(new Set()); setOpenRep(null) }
      else setErr(d?.error || 'Could not load.')
    } catch { setErr('Network error.') }
    setLoading(false)
  }

  return (
    <section className="mb-6">
      <button
        type="button"
        onClick={load}
        disabled={loading}
        className="w-full rounded-lg bg-[#b8324f] px-4 py-3 text-left font-semibold text-white shadow hover:opacity-95 disabled:opacity-60"
      >
        🛠 All JN sales that need to be fixed{data ? ` (${data.total_flagged})` : ''}
        <div className="text-xs font-normal opacity-90">
          {loading
            ? 'Checking JobNimbus…'
            : `Every zone's sales (since June 1) with missing/wrong info, grouped by region — stays until fixed. Tap to ${data ? 'refresh' : 'load'}.`}
        </div>
      </button>

      {err && <div className="mt-2 text-xs text-red-600">{err}</div>}

      {data && (
        <div className="mt-3 space-y-3">
          {data.zones.length === 0 ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">
              ✅ All clean — nothing to fix company-wide since June 1.
            </div>
          ) : (
            data.zones.map((z) => {
              const zoneOpen = openZones.has(z.zone)
              return (
                <div key={z.zone} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <button
                    type="button"
                    onClick={() => { toggleZone(z.zone); setOpenRep(null) }}
                    className="flex w-full items-center justify-between gap-3 p-3 text-left"
                    style={{ background: (ZONE_COLORS[z.zone]?.light) || '#f8fafc' }}
                  >
                    <span className="flex items-center gap-2">
                      <span className="font-bold" style={{ color: (ZONE_COLORS[z.zone]?.deep) || '#0f172a' }}>
                        {teamLabel(z.zone) || z.zone}
                      </span>
                      <span className="text-xs text-slate-500">{z.zone}</span>
                    </span>
                    <span className="text-sm text-slate-700">
                      <span className="font-bold text-[#b8324f]">{z.count}</span> deal{z.count === 1 ? '' : 's'} {zoneOpen ? '▾' : '▸'}
                    </span>
                  </button>

                  {zoneOpen && (
                    <div className="space-y-2 border-t border-slate-100 p-3">
                      {z.reps.map((r) => {
                        const key = `${z.zone}|${r.rep}`
                        const repOpen = openRep === key
                        return (
                          <div key={key} className="rounded-lg border border-slate-200">
                            <button
                              type="button"
                              onClick={() => setOpenRep(repOpen ? null : key)}
                              className="flex w-full items-center justify-between p-3 text-left"
                            >
                              <span className="font-semibold text-slate-800">{r.rep}</span>
                              <span className="text-sm text-slate-600">
                                <span className="font-bold text-amber-600">{r.count}</span> deal{r.count === 1 ? '' : 's'} {repOpen ? '▾' : '▸'}
                              </span>
                            </button>
                            {repOpen && (
                              <div className="space-y-2 border-t border-slate-100 p-3">
                                {r.deals.map((dl, i) => (
                                  <div key={i} className="rounded bg-slate-50 p-2">
                                    <div className="text-sm font-bold text-slate-900">{dl.customer}</div>
                                    <div className="text-[11px] text-slate-500">
                                      {dl.address}{dl.sold ? ` · sold ${dl.sold}` : ''}
                                    </div>
                                    {dl.missing.map((m, j) => (
                                      <div key={'m' + j} className="text-xs text-amber-700">• Missing: {m}</div>
                                    ))}
                                    {dl.errors.map((e, j) => (
                                      <div key={'e' + j} className="text-xs text-red-600">• Wrong: {e}</div>
                                    ))}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      )}
    </section>
  )
}

// Company-wide "No-sits to re-book" — every team's no-sit backlog (JN jobs
// the homeowner didn't sit), grouped by region -> rep -> deal, PLUS a
// progress report. The office freezes "today's numbers" as a benchmark with
// one tap, then sees per team + company-wide how many they started with,
// how many moved off the list (re-booked), and how many were added since.
// Backed by the CCG all-no-sits function.
// Company-wide Appointments → Sales conversion, grouped zone → rep, with
// Radiant Barrier / Insulation attach rates. Period toggle (week/last/month).
// Drill-down: one row per DEAL (merging a deal that both had its appointment
// AND closed this period, so it doesn't look double-counted).
function mergeDeals(details) {
  const byDeal = new Map()
  for (const d of (details || [])) {
    const k = (d.customer || '') + '|' + (d.address || '')
    const e = byDeal.get(k) || { customer: d.customer, address: d.address, cat: d.cat, status: d.status, source: d.source, result: d.result, location: d.location, apptDate: d.apptDate, sold: d.sold, start: d.start, pitch: d.pitch, roofrStatus: d.roofrStatus, rb: d.rb, ins: d.ins, fromAssigned: d.fromAssigned, isReset: d.isReset, jnids: new Set(), appt: false, sale: false, unstatused: false, amt: 0 }
    e.apptDate = d.apptDate || e.apptDate; e.sold = d.sold || e.sold; e.start = d.start || e.start; e.pitch = d.pitch || e.pitch; e.roofrStatus = d.roofrStatus || e.roofrStatus; e.rb = e.rb || d.rb; e.ins = e.ins || d.ins; e.source = d.source || e.source; e.result = d.result || e.result; e.location = (d.location != null ? d.location : e.location); e.fromAssigned = e.fromAssigned || d.fromAssigned; e.isReset = e.isReset || d.isReset
    if (d.jnid) e.jnids.add(d.jnid)
    if (d.jnid && (d.kind === 'sale' || !e.jnid)) e.jnid = d.jnid   // the job the JN link + Start Date fix act on (the sale's, when there is one)
    if (d.kind === 'sale') { e.sale = true; e.amt = d.amt || 0; e.status = d.status; e.cat = d.cat }
    // 'unstatused' = the appointment date passed with nobody recording what
    // happened. It IS an appointment and shows as one here — it just doesn't
    // count in the totals until the rep statuses it. The ⚠ flag marks it.
    else if (d.kind === 'unstatused') { e.appt = true; e.unstatused = true; if (!e.sale) { e.status = d.status; e.cat = d.cat } }
    else { e.appt = true; if (!e.sale) { e.status = d.status; e.cat = d.cat } }
    byDeal.set(k, e)
  }
  const arr = [...byDeal.values()]
  arr.forEach((e) => { e.dupCount = e.jnids.size })   // >1 distinct JN job on same contact = duplicates to merge
  return arr.sort((a, b) => (a.sale === b.sale ? 0 : a.sale ? -1 : 1))
}
// JN data-hygiene checks behind the ⚠ flag (per merged deal).
const fixWeekStart = (s) => { const x = new Date(s); if (isNaN(x)) return null; x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.getTime() }  // Monday of that week
const fixStartBad = (e) => { if (!e.sale) return false; if (!e.apptDate) return false; if (!e.start) return true; if (e.isReset) return false; const a = fixWeekStart(e.apptDate), s = fixWeekStart(e.start); return a == null || s == null ? false : a !== s }  // Start Date only matters for SOLD deals (JN buckets sold by Start Date = Sold week). A sit/no-sale's date_start is meaningless, so never flag it. Then: blank start, or a DIFFERENT week than the sold week — but a RESET legitimately sits later, so don't flag those
const fixApptPast = (e) => { if (!e.apptDate) return false; const d = new Date(e.apptDate); if (isNaN(d)) return false; const t = new Date(); t.setHours(0, 0, 0, 0); return d < t }
const fixNotStatused = (e) => fixApptPast(e) && ['appointment scheduled', 'reset appointment'].includes(String(e.status || '').toLowerCase().trim())
// A Damage / No-Damage inspection that SOLD is almost certainly a retail roof
// sale still parked in the Insurance location (we don't auto-move those). Flag it
// so the rep moves the JN location to Retail — then it counts as BTR, not Co.
// ...unless the JN location is ALREADY Retail (1) — then it's been moved and is fine.
// (location 1 = Retail, 3 = Insurance; null/unset still flags so it gets set.)
const fixNeedsRetailLoc = (e) => !!(e.sale && (e.result === 'damage' || e.result === 'no_damage') && e.location !== 1)
// A back-to-retail deal (inspections.result = retail) still sitting at the
// "Sit Sold Insp" JN status never got re-statused after the revert — flag it.
const fixStuckSitSold = (e) => e.result === 'retail' && String(e.status || '').toLowerCase().trim() === 'sit sold insp'
// A back-to-retail deal IS a first retail appointment (not a reset), so its JN
// Start Date must be set = the appointment date — same as any retail sale. Flag
// a blank/mismatched Start Date on these even though they aren't "sold" yet.
const fixBtrNeedsStart = (e) => fixStuckSitSold(e) && !!e.apptDate && (!e.start || fixWeekStart(e.apptDate) !== fixWeekStart(e.start))
const fixReasonsFor = (e) => [e.fromAssigned && 'no Sales Rep set (only Assigned)', fixStartBad(e) && (e.start ? 'Start date in a different week than the appt' : 'no Start date'), fixBtrNeedsStart(e) && (e.start ? 'Start date must match the appointment date' : 'no Start date — set it to the appointment date'), fixNotStatused(e) && 'appointment past but never statused', fixStuckSitSold(e) && 'sent back to retail but still “Sit Sold Insp” — re-status it in JN', fixNeedsRetailLoc(e) && 'sold a Damage/No-Damage deal — if retail, change the JN location to Retail', e.dupCount > 1 && (e.dupCount + ' jobs on this contact — merge in JN')].filter(Boolean)
function repFixCount(details) { return mergeDeals(details).filter((e) => fixReasonsFor(e).length).length }
function ApptDetail({ details }) {
  const [openFix, setOpenFix] = useState(null) // row whose fix-reasons are expanded (tap the ⚠ — works on iPad/touch)
  // 📅 FIX THE START DATE HERE (Neal, 2026-10-12): a red Start Date gets a button that sets it to the Sold Date in
  // JobNimbus (admin PIN); every row links to the job in JobNimbus.
  const [fixed, setFixed] = useState({})   // jnid → 'saving' | 'M/D/YYYY' (done) | { error }
  const callFixStart = (jnid) => {
    let pin = ''
    try { pin = sessionStorage.getItem('rm_admin_ok_pin') || '' } catch { /* */ }
    if (!pin) { pin = window.prompt('Admin PIN to change the Start Date in JobNimbus:') || ''; if (pin) { try { sessionStorage.setItem('rm_admin_ok_pin', pin) } catch { /* */ } } }
    return fetch('https://free-roof-inspections.netlify.app/.netlify/functions/manager-records-api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'fix-start-date', pin, jnid }) }).then((r) => r.json())
  }
  const fixStart = async (e) => {
    setFixed((f) => ({ ...f, [e.jnid]: 'saving' }))
    let d
    try { d = await callFixStart(e.jnid) } catch { d = { ok: false, error: 'Network error' } }
    if (d && /PIN/i.test(d.error || '')) { try { sessionStorage.removeItem('rm_admin_ok_pin') } catch { /* */ } }
    setFixed((f) => ({ ...f, [e.jnid]: d && d.ok ? (e.sold || 'fixed') : { error: (d && d.error) || 'Could not save' } }))
  }
  const list = mergeDeals(details)
  if (!list.length) return <div className="text-[11px] text-slate-400">No detail for this period.</div>
  const c = (kind, cat) => list.filter((e) => e[kind] && e.cat === cat).length
  const nFix = list.filter((e) => fixReasonsFor(e).length).length
  const TH = 'px-2 py-1 text-left font-semibold text-[9px] uppercase tracking-wide text-slate-400'
  const TD = 'px-2 py-1 align-top whitespace-nowrap'
  return (
    <div className="space-y-1">
      <div className="text-[10px] text-slate-500">
        <b>Appts</b> H{c('appt', 'harv')} · C{c('appt', 'comp')} · B{c('appt', 'btr')} = {list.filter((e) => e.appt).length}
        &nbsp;&nbsp;|&nbsp;&nbsp;<b>Sales</b> H{c('sale', 'harv')} · C{c('sale', 'comp')} · B{c('sale', 'btr')} = {list.filter((e) => e.sale).length}
        {nFix > 0 && <span className="ml-1 font-semibold text-amber-600">· ⚠ {nFix} need fixing in JN</span>}
      </div>
      <div className="overflow-x-auto rounded border border-slate-200">
        <table className="w-full border-collapse text-[11px]">
          <thead>
            <tr className="bg-slate-100">
              <th className={TH}>Type</th><th className={TH}>Bkt</th><th className={TH}>Customer</th><th className={TH}>Address</th>
              <th className={TH}>Source</th><th className={TH}>Status</th><th className={TH}>Appt</th><th className={TH}>Sold</th>
              <th className={TH}>Start</th><th className={TH + ' text-right'}>$</th><th className={TH}>Pitch</th>
              <th className={TH}>RB</th><th className={TH}>Insul</th><th className={TH}>Fix</th>
            </tr>
          </thead>
          <tbody>
            {list.map((e, i) => {
              const reasons = fixReasonsFor(e)
              return (
                <Fragment key={i}>
                <tr className={'border-t border-slate-100 ' + (reasons.length ? 'bg-amber-100' : '')}>
                  <td className={TD}>{e.appt && <span className="mr-1 rounded bg-slate-200 px-1 font-bold text-slate-600">APPT</span>}{e.sale && <span className="rounded bg-emerald-100 px-1 font-bold text-emerald-700">SALE</span>}</td>
                  <td className={TD + ' text-slate-500'}>{e.cat === 'comp' ? 'IQ' : (e.cat || '').toUpperCase()}</td>
                  <td className={TD + ' font-medium text-slate-700'}>{e.customer}{e.jnid && <a href={`https://app.jobnimbus.com/job/${e.jnid}`} target="_blank" rel="noreferrer" title="Open this job in JobNimbus" className="ml-1 rounded bg-sky-100 px-1 text-[9px] font-bold text-sky-700 hover:bg-sky-200">JN ↗</a>}{e.dupCount > 1 && <span title="More than one JN job on this contact — merge them in JobNimbus" className="ml-1 rounded bg-red-100 px-1 text-[9px] font-bold text-red-700">{e.dupCount} jobs</span>}</td>
                  <td className="px-2 py-1 align-top text-slate-500">{e.address || '—'}</td>
                  <td className={TD + ' text-slate-500'}>{e.source || '—'}</td>
                  <td className={TD + ((fixNotStatused(e) || fixStuckSitSold(e)) ? ' bg-red-100 font-semibold text-red-700' : ' text-slate-500')}>{e.status || '—'}</td>
                  <td className={TD + ' text-slate-500'}>{e.apptDate || '—'}</td>
                  <td className={TD + ' text-slate-500'}>{e.sale ? (e.sold || '—') : ''}</td>
                  {(() => {
                    const fx = fixed[e.jnid], done = typeof fx === 'string' && fx !== 'saving'
                    const bad = fixStartBad(e) && !done
                    return (
                      <td className={TD + (bad ? ' bg-red-100 font-semibold text-red-700' : done ? ' bg-emerald-50 font-semibold text-emerald-700' : ' text-slate-500')}>
                        {done ? `${fx} ✓` : (e.start || '—')}
                        {bad && e.sale && e.sold && e.jnid && (
                          <button type="button" disabled={fx === 'saving'} onClick={() => fixStart(e)} title={`Set the JobNimbus Start Date to the Sold Date (${e.sold})`}
                            className="ml-1 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white hover:bg-red-700 disabled:opacity-60">
                            {fx === 'saving' ? 'Saving…' : `Set to ${e.sold}`}</button>
                        )}
                        {fx && typeof fx === 'object' && <div className="text-[10px] font-semibold text-red-700">{fx.error}</div>}
                      </td>
                    )
                  })()}
                  <td className={TD + ' text-right font-medium text-slate-700'}>{e.sale ? '$' + (e.amt || 0).toLocaleString() : ''}</td>
                  <td className={TD}>{e.sale ? (e.pitch ? <span className="font-semibold text-slate-700">{e.pitch}</span> : (e.roofrStatus === 'no_pdf' ? <span className="font-semibold text-amber-600">NO ROOFR</span> : '—')) : ''}</td>
                  <td className={TD + ' text-center'}>{e.sale && e.rb ? <span className="font-bold text-sky-600">✓</span> : ''}</td>
                  <td className={TD + ' text-center'}>{e.sale && e.ins ? <span className="font-bold text-violet-600">✓</span> : ''}</td>
                  <td className={TD + ' text-center'} title={reasons.join('; ')}>{reasons.length ? <button type="button" onClick={() => setOpenFix(openFix === i ? null : i)} className="cursor-pointer text-base font-bold text-amber-600">⚠</button> : ''}</td>
                </tr>
                {openFix === i && reasons.length > 0 && (
                  <tr className="bg-amber-50">
                    <td colSpan={14} className="px-3 py-2">
                      <div className="flex items-center justify-between">
                        <div className="text-[11px] font-bold text-amber-700">Needs fixing in JobNimbus:</div>
                        <button type="button" onClick={() => setOpenFix(null)} className="text-[11px] font-bold text-slate-400">✕ close</button>
                      </div>
                      <ul className="mt-1 list-disc pl-5 text-[11.5px] leading-relaxed text-slate-700">
                        {reasons.map((r, ri) => <li key={ri}>{r}</li>)}
                      </ul>
                    </td>
                  </tr>
                )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// Company-wide "Sales → Install" — how long a deal takes to get on a roof, by
// what was sold (Neal, 2026-09-09: "reps say installs are taking too long — I
// just want to see the data for myself").
//
// MEDIAN LEADS, average sits beside it. A handful of jobs wait 300 days on
// insurance or PACE and drag the mean away from what a normal job looks like.
// The gap between the two IS the finding: mean >> median means a tail of stuck
// jobs, not slow crews.
function SalesToInstall() {
  const [loading, setLoading] = useState(false)
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [months, setMonths] = useState(12)
  const [openProduct, setOpenProduct] = useState(null)
  const [openMonth, setOpenMonth] = useState(null)
  const [showWaiting, setShowWaiting] = useState(false)
  // Default = oldest first, which is the question the list exists to answer.
  // Default: by zone, oldest first inside each zone (Neal, 2026-11-02: "sort those by zone").
  const [waitSort, setWaitSort] = useState({ key: 'zone', dir: 'asc' })
  const sortWait = (key) => setWaitSort((s0) => ({
    key,
    // A new column starts in the direction that is USEFUL for it: text A-Z,
    // numbers and dates biggest/newest first. Re-clicking the same column flips.
    dir: s0.key === key ? (s0.dir === 'asc' ? 'desc' : 'asc')
       : (key === 'name' || key === 'status' || key === 'product' || key === 'rep') ? 'asc' : 'desc',
  }))

  const load = async (m) => {
    const mm = m || months
    setLoading(true); setErr('')
    try {
      const res = await report('sales-to-install?months=' + mm)
      const d = await res.json()
      if (d && d.ok) { setData(d); setOpenProduct(null) } else setErr(d?.error || 'Could not load.')
    } catch { setErr('Network error.') }
    setLoading(false)
  }
  const setM = (m) => { setMonths(m); load(m) }
  const o = data?.overall

  return (
    <section className="mb-6">
      <button type="button" onClick={() => load()} disabled={loading}
        className="w-full rounded-lg bg-emerald-700 px-4 py-3 text-left font-semibold text-white shadow hover:opacity-95 disabled:opacity-60">
        🔨 Sales → Install{o && o.jobs ? ` (median ${o.median_days} days · ${o.jobs} installs)` : ''}
        <div className="text-xs font-normal opacity-90">
          {loading ? 'Loading…' : `Sold date → install date, broken down by product sold. Tap to ${data ? 'refresh' : 'load'}.`}
        </div>
      </button>

      {data && (
        <div className="mt-2 rounded-lg border border-slate-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {[[6, 'Last 6 months'], [12, 'Last 12 months'], [24, 'Last 2 years']].map(([m, label]) => (
              <button key={m} type="button" onClick={() => setM(m)}
                className={'rounded-md border px-2.5 py-1 text-xs font-semibold ' +
                  (months === m ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-300 bg-white text-slate-600')}>
                {label}
              </button>
            ))}
            <span className="ml-auto text-xs text-slate-500">
              {data.scheduled_ahead} scheduled ahead (not counted)
            </span>
          </div>

          {!o.jobs ? <p className="text-sm text-slate-500">No completed installs in this window.</p> : (
            <>
              <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                {[['Median', o.median_days], ['Average', o.avg_days], ['9 in 10 done by', o.p90_days],
                  ['Fastest', o.fastest_days], ['Slowest', o.slowest_days]].map(([l, v]) => (
                  <div key={l} className="rounded-md bg-slate-50 p-2 text-center">
                    <div className="text-lg font-bold text-slate-900">{v}<span className="text-xs font-normal text-slate-500">d</span></div>
                    <div className="text-[11px] uppercase tracking-wide text-slate-500">{l}</div>
                  </div>
                ))}
              </div>
              {o.avg_days > o.median_days * 1.4 && (
                <p className="mb-3 rounded-md bg-amber-50 p-2 text-xs text-amber-800">
                  Average ({o.avg_days}d) sits well above the median ({o.median_days}d) — a tail of stuck jobs is
                  pulling it, not the typical install. 9 in 10 are done by {o.p90_days}d; the rest are that slow tail.
                </p>
              )}

              {/* REGION — the company median blends two different businesses. South FL
                  runs 2-3x longer (HVHZ permit review) and always has; the May 2026
                  "slowdown" was mostly its volume doubling, not anyone getting slower. */}
              {data.by_region?.length > 1 && (
                <div className="mb-4 grid gap-2 sm:grid-cols-2">
                  {data.by_region.map((r) => {
                    const sofl = r.region === 'South FL'
                    const recent = (r.by_month || []).slice(-6)
                    const worst = Math.max(...recent.map((m) => m.median_days || 0), 1)
                    return (
                      <div key={r.region} className={'rounded-md border p-3 ' + (sofl ? 'border-orange-300 bg-orange-50' : 'border-slate-200 bg-slate-50')}>
                        <div className="flex items-baseline justify-between">
                          <span className={'text-sm font-bold ' + (sofl ? 'text-orange-900' : 'text-slate-800')}>
                            {sofl ? '🌴 ' : '📍 '}{r.region}
                          </span>
                          <span className="text-lg font-bold tabular-nums">{r.median_days}<span className="text-xs font-normal text-slate-500">d median</span></span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-600">
                          {r.jobs} installs · {r.waiting} waiting
                          {r.waiting_over_85 > 0 && <> · <b className={sofl ? 'text-orange-800' : ''}>{r.waiting_over_85} stuck 85d+</b></>}
                        </div>
                        <div className="mt-2 flex items-end gap-1" style={{ height: 34 }}>
                          {recent.map((m) => (
                            <div key={m.month} className="flex-1" title={`${m.month}: ${m.median_days}d (${m.jobs} installs)`}>
                              <div className={'w-full rounded-t ' + (sofl ? 'bg-orange-500' : 'bg-slate-400')}
                                   style={{ height: Math.max(3, Math.round(((m.median_days || 0) / worst) * 32)) }} />
                            </div>
                          ))}
                        </div>
                        <div className="mt-0.5 flex justify-between text-[10px] text-slate-500">
                          <span>{recent[0]?.month.slice(5)}</span><span>last 6 months</span><span>{recent[recent.length - 1]?.month.slice(5)}</span>
                        </div>
                      </div>
                    )
                  })}
                  <p className="text-[11px] text-slate-500 sm:col-span-2">
                    South Florida is Miami-Dade / Broward / Palm Beach — High-Velocity Hurricane Zone permit review
                    (product approval, UL ratings, structural). It has always run 2–3× the rest of the state, so read
                    the two separately: a company-wide median moves when the MIX changes, not only when work slows.
                  </p>
                </div>
              )}

              {/* WAITING ON INSTALL — sold, not on a roof yet. Two kinds, and the gap
                  between them is the point: one has a date and simply isn't here
                  yet; the other has NO date, which is the one nobody is looking at.
                  Age runs from the SALE, because that is the clock the homeowner
                  is feeling. */}
              {data.waiting?.summary?.total > 0 && (
                <div className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3">
                  <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                    <span className="text-sm font-bold text-amber-900">
                      ⏳ Waiting on install: {data.waiting.summary.total}
                    </span>
                    <span className="text-xs text-amber-800">
                      {data.waiting.summary.scheduled} have a date · <b>{data.waiting.summary.no_date} have none</b>
                    </span>
                    <span className="text-xs text-amber-800">
                      median age {data.waiting.summary.median_age}d · oldest {data.waiting.summary.oldest}d
                    </span>
                    {data.waiting.summary.over_90 > 0 && (
                      <span className="rounded bg-red-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
                        {data.waiting.summary.over_90} over 90 days
                      </span>
                    )}
                    <button type="button" onClick={() => setShowWaiting((v) => !v)}
                      className="ml-auto text-xs font-semibold text-amber-900 underline">
                      {showWaiting ? 'Hide' : 'Show the list'}
                    </button>
                  </div>
                  {showWaiting && (
                    <div className="mt-2 max-h-80 overflow-y-auto rounded bg-white p-2">
                      <table className="w-full text-xs">
                        {/* Sticky: this list is 219 rows in a short scroller, and by row
                            twenty you have lost which column is Sold and which is Install
                            date. A background is required — without one the rows show
                            through the header as it scrolls. */}
                        <thead className="sticky top-0 z-10 bg-white shadow-[0_1px_0_0_#e2e8f0]">
                          <tr className="text-left text-slate-500">
                            {/* City + Hold reason added for Neal, 2026-11-02 */}
                            {[['zone', 'Zone', ''], ['name', 'Job', ''], ['city', 'City', ''], ['status', 'Status', ''], ['hold_reason', 'Hold reason', ''], ['product', 'Product', ''],
                              ['rep', 'Rep', ''], ['sold_date', 'Sold', ''], ['scheduled_for', 'Install date', ''],
                              ['days_waiting', 'Waiting', 'text-right']].map(([k, label, cls]) => (
                              <th key={k} onClick={() => sortWait(k)}
                                  title="Sort by this column"
                                  className={'cursor-pointer select-none py-1 hover:text-slate-900 ' + cls}>
                                {label}
                                <span className={'ml-0.5 ' + (waitSort.key === k ? 'text-slate-900' : 'text-slate-300')}>
                                  {waitSort.key === k ? (waitSort.dir === 'asc' ? '▲' : '▼') : '▲'}
                                </span>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {[...data.waiting.rows].sort((a, b) => {
                            const k = waitSort.key, s1 = waitSort.dir === 'asc' ? 1 : -1
                            // "none set" has no date to compare — it sorts to the END
                            // either way, because a blank is not "earliest".
                            if (k === 'scheduled_for') {
                              if (!a.scheduled_for && !b.scheduled_for) return 0
                              if (!a.scheduled_for) return 1
                              if (!b.scheduled_for) return -1
                            }
                            // Zone: no-zone deals last, and inside a zone the longest-waiting first.
                            if (k === 'zone') {
                              if (!a.zone !== !b.zone) return a.zone ? -1 : 1
                              return String(a.zone || '').localeCompare(String(b.zone || '')) * s1 || (b.days_waiting - a.days_waiting)
                            }
                            const av = a[k] ?? '', bv = b[k] ?? ''
                            if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * s1
                            return String(av).localeCompare(String(bv)) * s1
                          }).map((w) => (
                            <tr key={w.jnid} className="border-t border-slate-200">
                              <td className="py-1 pr-2 whitespace-nowrap text-slate-600">{w.zone || '—'}</td>
                              <td className="py-1 pr-2">
                                <a href={w.jn_url} target="_blank" rel="noreferrer" className="text-blue-700 underline">{w.name || w.address}</a>
                              </td>
                              <td className="pr-2 text-slate-600">{w.city || '—'}</td>
                              {/* The status is the whole explanation for an old one:
                                  "Holds" or "In Funding" at 800 days is a parked deal,
                                  not a production backlog. Parked ones are called out
                                  so a long age is not read as a scheduling failure. */}
                              <td className="pr-2">
                                <span className={'rounded px-1.5 py-0.5 text-[10px] font-bold ' +
                                  (/hold|funding|pace/i.test(w.status || '')
                                    ? 'bg-purple-100 text-purple-800'
                                    : /prep|review|upcoming|set/i.test(w.status || '')
                                    ? 'bg-blue-100 text-blue-800'
                                    : 'bg-slate-100 text-slate-700')}>
                                  {w.status || '—'}
                                </span>
                              </td>
                              {/* Hold Reason only means something while the deal is on Holds; a leftover one on a moved-on job would mislead. */}
                              <td className="pr-2 text-slate-600">{/hold/i.test(w.status || '') ? (w.hold_reason || <span className="text-slate-400">none given</span>) : ''}</td>
                              <td className="pr-2 text-slate-600">{w.product}</td>
                              <td className="pr-2 text-slate-600">{w.rep}</td>
                              <td className="pr-2 tabular-nums text-slate-500">{w.sold_date}</td>
                              <td className="pr-2 tabular-nums">
                                {w.scheduled_for
                                  ? <span className="text-slate-600">{w.scheduled_for}</span>
                                  : <span className="font-bold text-red-600">none set</span>}
                              </td>
                              <td className={'text-right font-bold tabular-nums ' + (w.days_waiting > 90 ? 'text-red-600' : w.days_waiting > 60 ? 'text-amber-700' : 'text-slate-700')}>
                                {w.days_waiting}d
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Roof on, install date never entered. Kept OFF the waiting list -- it
                  is a records gap, not a backlog -- but shown, because these jobs are
                  also missing from every cycle-time figure above. */}
              {data.missing_install_date?.count > 0 && (
                <p className="mb-3 rounded-md bg-slate-100 p-2 text-xs text-slate-700">
                  📋 <b>{data.missing_install_date.count} finished jobs have no install date</b> on the JN job
                  (Paid &amp; Closed, Roof Started, etc). They are not waiting on anything — but they are missing
                  from every figure above. Oldest: {data.missing_install_date.rows.slice(0, 3)
                    .map((r) => `${r.name || r.address} (${r.days_since_sold}d)`).join(' · ')}
                </p>
              )}

              {/* MONTH BY MONTH — keyed on the INSTALL month, because a job's cycle
                  time is only known once it goes on. Bucketing by sold month would
                  make recent months look fast: the slow deals sold then haven't
                  finished, so they wouldn't be counted at all. */}
              {data.by_month?.length > 1 && (() => {
                const worst = Math.max(...data.by_month.map((m) => m.median_days || 0)) || 1
                return (
                  <div className="mb-4">
                    <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">Month by month (by install month)</p>
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-left text-[11px] uppercase tracking-wide text-slate-500">
                          <th className="py-1">Month</th><th className="py-1 text-right">Installs</th>
                          <th className="py-1 text-right">Median</th><th className="py-1 text-right">Avg</th>
                          <th className="py-1 text-right" title="9 out of 10 installs were done within this many days">9 in 10 by</th><th className="py-1 pl-3">Trend</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.by_month.map((m) => (
                          <>
                          <tr key={m.month} onClick={() => setOpenMonth(openMonth === m.month ? null : m.month)}
                              className="cursor-pointer border-b border-slate-100 hover:bg-slate-50">
                            <td className="py-1.5 font-medium text-slate-800">
                              {openMonth === m.month ? '▾' : '▸'} {new Date(m.month + '-02').toLocaleString('en-US', { month: 'short', year: 'numeric' })}
                            </td>
                            <td className="py-1.5 text-right tabular-nums">{m.jobs}</td>
                            <td className="py-1.5 text-right font-bold tabular-nums">{m.median_days}d</td>
                            <td className="py-1.5 text-right tabular-nums text-slate-500">{m.avg_days}d</td>
                            <td className="py-1.5 text-right tabular-nums text-slate-500">{m.p90_days}d</td>
                            <td className="py-1.5 pl-3">
                              <div className="h-2 rounded bg-emerald-600"
                                   style={{ width: Math.max(4, Math.round(((m.median_days || 0) / worst) * 100)) + '%' }} />
                            </td>
                          </tr>
                          {openMonth === m.month && (
                            <tr key={m.month + '-p'}>
                              <td colSpan={6} className="bg-slate-50 px-2 py-2">
                                <table className="w-full text-xs">
                                  <thead><tr className="text-left text-slate-500">
                                    <th className="py-1">Product</th><th className="text-right">Installs</th>
                                    <th className="text-right">Median</th><th className="text-right">Avg</th><th className="text-right">Slowest</th>
                                  </tr></thead>
                                  <tbody>
                                    {(data.by_month_product || []).filter((x) => x.month === m.month).map((x) => (
                                      <tr key={x.product} className="border-t border-slate-200">
                                        <td className="py-1 pr-2 font-medium text-slate-700">{x.product}</td>
                                        <td className="text-right tabular-nums">{x.jobs}</td>
                                        <td className="text-right font-bold tabular-nums">{x.median_days}d</td>
                                        <td className="text-right tabular-nums text-slate-500">{x.avg_days}d</td>
                                        <td className="text-right tabular-nums text-slate-500">{x.slowest_days}d</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </td>
                            </tr>
                          )}
                          </>
                        ))}
                      </tbody>
                    </table>
                    <p className="mt-1 text-[11px] text-slate-500">
                      A month with few installs swings easily — read the count beside the median before drawing a trend from it.
                    </p>
                  </div>
                )
              })()}

              <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">By product</p>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-[11px] uppercase tracking-wide text-slate-500">
                    <th className="py-1">Product</th><th className="py-1 text-right">Installs</th>
                    <th className="py-1 text-right">Median</th><th className="py-1 text-right">Avg</th>
                    <th className="py-1 text-right" title="9 out of 10 installs were done within this many days">9 in 10 by</th><th className="py-1 text-right">Slowest</th>
                  </tr>
                </thead>
                <tbody>
                  {data.by_product.map((r) => (
                    <>
                      <tr key={r.product} onClick={() => setOpenProduct(openProduct === r.product ? null : r.product)}
                          className="cursor-pointer border-b border-slate-100 hover:bg-slate-50">
                        <td className="py-1.5 font-medium text-slate-800">{openProduct === r.product ? '▾' : '▸'} {r.product}</td>
                        <td className="py-1.5 text-right tabular-nums">{r.jobs}</td>
                        <td className="py-1.5 text-right font-bold tabular-nums">{r.median_days}d</td>
                        <td className="py-1.5 text-right tabular-nums text-slate-500">{r.avg_days}d</td>
                        <td className="py-1.5 text-right tabular-nums text-slate-500">{r.p90_days}d</td>
                        <td className="py-1.5 text-right tabular-nums text-slate-500">{r.slowest_days}d</td>
                      </tr>
                      {openProduct === r.product && (
                        <tr key={r.product + '-d'}>
                          <td colSpan={6} className="bg-slate-50 px-2 py-2">
                            <div className="max-h-72 overflow-y-auto">
                              <table className="w-full text-xs">
  <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_#e2e8f0]">
                                  <tr className="text-left text-slate-500">
                                    <th className="py-1">Job</th><th>Rep</th><th>Zone</th><th>Sold</th><th>Installed</th><th className="text-right">Days</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {data.rows.filter((x) => x.product === r.product).map((x) => (
                                    <tr key={x.jnid} className="border-t border-slate-200">
                                      <td className="py-1 pr-2">
                                        <a href={x.jn_url} target="_blank" rel="noreferrer" className="text-blue-700 underline">{x.name || x.address}</a>
                                      </td>
                                      <td className="pr-2 text-slate-600">{x.rep}</td>
                                      <td className="pr-2 text-slate-500">{x.zone}</td>
                                      <td className="pr-2 tabular-nums text-slate-500">{x.sold_date}</td>
                                      <td className="pr-2 tabular-nums text-slate-500">{x.install_date}</td>
                                      <td className="text-right font-bold tabular-nums">{x.days}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </>
                  ))}
                </tbody>
              </table>

              {/* Never hide what the report could not use — a number that quietly
                  drops rows reads as complete when it isn't. */}
              <p className="mt-3 text-[11px] text-slate-500">
                Not counted: {data.excluded.no_sold_date} with no sold date
                · {data.excluded.install_before_sale} where the install date precedes the sale (data entry)
                · {data.excluded.out_of_window} outside the window.
              </p>
            </>
          )}
          {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
        </div>
      )}
      {err && !data && <p className="mt-2 text-sm text-red-600">{err}</p>}
    </section>
  )
}

// Company-wide "Pending → Sales" — the funnel base is deals that reached JN
// "Sit - Pending". Scoped by when a deal entered pending. Zones expand
// INDEPENDENTLY (open as many as you like), unlike the single-open reports.
function PendingToSales() {
  const [loading, setLoading] = useState(false)
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [period, setPeriod] = useState('month')
  const [openZones, setOpenZones] = useState(() => new Set())
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [usingRange, setUsingRange] = useState(false)
  const [openReps, setOpenReps] = useState(() => new Set())
  const toggleRep = (k) => setOpenReps((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n })
  const money = (n) => '$' + Math.round(Number(n) || 0).toLocaleString()

  const load = async (override) => {
    setLoading(true); setErr('')
    const q = override || ('period=' + period)
    try {
      const res = await report('pending-conversion?' + q)
      const d = await res.json()
      if (d && d.ok) { setData(d); setOpenZones(new Set()) }
      else setErr(d?.error || 'Could not load.')
    } catch { setErr('Network error.') }
    setLoading(false)
  }
  const setP = (p) => { setPeriod(p); setUsingRange(false); load('period=' + p) }
  const applyRange = () => { if (fromDate && toDate) { setUsingRange(true); load('start=' + fromDate + 'T00:00:00&end=' + toDate + 'T23:59:59') } }
  const toggleZone = (z) => setOpenZones((s) => { const n = new Set(s); n.has(z) ? n.delete(z) : n.add(z); return n })
  const periods = [['week', 'This week'], ['lastweek', 'Last week'], ['month', 'This month'], ['lastmonth', 'Last month'], ['d30', 'Last 30 days'], ['all', 'All since Jun 1']]

  const t = data?.totals
  return (
    <section className="mb-6">
      <button type="button" onClick={() => load()} disabled={loading}
        className="w-full rounded-lg bg-amber-600 px-4 py-3 text-left font-semibold text-white shadow hover:opacity-95 disabled:opacity-60">
        ⏳ Pending → Sales{t ? ` (${t.conv_pct}% converted · ${t.sold} of ${t.entered}${t.sold_amt ? ' · ' + money(t.sold_amt) : ''})` : ''}
        {data && (
          <span className="ml-2 inline-block rounded bg-white/90 px-1.5 py-0.5 align-middle text-[11px] font-bold text-amber-900">
            {data.currently_pending} pending right now
          </span>
        )}
        <div className="text-xs font-normal opacity-90">
          {loading ? 'Loading…' : `Of the deals that reached "Sit - Pending", how many convert vs. die — by rep & zone. Tap to ${data ? 'refresh' : 'load'}.`}
        </div>
      </button>

      {data && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {periods.map(([k, label]) => (
            <button key={k} type="button" onClick={() => setP(k)}
              className={'rounded-md px-2 py-1 text-[11px] font-semibold ' + (!usingRange && period === k ? 'bg-amber-600 text-white' : 'bg-slate-200 text-slate-700')}>{label}</button>
          ))}
          <span className="ml-1 flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5">
            <input type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} className="rounded border border-slate-300 px-1 py-0.5 text-[11px] text-slate-700" />
            <span className="text-[11px] text-slate-500">→</span>
            <input type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} className="rounded border border-slate-300 px-1 py-0.5 text-[11px] text-slate-700" />
            <button type="button" onClick={applyRange} disabled={!fromDate || !toDate || loading} className={'rounded px-2 py-0.5 text-[11px] font-semibold ' + (usingRange ? 'bg-amber-600 text-white' : 'bg-slate-300 text-slate-700 hover:bg-slate-400 disabled:opacity-50')}>Go</button>
          </span>
        </div>
      )}
      {data && <div className="mt-1 text-[11px] font-semibold text-slate-500">📅 {fmtRange(data.range)} · scoped by when each deal entered pending</div>}
      {err && <div className="mt-2 text-xs text-red-600">{err}</div>}

      {data && (
        <div className="mt-3 space-y-3">
          {data.zones.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-600">No deals entered pending in this period.</div>
          ) : data.zones.map((z) => {
            const zoneOpen = openZones.has(z.zone)
            const zt = z.totals
            return (
              <div key={z.zone} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                <button type="button" onClick={() => toggleZone(z.zone)}
                  className="flex w-full items-center justify-between gap-3 p-3 text-left"
                  style={{ background: (ZONE_COLORS[z.zone]?.light) || '#f8fafc' }}>
                  <span className="flex items-center gap-2">
                    <span className="font-bold" style={{ color: (ZONE_COLORS[z.zone]?.deep) || '#0f172a' }}>{teamLabel(z.zone) || z.zone}</span>
                    <span className="text-xs text-slate-500">{z.zone}</span>
                  </span>
                  <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-sm text-slate-700">
                    <span title="Deals that entered pending in the selected period"><span className="text-[10px] uppercase text-slate-400">Entered</span> <b>{zt.entered}</b></span>
                    <span className="text-emerald-700"><span className="text-[10px] uppercase text-slate-400">Sold</span> <b>{zt.sold}</b></span>
                    <span className="text-red-700"><span className="text-[10px] uppercase text-slate-400">Lost</span> <b>{zt.lost}</b></span>
                    <span className="text-sky-700"><span className="text-[10px] uppercase text-slate-400">Open</span> <b>{zt.still}</b></span>
                    {zt.quiet > 0 && <span className="text-amber-700" title={'Open with no rep note in ' + (data.stale_days || 8) + '+ days'}><span className="text-[10px] uppercase text-slate-400">Quiet</span> <b>{zt.quiet}</b></span>}
                    <span className="font-bold text-amber-700">{zt.conv_pct}% conv</span>
                    <span>{zoneOpen ? '▾' : '▸'}</span>
                  </span>
                </button>
                {zoneOpen && (
                  <div className="overflow-x-auto">
                    <table className="w-full whitespace-nowrap text-sm">
                      <thead>
                        <tr className="bg-slate-50 text-left text-[10px] uppercase tracking-wide text-slate-400">
                          <th className="px-3 py-1.5">Rep <span className="font-normal normal-case text-slate-400">· tap for deals</span></th>
                          <th className="px-3 py-1.5 text-right" title="Entered pending in the selected period">Entered</th>
                          <th className="px-3 py-1.5 text-right">Converted</th>
                          <th className="px-3 py-1.5 text-right">$ Sold</th>
                          <th className="px-3 py-1.5 text-right">Lost</th>
                          <th className="px-3 py-1.5 text-right">Open</th>
                          <th className="px-3 py-1.5 text-right" title={'Open with no rep note in ' + (data.stale_days || 8) + '+ days'}>Quiet</th>
                          <th className="px-3 py-1.5 text-right" title="Converted ÷ total entered">Conv %</th>
                        </tr>
                      </thead>
                      <tbody>
                        {z.reps.map((r) => {
                          const rk = z.zone + '|' + r.rep
                          const repOpen = openReps.has(rk)
                          return (
                            <Fragment key={rk}>
                              <tr className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => toggleRep(rk)}>
                                <td className="px-3 py-1.5 font-medium text-slate-700">{repOpen ? '▾ ' : '▸ '}{r.rep}</td>
                                <td className="px-3 py-1.5 text-right">{r.entered}</td>
                                <td className="px-3 py-1.5 text-right text-emerald-700 font-semibold">{r.sold}</td>
                                <td className="px-3 py-1.5 text-right text-emerald-700">{r.sold_amt ? money(r.sold_amt) : '—'}</td>
                                <td className="px-3 py-1.5 text-right text-red-700">{r.lost}</td>
                                <td className="px-3 py-1.5 text-right text-sky-700">{r.still}</td>
                                <td className="px-3 py-1.5 text-right font-semibold text-amber-700">{r.quiet || 0}</td>
                                <td className="px-3 py-1.5 text-right font-bold text-amber-700">{r.entered ? r.conv_pct + '%' : '—'}</td>
                              </tr>
                              {repOpen && (r.details && r.details.length ? r.details.map((dd, i) => (
                                <tr key={rk + i} className="border-t border-slate-50 bg-slate-50/60 text-[12px]">
                                  <td className="px-3 py-1 pl-7 text-slate-600" colSpan={3}>
                                    <span className="font-medium text-slate-700">{dd.name || '—'}</span>{dd.address ? <span className="text-slate-400"> · {dd.address}</span> : null}
                                  </td>
                                  <td className="px-3 py-1 text-slate-500" colSpan={2}>
                                    {dd.outcome === 'sold' ? <span className="font-semibold text-emerald-700">SOLD{dd.amount ? ' · ' + money(dd.amount) : ''}</span>
                                      : dd.outcome === 'lost' ? <span className="font-semibold text-red-700">LOST</span>
                                      : dd.outcome === 'pending' ? <span className="text-slate-500">Sit - Pending</span>
                                      : <span className="text-slate-400">{dd.status || 'other'}</span>}
                                  </td>
                                  <td className="px-3 py-1 text-right text-slate-500" colSpan={2}>{dd.days_pending != null ? dd.days_pending + 'd in' : ''}</td>
                                  <td className="px-3 py-1 text-right" colSpan={2}>
                                    {dd.outcome === 'pending' && dd.days_quiet != null
                                      ? <span className={dd.stale ? 'font-bold text-amber-700' : 'text-slate-400'}>{dd.days_quiet}d quiet{dd.stale ? ' ⚠' : ''}</span>
                                      : <span className="text-slate-300">—</span>}
                                  </td>
                                </tr>
                              )) : (
                                <tr className="border-t border-slate-50 bg-slate-50/60"><td colSpan={9} className="px-3 py-1 pl-7 text-[12px] text-slate-400">No deals in range.</td></tr>
                              ))}
                            </Fragment>
                          )
                        })}
                        <tr className="border-t-2 border-slate-300 bg-slate-50 font-extrabold text-slate-800">
                          <td className="px-3 py-1.5">Zone total</td>
                          <td className="px-3 py-1.5 text-right">{zt.entered}</td>
                          <td className="px-3 py-1.5 text-right text-emerald-700">{zt.sold}</td>
                          <td className="px-3 py-1.5 text-right text-emerald-700">{zt.sold_amt ? money(zt.sold_amt) : '—'}</td>
                          <td className="px-3 py-1.5 text-right text-red-700">{zt.lost}</td>
                          <td className="px-3 py-1.5 text-right text-sky-700">{zt.still}</td>
                          <td className="px-3 py-1.5 text-right text-amber-700">{zt.quiet || 0}</td>
                          <td className="px-3 py-1.5 text-right text-amber-700">{zt.entered ? zt.conv_pct + '%' : '—'}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )
          })}

          {t && (
            <div className="rounded-lg border border-slate-800 bg-slate-900 p-4 text-white">
              <div className="text-sm font-bold">🏢 Company total</div>
              <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
                <span><span className="text-[10px] uppercase text-slate-400" title="Deals that entered pending in the selected period">Entered</span> <b>{t.entered}</b></span>
                <span className="text-emerald-300"><span className="text-[10px] uppercase text-slate-400">Sold</span> <b>{t.sold}</b></span>
                <span className="text-emerald-300"><span className="text-[10px] uppercase text-slate-400">$ Sold</span> <b>{t.sold_amt ? money(t.sold_amt) : '—'}</b></span>
                <span className="text-red-300"><span className="text-[10px] uppercase text-slate-400">Lost</span> <b>{t.lost}</b></span>
                <span className="text-sky-300"><span className="text-[10px] uppercase text-slate-400">Open</span> <b>{t.still}</b></span>
                <span className="text-amber-300"><span className="text-[10px] uppercase text-slate-400">Quiet</span> <b>{t.quiet || 0}</b></span>
                <span className="text-amber-300 font-bold">{t.entered ? t.conv_pct + '% converted' : '—'}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function AllApptConversion() {
  // COLUMN GROUPS fold into their total (Neal, 2026-09-28: the table got too wide).
  // Click Total Apt / Go-back % / $ Sold / Net % to open that group's breakdown.
  const [cg, setCg] = useState(() => {
    try { return { src: false, insp: false, money: false, pct: false, ...JSON.parse(localStorage.getItem('appt_sales_cols') || '{}') } } catch { return { src: false, insp: false, money: false, pct: false } }
  })
  const toggleCg = (g) => setCg((c) => { const n = { ...c, [g]: !c[g] }; try { localStorage.setItem('appt_sales_cols', JSON.stringify(n)) } catch { /* private */ } return n })
  const [loading, setLoading] = useState(false)
  const [data, setData] = useState(null)
  const [openZones, setOpenZones] = useState(() => new Set())
  const toggleZone = (z) => setOpenZones((s) => { const n = new Set(s); n.has(z) ? n.delete(z) : n.add(z); return n })
  const [openRep, setOpenRep] = useState(null)   // `${zone}|${rep}` — drill-down detail
  const [period, setPeriod] = useState('month')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [usingRange, setUsingRange] = useState(false)
  const [err, setErr] = useState('')
  // Running open-pending backlog over the LAST 30 DAYS — period-independent, so
  // it stays put no matter which week/month is selected above. It's every deal
  // still sitting at "Sit - Pending" whose appointment was in the last 30 days.
  const [pend30, setPend30] = useState(null)

  const loadPend30 = async () => {
    try {
      const now = new Date(), start = new Date(now.getTime() - 30 * 864e5)
      const res = await report('all-appt-conversion?start=' + start.toISOString() + '&end=' + now.toISOString())
      const d = await res.json()
      if (d && d.ok && d.totals) setPend30({ pendAp: d.totals.pendAp || 0, pendPct: d.totals.pendPct || 0 })
    } catch { /* leave null — the badge just won't show */ }
  }

  const load = async (override) => {
    setLoading(true); setErr('')
    if (pend30 == null) loadPend30()   // fire-and-forget; independent of the period
    const q = override || ('period=' + period)
    // This report pulls a lot from JobNimbus (~5-6s) so the first hit can time
    // out — auto-retry a couple times before showing an error.
    let lastErr = ''
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await report('all-appt-conversion?' + q)
        const d = await res.json()
        if (d && d.ok) { setData(d); setOpenZones(new Set()); setLoading(false); return }
        lastErr = d?.error || 'Could not load.'
      } catch { lastErr = 'Network error.' }
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1500))
    }
    setErr(lastErr); setLoading(false)
  }
  const setP = (p) => { setPeriod(p); setUsingRange(false); load('period=' + p) }
  const applyRange = () => { if (fromDate && toDate) { setUsingRange(true); load('start=' + fromDate + 'T00:00:00&end=' + toDate + 'T23:59:59') } }
  const periods = [['week', 'This week'], ['lastweek', 'Last week'], ['month', 'This month'], ['lastmonth', 'Last month']]

  // Spreadsheet-friendly CSV of the whole report: every rep across all zones,
  // each zone total, then the company total. Amounts/percents as plain numbers.
  const downloadCsv = () => {
    if (!data) return
    const esc = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }
    const cols = ['Zone', 'Rep', 'Level', 'Rep Harvest Apt', 'Rep Harvest Sold', 'IQ Apt', 'IQ Sold', 'BTR Apt', 'BTR Sold', 'Insp Written', 'Go-backs', 'Go-back Apt', 'Go-back %', 'Total Apt', 'Sat', 'Sit %', 'Sold', 'Rep Harvest $', 'IQ $', 'BTR $', '$ Sold', 'Rep Harvest %', 'IQ %', 'BTR %', 'Net %', 'Gross %', 'NSR Re-sat', 'NSR Sold', 'NSR %', 'Pending', 'Pend %', 'Dead', 'Cancelled', 'Cancel %', 'Cancelled $', 'Avg $/Sale', 'RB', 'RB %', 'Insul', 'Insul %', 'Harvester Apt', 'Harvester Sat', 'Harvester Sold', 'Harvester $']
    const repRow = (zone, r) => [zone, r.rep, r.level || '', r.harvAp, r.harvSl, r.compAp, r.compSl, r.btrAp, r.btrSl, r.insp_written ?? '', r.gobacks ?? '', r.gb_appts ?? '', r.gb_pct ?? '', r.appts, r.satAp, r.satPct, r.sales, r.harvAmt, r.compAmt, r.btrAmt, r.amt, r.harvPct, r.compPct, r.btrPct, r.pct, r.grossPct, r.resitAp, r.resitSl, r.resitPct, r.pendAp, r.pendPct, r.deadAp, r.cxl || 0, r.cxlPct || 0, r.cxlAmt || 0, r.avg, r.rb, r.rb_pct, r.ins, r.ins_pct, r.hvAp ?? '', r.hvSat ?? '', r.hvSl ?? '', r.hvAmt ?? '']
    const totRow = (label, t) => [label, '', '', t.harvAp, t.harvSl, t.compAp, t.compSl, t.btrAp, t.btrSl, t.insp_written ?? '', t.gobacks ?? '', t.gb_appts ?? '', t.gb_pct ?? '', t.appts, t.satAp, t.satPct, t.sales, t.harvAmt, t.compAmt, t.btrAmt, t.amt, t.harvPct, t.compPct, t.btrPct, t.pct, t.grossPct, t.resitAp, t.resitSl, t.resitPct, t.pendAp, t.pendPct, t.deadAp, t.cxl || 0, t.cxlPct || 0, t.cxlAmt || 0, t.avg, t.rb, t.rb_pct, t.ins, t.ins_pct, t.hvAp ?? '', t.hvSat ?? '', t.hvSl ?? '', t.hvAmt ?? '']
    const rows = [cols]
    for (const z of data.zones) {
      for (const r of z.reps) rows.push(repRow(z.zone, r))
      rows.push(totRow(z.zone + ' TOTAL', z.totals))
    }
    rows.push(totRow('COMPANY TOTAL', data.totals))
    // Per-deal DETAIL — every appointment + sale behind the totals.
    const cat3 = (c) => c === 'comp' ? 'IQ' : (c || '').toUpperCase()
    const detailRow = (z, rep, d) => [z, rep, d.kind === 'sale' ? 'SALE' : 'APPT', cat3(d.cat), d.customer || '', d.address || '', d.source || '', d.status || '', d.apptDate || '', d.sold || '', d.start || '', d.kind === 'sale' ? (d.amt || 0) : '', d.pitch || '', d.rb ? 'Y' : '', d.ins ? 'Y' : '']
    rows.push([])
    rows.push(['DETAIL — every appointment & sale behind the totals'])
    rows.push(['Zone', 'Rep', 'Type', 'Bucket', 'Customer', 'Address', 'Source', 'Status', 'Appt', 'Sold', 'Start', '$', 'Pitch', 'RB', 'Insul'])
    for (const z of data.zones) for (const r of z.reps) for (const d of (r.details || [])) rows.push(detailRow(z.zone, r.rep, d))
    const csv = rows.map((row) => row.map(esc).join(',')).join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url; a.download = `appt-to-sales-${data.period}.csv`; a.click()
    URL.revokeObjectURL(url)
  }

  // Pop the whole report into a borderless full-width window so the wide table
  // is readable without scrolling left/right on a tablet/desktop. Renders the
  // already-loaded `data` as a self-contained HTML doc (green bands preserved).
  const openExpanded = () => {
    if (!data) return
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
    const money = (n) => '$' + (Math.round(Number(n) || 0)).toLocaleString()
    const pc = (apt, v) => apt ? v + '%' : '—'
    const HEAD = ['Rep', 'Rep Harvest Apt', 'Rep Harvest Sold', 'IQ Apt', 'IQ Sold', 'BTR Apt', 'BTR Sold', 'Total Apt', 'Sat', 'Sit %', 'Sold', 'Rep Harvest $', 'IQ $', 'BTR $', '$ Sold', 'Rep Harvest %', 'IQ %', 'BTR %', 'Net %', 'Gross %', 'NSR', 'Pending', 'Cancel', 'Avg $/Sale', 'RB', 'Insul']
    const greenSold = new Set([2, 4, 6, 8]), greenMoney = new Set([9, 10, 11, 12])
    const colgroup = '<colgroup>' + HEAD.map((_, i) => `<col${greenSold.has(i) ? ' class="g"' : greenMoney.has(i) ? ' class="g2"' : ''}/>`).join('') + '</colgroup>'
    const headRow = '<tr>' + HEAD.map((h, i) => `<th${i === 0 ? ' class="l"' : ''}>${esc(h)}</th>`).join('') + '</tr>'
    const cells = (r) => [
      esc(r.rep) + (r.level ? ` <span class="lvl">${esc(r.level)}</span>` : ''),
      r.harvAp, `<span class="s">${r.harvSl}</span>`, r.compAp, `<span class="s">${r.compSl}</span>`, r.btrAp, `<span class="s">${r.btrSl}</span>`, `<b>${r.appts}</b>`, r.satAp, pc(r.appts, r.satPct), `<span class="s"><b>${r.sales}</b></span>`,
      money(r.harvAmt), money(r.compAmt), money(r.btrAmt), `<b>${money(r.amt)}</b>`,
      pc(r.harvAp, r.harvPct), pc(r.compAp, r.compPct), pc(r.btrAp, r.btrPct), `<b>${pc(r.appts, r.pct)}</b>`,
      pc(r.appts, r.grossPct),
      r.resitAp ? `${r.resitSl}/${r.resitAp} (${r.resitPct}%)` : '—',
      `${r.pendAp || 0} (${r.pendPct || 0}%)`, `${r.cxl || 0} (${r.cxlPct || 0}%)`,
      money(r.avg), `${r.rb} (${r.rb_pct}%)`, `${r.ins} (${r.ins_pct}%)`,
    ]
    const rowHtml = (r, cls = '') => `<tr class="${cls}">` + cells(r).map((c, i) => `<td${i === 0 ? ' class="l"' : ''}>${c}</td>`).join('') + '</tr>'
    const zoneBlock = (label, summary, bodyRows, co = false) =>
      `<div class="zone"><div class="zhdr${co ? ' co' : ''}"><span>${esc(label)}</span><span>${summary}</span></div>` +
      `<table>${colgroup}<thead>${headRow}</thead><tbody>${bodyRows}</tbody></table></div>`
    const sumLine = (t) => `Appts ${t.appts} · Sold ${t.sales} · ${t.pct}% · $ Sold ${money(t.amt)} · Avg ${money(t.avg)}`
    // Per-rep DETAIL — collapsible <details> with every appt & sale, mirroring the
    // on-screen drill-down (same merge + flag logic, red problem cells, ⚠ reasons).
    const DHEAD = ['Type', 'Bkt', 'Customer', 'Address', 'Source', 'Status', 'Appt', 'Sold', 'Start', '$', 'Pitch', 'RB', 'Insul', 'Fix']
    const dHead = '<tr>' + DHEAD.map((h) => `<th>${h}</th>`).join('') + '</tr>'
    const RED = 'background:#fee2e2;color:#b91c1c;font-weight:700'
    const detailRow = (e) => {
      const rs = fixReasonsFor(e)
      return `<tr${rs.length ? ' style="background:#fef9c3"' : ''}>`
        + `<td>${e.appt ? '<b>APPT</b>' : ''}${e.sale ? ' <b style="color:#047857">SALE</b>' : ''}</td>`
        + `<td>${e.cat === 'comp' ? 'IQ' : esc((e.cat || '').toUpperCase())}</td>`
        + `<td>${esc(e.customer || '')}${e.dupCount > 1 ? ` <b style="color:#b91c1c">(${e.dupCount} jobs)</b>` : ''}</td>`
        + `<td>${esc(e.address || '')}</td><td>${esc(e.source || '')}</td>`
        + `<td${(fixNotStatused(e) || fixStuckSitSold(e)) ? ` style="${RED}"` : ''}>${esc(e.status || '')}</td>`
        + `<td>${esc(e.apptDate || '')}</td><td>${e.sale ? esc(e.sold || '') : ''}</td>`
        + `<td${fixStartBad(e) ? ` style="${RED}"` : ''}>${esc(e.start || '—')}</td>`
        + `<td class="r">${e.sale ? money(e.amt) : ''}</td>`
        + `<td>${e.sale ? esc(e.pitch || '') : ''}</td><td>${e.sale && e.rb ? '✓' : ''}</td><td>${e.sale && e.ins ? '✓' : ''}</td>`
        + `<td class="fix" title="${esc(rs.join('; '))}">${rs.length ? '⚠ ' + esc(rs.join('; ')) : ''}</td></tr>`
    }
    const repDetail = (rep) => {
      const ld = mergeDeals(rep.details || [])
      if (!ld.length) return ''
      const nf = ld.filter((e) => fixReasonsFor(e).length).length
      return `<details class="det"><summary>${esc(rep.rep)} — ${rep.appts} appt · ${rep.sales} sold${nf ? ` · <span class="warn">⚠ ${nf} to fix</span>` : ''}</summary>`
        + `<div class="dwrap"><table class="dtl"><thead>${dHead}</thead><tbody>${ld.map(detailRow).join('')}</tbody></table></div></details>`
    }
    const zonesHtml = data.zones.map((z) =>
      zoneBlock(z.zone, sumLine(z.totals), z.reps.map((r) => rowHtml(r)).join('') + rowHtml({ ...z.totals, rep: 'Zone total', level: '' }, 'tot'))
      + `<div class="dets">${z.reps.map(repDetail).join('')}</div>`
    ).join('')
    const companyHtml = zoneBlock('🏢 Company total', sumLine(data.totals), rowHtml({ ...data.totals, rep: 'Company total', level: '' }, 'tot'), true)
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Appointments → Sales (${esc(data.period)})</title>
<style>
*{box-sizing:border-box}html,body{margin:0;padding:0}
body{padding:10px 12px;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#0f172a;background:#fff}
h1{font-size:15px;margin:0 0 10px}
.zone{margin:0 0 16px}
.zhdr{display:flex;justify-content:space-between;align-items:center;gap:8px;background:#fee2e2;color:#b91c1c;font-weight:800;font-size:11px;padding:5px 8px;border-radius:6px 6px 0 0}
.zhdr.co{background:#312e81;color:#fff}
.zhdr span:last-child{font-weight:600;font-size:10px;opacity:.92}
table{width:100%;border-collapse:collapse;font-size:11px}
th,td{padding:3px 5px;text-align:right;border-bottom:1px solid #f1f5f9}
th{background:#f8fafc;color:#64748b;text-transform:uppercase;font-size:8.5px;letter-spacing:.03em;white-space:normal;vertical-align:bottom}
td{white-space:nowrap}
th.l,td.l{text-align:left}
col.g{background:#ecfdf5}col.g2{background:#d1fae5}
tr.tot td{font-weight:800;border-top:2px solid #cbd5e1;background:#f8fafc}
.s{color:#047857}.lvl{font-size:8px;background:#e2e8f0;color:#475569;border-radius:3px;padding:0 3px;font-weight:700}
.dets{margin:6px 0 0}
.det{margin:0 0 5px;border:1px solid #e5e7eb;border-radius:6px;overflow:hidden}
.det>summary{cursor:pointer;list-style:none;padding:5px 8px;font-size:11px;font-weight:700;background:#f8fafc}
.det>summary::-webkit-details-marker{display:none}
.det>summary::before{content:'▸ ';color:#94a3b8}
.det[open]>summary::before{content:'▾ '}
.warn{color:#b45309}
.dwrap{overflow-x:auto}
.dtl{font-size:10px}
.dtl th{background:#fff;color:#94a3b8}
.dtl th,.dtl td{text-align:left;white-space:nowrap;padding:2px 5px;border-bottom:1px solid #f4f4f5}
.dtl td.r{text-align:right}
.dtl td.fix{white-space:normal;min-width:150px;color:#b45309}
.dtl tbody tr:hover{background:#f8fafc}
@media print{.zone{break-inside:avoid}.det{break-inside:avoid}}
</style></head>
<body><h1>📈 Appointments → Sales — ${esc(data.period)} <span style="font-weight:400;font-size:11px;color:#64748b">— click a rep below each zone for deal detail</span></h1>${zonesHtml}${companyHtml}</body></html>`
    const w = window.open('', '_blank')
    if (!w) { alert('Pop-up blocked — allow pop-ups for this site to open the expanded report.'); return }
    w.document.open(); w.document.write(html); w.document.close()
  }

  return (
    <section className="mb-6">
      <button type="button" onClick={() => load()} disabled={loading}
        className="w-full rounded-lg bg-indigo-700 px-4 py-3 text-left font-semibold text-white shadow hover:opacity-95 disabled:opacity-60">
        📈 Appointments → Sales{data ? ` (${data.totals.pct}% · ${data.totals.sales}/${data.totals.appts})` : ''}
        {pend30 != null && (
          <span className="ml-2 inline-block rounded bg-amber-300 px-1.5 py-0.5 align-middle text-[11px] font-bold text-amber-950"
            title="Every deal still open at 'Sit - Pending' whose appointment was in the last 30 days — a running backlog, regardless of the week selected below.">
            ⏳ {pend30.pendAp} pending{pend30.pendPct ? ` (${pend30.pendPct}%)` : ''} · last 30 days
          </span>
        )}
        <div className="text-xs font-normal opacity-90">
          {loading ? 'Loading…' : `Per-rep conversion + Radiant Barrier / Insulation attach rate, by region. Tap to ${data ? 'refresh' : 'load'}.`}
        </div>
      </button>

      {data && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {periods.map(([k, label]) => (
            <button key={k} type="button" onClick={() => setP(k)}
              className={'rounded-md px-2 py-1 text-[11px] font-semibold ' + (!usingRange && period === k ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-700')}>{label}</button>
          ))}
          <span className="ml-1 flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5">
            <input type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} className="rounded border border-slate-300 px-1 py-0.5 text-[11px] text-slate-700" />
            <span className="text-[11px] text-slate-500">→</span>
            <input type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} className="rounded border border-slate-300 px-1 py-0.5 text-[11px] text-slate-700" />
            <button type="button" onClick={applyRange} disabled={!fromDate || !toDate || loading}
              className={'rounded px-2 py-0.5 text-[11px] font-semibold ' + (usingRange ? 'bg-indigo-600 text-white' : 'bg-slate-300 text-slate-700 hover:bg-slate-400 disabled:opacity-50')}>Go</button>
          </span>
          <button type="button" onClick={openExpanded}
            className="ml-auto rounded-md bg-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-300">⛶ Expand</button>
          <button type="button" onClick={downloadCsv}
            className="rounded-md bg-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-300">⬇ CSV</button>
        </div>
      )}
      {data && <div className="mt-1 text-[11px] font-semibold text-slate-500">📅 {fmtRange(data.range)}</div>}
      {err && <div className="mt-2 text-xs text-red-600">{err}</div>}

      {data && (
        <div className="mt-3 space-y-3">
          {data.zones.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-600">No appointments in this period.</div>
          ) : data.zones.map((z) => {
            const zoneOpen = openZones.has(z.zone)
            const zt = z.totals
            return (
              <div key={z.zone} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                <button type="button" onClick={() => toggleZone(z.zone)}
                  className="flex w-full items-center justify-between gap-3 p-3 text-left"
                  style={{ background: (ZONE_COLORS[z.zone]?.light) || '#f8fafc' }}>
                  <span className="flex items-center gap-2">
                    <span className="font-bold" style={{ color: (ZONE_COLORS[z.zone]?.deep) || '#0f172a' }}>{teamLabel(z.zone) || z.zone}</span>
                    <span className="text-xs text-slate-500">{z.zone}</span>
                  </span>
                  <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-sm text-slate-700">
                    <span><span className="text-[10px] uppercase text-slate-400">Appts</span> <b>{zt.appts}</b></span>
                    <span><span className="text-[10px] uppercase text-slate-400">Sold</span> <b>{zt.sales}</b></span>
                    <span className="font-bold text-indigo-700">{zt.pct}%</span>
                    <span><span className="text-[10px] uppercase text-slate-400">Avg/Sale</span> <b>${(zt.avg || 0).toLocaleString()}</b></span>
                    <span>{zoneOpen ? '▾' : '▸'}</span>
                  </span>
                </button>
                {zoneOpen && (
                  <div className="overflow-x-auto">
                    <table className="w-full whitespace-nowrap text-sm">
                      {/* Soft column bands: green = sold counts, blue = dollars,
                          so the eye finds outcomes vs plain appointments fast. */}
                      <colgroup>
                        <col />{/* Rep */}
                        {cg.src && <col />}{/* Harv Apt */}
                        {cg.src && <col className="bg-emerald-50" />}{/* Harv Sold */}
                        {cg.src && <col />}{/* Co Apt */}
                        {cg.src && <col className="bg-emerald-50" />}{/* Co Sold */}
                        {cg.src && <col />}{/* BTR Apt */}
                        {cg.src && <col className="bg-emerald-50" />}{/* BTR Sold */}
                        {cg.insp && <><col className="bg-violet-50" /><col className="bg-violet-50" /><col className="bg-violet-50" /></>}<col className="bg-violet-50" />{/* Insp · Go-back · → Apt · GB % */}
                        <col />{/* Total Apt */}
                        <col className="bg-emerald-50" />{/* Sold */}
                        {cg.pct && <col />}{/* Harvest % */}
                        {cg.pct && <col />}{/* IQ % */}
                        {cg.pct && <col />}{/* BTR % */}
                        <col />{/* Net % */}
                        <col className="bg-emerald-50" />{/* Gross % */}
                        <col className="bg-amber-50" />{/* NSR */}
                        <col className="bg-sky-50" />{/* Pending */}
                        <col className="bg-rose-50" />{/* Cancel */}
                        {cg.money && <col className="bg-emerald-100" />}{/* Harv $ */}
                        {cg.money && <col className="bg-emerald-100" />}{/* Co $ */}
                        {cg.money && <col className="bg-emerald-100" />}{/* BTR $ */}
                        <col className="bg-emerald-100" />{/* $ Sold */}
                        <col />{/* Avg $/Sale */}
                        <col />{/* RB */}
                        <col />{/* Insul */}
                      </colgroup>
                      <thead>
                        <tr className="border-t border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                          <th className="px-3 py-1.5 text-left sticky left-0 z-20 bg-slate-50 border-r border-slate-200">Rep</th>
                          {cg.src && <th className="px-2 py-1.5 text-right">Rep Harvest Apt</th>}
                          {cg.src && <th className="px-2 py-1.5 text-right">Rep Harvest Sold</th>}
                          {cg.src && <th className="px-2 py-1.5 text-right">IQ Apt</th>}
                          {cg.src && <th className="px-2 py-1.5 text-right">IQ Sold</th>}
                          {cg.src && <th className="px-2 py-1.5 text-right">BTR Apt</th>}
                          {cg.src && <th className="px-2 py-1.5 text-right">BTR Sold</th>}
                          {cg.insp && <th className="px-2 py-1.5 text-right" title="Free inspections signed in this period (credited to the rep who signed it)">Insp Written</th>}
                          {cg.insp && <th className="px-2 py-1.5 text-right" title="Inspections that go back to retail: Retail results + Damage converted to retail (credited to the rep who owns the deal)">Go-backs</th>}
                          {cg.insp && <th className="px-2 py-1.5 text-right" title="Appointments from those go-backs (Retail or converted Damage deals)">→ Apt</th>}
                          <th className="px-2 py-1.5 text-right"><button type="button" onClick={() => toggleCg('insp')} className="font-bold uppercase tracking-wide text-indigo-700 hover:underline" title={cg.insp ? 'Hide the breakdown' : 'Show the breakdown'}>{cg.insp ? '▾' : '▸'} Go-back %</button></th>
                          <th className="px-2 py-1.5 text-right"><button type="button" onClick={() => toggleCg('src')} className="font-bold uppercase tracking-wide text-indigo-700 hover:underline" title={cg.src ? 'Hide the breakdown' : 'Show the breakdown'}>{cg.src ? '▾' : '▸'} Total Apt</button></th>
                          <th className="px-2 py-1.5 text-right">Sold</th>
                          {cg.pct && <th className="px-2 py-1.5 text-right">Rep Harvest %</th>}
                          {cg.pct && <th className="px-2 py-1.5 text-right">IQ %</th>}
                          {cg.pct && <th className="px-2 py-1.5 text-right">BTR %</th>}
                          <th className="px-2 py-1.5 text-right" title="Net closing % — funded sales ÷ appointments (credit denials NOT counted)."><button type="button" onClick={() => toggleCg('pct')} className="font-bold uppercase tracking-wide text-indigo-700 hover:underline" title={cg.pct ? 'Hide the breakdown' : 'Show the breakdown'}>{cg.pct ? '▾' : '▸'} Net %</button></th>
                          <th className="px-2 py-1.5 text-right" title="Gross closing % — funded sales + credit denials ÷ appointments. A credit denial is a sale they couldn't finance.">Gross %</th>
                          <th className="px-2 py-1.5 text-right" title="No-sit recovery: of re-booked sits (a No Sit — Need to Reschedule that got back on the calendar), how many closed. sold / re-sat · %.">NSR</th>
                          <th className="px-2 py-1.5 text-right" title="Open deals still being worked (status Sit - Pending), with pending % of appointments. High pending % = slow to close.">Pending</th>
                          <th className="px-2 py-1.5 text-right" title="Sold in this period, since CANCELLED (now Lost in JobNimbus) — count, with cancellation % of everything sold in the period. Free inspections are not counted.">Cancel</th>
                          {cg.money && <th className="px-2 py-1.5 text-right">Rep Harvest $</th>}
                          {cg.money && <th className="px-2 py-1.5 text-right">IQ $</th>}
                          {cg.money && <th className="px-2 py-1.5 text-right">BTR $</th>}
                          <th className="px-2 py-1.5 text-right"><button type="button" onClick={() => toggleCg('money')} className="font-bold uppercase tracking-wide text-indigo-700 hover:underline" title={cg.money ? 'Hide the breakdown' : 'Show the breakdown'}>{cg.money ? '▾' : '▸'} $ Sold</button></th>
                          <th className="px-2 py-1.5 text-right">Avg $/Sale</th>
                          <th className="px-2 py-1.5 text-right">RB</th>
                          <th className="px-2 py-1.5 text-right">Insul</th>
                        </tr>
                      </thead>
                      <tbody>
                        {z.reps.map((r) => {
                          const rk = z.zone + '|' + r.rep
                          const open = openRep === rk
                          return (
                          <Fragment key={rk}>
                          <tr className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => setOpenRep(open ? null : rk)}>
                            <td className="px-3 py-1.5 sticky left-0 z-10 bg-white border-r border-slate-200"><span className="text-slate-400">{open ? '▾' : '▸'}</span> {r.rep}{r.level && <span className="ml-1.5 rounded bg-slate-200 px-1 py-0.5 text-[9px] font-bold text-slate-600">{r.level}</span>}{(() => { const n = repFixCount(r.details); return n > 0 ? <span title={n + ' deal(s) need fixing in JN'} className="ml-1.5 font-bold text-amber-600">⚠ {n}</span> : null })()}</td>
                            {cg.src && <td className="px-2 py-1.5 text-right text-slate-600">{r.harvAp}</td>}
                            {cg.src && <td className="px-2 py-1.5 text-right text-emerald-700">{r.harvSl}</td>}
                            {cg.src && <td className="px-2 py-1.5 text-right text-slate-600">{r.compAp}</td>}
                            {cg.src && <td className="px-2 py-1.5 text-right text-emerald-700">{r.compSl}</td>}
                            {cg.src && <td className="px-2 py-1.5 text-right text-slate-600">{r.btrAp}</td>}
                            {cg.src && <td className="px-2 py-1.5 text-right text-emerald-700">{r.btrSl}</td>}
                            {cg.insp && <td className="px-2 py-1.5 text-right text-violet-700">{r.insp_written ?? '—'}</td>}
                            {cg.insp && <td className="px-2 py-1.5 text-right text-violet-700">{r.gobacks ?? '—'}</td>}
                            {cg.insp && <td className="px-2 py-1.5 text-right text-violet-700">{r.gb_appts ?? '—'}</td>}
                            <td className="px-2 py-1.5 text-right font-semibold text-violet-800">{r.gb_pct != null ? r.gb_pct + '%' : '—'}</td>
                            <td className="px-2 py-1.5 text-right font-semibold">{r.appts}</td>
                            <td className="px-2 py-1.5 text-right font-semibold text-emerald-700">{r.sales}</td>
                            {cg.pct && <td className="px-2 py-1.5 text-right text-slate-500">{r.harvAp ? r.harvPct + '%' : '—'}</td>}
                            {cg.pct && <td className="px-2 py-1.5 text-right text-slate-500">{r.compAp ? r.compPct + '%' : '—'}</td>}
                            {cg.pct && <td className="px-2 py-1.5 text-right text-slate-500">{r.btrAp ? r.btrPct + '%' : '—'}</td>}
                            <td className="px-2 py-1.5 text-right font-bold text-indigo-700">{r.appts ? r.pct + '%' : '—'}</td>
                            <td className="px-2 py-1.5 text-right font-semibold text-emerald-700" title="funded sales + credit denials ÷ appts">{r.appts ? r.grossPct + '%' : '—'}</td>
                            <td className="px-2 py-1.5 text-right text-amber-700" title={r.resitAp ? `${r.resitSl} of ${r.resitAp} re-booked sits closed` : 'no re-booked sits this period'}>{r.resitAp ? <>{r.resitSl}/{r.resitAp}<span className="text-[10px] text-amber-500"> ({r.resitPct}%)</span></> : '—'}</td>
                            <td className="px-2 py-1.5 text-right text-sky-700 font-semibold">{r.pendAp || 0}<span className="text-[10px] text-sky-500"> ({r.pendPct || 0}%)</span>{r.pendSold ? <div className="text-[10px] font-normal text-sky-600" title="Sales this period that had been Sit - Pending first">{r.pendSold} sold from pend</div> : null}</td>
                            <td className="px-2 py-1.5 text-right text-rose-700 font-semibold" title={`${r.cxl || 0} cancelled · $${(r.cxlAmt || 0).toLocaleString()}`}>{r.cxl || 0}<span className="text-[10px] text-rose-500"> ({r.cxlPct || 0}%)</span></td>
                            {cg.money && <td className="px-2 py-1.5 text-right text-slate-600">${(r.harvAmt || 0).toLocaleString()}</td>}
                            {cg.money && <td className="px-2 py-1.5 text-right text-slate-600">${(r.compAmt || 0).toLocaleString()}</td>}
                            {cg.money && <td className="px-2 py-1.5 text-right text-slate-600">${(r.btrAmt || 0).toLocaleString()}</td>}
                            <td className="px-2 py-1.5 text-right font-semibold">${(r.amt || 0).toLocaleString()}</td>
                            <td className="px-2 py-1.5 text-right">${(r.avg || 0).toLocaleString()}</td>
                            <td className="px-2 py-1.5 text-right text-slate-600">{r.rb}<span className="text-[10px] text-slate-400"> ({r.rb_pct}%)</span></td>
                            <td className="px-2 py-1.5 text-right text-slate-600">{r.ins}<span className="text-[10px] text-slate-400"> ({r.ins_pct}%)</span></td>
                          </tr>
                          {open && (
                            <tr><td colSpan={28 - (cg.src ? 0 : 6) - (cg.insp ? 0 : 3) - (cg.money ? 0 : 3) - (cg.pct ? 0 : 3)} className="bg-slate-50 px-4 py-2">
                              <ApptDetail details={r.details} />
                            </td></tr>
                          )}
                          </Fragment>
                          )
                        })}
                        <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold">
                          <td className="px-3 py-1.5 sticky left-0 z-10 bg-slate-50 border-r border-slate-200">Zone total</td>
                          {cg.src && <td className="px-2 py-1.5 text-right">{zt.harvAp}</td>}
                          {cg.src && <td className="px-2 py-1.5 text-right text-emerald-700">{zt.harvSl}</td>}
                          {cg.src && <td className="px-2 py-1.5 text-right">{zt.compAp}</td>}
                          {cg.src && <td className="px-2 py-1.5 text-right text-emerald-700">{zt.compSl}</td>}
                          {cg.src && <td className="px-2 py-1.5 text-right">{zt.btrAp}</td>}
                          {cg.src && <td className="px-2 py-1.5 text-right text-emerald-700">{zt.btrSl}</td>}
                          {cg.insp && <td className="px-2 py-1.5 text-right text-violet-700">{zt.insp_written ?? '—'}</td>}
                          {cg.insp && <td className="px-2 py-1.5 text-right text-violet-700">{zt.gobacks ?? '—'}</td>}
                          {cg.insp && <td className="px-2 py-1.5 text-right text-violet-700">{zt.gb_appts ?? '—'}</td>}
                          <td className="px-2 py-1.5 text-right font-semibold text-violet-800">{zt.gb_pct != null ? zt.gb_pct + '%' : '—'}</td>
                          <td className="px-2 py-1.5 text-right">{zt.appts}</td>
                          <td className="px-2 py-1.5 text-right font-semibold text-emerald-700">{zt.sales}</td>
                          {cg.pct && <td className="px-2 py-1.5 text-right">{zt.harvAp ? zt.harvPct + '%' : '—'}</td>}
                          {cg.pct && <td className="px-2 py-1.5 text-right">{zt.compAp ? zt.compPct + '%' : '—'}</td>}
                          {cg.pct && <td className="px-2 py-1.5 text-right">{zt.btrAp ? zt.btrPct + '%' : '—'}</td>}
                          <td className="px-2 py-1.5 text-right text-indigo-700">{zt.appts ? zt.pct + '%' : '—'}</td>
                          <td className="px-2 py-1.5 text-right text-emerald-700">{zt.appts ? zt.grossPct + '%' : '—'}</td>
                          <td className="px-2 py-1.5 text-right text-amber-700" title={zt.resitAp ? `${zt.resitSl} of ${zt.resitAp} re-booked sits closed` : 'no re-booked sits this period'}>{zt.resitAp ? <>{zt.resitSl}/{zt.resitAp}<span className="text-[10px] text-amber-500"> ({zt.resitPct}%)</span></> : '—'}</td>
                          <td className="px-2 py-1.5 text-right text-sky-700">{zt.pendAp || 0}<span className="text-[10px] text-sky-500"> ({zt.pendPct || 0}%)</span>{zt.pendSold ? <div className="text-[10px] font-normal text-sky-600" title="Sales this period that had been Sit - Pending first">{zt.pendSold} sold from pend</div> : null}</td>
                          <td className="px-2 py-1.5 text-right text-rose-700 font-semibold" title={`${zt.cxl || 0} cancelled · $${(zt.cxlAmt || 0).toLocaleString()}`}>{zt.cxl || 0}<span className="text-[10px] text-rose-500"> ({zt.cxlPct || 0}%)</span></td>
                          {cg.money && <td className="px-2 py-1.5 text-right">${(zt.harvAmt || 0).toLocaleString()}</td>}
                          {cg.money && <td className="px-2 py-1.5 text-right">${(zt.compAmt || 0).toLocaleString()}</td>}
                          {cg.money && <td className="px-2 py-1.5 text-right">${(zt.btrAmt || 0).toLocaleString()}</td>}
                          <td className="px-2 py-1.5 text-right">${(zt.amt || 0).toLocaleString()}</td>
                          <td className="px-2 py-1.5 text-right">${(zt.avg || 0).toLocaleString()}</td>
                          <td className="px-2 py-1.5 text-right">{zt.rb}<span className="text-[10px] text-slate-400"> ({zt.rb_pct}%)</span></td>
                          <td className="px-2 py-1.5 text-right">{zt.ins}<span className="text-[10px] text-slate-400"> ({zt.ins_pct}%)</span></td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )
          })}
          {data.totals && (
            <div className="rounded-lg px-4 py-3 text-white shadow" style={{ background: '#1e1b4b' }}>
              <div className="mb-2 text-sm font-extrabold uppercase tracking-wide">🏢 Company total</div>
              <div className="grid gap-1 text-sm">
                {/* Per-bucket: every column header (Apt · Sold · % · $) for Harvest, IQ, BTR */}
                {/* "Harvest" renamed "Rep Harvest" (DeWayne via Neal, 2026-11-16): it's the appointments a SALES REP generated
                    themselves. The harvesters' own line (William, Mark …) is the 🌾 Harvester line below. */}
                {[['Rep Harvest', 'harvAp', 'harvSl', 'harvPct', 'harvAmt', 'harvAvg', 'harvSat'], ['IQ', 'compAp', 'compSl', 'compPct', 'compAmt', 'compAvg', 'compSat'], ['BTR', 'btrAp', 'btrSl', 'btrPct', 'btrAmt', 'btrAvg', 'btrSat']].map(([lbl, ap, sl, pc, amt, av, st]) => (
                  <div key={lbl} className="flex flex-wrap items-center gap-x-4 gap-y-0.5">
                    <span className="w-24 font-bold">{lbl}</span>
                    <span><span className="text-[10px] uppercase opacity-70">Apt</span> <b>{data.totals[ap]}</b></span>
                    {/* Sit rate per lead source (Neal, 27 Sep): how many of this source's
                        appointments actually sat. The % after Sold is closes per SIT. */}
                    <span><span className="text-[10px] uppercase opacity-70">Sat</span> <b>{data.totals[st] ?? '—'}</b></span>
                    <span><span className="text-[10px] uppercase opacity-70">Sit %</span> <b>{data.totals[st] != null && data.totals[ap] ? Math.round((100 * data.totals[st]) / data.totals[ap]) + '%' : '—'}</b></span>
                    <span><span className="text-[10px] uppercase opacity-70">Sold</span> <b>{data.totals[sl]}</b></span>
                    <span><span className="text-[10px] uppercase opacity-70">%</span> <b>{data.totals[pc]}%</b></span>
                    <span><span className="text-[10px] uppercase opacity-70">$</span> <b>${(data.totals[amt] || 0).toLocaleString()}</b></span>
                    {/* What ONE sale from this source is worth — total $ says which
                        source brings the most money, this says where an hour is
                        best spent. */}
                    <span><span className="text-[10px] uppercase opacity-70">Avg/sale</span> <b>${(data.totals[av] || 0).toLocaleString()}</b></span>
                  </div>
                ))}
                {/* 🌾 HARVESTER (DeWayne via Neal, 2026-11-16: "add a 'harvester' line with their numbers for the week").
                    Appointments set by our harvesters (William, Mark …), from CCG all-appt-conversion totals.hv*. An
                    overlay like NSR: those appointments are already inside IQ / BTR above, so the rows still add up to
                    TOTAL. One small line per harvester under it. Older cached responses have no hvAp: —. */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-lime-200">
                  <span className="w-24 font-bold">🌾 Harvester</span>
                  <span><span className="text-[10px] uppercase opacity-70">Apt</span> <b>{data.totals.hvAp ?? '—'}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">Sat</span> <b>{data.totals.hvSat ?? '—'}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">Sit %</span> <b>{data.totals.hvAp ? Math.round((100 * (data.totals.hvSat || 0)) / data.totals.hvAp) + '%' : '—'}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">Sold</span> <b>{data.totals.hvSl ?? '—'}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">Net</span> <b>{data.totals.hvAp != null ? (data.totals.hvPct || 0) + '%' : '—'}</b></span>
                  {/* Gross close (Neal, 2026-12-13): sold + credit denials ÷ sat, like the TOTAL row. A credit denial is a sale
                      the rep made in the field that the finance company turned down. Older cached weeks have no hvCd: —. */}
                  <span title="Credit denials: sales the finance company turned down"><span className="text-[10px] uppercase opacity-70">CD</span> <b>{data.totals.hvCd ?? '—'}</b></span>
                  <span title="Gross close: sold + credit denials ÷ sat"><span className="text-[10px] uppercase opacity-70">Gross</span> <b className="text-emerald-200">{data.totals.hvGrossPct != null ? data.totals.hvGrossPct + '%' : '—'}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">$</span> <b>${(data.totals.hvAmt || 0).toLocaleString()}</b></span>
                </div>
                {(data.totals.hvBy || []).map((h) => (
                  <div key={h.name} className="flex flex-wrap items-center gap-x-4 gap-y-0.5 pl-6 text-xs text-lime-100/90">
                    <span className="w-40 whitespace-nowrap">{h.name}</span>
                    <span><span className="text-[10px] uppercase opacity-70">Apt</span> <b>{h.ap}</b></span>
                    <span><span className="text-[10px] uppercase opacity-70">Sat</span> <b>{h.sat}</b></span>
                    <span><span className="text-[10px] uppercase opacity-70">Sold</span> <b>{h.sl}</b></span>
                    {h.grossPct != null && <span><span className="text-[10px] uppercase opacity-70">CD</span> <b>{h.cd || 0}</b></span>}
                    {h.grossPct != null && <span><span className="text-[10px] uppercase opacity-70">Gross</span> <b>{h.grossPct}%</b></span>}
                    <span><span className="text-[10px] uppercase opacity-70">$</span> <b>${(h.amt || 0).toLocaleString()}</b></span>
                  </div>
                ))}
                {/* INSPECTIONS → BTR (Neal, 2026-09-28): free inspections written, how many
                    came back Retail (each is a back-to-retail go-back), and what share of
                    those became a BTR appointment. Older frozen weeks have no counts: —. */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-violet-200">
                  <span className="w-24 font-bold">Insp</span>
                  <span><span className="text-[10px] uppercase opacity-70">Written</span> <b>{data.totals.insp_written ?? '—'}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">BTR go-backs</span> <b>{data.totals.gobacks ?? data.totals.btr_gobacks ?? '—'}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">→ Retail &amp; converted apt</span> <b>{data.totals.gb_appts ?? data.totals.btr_retail_appts ?? '—'}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">%</span> <b>{(data.totals.gb_pct ?? data.totals.btr_goback_pct) != null ? `${data.totals.gb_pct ?? data.totals.btr_goback_pct}%` : '—'}</b></span>
                </div>
                {/* No-Sit recovery — an overlay (re-booked sits that closed), not a 4th bucket. */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-amber-200">
                  <span className="w-24 font-bold">NSR</span>
                  <span><span className="text-[10px] uppercase opacity-70">Re-sat</span> <b>{data.totals.resitAp}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">Sold</span> <b>{data.totals.resitSl}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">%</span> <b>{data.totals.resitPct}%</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">$</span> <b>${(data.totals.resitAmt || 0).toLocaleString()}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">Avg/sale</span> <b>${(data.totals.resitAvg || 0).toLocaleString()}</b></span>
                </div>
                {/* Pending — open deals still being worked (Sit - Pending), with pending %. */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-sky-200">
                  <span className="w-24 font-bold">Pending</span>
                  <span><span className="text-[10px] uppercase opacity-70">Still working</span> <b>{data.totals.pendAp}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">Pend %</span> <b>{data.totals.pendPct}%</b></span>
                  {/* ⏳ Pending → sold (Neal, 2026-12-21: "I can't see where it's even saying what was a pending to sold conversion"). */}
                  {data.totals.pendSold != null && <span title="This period's sales that had been Sit - Pending first"><span className="text-[10px] uppercase opacity-70">Sold from a pending</span> <b>{data.totals.pendSold}</b> <span className="opacity-80">({data.totals.pendSoldPct ?? 0}% of sales)</span></span>}
                  {data.totals.pendIn != null && <span title="Deals that went Sit - Pending in this period, and how many of them have sold so far"><span className="text-[10px] uppercase opacity-70">Pending → sold</span> <b>{data.totals.pendInSold}/{data.totals.pendIn}</b> <span className="opacity-80">({data.totals.pendConvPct ?? 0}%)</span></span>}
                </div>
                {/* Cancellations — sold in this period, since cancelled (Lost in JN). Neal, 2026-10-11. */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-rose-200">
                  <span className="w-24 font-bold">Cancel</span>
                  <span><span className="text-[10px] uppercase opacity-70">Cancelled</span> <b>{data.totals.cxl || 0}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">Cancel %</span> <b>{data.totals.cxlPct || 0}%</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">$</span> <b>${(data.totals.cxlAmt || 0).toLocaleString()}</b></span>
                </div>
                {/* Totals row: Total Apt · Sold · Tot % · $ Sold · Avg · RB · Insul */}
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-0.5 border-t border-white/15 pt-1.5">
                  <span className="w-24 font-extrabold">TOTAL</span>
                  <span><span className="text-[10px] uppercase opacity-70">Apt</span> <b>{data.totals.appts}</b></span>
                  {/* Sit rate — of the appointments that came due, how many actually
                      got in front of the homeowner. A no-show / no-sit / refused
                      appointment came due but never became a sit, so a low close %
                      caused by nobody sitting reads differently from a low close %
                      on sits that happened. */}
                  <span><span className="text-[10px] uppercase opacity-70">Sat</span> <b>{data.totals.satAp}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">Sit %</span> <b>{data.totals.satPct}%</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">Sold</span> <b>{data.totals.sales}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">Net</span> <b className="text-base">{data.totals.pct}%</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">Gross</span> <b className="text-base text-emerald-200">{data.totals.grossPct}%</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">$ Sold</span> <b>${(data.totals.amt || 0).toLocaleString()}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">Avg/Sale</span> <b>${(data.totals.avg || 0).toLocaleString()}</b></span>
                  <span><span className="text-[10px] uppercase opacity-70">RB</span> <b>{data.totals.rb}</b> <span className="text-[11px] opacity-70">({data.totals.rb_pct}%)</span></span>
                  <span><span className="text-[10px] uppercase opacity-70">Insul</span> <b>{data.totals.ins}</b> <span className="text-[11px] opacity-70">({data.totals.ins_pct}%)</span></span>
                  {/* UNSTATUSED — appointments whose date passed with nobody recording
                      what happened. Deliberately OUTSIDE every number to its left: not
                      an appointment, not a sit, not a no-sit. Red so it reads as work
                      owed, not a stat. It clears itself the moment someone statuses
                      the job, and then the deal joins the numbers normally. */}
                  {data.totals.unstatused > 0 && (
                    <span className="ml-auto rounded bg-red-500/15 px-2 py-0.5" title="Past appointments still sitting at “Appointment Scheduled” — nobody recorded what happened. Not counted as an appointment, a sit, or a no-sit. Status them in JobNimbus and they'll drop into the numbers.">
                      <span className="text-[10px] font-bold uppercase text-red-300">Unstatused</span>{' '}
                      <b className="text-base text-red-300">{data.totals.unstatused}</b>
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
          <div className="text-[11px] text-slate-500">An appointment is counted by the date of the actual sit — the day they went — and only once that date has passed (a sit booked for a future date isn't counted until it happens); free-inspection signings are excluded. Sales are counted in the week they close. Each category shows appointments then sales (count). Buckets: Harvest = harvested (Sales Rep Harvested = Yes) · IQ = company lead (Instant Quote / AI Bot / FB…) · BTR = back-to-retail (from an inspection). Each %  = that bucket's sales ÷ that bucket's SITS (can top 100% when a prior-week sit closes this week). NSR = no-sit recovery: of re-booked sits (a "No Sit — Need to Reschedule" that got back on the calendar and re-sat), how many closed — sold / re-sat · %; an overlay, not a 4th bucket. Sit % = sits ÷ appointments that came due — an appointment in a no-show / no-sit / refused status came due but never became a sit. Net % = funded sales ÷ SITS: a rep never had a chance to sell if it didn't sit, so no-shows don't count against their close rate. Gross % = funded sales + credit denials ÷ sits (a credit denial is a sale they couldn't finance). Pending = open deals still being worked (status Sit - Pending) with pending % of sits — a high pending % flags a rep slow to close. UNSTATUSED (red) = the appointment date passed and nobody recorded what happened — the job is still sitting at “Appointment Scheduled”. They ARE appointments and still show in the drill-down — they're just held OUT of the totals (not counted as an appointment, a sit or a no-sit) until the rep statuses the job. Status it in JobNimbus and it drops straight into the numbers. Avg $/Sale = approved estimate ÷ sales.</div>
        </div>
      )}
    </section>
  )
}

function AllNoSits() {
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false) // benchmark set/reset in flight
  const [data, setData] = useState(null) // { total, zones, benchmark_at, progress } | null
  const [openZones, setOpenZones] = useState(() => new Set())
  const toggleZone = (z) => setOpenZones((s) => { const n = new Set(s); n.has(z) ? n.delete(z) : n.add(z); return n })
  const [openRep, setOpenRep] = useState(null) // `${zone}|${rep}`
  const [err, setErr] = useState('')

  const load = async () => {
    setLoading(true); setErr('')
    try {
      const res = await report('all-no-sits')
      const d = await res.json()
      if (d && d.ok) { setData(d); setOpenZones(new Set()); setOpenRep(null) }
      else setErr(d?.error || 'Could not load.')
    } catch { setErr('Network error.') }
    setLoading(false)
  }

  const runBenchmark = async (action) => {
    if (action === 'clear-benchmark' && !window.confirm('Clear the benchmark? Progress tracking will reset.')) return
    setBusy(true); setErr('')
    try {
      const res = await report('all-no-sits?action=' + action)
      const d = await res.json()
      if (!d || !d.ok) { setErr(d?.error || 'Could not update benchmark.'); setBusy(false); return }
    } catch { setErr('Network error.'); setBusy(false); return }
    setBusy(false)
    await load()
  }

  const benchDate = data?.benchmark_at
    ? new Date(data.benchmark_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : null

  return (
    <section className="mb-6">
      <button
        type="button"
        onClick={load}
        disabled={loading}
        className="w-full rounded-lg bg-[#475569] px-4 py-3 text-left font-semibold text-white shadow hover:opacity-95 disabled:opacity-60"
      >
        📵 No-sits to re-book — all teams{data ? ` (${data.total})` : ''}
        <div className="text-xs font-normal opacity-90">
          {loading
            ? 'Checking JobNimbus…'
            : `Every team's no-sit backlog, grouped by region — chase them back onto the calendar. Tap to ${data ? 'refresh' : 'load'}.`}
        </div>
      </button>

      {err && <div className="mt-2 text-xs text-red-600">{err}</div>}

      {data && (
        <div className="mt-3 space-y-3">
          {/* ── Progress report ── */}
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-slate-800">📈 Progress report</div>
              <div className="flex items-center gap-2">
                {data.benchmark_at ? (
                  <>
                    <button type="button" onClick={() => runBenchmark('set-benchmark')} disabled={busy}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
                      Re-set to now
                    </button>
                    <button type="button" onClick={() => runBenchmark('clear-benchmark')} disabled={busy}
                      className="rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-60">
                      Clear
                    </button>
                  </>
                ) : (
                  <button type="button" onClick={() => runBenchmark('set-benchmark')} disabled={busy}
                    className="rounded-md bg-brand-navy px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-60">
                    {busy ? 'Setting…' : 'Set today as benchmark'}
                  </button>
                )}
              </div>
            </div>

            {!data.progress ? (
              <p className="mt-2 text-xs text-slate-500">
                No benchmark set yet. Tap <strong>Set today as benchmark</strong> to freeze the current list as your
                baseline — then this report tracks how many move off vs. get added.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                <div className="text-[11px] text-slate-400">Benchmark set {benchDate}</div>
                <ProgressRow label="Company total" zone={null} p={data.progress.total} bold />
                {data.progress.zones.map((z) => (
                  <ProgressRow key={z.zone} label={teamLabel(z.zone) || z.zone} zone={z.zone} p={z} />
                ))}
                <div className="pt-1 text-[11px] text-slate-400">
                  <span className="font-semibold">Started</span> = no-sits frozen at benchmark ·{' '}
                  <span className="font-semibold text-emerald-600">Converted</span> = flipped back to an appointment ·{' '}
                  <span className="font-semibold">Still</span> = still a no-sit ·{' '}
                  <span className="font-semibold text-[#b8324f]">Added</span> = new no-sits since ·{' '}
                  <span className="font-semibold">Now</span> = on the list right now
                </div>
              </div>
            )}
          </div>

          {/* ── The list (zone -> rep -> deal) ── */}
          {data.zones.length === 0 ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">
              ✅ No no-sits to re-book right now — every team is clear.
            </div>
          ) : (
            data.zones.map((z) => {
              const zoneOpen = openZones.has(z.zone)
              return (
                <div key={z.zone} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <button
                    type="button"
                    onClick={() => { toggleZone(z.zone); setOpenRep(null) }}
                    className="flex w-full items-center justify-between gap-3 p-3 text-left"
                    style={{ background: (ZONE_COLORS[z.zone]?.light) || '#f8fafc' }}
                  >
                    <span className="flex items-center gap-2">
                      <span className="font-bold" style={{ color: (ZONE_COLORS[z.zone]?.deep) || '#0f172a' }}>
                        {teamLabel(z.zone) || z.zone}
                      </span>
                      <span className="text-xs text-slate-500">{z.zone}</span>
                    </span>
                    <span className="text-sm text-slate-700">
                      <span className="font-bold text-[#475569]">{z.count}</span> no-sit{z.count === 1 ? '' : 's'} {zoneOpen ? '▾' : '▸'}
                    </span>
                  </button>

                  {zoneOpen && (
                    <div className="space-y-2 border-t border-slate-100 p-3">
                      {z.reps.map((r) => {
                        const key = `${z.zone}|${r.rep}`
                        const repOpen = openRep === key
                        return (
                          <div key={key} className="rounded-lg border border-slate-200">
                            <button
                              type="button"
                              onClick={() => setOpenRep(repOpen ? null : key)}
                              className="flex w-full items-center justify-between p-3 text-left"
                            >
                              <span className="font-semibold text-slate-800">{r.rep}</span>
                              <span className="text-sm text-slate-600">
                                <span className="font-bold text-amber-600">{r.count}</span> no-sit{r.count === 1 ? '' : 's'} {repOpen ? '▾' : '▸'}
                              </span>
                            </button>
                            {repOpen && (
                              <div className="space-y-2 border-t border-slate-100 p-3">
                                {r.deals.map((dl, i) => (
                                  <div key={i} className="rounded bg-slate-50 p-2">
                                    <div className="text-sm font-bold text-slate-900">{dl.customer}</div>
                                    <div className="text-[11px] text-slate-500">{dl.address}</div>
                                    <div className="text-xs text-slate-600">🗓 Appt was for: {dl.appt_label}</div>
                                    {dl.scheduled_label && <div className="text-xs text-slate-600">📅 Scheduled: {dl.scheduled_label}</div>}
                                    {dl.status && <div className="text-[11px] text-slate-400">{dl.status}</div>}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      )}
    </section>
  )
}

// One row of the progress report: Started / Moved off / Added / Now.
function ProgressRow({ label, zone, p, bold }) {
  const color = zone && ZONE_COLORS[zone] ? ZONE_COLORS[zone].deep : '#0f172a'
  return (
    <div className={`flex items-center justify-between gap-2 rounded-md px-2.5 py-2 ${bold ? 'bg-slate-100' : 'bg-slate-50'}`}>
      <span className={`min-w-0 truncate ${bold ? 'text-sm font-bold' : 'text-sm font-semibold'}`} style={{ color: bold ? '#0f172a' : color }}>
        {label}
      </span>
      <span className="flex shrink-0 items-center gap-2 text-xs">
        <Stat n={p.started} l="started" />
        <Stat n={p.converted} l="converted" tone="emerald" />
        <Stat n={p.still} l="still" />
        <Stat n={p.added} l="added" tone="rose" />
        <Stat n={p.now} l="now" tone="slate-strong" />
      </span>
    </div>
  )
}

function Stat({ n, l, tone }) {
  const toneCls =
    tone === 'emerald' ? 'text-emerald-600' :
    tone === 'rose' ? 'text-[#b8324f]' :
    tone === 'slate-strong' ? 'text-slate-900' : 'text-slate-700'
  return (
    <span className="inline-flex flex-col items-center leading-tight">
      <span className={`font-bold ${toneCls}`}>{n}</span>
      <span className="text-[9px] uppercase tracking-wide text-slate-400">{l}</span>
    </span>
  )
}

// Top reference block — the "every tool we're building for them" catalog,
// independent of any one manager.
function ToolsetReference() {
  // Live Team Map is a company on/off — the flag lives in the CCG app (harvest data),
  // read/set through the harvest-admin-flag function.
  const [teamMap, setTeamMap] = useState(null) // null = loading
  const [teamBusy, setTeamBusy] = useState(false)
  useEffect(() => {
    fetch(LB_ORIGIN + 'harvest-admin-flag?key=harvest_manager_map_enabled')
      .then((r) => r.json()).then((j) => { if (j && j.ok) setTeamMap(!!j.enabled) })
      .catch(() => setTeamMap(true))
  }, [])
  const toggleTeamMap = async () => {
    if (teamMap == null || teamBusy) return
    const next = !teamMap
    setTeamBusy(true); setTeamMap(next)
    try {
      const j = await (await fetch(LB_ORIGIN + 'harvest-admin-flag', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'harvest_manager_map_enabled', enabled: next }),
      })).json()
      if (!j || !j.ok) setTeamMap(!next) // revert on failure
    } catch { setTeamMap(!next) }
    setTeamBusy(false)
  }
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-5">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
        What every manager gets
      </h2>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {/* Live Team Map — the one company-toggleable tool. */}
        <div className="flex gap-3 rounded-md bg-slate-50 p-3">
          <span className="text-2xl leading-none" aria-hidden="true">🛰️</span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-slate-800">Live Team Map</span>
              {teamMap == null ? (
                <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">…</span>
              ) : (
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${teamMap ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                  {teamMap ? 'On' : 'Off'}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-600">
              Live map of where their reps are knocking right now (positions, trails, today's counts). Company on/off — turn off to hide it from every manager.
            </p>
          </div>
          <button type="button" onClick={toggleTeamMap} disabled={teamMap == null || teamBusy}
            title={teamMap ? 'On — tap to turn off' : 'Off — tap to turn on'}
            style={{ flexShrink: 0, width: 52, height: 28, borderRadius: 999, border: 'none', cursor: teamMap == null || teamBusy ? 'default' : 'pointer', background: teamMap ? '#7c3aed' : '#cbd5e1', position: 'relative', opacity: teamMap == null ? 0.5 : 1, transition: 'background .15s', alignSelf: 'center' }}>
            <span style={{ position: 'absolute', top: 3, left: teamMap ? 27 : 3, width: 22, height: 22, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.3)', transition: 'left .15s' }} />
          </button>
        </div>
        {TOOLS.map((t) => (
          <div key={t.name} className="flex gap-3 rounded-md bg-slate-50 p-3">
            <span className="text-2xl leading-none" aria-hidden="true">
              {t.icon}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-slate-800">{t.name}</span>
                {t.soon ? (
                  <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                    Coming soon
                  </span>
                ) : t.field ? (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                    Needs URL
                  </span>
                ) : (
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                    Always on
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-slate-600">{t.desc}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

// A manager who also runs a team that has no manager of its own (Neal, 2026-11-24: Sit Sold / Zone 2 was folded
// into the Sharks and "Chad is the manager"). A person holds one managed_region, so the extra team shows as a
// second badge on their card instead of vanishing from this page.
const ALSO_MANAGES = { 'Zone 3': ['Zone 2'] }

function ManagerCard({ m, usage }) {
  const colors = ZONE_COLORS[m.managed_region] || { deep: '#64748b', light: '#f1f5f9' }
  const dashUrl = `${window.location.origin}/regional-manager/${m.manager_access_token}`
  // Opening a manager's dashboard from here is US looking, not them working — it
  // was logging as a visit and inflating their usage (Neal spotted his own click
  // showing as Richard Barnett's "opened 1 time"). The marker rides on the admin
  // link only; the link we copy and text to the manager stays clean.
  // …unless the person signed in here IS this manager (Neal runs Zone 2 and opens his own
  // dashboard from this page — it said he'd never been in it). Matched on the admin PIN's name.
  const adminName = (() => { try { return (sessionStorage.getItem('rm_admin_ok_name') || '').trim().toLowerCase() } catch { return '' } })()
  const isMe = !!adminName && [m.first_name, `${m.first_name || ''} ${m.last_name || ''}`].some((n) => String(n || '').trim().toLowerCase() === adminName)
  const previewUrl = isMe ? dashUrl : `${dashUrl}?preview=1`

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-base font-bold text-slate-900">
            {m.first_name} {m.last_name}
          </div>
          <div className="text-xs text-slate-500">{m.phone || 'No phone on file'}</div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span
            className="rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide"
            style={{ background: colors.light, color: colors.deep }}
          >
            {teamLabel(m.managed_region)}
          </span>
          {(ALSO_MANAGES[m.managed_region] || []).map((z) => (
            <span
              key={z}
              className="rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide"
              style={{ background: ZONE_COLORS[z]?.light || '#f1f5f9', color: ZONE_COLORS[z]?.deep || '#64748b' }}
            >
              + {teamLabel(z)}
            </span>
          ))}
        </div>
      </div>

      {/* Are they actually using it? A dashboard nobody opens is a dashboard that
          isn't doing its job — and the fix is a conversation, not more features.
          A "visit" = they came back after 30+ minutes away, so this counts
          sittings rather than page loads. */}
      {usage && (
        <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            Dashboard usage
          </div>
          {/* Spelled out. "2 in 7 days · 1/7 days" read as a contradiction — two
              different measures side by side with no words between them. Times
              opened and days shown up are both worth knowing (10 visits on one
              Monday is not the same as 10 across the week), so say which is
              which. */}
          <div className="mt-1 space-y-0.5 text-[13px] text-slate-700">
            <div>
              Today:{' '}
              <b className={usage.today ? 'text-emerald-700' : 'text-red-600'}>
                {usage.today ? `opened ${usage.today} ${usage.today === 1 ? 'time' : 'times'}` : 'not opened'}
              </b>
            </div>
            <div>
              Last 7 days: <b>opened {usage.week} {usage.week === 1 ? 'time' : 'times'}</b>
              <span className="text-slate-500"> on {usage.days7.size} of 7 days</span>
            </div>
            <div>
              Last 30 days: <b>opened {usage.month} {usage.month === 1 ? 'time' : 'times'}</b>
            </div>
            {usage.last && (
              <div className="text-slate-500">
                Last opened {new Date(usage.last).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
              </div>
            )}
          </div>
        </div>
      )}
      {!usage && (
        <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] font-semibold text-red-700">
          Hasn't opened their dashboard in the last 30 days.
        </div>
      )}

      {/* Private dashboard link — the "where do I go again?" answer. */}
      <div className="mt-4">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          Private dashboard link
        </div>
        {m.manager_access_token ? (
          <>
            <div className="mt-1 break-all rounded-md bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700">
              {dashUrl}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <a
                href={previewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-md bg-brand-navy px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
              >
                Open ↗
              </a>
              <CopyButton value={dashUrl} label="Copy link" />
            </div>
            <div className="mt-1.5 text-[11px] text-slate-400">
              {m.manager_link_sent_at
                ? `Texted to them ${new Date(m.manager_link_sent_at).toLocaleDateString()}`
                : 'Not yet texted to them'}{' '}
              · treat like a password
            </div>
          </>
        ) : (
          <div className="mt-1 text-xs text-amber-700">
            No access token — re-assign this manager on Active sales reps to generate one.
          </div>
        )}
      </div>

      {/* Per-tool setup status for the three configurable tools. */}
      <div className="mt-4 grid grid-cols-1 gap-1.5">
        {CONFIG_TOOLS.map((t) => {
          const val = m[t.field]
          const set = !!(val && String(val).trim())
          return (
            <div key={t.field} className="flex items-center gap-2 text-xs">
              <span aria-hidden="true">{t.icon}</span>
              <span className="font-medium text-slate-700">{t.name}</span>
              {set ? (
                <span className="ml-auto font-semibold text-emerald-600">Set ✓</span>
              ) : (
                <span className="ml-auto font-semibold text-amber-600">Missing</span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function CopyButton({ value, label = 'Copy' }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        } catch {
          /* clipboard blocked — no-op */
        }
      }}
      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
    >
      {copied ? 'Copied!' : label}
    </button>
  )
}

// 📈 INSPECTION SIGNINGS AVERAGE (Neal, 2026-10-06): inspection-pin hours, conversations, signings per
// hour / per 40-hr week by shift, best + lowest converting reps — any date range. The report lives in CCG
// (?mode=inspconversion, where the map data is); shown here in a frame. Closed by default, remembered.
function InspSigningsAverage() {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('insp_avg_open') === '1' } catch { return false } })
  const toggle = () => setOpen((o) => { try { localStorage.setItem('insp_avg_open', o ? '0' : '1') } catch { /* private */ } return !o })
  const url = 'https://free-roof-inspections.netlify.app/?mode=inspconversion&embed=1'
  return (
    <section className="mb-4 rounded-xl border-2 border-indigo-700 bg-white">
      <button type="button" onClick={toggle} className="flex w-full items-center justify-between gap-2 rounded-t-lg bg-indigo-700 px-4 py-3 text-left text-white">
        <span className="text-lg font-bold">📈 Inspection Signings Average</span>
        <span className="text-sm opacity-90">{open ? '▾ Hide' : '▸ per hour · per 40-hr week · by shift · best & lowest'}</span>
      </button>
      {open && (
        <div className="p-2">
          <div className="mb-1 text-right"><a href={url.replace('&embed=1', '')} target="_blank" rel="noreferrer" className="text-xs font-semibold text-indigo-700 underline">Open full page ↗</a></div>
          <iframe title="Inspection Signings Average" src={url} className="w-full rounded-lg border border-slate-200" style={{ height: 1100 }} />
        </div>
      )}
    </section>
  )
}

// 📊 YEAR vs YEAR (Neal, 2026-11-02): "compare January of 25 to January of 26 ... how many sits, how many sold, closing
// percentage, gross dollars ... how many were metal, exposed fastener and standing seam versus shingle, and another column
// for other." To see whether the extra spend on recruiting, training and managers is paying off: fewer opportunities,
// worse closing, or smaller roofs. Data: CCG year-compare (every sold deal tallied nightly by Sold Date month).
// Sits / closing % are counted month by month (Neal, 2026-11-02: the records go back; the old scan just ran out).
const YC_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const YC_COLS = [
  { key: 'sits', label: 'Sits', fmt: (v) => v },
  { key: 'sitpct', label: 'Sit %', fmt: (v) => Math.round(v) + '%', title: 'Sits ÷ appointments' },
  { key: 'units', label: 'Sold', fmt: (v) => v },
  { key: 'close', label: 'Close %', fmt: (v) => v + '%' },
  { key: 'gross', label: 'Gross $', fmt: (v) => fmtVal(v, 'dollars') },
  { key: 'ticket', label: 'Avg ticket', fmt: (v) => '$' + Math.round(v).toLocaleString() },
  { key: 'sq', label: 'Avg squares', fmt: (v) => v.toFixed(1) },
  { key: 'roofsq', label: 'Roof $ / sq', fmt: (v) => '$' + Math.round(v).toLocaleString(), title: 'Roof Price ONLY ÷ squares (contract price when roof-only is blank), metal + shingle together' },
  { key: 'metalsq', label: 'Metal $ / sq', fmt: (v) => '$' + Math.round(v).toLocaleString(), title: 'Same, metal deals only' },
  { key: 'shinglesq', label: 'Shingle $ / sq', fmt: (v) => '$' + Math.round(v).toLocaleString(), title: 'Same, shingle-only deals' },
  { key: 'persq', label: 'Contract $ / sq', fmt: (v) => '$' + Math.round(v).toLocaleString(), title: 'Whole contract (with insulation, IRBADS, permit, adders) ÷ squares' },
  { key: 'ef', label: 'Exposed fastener', fmt: (v) => v },
  { key: 'ss', label: 'Standing seam', fmt: (v) => v },
  { key: 'shingle', label: 'Shingle', fmt: (v) => v },
  { key: 'other', label: 'Other', fmt: (v) => v, title: 'Stone coated, tile, Permalock' },
  { key: 'flat', label: 'Flat', fmt: (v) => v, title: 'Deals with a flat section (Mod bit / TPO)' },
  { key: 'irbads', label: 'IRBADS', fmt: (v) => v },
]
function ycSum(ms) {
  const t = { units: 0, gross: 0, sq_units: 0, squares: 0, sq_gross: 0, roof_sq: 0, roof_gross: 0, metal_sq: 0, metal_gross: 0, shingle_sq: 0, shingle_gross: 0, appts: null, ef: 0, ss: 0, shingle: 0, other: 0, flat: 0, irbads: 0, sits: null, sit_sold: null }
  for (const m of ms) {
    if (!m) continue
    for (const k of ['units', 'gross', 'sq_units', 'squares', 'sq_gross', 'roof_sq', 'roof_gross', 'metal_sq', 'metal_gross', 'shingle_sq', 'shingle_gross', 'ef', 'ss', 'shingle', 'other', 'flat', 'irbads']) t[k] += m[k] || 0
    if (m.sits != null) { t.sits = (t.sits || 0) + m.sits; t.sit_sold = (t.sit_sold || 0) + (m.sit_sold || 0); t.appts = (t.appts || 0) + (m.appts || 0) }
  }
  return t
}
function ycRow(m) {
  const sitpct = m && m.sits != null && m.appts ? (100 * m.sits) / m.appts : null
  if (!m || !m.units) return m && m.sits != null ? { sits: m.sits, sitpct } : {}
  return {
    sits: m.sits ?? null, sitpct, units: m.units,
    close: m.sits ? Math.round((100 * (m.sit_sold ?? 0)) / m.sits) : null,
    gross: m.gross, ticket: m.gross / m.units,
    sq: m.sq_units ? m.squares / m.sq_units : null, persq: m.squares ? m.sq_gross / m.squares : null, roofsq: m.roof_sq ? m.roof_gross / m.roof_sq : null, metalsq: m.metal_sq ? m.metal_gross / m.metal_sq : null, shinglesq: m.shingle_sq ? m.shingle_gross / m.shingle_sq : null,
    ef: m.ef, ss: m.ss, shingle: m.shingle, other: m.other, flat: m.flat ?? null, irbads: m.irbads,
  }
}
// 📊 Bars by month (Neal, 2026-11-02: "a column that says January, and above January three bars: 2024, 2025, 2026").
// One metric at a time, every year side by side for each month. Hover a bar for its number.
const YC_BAR_COLORS = ['#94a3b8', '#0ea5e9', '#0369a1', '#f59e0b']
const YC_GRAPHS = ['units', 'sits', 'sitpct', 'close', 'ticket', 'roofsq', 'metalsq', 'shinglesq']
function YearBars({ months, years, metric }) {
  const col = YC_COLS.find((c) => c.key === metric) || YC_COLS[1]
  const val = (y, mo) => { const r = ycRow(months[`${y}-${String(mo).padStart(2, '0')}`]); const v = r[metric]; return v != null && Number.isFinite(v) ? v : null }
  const all = years.flatMap((y) => YC_MONTHS.map((_, i) => val(y, i + 1))).filter((v) => v != null)
  const max = Math.max(1, ...all)
  const W = 960, H = 300, L = 8, B = 26, T = 30, gw = (W - L * 2) / 12, bw = Math.min(30, (gw - 10) / years.length)
  // Numbers ON the bars (Neal, 2026-11-02: "I gotta hover ... and wait for it to show up"). Short form so they fit.
  const short = (v) => {
    if (['gross'].includes(metric)) return v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M' : '$' + Math.round(v / 1e3) + 'k'
    if (['ticket'].includes(metric)) return '$' + (v / 1e3).toFixed(1) + 'k'
    if (/sq$/.test(metric) && metric !== 'sq') return '$' + Math.round(v)
    if (metric === 'sq') return v.toFixed(1)
    if (['close', 'sitpct'].includes(metric)) return Math.round(v) + '%'
    return String(Math.round(v))
  }
  // YEAR TOTALS under the graph (Neal: "total number of sits for the year ... average square or ticket for the year").
  // Counts add up; rates and averages are worked out over the whole year, not averaged month to month. The newest
  // year's months so far are also shown for the older years, so "so far this year" is apples to apples.
  const keyOf = (y, mo) => `${y}-${String(mo).padStart(2, '0')}`
  const newest = years[years.length - 1]
  const nowET = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  const lastMo = Number(nowET.slice(0, 4)) === newest ? Number(nowET.slice(5, 7)) - 1 : 12 // complete months only
  const yearVal = (y, upTo) => { const v = ycRow(ycSum(Array.from({ length: upTo }, (_, i) => months[keyOf(y, i + 1)])))[metric]; return v != null && Number.isFinite(v) ? v : null }
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height: 'auto' }}>
        {[0.25, 0.5, 0.75, 1].map((f) => <line key={f} x1={L} x2={W - L} y1={T + (H - T - B) * (1 - f)} y2={T + (H - T - B) * (1 - f)} stroke="#e2e8f0" />)}
        {YC_MONTHS.map((m, i) => {
          const gx = L + i * gw + (gw - bw * years.length) / 2
          return (
            <g key={m}>
              {years.map((y, k) => {
                const v = val(y, i + 1); if (v == null) return null
                const h = ((H - T - B) * v) / max, x = gx + k * bw, yTop = H - B - h
                return (
                  <g key={y}>
                    <rect x={x + 1} y={yTop} width={bw - 2} height={h} rx="2" fill={YC_BAR_COLORS[k % YC_BAR_COLORS.length]}><title>{`${m} ${y}: ${col.fmt(v)}`}</title></rect>
                    <text x={x + bw / 2} y={yTop - 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#334155">{short(v)}</text>
                  </g>
                )
              })}
              <text x={L + i * gw + gw / 2} y={H - 8} textAnchor="middle" fontSize="12" fill="#475569" fontWeight="600">{m}</text>
            </g>
          )
        })}
        <text x={L} y={12} fontSize="11" fill="#64748b">top line = {col.fmt(max)}</text>
      </svg>
      <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-700">
        {years.map((y, k) => {
          const full = yearVal(y, 12), sameTo = y !== newest && lastMo > 0 && lastMo < 12 ? yearVal(y, lastMo) : null
          return (
            <span key={y} className="inline-flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 rounded-sm" style={{ background: YC_BAR_COLORS[k % YC_BAR_COLORS.length] }} />
              <b>{y}</b>
              <span>{full != null ? col.fmt(full) : '—'}{y === newest && lastMo < 12 ? ` (Jan–${YC_MONTHS[lastMo - 1] || ''} so far)` : ' for the year'}</span>
              {sameTo != null && <span className="text-slate-500">· Jan–{YC_MONTHS[lastMo - 1]}: <b className="text-slate-700">{col.fmt(sameTo)}</b></span>}
            </span>
          )
        })}
      </div>
    </div>
  )
}
function YearCompare() {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('year_compare_open') === '1' } catch { return false } })
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [ya, setYa] = useState(null)
  const [yb, setYb] = useState(null)
  const [month, setMonth] = useState('all') // 'all' or 1..12
  const [priceDate, setPriceDate] = useState('2026-10-05')
  const [priceEdit, setPriceEdit] = useState(null)
  const load = async (refresh = false) => {
    setBusy(true); setErr('')
    try {
      const r = await report('year-compare' + (refresh ? '?refresh=1' : ''))
      const d = await r.json()
      if (d?.ok) { setData(d.data); if (d.price_increase_date) setPriceDate(d.price_increase_date); if (refresh) setRefreshing(true) } else setErr(d?.error || 'Could not load.')
    } catch { setErr('Network error.') }
    setBusy(false)
  }
  const toggle = () => setOpen((o) => { try { localStorage.setItem('year_compare_open', o ? '0' : '1') } catch { /* private */ } if (!o && !data) load(); return !o })
  useEffect(() => { if (open && !data) load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // After Refresh, check back every 30s until the new pull lands (takes a few minutes).
  useEffect(() => {
    if (!refreshing) return
    const before = data?.at
    const t = setInterval(async () => {
      try { const d = await (await report('year-compare')).json(); if (d?.data?.at && d.data.at !== before) { setData(d.data); setRefreshing(false) } } catch { /* keep trying */ }
    }, 30000)
    return () => clearInterval(t)
  }, [refreshing]) // eslint-disable-line react-hooks/exhaustive-deps

  const months = data?.months || {}
  // From 2025 on (Neal, 2026-11-02: "get rid of 2024").
  const years = [...new Set(Object.keys(months).map((k) => Number(k.slice(0, 4))))].filter((y) => y >= 2025).sort()
  const A = ya ?? (years.length > 1 ? years[years.length - 2] : years[0])
  const B = yb ?? years[years.length - 1]
  const get = (y, mo) => months[`${y}-${String(mo).padStart(2, '0')}`]
  // Year to date = the same months in both years, through the latest month the newer year has.
  // Complete months only: the month we're in isn't over, so it would compare 2 days against a whole month.
  const nowET = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  const lastB = Number(nowET.slice(0, 4)) === B ? Number(nowET.slice(5, 7)) - 1 : 12
  const rowsFor = month === 'all' ? YC_MONTHS.map((_, i) => i + 1) : [Number(month)]
  const ytdA = ycRow(ycSum(Array.from({ length: lastB }, (_, i) => get(A, i + 1))))
  const ytdB = ycRow(ycSum(Array.from({ length: lastB }, (_, i) => get(B, i + 1))))
  const fullA = ycRow(ycSum(Array.from({ length: 12 }, (_, i) => get(A, i + 1))))
  // TOP LINE (Neal, 2026-11-02: "the machine is better, it doesn't have enough to eat"). Same months both years, and what
  // the missing sits cost: each month's sit gap × that month's closing % in the newer year, at its average ticket.
  const missed = (() => {
    let sits = 0, sales = 0
    for (let mo = 1; mo <= lastB; mo++) {
      const a = get(A, mo), b = get(B, mo)
      if (!a?.sits || !b?.sits) continue
      const gap = a.sits - b.sits
      sits += gap; sales += gap * ((b.units || 0) / b.sits)
    }
    return { sits, sales, dollars: ytdB.ticket ? sales * ytdB.ticket : null }
  })()
  // 💲 PRICE INCREASE before / after (Neal, 2026-11-02: show a buyer the trend from when the new pricing started).
  // Same number of days on each side, plus the same days a year earlier, from the per-deal rows.
  const pr = (() => {
    const rows = data?.rows
    if (!Array.isArray(rows) || !rows.length || !/^\d{4}-\d{2}-\d{2}$/.test(priceDate)) return null
    const etMidnight = (iso) => { const [y, m, d] = iso.split('-').map(Number); const probe = new Date(Date.UTC(y, m - 1, d, 12)); const edt = probe.toLocaleString('en-US', { timeZone: 'America/New_York', timeZoneName: 'short' }).includes('EDT'); return Date.UTC(y, m - 1, d, edt ? 4 : 5) / 1000 }
    const start = etMidnight(priceDate), end = Math.floor(Date.now() / 1000)
    if (start >= end) return null
    const span = end - start, days = Math.max(1, Math.round(span / 86400)), YR = 365 * 86400
    const tally = (a, b) => {
      const t = { n: 0, gross: 0, sqN: 0, sq: 0, sqGross: 0, rSq: 0, rGross: 0, mSq: 0, mGross: 0, sSq: 0, sGross: 0, ef: 0, ss: 0, sh: 0 }
      for (const [sec, amt, sq, f, roof] of rows) {
        if (sec < a || sec >= b) continue
        t.n++; t.gross += amt
        if (sq > 0) { t.sqN++; t.sq += sq; t.sqGross += amt }
        if (sq > 0 && roof > 0) {
          t.rSq += sq; t.rGross += roof
          if (f & (1 | 2 | 8)) { t.mSq += sq; t.mGross += roof } else if (f & 4) { t.sSq += sq; t.sGross += roof }
        }
        if (f & 1) t.ef++; if (f & 2) t.ss++; if (f & 4) t.sh++
      }
      const per30 = 30 / days
      return { units: t.n, units30: t.n * per30, gross30: t.gross * per30, ticket: t.n ? t.gross / t.n : null, sq: t.sqN ? t.sq / t.sqN : null, persq: t.sq ? t.sqGross / t.sq : null, roofsq: t.rSq ? t.rGross / t.rSq : null, metalsq: t.mSq ? t.mGross / t.mSq : null, shinglesq: t.sSq ? t.sGross / t.sSq : null,
        ef: t.n ? (100 * t.ef) / t.n : null, ss: t.n ? (100 * t.ss) / t.n : null, sh: t.n ? (100 * t.sh) / t.n : null }
    }
    const fmtD = (sec) => new Date(sec * 1000).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' })
    return { days, after: tally(start, end), before: tally(start - span, start), lastYr: tally(start - YR, end - YR),
      labels: { after: `${fmtD(start)} – today`, before: `${fmtD(start - span)} – ${fmtD(start - 1)}`, lastYr: `${fmtD(start - YR)} – ${fmtD(end - YR)}` } }
  })()
  const priceMonthKey = priceDate.slice(0, 7)
  const savePriceDate = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(priceEdit || '')) return
    try {
      const r = await report('year-compare', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ price_increase_date: priceEdit }) })
      const d = await r.json()
      if (d?.ok) { setPriceDate(d.price_increase_date); setPriceEdit(null) } else setErr(d?.error || 'Could not save the date.')
    } catch { setErr('Network error.') }
  }
  const PR_ROWS = [
    { k: 'units30', l: 'Sold per 30 days', f: (v) => v.toFixed(1) },
    { k: 'gross30', l: 'Gross per 30 days', f: (v) => fmtVal(v, 'dollars') },
    { k: 'ticket', l: 'Avg ticket', f: (v) => '$' + Math.round(v).toLocaleString() },
    { k: 'roofsq', l: 'Roof $ / square (all)', f: (v) => '$' + Math.round(v).toLocaleString() },
    { k: 'metalsq', l: 'Metal $ / square', f: (v) => '$' + Math.round(v).toLocaleString() },
    { k: 'shinglesq', l: 'Shingle $ / square', f: (v) => '$' + Math.round(v).toLocaleString() },
    { k: 'persq', l: 'Contract $ / square', f: (v) => '$' + Math.round(v).toLocaleString() },
    { k: 'sq', l: 'Avg squares', f: (v) => v.toFixed(1) },
    { k: 'ef', l: '% exposed fastener', f: (v) => Math.round(v) + '%' },
    { k: 'ss', l: '% standing seam', f: (v) => Math.round(v) + '%' },
    { k: 'sh', l: '% shingle', f: (v) => Math.round(v) + '%' },
    { k: 'units', l: 'Sold (total in window)', f: (v) => v },
  ]
  const at = data?.at ? new Date(data.at).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET' : ''

  const Cell = ({ a, b, col }) => {
    const has = (v) => v != null && Number.isFinite(v)
    const up = has(a) && has(b) ? b - a : null
    const tone = up == null || Math.abs(up) < 1e-9 ? 'text-slate-500' : up > 0 ? 'text-emerald-700' : 'text-red-600'
    return (
      <td className="whitespace-nowrap px-2 py-1.5 text-right align-top">
        <div className={`font-semibold ${has(b) ? tone : 'text-slate-300'}`}>{has(b) ? col.fmt(b) : '—'}</div>
        <div className="text-[11px] text-slate-400">{has(a) ? col.fmt(a) : '—'}</div>
      </td>
    )
  }
  const Line = ({ label, a, b, bold }) => (
    <tr className={bold ? 'border-t-2 border-slate-300 bg-slate-50 font-bold' : 'border-t border-slate-100'}>
      <td className="whitespace-nowrap px-2 py-1.5 text-left font-semibold text-slate-700">{label}</td>
      {YC_COLS.map((c) => <Cell key={c.key} a={a[c.key]} b={b[c.key]} col={c} />)}
    </tr>
  )
  return (
    <section className="mb-4 rounded-xl border-2 border-sky-800 bg-white">
      <button type="button" onClick={toggle} className="flex w-full items-center justify-between gap-2 rounded-t-lg bg-sky-800 px-4 py-3 text-left text-white">
        <span className="text-lg font-bold">📊 Year vs Year</span>
        <span className="text-sm opacity-90">{open ? '▾ Hide' : '▸ sits · sold · closing % · gross · ticket · squares · product mix'}</span>
      </button>
      {open && (
        <div className="p-3">
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <select value={A ?? ''} onChange={(e) => setYa(Number(e.target.value))} className="rounded-md border border-slate-300 px-2 py-1">{years.map((y) => <option key={y} value={y}>{y}</option>)}</select>
            <span className="text-slate-500">vs</span>
            <select value={B ?? ''} onChange={(e) => setYb(Number(e.target.value))} className="rounded-md border border-slate-300 px-2 py-1 font-semibold">{years.map((y) => <option key={y} value={y}>{y}</option>)}</select>
            <select value={month} onChange={(e) => setMonth(e.target.value)} className="rounded-md border border-slate-300 px-2 py-1">
              <option value="all">Every month</option>
              {YC_MONTHS.map((m, i) => <option key={m} value={i + 1}>{m} only</option>)}
            </select>
            <span className="flex-1" />
            <span className="text-xs text-slate-500">{refreshing ? 'Pulling fresh numbers… (a few minutes)' : at ? `Updated ${at}` : ''}</span>
            <button type="button" disabled={busy || refreshing} onClick={() => load(true)} className="rounded-md border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">↻ Refresh</button>
          </div>
          {err && <div className="mb-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div>}
          {!data ? (
            <p className="text-sm text-slate-500">{busy ? 'Loading…' : refreshing ? 'First pull is running. It takes a few minutes; this fills in on its own.' : 'No numbers yet. Tap ↻ Refresh.'}</p>
          ) : (
            <>
              {lastB > 0 && (
                <div className="mb-4 rounded-lg border-2 border-sky-800 bg-sky-50 p-3">
                  <div className="mb-2 text-base font-bold text-sky-900">Top line · Jan–{YC_MONTHS[lastB - 1]}, {A} vs {B}</div>
                  <div className="overflow-x-auto">
                    <table className="text-sm">
                      <thead><tr className="text-[11px] uppercase tracking-wide text-slate-500"><th className="px-2 py-1 text-left"></th><th className="px-3 py-1 text-right">{A}</th><th className="px-3 py-1 text-right">{B}</th><th className="px-3 py-1 text-right">Change</th></tr></thead>
                      <tbody>
                        {[['appts', 'Appointments', (v) => Math.round(v).toLocaleString()], ['sits', 'Sits', (v) => Math.round(v).toLocaleString()], ['sitpct', 'Sit %', (v) => Math.round(v) + '%'], ['units', 'Sold', (v) => Math.round(v).toLocaleString()], ['close', 'Closing %', (v) => Math.round(v) + '%'], ['gross', 'Gross $', (v) => fmtVal(v, 'dollars')], ['ticket', 'Avg ticket', (v) => '$' + Math.round(v).toLocaleString()], ['roofsq', 'Roof $ / sq', (v) => '$' + Math.round(v).toLocaleString()]].map(([k, l, f]) => {
                          const a = k === 'appts' ? ycSum(Array.from({ length: lastB }, (_, i) => get(A, i + 1))).appts : ytdA[k]
                          const b = k === 'appts' ? ycSum(Array.from({ length: lastB }, (_, i) => get(B, i + 1))).appts : ytdB[k]
                          const ok = (v) => v != null && Number.isFinite(v)
                          const d = ok(a) && ok(b) ? b - a : null
                          const pctPt = ['sitpct', 'close'].includes(k)
                          return (
                            <tr key={k} className="border-t border-sky-100">
                              <td className="px-2 py-1 font-semibold text-slate-700">{l}</td>
                              <td className="px-3 py-1 text-right text-slate-600">{ok(a) ? f(a) : '—'}</td>
                              <td className="px-3 py-1 text-right font-bold text-slate-900">{ok(b) ? f(b) : '—'}</td>
                              <td className={`px-3 py-1 text-right font-semibold ${d == null || Math.round(d) === 0 ? 'text-slate-500' : d > 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                                {d == null ? '—' : pctPt ? `${d > 0 ? '+' : ''}${Math.round(d)} pts` : `${d > 0 ? '+' : ''}${Math.round((100 * d) / (a || 1))}%`}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  {missed.sits > 0 && (
                    <p className="mt-2 text-sm text-sky-900">
                      <b>{B} had {Math.round(missed.sits).toLocaleString()} fewer sits.</b> At {B}'s own closing % each month, those sits would have been about <b>{Math.round(missed.sales)} more sales</b>{missed.dollars ? <>, roughly <b>{fmtVal(missed.dollars, 'dollars')}</b> at {B}'s average ticket</> : null}.
                    </p>
                  )}
                </div>
              )}
              {/* ALL THE GRAPHS AT ONCE (Neal, 2026-11-02): units, sits, sit %, closing %, average sale, $/square for
                  metal, shingle and both together, so one can be read against another. */}
              <div className="mb-4 grid grid-cols-1 gap-3">
                {YC_GRAPHS.map((k) => (
                  <div key={k} className="rounded-lg border border-slate-200 p-3">
                    <div className="mb-1 text-sm font-bold text-slate-800">{YC_COLS.find((c) => c.key === k)?.label}</div>
                    <YearBars months={months} years={years.slice(-3)} metric={k} />
                  </div>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-300 text-[11px] uppercase tracking-wide text-slate-500">
                      <th className="px-2 py-1 text-left">Month</th>
                      {YC_COLS.map((c) => <th key={c.key} title={c.title || ''} className="whitespace-nowrap px-2 py-1 text-right">{c.label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {rowsFor.map((mo) => <Line key={mo} label={YC_MONTHS[mo - 1] + (`${B}-${String(mo).padStart(2, '0')}` === priceMonthKey ? ' 💲' : '')} a={ycRow(get(A, mo))} b={ycRow(get(B, mo))} />)}
                    {month === 'all' && lastB > 0 && <Line bold label={`Jan–${YC_MONTHS[lastB - 1]}`} a={ytdA} b={ytdB} />}
                    {month === 'all' && lastB > 0 && lastB < 12 && (
                      <tr className="border-t border-slate-100 text-slate-500">
                        <td className="px-2 py-1.5 text-left text-xs">{A} full year</td>
                        {YC_COLS.map((c) => <td key={c.key} className="whitespace-nowrap px-2 py-1.5 text-right text-xs">{fullA[c.key] != null && Number.isFinite(fullA[c.key]) ? c.fmt(fullA[c.key]) : '—'}</td>)}
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 space-y-1 text-xs text-slate-500">
                <p>Big number = <b>{B}</b> (green up, red down), small grey = {A}. Months by Sold Date, Eastern. Every sold deal counts, including ones already installed, paid or in collections; cancelled (Lost) deals don't.</p>
                <p><b>Appointments and sits</b> come from JobNimbus appointment tasks, counted month by month with the same rules as Appointments → Sales: a sold deal is a sit in its Sold Date month; an unsold one counts in the month of its latest appointment; a No Sit is an appointment but not a sit; Lost deals are left out. <b>Closing %</b> = sold ÷ sits. <b>Sit %</b> = sits ÷ appointments.</p>
                <p><b>Roof $ / sq</b> = the deal's JobNimbus "Roof Price ONLY" ÷ its squares; when the roof-only price is blank (early 2025), the contract price stands in. <b>Metal</b> = any deal with exposed fastener, standing seam, Permalock, stone coated or tile; <b>Shingle</b> = shingle-only deals. <b>Sit %</b> = sits ÷ appointments. Squares come from each deal's JobNimbus "# of Squares (Pitch)" + "(Flat)" as the rep typed them. <b>Contract $ / sq</b> = the whole contract (insulation, IRBADS, permit, adders included) ÷ squares, so it runs higher. Both, and Avg squares, use only deals with those fields filled in; months where reps left them blank are thin.</p>
                <p><b>Avg squares</b> uses only deals with squares typed in. <b>Product columns</b> count a deal under each product it has, so they can add up to more than Sold. <b>Other</b> = stone coated, tile and Permalock. <b>Flat</b> = deals with a flat section (Mod bit / TPO), usually alongside metal or shingle. <b>IRBADS</b> = deals with IRBADS on them.</p>
              </div>
              {Array.isArray(data.odd) && data.odd.length > 0 && (
                <details className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm">
                  <summary className="cursor-pointer font-semibold text-red-800">⚠️ {data.odd.length} deal{data.odd.length === 1 ? '' : 's'} with squares that can't be right, left out of the squares numbers. Fix them in JobNimbus.</summary>
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead><tr className="text-left text-red-900"><th className="px-1">Sold</th><th className="px-1">Deal</th><th className="px-1">Rep</th><th className="px-1 text-right">Squares</th><th className="px-1 text-right">Roof price</th><th className="px-1 text-right">Contract</th><th className="px-1 text-right">$ / sq</th></tr></thead>
                      <tbody>
                        {[...data.odd].sort((a, b) => (a.month < b.month ? 1 : -1)).map((o) => (
                          <tr key={o.jnid} className="border-t border-red-100">
                            <td className="px-1">{o.month}</td>
                            <td className="px-1"><a href={`https://app.jobnimbus.com/job/${o.jnid}`} target="_blank" rel="noreferrer" className="font-semibold text-sky-800 underline">{o.name}</a></td>
                            <td className="px-1">{o.sales_rep}</td>
                            <td className="px-1 text-right">{o.squares}</td>
                            <td className="px-1 text-right">{o.roof_only ? '$' + o.roof_only.toLocaleString() : '—'}</td>
                            <td className="px-1 text-right">${(o.contract || 0).toLocaleString()}</td>
                            <td className="px-1 text-right font-bold text-red-700">{o.per_sq != null ? '$' + o.per_sq.toLocaleString() : '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
              <div className="mt-4 rounded-lg border-2 border-amber-500 bg-amber-50 p-3">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="text-base font-bold text-amber-900">💲 Price increase: before vs after</span>
                  <span className="flex-1" />
                  {priceEdit == null ? (
                    <button type="button" onClick={() => setPriceEdit(priceDate)} className="text-xs font-semibold text-amber-900 underline">New pricing started {new Date(priceDate + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} · change</button>
                  ) : (
                    <span className="flex items-center gap-1 text-xs">
                      <input type="date" value={priceEdit} onChange={(e) => setPriceEdit(e.target.value)} className="rounded border border-amber-400 px-1 py-0.5" />
                      <button type="button" onClick={savePriceDate} className="rounded bg-amber-600 px-2 py-0.5 font-semibold text-white">Save</button>
                      <button type="button" onClick={() => setPriceEdit(null)} className="px-1 text-amber-900">Cancel</button>
                    </span>
                  )}
                </div>
                {!pr ? (
                  <p className="text-sm text-amber-900">{data?.rows ? 'The start date is in the future.' : 'Tap ↻ Refresh once to load the deal-level numbers this needs.'}</p>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-amber-300 text-[11px] uppercase tracking-wide text-amber-900">
                            <th className="px-2 py-1 text-left"></th>
                            <th className="px-2 py-1 text-right">Before the price increase<div className="font-normal normal-case">{pr.labels.before}</div></th>
                            <th className="px-2 py-1 text-right">After the price increase<div className="font-normal normal-case">{pr.labels.after}</div></th>
                            <th className="px-2 py-1 text-right">Same dates, one year earlier<div className="font-normal normal-case">{pr.labels.lastYr}</div></th>
                          </tr>
                        </thead>
                        <tbody>
                          {PR_ROWS.map((r) => {
                            const b = pr.before[r.k], a = pr.after[r.k], ok = (v) => v != null && Number.isFinite(v)
                            const tone = ok(a) && ok(b) && Math.abs(a - b) > 1e-9 ? (a > b ? 'text-emerald-700' : 'text-red-600') : 'text-slate-700'
                            return (
                              <tr key={r.k} className="border-t border-amber-200">
                                <td className="px-2 py-1.5 font-semibold text-slate-700">{r.l}</td>
                                <td className="px-2 py-1.5 text-right text-slate-700">{ok(b) ? r.f(b) : '—'}</td>
                                <td className={`px-2 py-1.5 text-right font-bold ${tone}`}>{ok(a) ? r.f(a) : '—'}</td>
                                <td className="px-2 py-1.5 text-right text-slate-500">{ok(pr.lastYr[r.k]) ? r.f(pr.lastYr[r.k]) : '—'}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-2 text-xs text-amber-900"><b>Before</b> = the {pr.days} days just before the new pricing. <b>After</b> = the {pr.days} days since it started (green = better than before, red = worse). <b>One year earlier</b> = the same calendar dates as After, a year back, for the season. Per-30-day numbers make windows of different lengths comparable. Short windows swing a lot, so read this as a trend that firms up each week.</p>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}

// 📋 HARVESTER'S REPORT CARD (Neal, 2026-12-07): its own section right BELOW Pay reports, not inside it. The full
// harvester view (every appointment, sits, sit %, status + credit tools); Pay reports keeps the trimmed pay card.
function HarvesterReportSection() {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('harvester_report_open') === '1' } catch { return false } })
  const toggle = () => setOpen((o) => { try { localStorage.setItem('harvester_report_open', o ? '0' : '1') } catch { /* private */ } return !o })
  return (
    <section className="mb-4 rounded-xl border-2 border-lime-700 bg-white">
      <button type="button" onClick={toggle} className="flex w-full items-center justify-between gap-2 rounded-t-lg bg-lime-700 px-4 py-3 text-left text-white">
        <span className="text-lg font-bold">📋 Harvester's Report Card</span>
        <span className="text-sm opacity-90">{open ? '▾ Hide' : '▸ Show'}</span>
      </button>
      {open && <div className="p-3"><HarvesterReportCard /></div>}
    </section>
  )
}

// 🧭 SCOUT'S and 🚪 HANGER'S REPORT CARDS (Neal, 2026-12-29): their own sections right under the harvester's, same setup.
function ReportSection({ name, title, tone, bar, children }) {
  const key = `${name}_report_open`
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(key) === '1' } catch { return false } })
  const toggle = () => setOpen((o) => { try { localStorage.setItem(key, o ? '0' : '1') } catch { /* private */ } return !o })
  return (
    <section className={`mb-4 rounded-xl border-2 bg-white ${tone}`}>
      <button type="button" onClick={toggle} className={`flex w-full items-center justify-between gap-2 rounded-t-lg px-4 py-3 text-left text-white ${bar}`}>
        <span className="text-lg font-bold">{title}</span>
        <span className="text-sm opacity-90">{open ? '▾ Hide' : '▸ Show'}</span>
      </button>
      {open && <div className="p-3">{children}</div>}
    </section>
  )
}

// PAY REPORTS (Neal, 2026-09-28): every pay report in one place, behind one header,
// so there is only one place to go. Closed by default; remembers if you leave it open.
function PayReports() {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('pay_reports_open') === '1' } catch { return false } })
  const toggle = () => setOpen((o) => { try { localStorage.setItem('pay_reports_open', o ? '0' : '1') } catch { /* private */ } return !o })
  return (
    <section className="mb-4 rounded-xl border-2 border-emerald-700 bg-white">
      <button type="button" onClick={toggle} className="flex w-full items-center justify-between gap-2 rounded-t-lg bg-emerald-700 px-4 py-3 text-left text-white">
        <span className="text-lg font-bold">💰 Pay reports</span>
        <span className="text-sm opacity-90">{open ? '▾ Hide' : '▸ Neal · Managers · Inspection · William · Harvesters · Hangers · Rep no-shows · BTR'}</span>
      </button>
      {open && (
        <div className="space-y-4 p-3">
          <NealPayCard />
          <ManagerPayReport admin />
          <InspectionPayReport />
          <WilliamPayCard />
          <HarvesterPayCard />
          <HangerPayCard />
          <RepNoShowChargesCard />
          <BtrCommissionReport />
        </div>
      )}
    </section>
  )
}

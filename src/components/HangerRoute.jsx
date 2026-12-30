// 🗺 ONE HANGER'S DAY ON A MAP (Neal, 2026-12-30: "That kind of makes me want to look at a way to be able to look at their routes").
// Opened with the Route button next to a day on the Hanger's Report Card. Every house in the order it was hung, numbered, with a line
// from one to the next, how long the long gaps were, and for today the homes still on their list. It's for seeing how a day went and
// helping with it. What's left has the same numbers as their phone, and the road between them (Neal, 12/30: "It's numbering the ones he
// did go to, but what about the ones he hasn't yet?"); their phone sends that when it plans the route. A gap is just the time between two slips: driving, lunch or a phone call all look the same, and it says so.
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { MapContainer, TileLayer, Marker, Popup, Tooltip, Polyline, CircleMarker, useMap, useMapEvents } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import L from 'leaflet'

const LONG = 10   // minutes between two houses that count as a gap
const span = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`)
const COLOR = { first: '#15803d', last: '#dc2626', mid: '#1e3a5f' }
const icons = new Map()
function icon(n, kind, big) {
  const k = `${n}|${kind}|${big}`
  if (!icons.has(k)) {
    const w = big ? 24 : 12
    icons.set(k, L.divIcon({ className: '', iconSize: [w, w], iconAnchor: [w / 2, w / 2], popupAnchor: [0, -w / 2],
      html: `<div data-stop="${n}" style="width:${w}px;height:${w}px;border-radius:50%;background:${COLOR[kind]};border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.5);color:#fff;font:800 ${n > 99 ? 8 : 10}px/${w - 4}px system-ui,sans-serif;text-align:center">${big ? n : ''}</div>` }))
  }
  return icons.get(k)
}
// Still to do: white with a blue number, so it can't be mistaken for one that's hung.
function todoIcon(n) {
  const k = `todo ${n}`
  if (!icons.has(k)) icons.set(k, L.divIcon({ className: '', iconSize: [24, 24], iconAnchor: [12, 12],
    html: `<div data-todo="${n}" style="width:24px;height:24px;box-sizing:border-box;border-radius:50%;background:#fff;border:2px solid #0369a1;box-shadow:0 1px 3px rgba(0,0,0,.4);color:#0369a1;font:800 ${n > 99 ? 9 : 11}px/20px system-ui,sans-serif;text-align:center">${n}</div>` }))
  return icons.get(k)
}
const label = (m) => L.divIcon({ className: '', iconSize: [0, 0], html: `<div style="transform:translate(-50%,-50%);display:inline-block;white-space:nowrap;background:#c2410c;color:#fff;font:800 11px system-ui,sans-serif;padding:2px 7px;border-radius:9px;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.4)">${span(m)}</div>` })

// Moves the map: to the whole day when it opens, then only when a gap or "Whole day" is tapped, never because the numbers refreshed.
function Move({ to }) {
  const map = useMap()
  useEffect(() => { if (to?.pts.length) { map.invalidateSize(); map.fitBounds(to.pts, { padding: [45, 45], maxZoom: 18 }) } }, [map, to])
  return null
}
function Zoom({ set }) { const map = useMapEvents({ zoomend: () => set(map.getZoom()) }); useEffect(() => set(map.getZoom()), [map, set]); return null }

export default function HangerRoute({ title, got, close, onPhoto, photoOpen, clock }) {
  const [zoom, setZoom] = useState(15), [showLeft, setShowLeft] = useState(true), [to, setTo] = useState(null)
  const all = got.houses, left = got.left, road = got.road || [], inOrder = (left || []).filter((h) => h.n)
  // Every number up close; farther out they'd sit on top of each other, so only some of them, and always the first and the last.
  const every = zoom >= 16 ? 1 : zoom >= 15 ? 5 : zoom >= 14 ? 20 : 100
  const numbered = (h) => h.n && (h.n % every === 0 || h === inOrder[0] || h === inOrder[inOrder.length - 1])
  const { stops, gaps, lost } = useMemo(() => {
    const nth = (all || []).map((h, i) => ({ ...h, n: i + 1, after: i ? Math.round((Date.parse(h.at) - Date.parse(all[i - 1].at)) / 60000) : null }))
    const on = nth.filter((h) => h.lat != null && h.lng != null)
    return { stops: on, lost: nth.length - on.length, gaps: nth.filter((h) => h.after >= LONG).map((h) => ({ from: nth[h.n - 2], to: h, min: h.after })) }
  }, [all])
  const at = (h) => [h.lat, h.lng], day = () => (stops.length ? stops : left || []).map(at)
  const ready = !!all && (stops.length > 0 || (left || []).length > 0)
  useEffect(() => { if (ready) setTo({ pts: day() }) }, [ready])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape' && !photoOpen) close() }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
  })
  const ends = new Set(gaps.flatMap((g) => [g.from.n, g.to.n])), last = stops[stops.length - 1]
  const big = (h) => zoom >= 16 || stops.length <= 40 || h === stops[0] || h === last || ends.has(h.n)
  const inGaps = gaps.reduce((t, g) => t + g.min, 0), whole = all?.length > 1 ? Math.round((Date.parse(all[all.length - 1].at) - Date.parse(all[0].at)) / 60000) : 0
  const seen = (g) => g.from.lat != null && g.to.lat != null
  const btn = 'rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-bold text-slate-800 hover:bg-slate-50'
  return createPortal(
    <div role="dialog" aria-label="Route" className="fixed inset-0 z-40 flex flex-col bg-white text-sm text-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2">
        <div>
          <div className="text-base font-bold">{title}</div>
          {all && <div className="text-xs text-slate-600">{all.length ? <>{all.length} hung · {clock(all[0].at)} to {clock(all[all.length - 1].at)}{whole > 0 && ` · ${span(whole)}`}</> : 'Nothing hung yet'}{left?.length > 0 && ` · ${left.length} still on the list`}</div>}
        </div>
        <div className="flex items-center gap-2"><button type="button" disabled={!ready} onClick={() => setTo({ pts: day() })} className={`${btn} disabled:opacity-40`}>Whole day</button><button type="button" onClick={close} className={btn}>Close</button></div>
      </div>
      {!all ? <div className={`flex flex-1 items-center justify-center ${got.err ? 'text-red-700' : 'text-slate-500'}`}>{got.err || 'Loading…'}</div> : !ready ? <div className="flex flex-1 items-center justify-center text-slate-500">Nothing to show on the map for this day.</div> : (
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <div className="min-h-0 flex-1">
            <MapContainer center={day()[0]} zoom={15} style={{ height: '100%', width: '100%' }}>
              <TileLayer attribution='© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
              <Move to={to} /><Zoom set={setZoom} />
              {showLeft && road.map((g, i) => <Polyline key={`r${i} ${g.length}`} positions={g} pathOptions={{ color: '#38bdf8', weight: 4, opacity: 0.7 }} className="road-left" interactive={false} />)}
              {showLeft && (left || []).map((h) => { const tip = <Tooltip>{h.n ? `#${h.n} on their phone · ` : ''}{h.address} · still to do</Tooltip>, k = `l${h.lat},${h.lng},${h.address}`
                return numbered(h) ? <Marker key={`${k} ${h.n}`} position={at(h)} icon={todoIcon(h.n)} zIndexOffset={h === inOrder[0] ? 900 : 0}>{tip}</Marker>
                  : <CircleMarker key={k} center={at(h)} radius={5} pathOptions={{ color: '#fff', weight: 1, fillColor: h.n ? '#0369a1' : '#64748b', fillOpacity: 0.85 }}>{tip}</CircleMarker> })}
              {stops.slice(1).map((h, i) => { const long = h.after >= LONG; return <Polyline key={`p${h.id}`} positions={[at(stops[i]), at(h)]} pathOptions={long ? { color: '#c2410c', weight: 3, dashArray: '6 8' } : { color: '#2563eb', weight: 3, opacity: 0.75 }} interactive={false} /> })}
              {stops.map((h) => (
                <Marker key={h.id} position={at(h)} icon={icon(h.n, h === last ? 'last' : h === stops[0] ? 'first' : 'mid', big(h))} zIndexOffset={h === last || h === stops[0] ? 1500 : big(h) ? 1000 : 0}>
                  <Popup>
                    <div className="space-y-1 text-[13px]"><div className="font-bold">#{h.n} · {clock(h.at)}</div><div>{h.address}{h.city && `, ${h.city}`}</div>
                      {h.after != null && <div className="text-slate-600">{h.after < 1 ? 'Less than a minute' : span(h.after)} after #{h.n - 1}</div>}
                      {h.pic && <button type="button" onClick={() => onPhoto(h)} className="rounded border border-slate-300 bg-white px-2 py-1 font-bold text-slate-800">📷 Photo</button>}</div>
                  </Popup>
                </Marker>))}
              {gaps.filter(seen).map((g) => <Marker key={`g${g.to.id}`} position={[(g.from.lat + g.to.lat) / 2, (g.from.lng + g.to.lng) / 2]} icon={label(g.min)} zIndexOffset={2000} eventHandlers={{ click: () => setTo({ pts: [at(g.from), at(g.to)] }) }} />)}
            </MapContainer>
          </div>
          <div className="max-h-[38vh] shrink-0 space-y-3 overflow-auto border-t border-slate-200 p-3 sm:max-h-none sm:w-72 sm:border-l sm:border-t-0">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              {[['first', 'First'], ['mid', 'In order'], ['last', 'Latest']].map(([k, t]) => <span key={k} className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-full" style={{ background: COLOR[k] }} />{t}</span>)}
            </div>
            {left?.length > 0 && <label className="flex items-center gap-2"><input type="checkbox" checked={showLeft} onChange={(e) => setShowLeft(e.target.checked)} /><span className={`inline-block h-3.5 w-3.5 rounded-full border-2 ${inOrder.length ? 'border-sky-700 bg-white' : 'border-white bg-slate-500'}`} />Show the {left.length} still on the list</label>}
            {left?.length > 0 && <div className="text-xs text-slate-600">{inOrder.length ? 'A white number is a home still to do, with the same number as on their phone. The light blue line is the road they\'ll take. Zoom in to see every number.' : 'Their phone hasn\'t sent the order yet, so these have no numbers. It sends it the next time Zilla Field is opened.'}</div>}
            {left === null && <div className="text-xs text-amber-700">Couldn't load the homes still on the list. It tries again in a minute.</div>}
            <div>
              <div className="font-bold">{gaps.length ? `${gaps.length} ${gaps.length === 1 ? 'gap' : 'gaps'} of ${LONG} minutes or more` : `No gaps of ${LONG} minutes or more`}</div>
              {gaps.length > 0 && <div className="text-xs text-slate-600">{span(inGaps)} of the {span(whole)}. Driving, a break and a phone call all look the same here.</div>}
              <div className="mt-2 space-y-1">{gaps.map((g) => (
                <button key={g.to.id} type="button" disabled={!seen(g)} onClick={() => setTo({ pts: [at(g.from), at(g.to)] })} className="block w-full rounded border border-slate-200 px-2 py-1.5 text-left hover:bg-slate-50">
                  <div className="font-bold text-orange-800">{span(g.min)} <span className="font-normal text-slate-600">{clock(g.from.at)} to {clock(g.to.at)}</span></div>
                  <div className="text-xs text-slate-600">#{g.from.n} {g.from.address} → #{g.to.n} {g.to.address}</div>
                </button>))}</div>
            </div>
            {lost > 0 && <div className="text-xs text-amber-700">{lost} {lost === 1 ? "isn't" : "aren't"} on the map: no location was saved.</div>}
            <div className="text-xs text-slate-500">Tap a number for its time and photo. The dark blue lines go straight from house to house, not along the roads.</div>
          </div>
        </div>)}
    </div>, document.body)
}

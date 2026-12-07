import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase.js'
import { formatAddress, FL_REGIONS, US_STATES, ZIP_PATTERN, YEARS_IN_SALES_OPTIONS } from '../lib/locations.js'
import { ZONE_TEAMS, ZONE_COUNTIES, teamLabel, zoneForCounty } from '../lib/zones.js'
import { formatDateRange, formatDateLong, addDaysIso } from '../lib/dates.js'
import { useTimetable, shortLine, weekWindow, fetchVirtualClassIds } from '../lib/schedule.js'
import { usePersona } from '../lib/PersonaContext.jsx'
import WeekBStatus from '../components/WeekBStatus.jsx'

export default function ClassDetail() {
  const { id } = useParams()
  // Which half of the cohort is being looked at. The Schedule page links in with
  // ?week=A|B; the header, dates and hours all follow it, instead of showing the
  // whole 3-week cohort span regardless of what you clicked.
  const [searchParams] = useSearchParams()
  const viewWeek = (searchParams.get('week') || '').toUpperCase() === 'B' ? 'B' : 'A'
  const timetable = useTimetable()
  // Paperwork status per trainee, so it shows against every name on the roster
  // instead of only in the gate panel. Neal: "it's always been blind to me."
  const [paperwork, setPaperwork] = useState({})
  const loadPaperwork = useCallback(() => {
    if (!id) return
    fetch('/.netlify/functions/trainee-onboarding-api', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'roster', class_id: id, week: viewWeek }),
    }).then((r) => r.json())
      .then((b) => { if (b.ok) setPaperwork(Object.fromEntries(b.people.map((p) => [p.trainee_id, p]))) })
      .catch(() => {})
  }, [id, viewWeek])
  useEffect(() => { loadPaperwork(); const t = setInterval(loadPaperwork, 20000); return () => clearInterval(t) }, [loadPaperwork])

  // What everyone in the class put on their paperwork. Separate from the gate
  // above, which only covers people who have CHECKED IN — the office looks up a
  // shirt size for someone who has not turned up yet just as often.
  const [paperworkDetails, setPaperworkDetails] = useState({})
  useEffect(() => {
    if (!id) return
    fetch('/.netlify/functions/trainee-onboarding-api', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'details', class_id: id }),
    }).then((r) => r.json())
      .then((b) => { if (b.ok) setPaperworkDetails(b.byTrainee || {}) })
      .catch(() => {})
  }, [id])
  const { persona } = usePersona()
  const [cls, setCls] = useState(null)
  const [trainees, setTrainees] = useState([])
  const [stays, setStays] = useState([])
  // Virtual (Zoom) class: no hotels, so no "needs hotel" prompts or Book Hotel buttons.
  const [virtualClass, setVirtualClass] = useState(false)
  // VIRTUAL CLASSES READ AS VIRTUAL (Neal, 2026-10-04: Week B "still referencing classroom"):
  // the schedule says "Virtual class" instead of "Classroom", no address/kiosk/hotels, and the
  // kiosk button opens the week's training room instead.
  const vText = (txt) => (virtualClass ? String(txt || '').replace(/\bClassroom\b/g, 'Virtual class').replace(/\bclassroom\b/g, 'virtual class') : txt)
  const [trainingRooms, setTrainingRooms] = useState([])
  useEffect(() => { if (!virtualClass) return; fetch('/.netlify/functions/meet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'room_list' }) }).then((r) => r.json()).then((j) => setTrainingRooms((j.rooms || []).filter((r) => r.kind === 'training'))).catch(() => {}) }, [virtualClass])
  useEffect(() => { let live = true; fetchVirtualClassIds().then((v) => { if (live) setVirtualClass(v.has(id)) }); return () => { live = false } }, [id])
  const [hotelBusyId, setHotelBusyId] = useState(null)
  const [locations, setLocations] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [message, setMessage] = useState(null)
  const [sending, setSending] = useState(null) // null | 'all' | trainee_id
  const [weekBResult, setWeekBResult] = useState(null) // audit of the last Week B send
  const [editingLocation, setEditingLocation] = useState(false)
  const [locationDraft, setLocationDraft] = useState('')
  const [editingWeek, setEditingWeek] = useState(false)
  // The weekday the class actually starts, for the confirmation badges. A week
  // that gets moved must not still say "Monday".
  const startDayLabel = (() => {
    const d = cls?.week_start_date;
    if (!d) return 'on the first day';
    const [y, m, day] = String(d).slice(0, 10).split('-').map(Number);
    if (!y) return 'on the first day';
    return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  })();
  const [weekDraft, setWeekDraft] = useState({ start: '', end: '', schedule: '' })
  const [editingTraineeId, setEditingTraineeId] = useState(null)
  const [traineeDraft, setTraineeDraft] = useState(null)
  const [addingTrainee, setAddingTrainee] = useState(false)
  const [newTraineeDraft, setNewTraineeDraft] = useState(blankTrainee())
  const [startingTest, setStartingTest] = useState(false)
  // Reschedule + cancel-class state. reschedulingTrainee is the row
  // being moved; cancellingClass is a boolean toggling the
  // bulk-reschedule modal that fires when admin cancels the whole
  // class. upcomingClasses powers the target-class picker in both.
  const [reschedulingTrainee, setReschedulingTrainee] = useState(null)
  const [cancellingClass, setCancellingClass] = useState(false)
  const [upcomingClasses, setUpcomingClasses] = useState([])

  // When a trainee is opened for edit with no zone AND no county on file, geocode
  // their address → county so the zone suggestion works for everyone (not just the
  // few whose county was captured at registration). Fires once per edit-open.
  useEffect(() => {
    if (!editingTraineeId || !traineeDraft) return
    if (traineeDraft.region || traineeDraft.county) return
    if (!traineeDraft.street_address && !traineeDraft.city && !traineeDraft.zip) return
    let live = true
    fetch('/.netlify/functions/suggest-zone', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ street_address: traineeDraft.street_address, city: traineeDraft.city, state: traineeDraft.state, zip: traineeDraft.zip }),
    })
      .then((r) => r.json())
      .then((j) => { if (live && j.ok && j.county) setTraineeDraft((d) => (d && !d.region && !d.county ? { ...d, county: j.county } : d)) })
      .catch(() => {})
    return () => { live = false }
  }, [editingTraineeId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load()
    loadLocations()
  }, [id])

  async function load() {
    setLoading(true)
    setError(null)
    const { data, error: err } = await supabase
      .from('classes')
      .select(
        'id, region, week_start_date, week_end_date, location_id, schedule_details, day_2_it_notified_at, it_completed_at, graduation_report_sent_at, attendance_only, cancelled_at, locations(*), trainees!class_id(*, info_updated_at, attendance(attendance_date, confirmed)), test_attempts(*)',
      )
      .eq('id', id)
      .maybeSingle()
    if (err) {
      setError(err.message)
    } else if (!data) {
      setError('Class not found.')
    } else {
      setCls(data)
      setTrainees((data.trainees || []).sort(byName))
      setLocationDraft(data.location_id || '')
      // Hotel bookings for this class (room cards + the no-show cancel flow).
      const { data: stayRows } = await supabase
        .from('trainee_hotel_stays')
        .select('id, trainee_id, cancelled_at, info_sent_at')
        .eq('class_id', id)
      setStays(stayRows || [])
    }
    setLoading(false)
  }

  async function loadLocations() {
    const { data } = await supabase
      .from('locations')
      .select('id, name, region, street_address, city, state, zip')
      .order('name', { ascending: true })
    setLocations(data || [])
  }

  // "Hotel Booked" on the roster: one click records the trainee's room at the
  // company HOTEL (the Hotels page directory), with the right nights.
  //
  // It used to copy the class's MEETING VENUE in as the hotel. That was right
  // when classes met at hotels; since training moved to the Training Suite it
  // saved the training centre as everyone's hotel, and "Send hotel info" texted
  // trainees the training centre's address instead of a room (Neal, 2026-09-27:
  // two Week A classes in a row, 16 bookings since August).
  async function bookHotel(t) {
    setMessage(null)
    const { data: hotels } = await supabase.from('hotels').select('*').neq('active', false).order('name')
    const list = hotels || []
    if (!list.length) {
      setMessage({ type: 'error', text: 'No hotel is set up yet. Add it on the Hotels page (Setup ▾ → Hotels → hotel list), then book here.' })
      return
    }
    let h = list[0]
    if (list.length > 1) {
      const pick = window.prompt(`Which hotel is ${t.first_name} staying at?\n\n` + list.map((x, i) => `${i + 1}. ${x.name}`).join('\n') + '\n\nType the number:', '1')
      if (pick == null) return
      h = list[parseInt(pick, 10) - 1]
      if (!h) { setMessage({ type: 'error', text: 'No hotel picked, nothing was booked.' }); return }
    }
    // Nights: Week A = first class day, out 2 days later (Mon+Tue nights, out
    // Wed). Week B = its Monday, out Friday. Which week is decided by today.
    const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
    const mondayOf = (iso) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10) }
    const ws = cls?.week_start_date
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
    const weekB = ws && today >= addDays(mondayOf(ws), 7)
    const checkIn = ws ? (weekB ? addDays(mondayOf(ws), 7) : ws) : null
    // One-week training (Neal, 2026-11-24): class runs Mon–Fri, so the room is Mon–Thu nights, checkout Fri.
    const checkOut = checkIn ? addDays(checkIn, 4) : null
    setHotelBusyId(t.id)
    const { error: err } = await supabase.from('trainee_hotel_stays').insert({
      trainee_id: t.id,
      class_id: id,
      phase: weekB ? 'B' : 'A',
      hotel_name: h.name || '',
      hotel_street_address: h.street_address || null,
      hotel_city: h.city || null,
      hotel_state: h.state || null,
      hotel_zip: h.zip || null,
      hotel_phone: h.phone || null,
      hotel_contact_email: h.contact_email || null,
      check_in_date: checkIn,
      check_out_date: checkOut,
      guest_name: `${t.first_name || ''} ${t.last_name || ''}`.trim(),
    })
    setHotelBusyId(null)
    if (err) {
      setMessage({ type: 'error', text: err.message })
      return
    }
    setMessage({ type: 'success', text: `Room booked for ${t.first_name} ${t.last_name} at ${h.name}${checkIn ? ` (${checkIn} → ${checkOut})` : ''}. Add the confirmation # on the Hotels page before sending hotel info.` })
    load()
  }

  // "Cancelled Hotel" — stamps cancelled_at, the OFF SWITCH for the hourly
  // no-show alert texts. The booking stays on record as cancelled.
  async function cancelHotel(stay, t) {
    if (!confirm(`Mark ${t.first_name} ${t.last_name}'s room as cancelled? This stops the hourly "cancel the room" alert texts.`)) return
    setHotelBusyId(t.id)
    setMessage(null)
    const { error: err } = await supabase
      .from('trainee_hotel_stays')
      .update({ cancelled_at: new Date().toISOString() })
      .eq('id', stay.id)
    setHotelBusyId(null)
    if (err) {
      setMessage({ type: 'error', text: err.message })
      return
    }
    setMessage({ type: 'success', text: `Hotel cancelled for ${t.first_name} ${t.last_name}. The hourly alerts will stop.` })
    load()
  }

  async function saveLocation() {
    setMessage(null)
    const { error: err } = await supabase
      .from('classes')
      .update({ location_id: locationDraft || null })
      .eq('id', id)
    if (err) {
      setMessage({ type: 'error', text: err.message })
      return
    }
    setEditingLocation(false)
    load()
  }

  async function updateRegion(newRegion) {
    setMessage(null)
    const { error: err } = await supabase
      .from('classes')
      .update({ region: newRegion, location_id: null })
      .eq('id', id)
    if (err) {
      setMessage({ type: 'error', text: err.message })
      return
    }
    load()
  }

  function startEditWeek() {
    setWeekDraft({
      start: cls?.week_start_date || '',
      end: cls?.week_end_date || '',
      schedule: cls?.schedule_details || '',
    })
    setEditingWeek(true)
    setMessage(null)
  }

  function cancelEditWeek() {
    setEditingWeek(false)
  }

  async function saveWeek() {
    setMessage(null)
    if (!weekDraft.start || !weekDraft.end) {
      setMessage({ type: 'error', text: 'Both start and end dates are required.' })
      return
    }
    if (weekDraft.end < weekDraft.start) {
      setMessage({ type: 'error', text: 'End date must be on or after the start date.' })
      return
    }
    const { error: err } = await supabase
      .from('classes')
      .update({
        week_start_date: weekDraft.start,
        week_end_date: weekDraft.end,
        schedule_details: weekDraft.schedule.trim() || null,
      })
      .eq('id', id)
    if (err) {
      setMessage({ type: 'error', text: err.message })
      return
    }
    setEditingWeek(false)
    setMessage({ type: 'success', text: 'Class week updated.' })
    load()
  }

  function startEditTrainee(t) {
    setEditingTraineeId(t.id)
    setTraineeDraft({
      first_name: t.first_name || '',
      last_name: t.last_name || '',
      phone: t.phone || '',
      email: t.email || '',
      needs_hotel: !!t.needs_hotel,
      years_in_sales: t.years_in_sales || '',
      street_address: t.street_address || '',
      city: t.city || '',
      state: t.state || '',
      zip: t.zip || '',
      county: t.county || t.home_county || '',
      region: t.region || '',
    })
    setMessage(null)
  }

  function cancelEditTrainee() {
    setEditingTraineeId(null)
    setTraineeDraft(null)
  }

  async function saveEditTrainee() {
    if (!traineeDraft) return
    if (!traineeDraft.first_name.trim() || !traineeDraft.last_name.trim() || !traineeDraft.phone.trim()) {
      setMessage({ type: 'error', text: 'First name, last name, and phone are required.' })
      return
    }
    setMessage(null)
    const { error: err } = await supabase
      .from('trainees')
      .update({
        first_name: traineeDraft.first_name.trim(),
        last_name: traineeDraft.last_name.trim(),
        phone: traineeDraft.phone.trim(),
        email: traineeDraft.email.trim() || null,
        needs_hotel: !!traineeDraft.needs_hotel,
        years_in_sales: traineeDraft.years_in_sales || null,
        street_address: traineeDraft.street_address.trim() || null,
        city: traineeDraft.city.trim() || null,
        state: traineeDraft.state.trim().toUpperCase() || null,
        zip: traineeDraft.zip.trim() || null,
        region: (traineeDraft.region || '').trim() || null,
      })
      .eq('id', editingTraineeId)
    if (err) {
      setMessage({ type: 'error', text: err.message })
      return
    }
    setEditingTraineeId(null)
    setTraineeDraft(null)
    setMessage({
      type: 'success',
      text: 'Trainee updated. If you fixed the phone number, click Send / Resend text to deliver the link to the new number.',
    })
    load()
  }

  async function deleteTrainee(t) {
    if (!confirm(`Delete ${t.first_name} ${t.last_name}? This removes them from the class and any attendance history.`)) return
    setMessage(null)
    const { error: err } = await supabase.from('trainees').delete().eq('id', t.id)
    if (err) {
      setMessage({ type: 'error', text: err.message })
      return
    }
    setMessage({ type: 'success', text: `Removed ${t.first_name} ${t.last_name}.` })
    load()
  }

  // Pulled when the Reschedule or Cancel Class modal opens — list of
  // upcoming, non-cancelled classes (excluding this one) the rep can
  // target. Sorted soonest-first.
  async function loadUpcomingClasses() {
    const todayIso = new Date().toISOString().slice(0, 10)
    const { data, error: err } = await supabase
      .from('classes')
      .select('id, region, week_start_date, week_end_date, cancelled_at, locations(name, city), trainees!class_id(id)')
      .gte('week_end_date', todayIso)
      .is('cancelled_at', null)
      .neq('id', id)
      .order('week_start_date', { ascending: true })
    if (err) {
      setMessage({ type: 'error', text: `Couldn't load upcoming classes: ${err.message}` })
      return []
    }
    return data || []
  }

  // Reschedule one trainee. targetClassId === null means the general
  // holding pool (no class assigned). Either way, holding=true and we
  // stamp rescheduled_from_class_id so admin/HM can see where they
  // came from later.
  async function rescheduleTrainee(t, targetClassId) {
    setMessage(null)
    const { error: err } = await supabase
      .from('trainees')
      .update({
        class_id: targetClassId, // null = general pool
        holding: true,
        rescheduled_from_class_id: id,
        // Re-enable enrolled in case they had previously been unenrolled —
        // rescheduling is an intentional re-engagement.
        enrolled: true,
      })
      .eq('id', t.id)
    if (err) {
      setMessage({ type: 'error', text: err.message })
      return false
    }
    const where = targetClassId
      ? `the holding list of the selected class`
      : `the general holding pool`
    setMessage({
      type: 'success',
      text: `Moved ${t.first_name} ${t.last_name} to ${where}.`,
    })
    setReschedulingTrainee(null)
    load()
    return true
  }

  // Build the human-readable "→ destination" label for one trainee
  // given the chosen target class id (or null = general pool). Used
  // by the cancel-class notifier to text/email the Hiring Manager a
  // breakdown of where each trainee ended up.
  function destinationLabel(targetClassId, upcomingList) {
    if (targetClassId == null) return 'General holding pool'
    const target = upcomingList.find((c) => c.id === targetClassId)
    if (!target) return 'Selected class holding list'
    const where = target.locations?.name || `${target.region || 'Region'} — TBD`
    return `${where} holding list (${target.week_start_date || ''})`
  }

  // Cancel the entire class. Stamps cancelled_at on the class row and
  // moves every currently-enrolled trainee to their chosen destination
  // (general pool by default — the modal lets admin pick per trainee).
  // After the DB updates land, fire the cancel-class notifier as a
  // fire-and-forget call so the office is texted and the Hiring
  // Manager gets the full reschedule breakdown.
  async function cancelClass(perTraineeTargets) {
    setMessage(null)
    // perTraineeTargets is a Map<trainee_id, targetClassId|null>
    // First, stamp the class as cancelled.
    const { error: cErr } = await supabase
      .from('classes')
      .update({ cancelled_at: new Date().toISOString() })
      .eq('id', id)
    if (cErr) {
      setMessage({ type: 'error', text: `Couldn't cancel class: ${cErr.message}` })
      return
    }
    // Then move each trainee to their chosen destination. Batched by
    // target so we issue one update per group of trainees with the
    // same destination — keeps it fast even with 40+ trainees.
    const byTarget = new Map() // targetClassId(null|uuid) -> [traineeId, ...]
    for (const [tid, target] of perTraineeTargets) {
      const key = target == null ? '__null__' : target
      if (!byTarget.has(key)) byTarget.set(key, [])
      byTarget.get(key).push(tid)
    }
    let errors = 0
    for (const [key, ids] of byTarget) {
      const targetClassId = key === '__null__' ? null : key
      const { error: tErr } = await supabase
        .from('trainees')
        .update({
          class_id: targetClassId,
          holding: true,
          rescheduled_from_class_id: id,
          enrolled: true,
        })
        .in('id', ids)
      if (tErr) errors++
    }
    setCancellingClass(false)
    if (errors > 0) {
      setMessage({
        type: 'error',
        text: `Class cancelled, but ${errors} trainee group${errors === 1 ? '' : 's'} couldn't be moved. Refresh and try again.`,
      })
    } else {
      setMessage({
        type: 'success',
        text: `Class cancelled. ${perTraineeTargets.size} trainee${perTraineeTargets.size === 1 ? '' : 's'} moved to their chosen destinations.`,
      })
    }
    // Build the breakdown summary and fire the notifier. Looks up each
    // trainee's chosen destination + name, then POSTs the array. Fire-
    // and-forget — the cancel itself already succeeded; notification
    // failures shouldn't block the UI from settling.
    const traineeMap = new Map(trainees.map((t) => [t.id, t]))
    const summary = []
    for (const [tid, target] of perTraineeTargets) {
      const trainee = traineeMap.get(tid)
      if (!trainee) continue
      summary.push({
        name: `${trainee.first_name} ${trainee.last_name}`,
        destination: destinationLabel(target, upcomingClasses),
      })
    }
    fetch('/.netlify/functions/notify-class-cancelled', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        class_id: id,
        cancelled_by: persona?.name || 'Admin',
        reschedule_summary: summary,
      }),
    }).catch((err) => {
      // Surface a tiny note but don't undo the cancel — the DB is
      // already updated. Admin can re-fire from /notifications or
      // just text people manually if this failed.
      console.warn('Cancel-class notifier failed (non-fatal):', err)
    })
    load()
  }

  // Hiring-Manager-side action: admit a holding trainee into the
  // active roster of this class. Just flips holding=false.
  async function admitFromHolding(t) {
    setMessage(null)
    const { error: err } = await supabase
      .from('trainees')
      .update({ holding: false })
      .eq('id', t.id)
    if (err) {
      setMessage({ type: 'error', text: err.message })
      return
    }
    setMessage({
      type: 'success',
      text: `Admitted ${t.first_name} ${t.last_name} to the active roster.`,
    })
    load()
  }

  async function unenrollTrainee(t) {
    const reason = prompt(
      `Unenroll ${t.first_name} ${t.last_name}? They'll be hidden from the active roster and won't receive further texts. Reason (optional):`,
      '',
    )
    if (reason === null) return // cancelled
    setMessage(null)
    const { error: err } = await supabase
      .from('trainees')
      .update({
        enrolled: false,
        unenrolled_at: new Date().toISOString(),
        unenrolled_reason: reason.trim() || null,
      })
      .eq('id', t.id)
    if (err) {
      setMessage({ type: 'error', text: err.message })
      return
    }
    setMessage({ type: 'success', text: `Unenrolled ${t.first_name} ${t.last_name}.` })
    load()
  }

  // Mark a trainee as a DROPOUT — the Week A / Week B weed-out. Distinct from
  // Unenroll: it stamps its own dropped_out_at/reason (so we can report on
  // dropouts) AND flips enrolled / is_active_sales_rep / is_field_trainee to
  // false so they immediately fall off the active roster, the manager team
  // dashboard, and the harvest map. Reversible via Re-enroll in the Dropped-out
  // section.
  async function dropoutTrainee(t) {
    const reason = prompt(
      `Mark ${t.first_name} ${t.last_name} as a DROPOUT?\n\nThey're removed from this class and the active roster, pulled off the manager team dashboard + harvest map, and logged as a dropout for your weed-out tracking. You can Re-enroll them later if it was a mistake.\n\nReason (optional):`,
      '',
    )
    if (reason === null) return // cancelled
    setMessage(null)
    const now = new Date().toISOString()
    const { error: err } = await supabase
      .from('trainees')
      .update({
        dropped_out_at: now,
        dropped_out_reason: reason.trim() || null,
        enrolled: false,
        unenrolled_at: now,
        unenrolled_reason: reason.trim() ? `Dropout: ${reason.trim()}` : 'Dropout',
        is_active_sales_rep: false,
        is_field_trainee: false,
      })
      .eq('id', t.id)
    if (err) {
      setMessage({ type: 'error', text: err.message })
      return
    }
    setMessage({ type: 'success', text: `${t.first_name} ${t.last_name} marked as a dropout.` })
    load()
  }

  async function reenrollTrainee(t) {
    const wasDeclined = !!t.declined_at
    const wasDropout = !!t.dropped_out_at
    const confirmMsg = wasDropout
      ? `${t.first_name} ${t.last_name} was marked as a dropout. Re-enroll them and clear the dropout?`
      : wasDeclined
      ? `${t.first_name} ${t.last_name} previously declined this training. Re-enroll them and clear the decline?`
      : `Re-enroll ${t.first_name} ${t.last_name}?`
    if (!confirm(confirmMsg)) return
    setMessage(null)
    const { error: err } = await supabase
      .from('trainees')
      .update({
        enrolled: true,
        unenrolled_at: null,
        unenrolled_reason: null,
        // Clearing the decline stamps lets the system text them again. Only
        // wipe these if the row was actually declined — otherwise leave
        // historical data alone.
        ...(wasDeclined ? { declined_at: null, declined_reason: null } : {}),
        // Reviving a dropout clears the dropout stamps too.
        ...(wasDropout ? { dropped_out_at: null, dropped_out_reason: null } : {}),
      })
      .eq('id', t.id)
    if (err) {
      setMessage({ type: 'error', text: err.message })
      return
    }
    setMessage({ type: 'success', text: `${t.first_name} ${t.last_name} is back in the class.` })
    load()
  }

  function startAddTrainee() {
    setAddingTrainee(true)
    setNewTraineeDraft(blankTrainee())
    setMessage(null)
  }

  function cancelAddTrainee() {
    setAddingTrainee(false)
    setNewTraineeDraft(blankTrainee())
  }

  async function saveNewTrainee() {
    if (!newTraineeDraft.first_name.trim() || !newTraineeDraft.last_name.trim() || !newTraineeDraft.phone.trim()) {
      setMessage({ type: 'error', text: 'First name, last name, and phone are required.' })
      return
    }
    if (newTraineeDraft.needs_hotel !== true && newTraineeDraft.needs_hotel !== false) {
      setMessage({ type: 'error', text: 'Please pick Yes or No on "Needs hotel".' })
      return
    }
    setMessage(null)
    const { error: err } = await supabase.from('trainees').insert({
      class_id: id,
      first_name: newTraineeDraft.first_name.trim(),
      last_name: newTraineeDraft.last_name.trim(),
      phone: newTraineeDraft.phone.trim(),
      email: newTraineeDraft.email.trim() || null,
      needs_hotel: newTraineeDraft.needs_hotel,
      region: (newTraineeDraft.region || '').trim() || null,
    })
    if (err) {
      setMessage({ type: 'error', text: err.message })
      return
    }
    setAddingTrainee(false)
    setNewTraineeDraft(blankTrainee())
    setMessage({ type: 'success', text: 'Trainee added. They appear under "Not sent yet" — send their text when ready.' })
    load()
  }

  async function sendDay2ItReminder() {
    if (
      !confirm(
        `Send the day-2 IT reminder text now?\n\n` +
          `This goes to every active recipient subscribed to "Day 2 reminder — IT, please create emails" in /notifications. ` +
          `The text includes a link to this class's Provision page.`,
      )
    ) {
      return
    }
    setMessage(null)
    try {
      const res = await fetch('/.netlify/functions/force-notify-it-provision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ class_id: cls.id }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (res.status === 404) {
          setMessage({
            type: 'error',
            text: 'SMS endpoint is only available on the deployed Netlify site — not in local npm run dev.',
          })
          return
        }
        throw new Error(body.error || `Request failed: ${res.status}`)
      }
      if (body.recipient_count === 0) {
        setMessage({
          type: 'error',
          text:
            body.warning ||
            'No IT subscribers found. Go to /notifications and subscribe at least one recipient to the day-2 event.',
        })
        return
      }
      setMessage({
        type: 'success',
        text: `Sent day-2 IT reminder to ${body.sent_count} of ${body.recipient_count} subscriber${body.recipient_count === 1 ? '' : 's'}.`,
      })
      load()
    } catch (err) {
      setMessage({ type: 'error', text: err.message || 'Something went wrong.' })
    }
  }

  async function sendCredentialsToTrainees() {
    const today = todayLocalIso()
    // Eligible = enrolled, has a company email, and not already texted.
    // (No "attended today" requirement — credentials can go out to any
    // provisioned trainee. The no-show flow below stays decoupled.)
    const unsent = (cls?.trainees || []).filter((t) => {
      if (t.enrolled === false) return false
      if (!t.company_email) return false
      if (t.credentials_sent_at) return false
      return true
    })
    if (unsent.length === 0) {
      setMessage({
        type: 'error',
        text:
          'Nobody to text right now. The button sends to provisioned trainees (enrolled, left_company_at + have a company email) who haven\'t already been texted.',
      })
      return
    }
    if (
      !confirm(
        `Send credentials text to ${unsent.length} trainee${unsent.length === 1 ? '' : 's'}?\n\n` +
          `Each gets a personal link with their company email + password and iPhone/Android setup steps. ` +
          `Anyone already texted is skipped.`,
      )
    ) {
      return
    }
    setMessage(null)
    try {
      const res = await fetch('/.netlify/functions/send-credentials-sms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          class_id: cls.id,
          trainee_ids: unsent.map((t) => t.id),
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (res.status === 404) {
          setMessage({
            type: 'error',
            text: 'SMS endpoint is only available on the deployed Netlify site — not in local npm run dev.',
          })
          return
        }
        throw new Error(body.error || `Request failed: ${res.status}`)
      }
      const successes = (body.results || []).filter((r) => r.success).length
      const failures = (body.results || []).filter((r) => !r.success)

      // Right after credentials fire, kick the dropout flow for the same day
      // so any no-shows are reported to IT (delete email) + HR/VA (remove
      // from apps). Best-effort — credentials are the headline action; if
      // dropout fan-out hits a snag we still want the success banner to
      // surface what worked.
      //
      // SAFETY GATE: only run the no-show sweep when at least one trainee
      // actually checked in TODAY. The dropout flow auto-unenrolls every
      // enrolled trainee with no confirmed attendance today and tells IT to
      // DELETE their Google Workspace accounts. Now that credentials can be
      // sent on any day (not just after today's kiosk check-ins), firing it
      // on an off-day would flag the whole roster as dropouts. The standalone
      // dropout cron still catches real no-shows during training-day hours.
      const hasCheckinsToday = (cls?.trainees || []).some((t) =>
        (t.attendance || []).some((a) => a.confirmed && a.attendance_date === today),
      )
      let dropoutNote = ''
      if (hasCheckinsToday) try {
        const dRes = await fetch('/.netlify/functions/notify-trainee-dropout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ class_id: cls.id, date: today }),
        })
        const dBody = await dRes.json().catch(() => ({}))
        if (dRes.ok && dBody.candidate_count > 0) {
          const it = dBody.it_notified || {}
          const hr = dBody.hr_notified || {}
          dropoutNote =
            ` Dropouts flagged: ${dBody.candidate_count} no-show${dBody.candidate_count === 1 ? '' : 's'}` +
            ` — IT ${it.sms_sent || 0}/${it.recipient_count || 0}, HR/VA ${hr.sms_sent || 0}/${hr.recipient_count || 0}.`
        } else if (dRes.ok && dBody.candidate_count === 0) {
          dropoutNote = ' No dropouts to report for today.'
        }
      } catch {
        // best-effort — surface in console but don't block UI
      }

      if (failures.length === 0) {
        setMessage({
          type: 'success',
          text: `Sent credentials text to ${successes} trainee${successes === 1 ? '' : 's'}.${dropoutNote}`,
        })
      } else {
        setMessage({
          type: 'error',
          text: `Sent ${successes}, failed ${failures.length}: ${formatFailures(failures, trainees)}.${dropoutNote}`,
        })
      }
      load()
    } catch (err) {
      setMessage({ type: 'error', text: err.message || 'Something went wrong.' })
    }
  }

  async function startFinalTest() {
    if (!confirm('Send the final-test link by email and SMS to every enrolled, registered trainee in this class?')) return
    setMessage(null)
    setStartingTest(true)
    try {
      const res = await fetch('/.netlify/functions/send-final-test-sms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ class_id: cls.id }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        const errMsg =
          res.status === 404
            ? "SMS only works on the deployed Netlify site — not in local 'npm run dev'."
            : body.error || `Request failed: ${res.status}`
        setMessage({ type: 'error', text: errMsg })
        return
      }
      const failures = (body.results || []).filter((r) => !r.success)
      const successes = (body.results || []).filter((r) => r.success).length
      if (failures.length === 0) {
        setMessage({
          type: 'success',
          text: `Sent the final test to ${successes} trainee${successes === 1 ? '' : 's'} (email + SMS).`,
        })
      } else {
        setMessage({
          type: 'error',
          text: `Sent ${successes}, failed ${failures.length}: ${formatFailures(failures, trainees)}`,
        })
      }
      load()
    } catch (err) {
      setMessage({ type: 'error', text: err.message || 'Network error' })
    } finally {
      setStartingTest(false)
    }
  }

  // Manually send ONE trainee today's homework SMS (homework no longer
  // auto-blasts; an admin sends it per person from here).
  // Text + email the PRACTICE (sandbox) Free Roof Inspection link to the reps
  // signed in today. Confirm-gated; sends nothing until clicked.
  async function sendPracticeInspection(list) {
    const recips = (list || []).filter((t) => t.phone || t.email)
    if (!recips.length) { setMessage({ type: 'error', text: 'No one signed in has a phone or email on file.' }); return }
    if (!confirm(`Text + email the practice Free Roof Inspection link to the ${recips.length} rep${recips.length === 1 ? '' : 's'} signed in today?`)) return
    setMessage(null)
    setSending('practice')
    try {
      const res = await fetch('/.netlify/functions/send-sandbox-inspection', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ traineeIds: recips.map((t) => t.id) }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j.ok) {
        setMessage({ type: 'error', text: res.status === 404 ? 'This only works on the deployed site.' : (j.error || `Failed: ${res.status}`) })
      } else {
        setMessage({ type: 'success', text: `📲 Practice inspection sent to ${j.recipients} rep${j.recipients === 1 ? '' : 's'} — ${j.sms_sent} text, ${j.email_sent} email.` })
      }
    } catch (err) {
      setMessage({ type: 'error', text: err.message || 'Network error' })
    } finally {
      setSending(null)
    }
  }

  async function sendHomework(traineeId) {
    setMessage(null)
    setSending('hw:' + traineeId)
    try {
      const res = await fetch('/.netlify/functions/send-homework', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ class_id: id, trainee_id: traineeId }),
      })
      const body = await res.json().catch(() => ({}))
      const t = trainees.find((x) => x.id === traineeId)
      const who = t ? `${t.first_name} ${t.last_name}`.trim() : 'trainee'
      if (!res.ok) {
        setMessage({ type: 'error', text: res.status === 404 ? "Homework SMS only works on the deployed site." : (body.error || `Failed: ${res.status}`) })
      } else if (body.sent) {
        setMessage({ type: 'success', text: `📚 Day ${body.day_number} homework sent to ${who}.` })
      } else {
        setMessage({ type: 'error', text: `Not sent to ${who}: ${body.skipped || body.error || 'unknown'}` })
      }
    } catch (err) {
      setMessage({ type: 'error', text: err.message || 'Network error' })
    } finally {
      setSending(null)
    }
  }

  // Send the whole class the "confirm your Monday attendance for Week B" text +
  // email (fired on the Friday ending Week A). Whoever confirms becomes HR's
  // Week B hotel-booking list on the Hotels page.
  async function sendWeekBConfirmation({ onlyUnconfirmed = false } = {}) {
    const ask = onlyUnconfirmed
      ? 'Send a REMINDER to the Week B people who finished Week A but still haven\'t confirmed? Anyone who already confirmed is skipped.'
      : 'Send the "confirm your Monday attendance for Week B" text + email to everyone who finished Week A?'
    if (!confirm(ask)) return
    setMessage(null)
    setWeekBResult(null)
    setSending(onlyUnconfirmed ? 'weekb-remind' : 'weekb')
    try {
      const res = await fetch('/.netlify/functions/send-week-b-confirmation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ class_id: id, only_unconfirmed: onlyUnconfirmed }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) {
        const text = res.status === 404 ? 'This only works on the deployed site.' : (body.error || `Failed: ${res.status}`)
        setWeekBResult({ error: text, at: new Date().toISOString() })
        setMessage({ type: 'error', text })
      } else {
        setWeekBResult({ ...body, at: new Date().toISOString() })
        setMessage({ type: 'success', text: `📅 Week B confirmation sent to ${body.sent} trainee${body.sent === 1 ? '' : 's'}${body.skipped ? ` (${body.skipped} skipped)` : ''}. See the receipt below.` })
        load() // refresh rows so the per-trainee "Week B sent" badges appear
      }
    } catch (err) {
      setWeekBResult({ error: err.message || 'Network error', at: new Date().toISOString() })
      setMessage({ type: 'error', text: err.message || 'Network error' })
    } finally {
      setSending(null)
    }
  }

  // Flag a trainee as a field trainee (e.g. when cancelling a class). They then
  // appear on the Field Trainee page to assign a manager + run provisioning.
  async function makeFieldTrainee(t) {
    if (!confirm(`Make ${t.first_name} ${t.last_name} a field trainee? You'll assign their manager and run provisioning on the Field Trainee page.`)) return
    setMessage(null)
    setSending('ft:' + t.id)
    try {
      const res = await fetch('/.netlify/functions/field-trainee-api', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mark_existing', trainee_id: t.id }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) setMessage({ type: 'error', text: body.error || `Failed: ${res.status}` })
      else setMessage({ type: 'success', text: `🎓 ${t.first_name} ${t.last_name} flagged as a field trainee — finish setup on the Field Trainee page.` })
    } catch (err) {
      setMessage({ type: 'error', text: err.message || 'Network error' })
    } finally {
      setSending(null)
    }
  }

  // Clear a trainee's SMS opt-out (DND) on their GHL contact so texts deliver
  // again (the "they never get our texts" fix).
  async function clearDnd(traineeId) {
    setMessage(null)
    setSending('dnd:' + traineeId)
    try {
      const res = await fetch('/.netlify/functions/clear-dnd', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trainee_id: traineeId }),
      })
      const body = await res.json().catch(() => ({}))
      const t = trainees.find((x) => x.id === traineeId)
      const who = t ? `${t.first_name} ${t.last_name}`.trim() : 'trainee'
      if (res.ok && body.ok) setMessage({ type: 'success', text: `📲 Texts re-enabled for ${who}. Their next send should deliver.` })
      else setMessage({ type: 'error', text: `Couldn't clear DND for ${who}: ${body.error || res.status}` })
    } catch (err) {
      setMessage({ type: 'error', text: err.message || 'Network error' })
    } finally {
      setSending(null)
    }
  }

  // Their Day-1 paperwork link — the W-9 + Independent Contractor Agreement.
  // Distinct from the registration link, which is the sign-up form.
  async function sendPaperworkLink(t) {
    if (!confirm(`Text and email ${t.first_name} ${t.last_name} their W-9 + Independent Contractor Agreement link?`)) return
    setMessage(null)
    const res = await fetch('/.netlify/functions/trainee-onboarding-api', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'chase', class_id: id, trainee_ids: [t.id],
        message: 'here is your paperwork link — please fill out your W-9 and Independent Contractor Agreement.',
      }),
    })
    const b = await res.json().catch(() => ({}))
    if (!b.ok) { setMessage({ type: 'error', text: b.error || 'Could not send.' }); return }
    const sent = (b.sent || [])[0]
    setMessage(sent?.channels?.length
      ? { type: 'success', text: `Paperwork link sent to ${sent.name} by ${sent.channels.join(' and ')}.` }
      : { type: 'error', text: `Nothing sent — ${t.first_name} may already have signed, or has no phone/email.` })
    loadPaperwork()
  }

  async function sendSms(traineeIds, label) {
    setMessage(null)
    setSending(label)
    try {
      const res = await fetch('/.netlify/functions/send-registration-sms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trainee_ids: traineeIds }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        const errMsg =
          res.status === 404
            ? "SMS only works on the deployed Netlify site — not in local 'npm run dev'."
            : body.error || `Request failed: ${res.status}`
        setMessage({ type: 'error', text: errMsg })
        return
      }
      const failures = (body.results || []).filter((r) => !r.success)
      const successes = (body.results || []).filter((r) => r.success).length
      if (failures.length === 0) {
        setMessage({ type: 'success', text: `Sent ${successes} text${successes === 1 ? '' : 's'}.` })
      } else {
        setMessage({
          type: 'error',
          text: `Sent ${successes}, failed ${failures.length}: ${formatFailures(failures, trainees)}`,
        })
      }
      load() // refresh statuses (last_sms_sent_at from DB)
    } catch (err) {
      setMessage({ type: 'error', text: err.message || 'Network error' })
    } finally {
      setSending(null)
    }
  }

  if (loading) return <p className="text-sm text-slate-500">Loading…</p>
  if (error)
    return (
      <div className="space-y-4">
        <BackLink />
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      </div>
    )
  if (!cls) return null

  // A trainee who declined gets marked enrolled=false by the decline flow,
  // so they naturally fall out of the "enrolled" list. We pull them into
  // their own "declined" bucket below so HR can see them separately from
  // ordinary unenrollments.
  const droppedOut = trainees.filter((t) => t.dropped_out_at)
  const declined = trainees.filter((t) => t.declined_at && !t.dropped_out_at)
  // On a WEEK B page the roster is the people CONTINUING — those present on the
  // last day their Week A recorded attendance. Showing the whole class record
  // meant names like James Marcil and Patryk Plewa turning up under "Sent, no
  // response" on a week they were never part of. Same rule as _week-a.js, the
  // Schedule page, hotels and the paperwork gate.
  const continuingIds = (() => {
    if (viewWeek !== 'B' || !cls?.week_start_date || cls?.attendance_only) return null
    // Whoever was there on the LAST DAY ANYONE CHECKED IN — full stop.
    //
    // This used to look only at the last Week A day, which was right until Week B
    // actually started: six finished Week A, four turned up on Monday, and the
    // two who didn't sat on the roster all week. Neal: "they can be [called] —
    // but I don't wanna see them."
    //
    // Reading the latest recorded day instead means the page always answers "who
    // is here", and it self-corrects: before anyone checks in on a Week B morning
    // the last recorded day is still Week A, so the expected group shows rather
    // than an empty roster.
    let lastDay = null
    for (const t of trainees) for (const a of t.attendance || []) {
      if (a.confirmed && a.attendance_date && (!lastDay || a.attendance_date > lastDay)) lastDay = a.attendance_date
    }
    if (!lastDay) return null   // nobody has ever checked in — show everyone
    // Held out of Week B pending effort: finished Week A, still ours, but not
    // continuing this week. Excluded here so the Week B roster and its counts
    // match who is actually coming (Neal, 2026-08-24).
    // week_b_force is the office putting someone in who missed the last Week A day
    // — the mirror of week_b_hold. A HOLD still wins: "not yet" is a live decision
    // and must not be undone by an older override. Same order as comingToWeekB in
    // _week-a.js, so this page and the server lists cannot disagree.
    return new Set(trainees.filter((t) => !t.week_b_hold
      && (t.week_b_force || (t.attendance || []).some((a) => a.confirmed && a.attendance_date === lastDay))).map((t) => t.id))
  })()

  const enrolled = trainees.filter((t) =>
    t.enrolled !== false && !t.left_company_at && !t.dropped_out_at && (!continuingIds || continuingIds.has(t.id)))
  const unenrolled = trainees.filter((t) => t.enrolled === false && !t.declined_at && !t.dropped_out_at)
  // Holding bucket — trainees rescheduled INTO this class who haven't
  // been admitted to the active roster yet. They keep their existing
  // registration status (registered, sent-no-response, or not-sent),
  // but they get their own section in the UI so admin/HM can see them
  // separately and admit them when ready.
  const holdingHere = enrolled.filter((t) => t.holding)
  const activeEnrolled = enrolled.filter((t) => !t.holding)
  const registered = activeEnrolled.filter((t) => t.registered)
  // Drop no-shows on multi-day classes — mirror the Kiosk: once past day 1, only
  // keep trainees who signed in on the most recent PRIOR class day. Miss the last
  // day → they fall out of Registered into a muted "Didn't return" group (still
  // there to unenroll/delete). Single-day / attendance-only + day 1 show everyone.
  const registeredSplit = (() => {
    if (cls.attendance_only) return { attending: registered, noShow: [] }
    const today = todayLocalIso()
    // Only THIS class's days count (Neal, 2026-12-07). Jada Cruse moved over from last week's class and brought her 11/30–12/2
    // sign-ins with her; on Monday (day 1) the page took 12/2 as "the last class day", so Jonathan Corona, registered for this
    // week, was hidden as "stopped attending" and the summary said 4 scheduled with only 3 showing. The Kiosk already
    // filters by class; this now matches it.
    const inClass = (d) => d >= cls.week_start_date && (!cls.week_end_date || d <= cls.week_end_date)
    let prevDate = null
    for (const t of trainees) for (const a of (t.attendance || [])) {
      if (a.confirmed && inClass(a.attendance_date) && a.attendance_date < today && (!prevDate || a.attendance_date > prevDate)) prevDate = a.attendance_date
    }
    if (!prevDate) return { attending: registered, noShow: [] } // first day — no prior attendance yet
    const present = new Set()
    for (const t of trainees) if ((t.attendance || []).some((a) => a.confirmed && a.attendance_date === prevDate)) present.add(t.id)
    // Someone the office deliberately put back in has NOT "stopped attending" —
    // that is exactly why they missed the day. Dropping them into the muted group
    // is what made Michael Carraggi-Willan vanish from Registered after being
    // added back (Neal, 2026-09-09).
    const keep = (t) => present.has(t.id) || t.week_b_force
    return { attending: registered.filter(keep), noShow: registered.filter((t) => !keep(t)) }
  })()
  const registeredAttending = registeredSplit.attending
  const registeredNoShow = registeredSplit.noShow
  // "Signed in today" = enrolled trainees with a confirmed check-in for TODAY.
  // Unlike Registered (which keys off the most recent PRIOR class day so it stays
  // stable), this reflects who's actually here right now — nobody is unenrolled;
  // a trainee who misses today simply isn't in this list, and reappears when they
  // sign in again. Only shown on a day that falls within the class week.
  const todayLocal = todayLocalIso()
  // Classroom days only. In the two-week schedule trainees are physically in the
  // Training Suite Week A Mon–Wed and Week B Mon–Thu; Thu–Sat of Week A and Fri+
  // are field/home days, so nobody signs in — don't show an empty "Signed in
  // today" list on those. Offsets are days since the Week A Monday.
  const CLASSROOM_OFFSETS = new Set([0, 1, 2, 7, 8, 9, 10]) // Wk A Mon–Wed, Wk B Mon–Thu
  const dayOffset = Math.round(
    (Date.parse(todayLocal + 'T00:00:00Z') - Date.parse(cls.week_start_date + 'T00:00:00Z')) / 86400000
  )
  const isTwoWeek = !cls.attendance_only && (
    Math.round((Date.parse(cls.week_end_date + 'T00:00:00Z') - Date.parse(cls.week_start_date + 'T00:00:00Z')) / 86400000) >= 9
  )
  const inClassSpan = todayLocal >= cls.week_start_date && todayLocal <= cls.week_end_date
  const todayIsClassDay = inClassSpan && (!isTwoWeek || CLASSROOM_OFFSETS.has(dayOffset))
  const signedInToday = todayIsClassDay
    ? enrolled.filter((t) => (t.attendance || []).some((a) => a.confirmed && a.attendance_date === todayLocal))
    : []
  const sentNoResponse = activeEnrolled.filter((t) => !t.registered && t.last_sms_sent_at)
  const notSent = activeEnrolled.filter((t) => !t.registered && !t.last_sms_sent_at)
  const isTBD = !cls.locations
  const unsentIds = enrolled.filter((t) => !t.registered).map((t) => t.id)

  const attemptsByTrainee = Object.fromEntries(
    (cls.test_attempts || []).map((a) => [a.trainee_id, a]),
  )
  const summary = computeSummary(enrolled, attemptsByTrainee)
  const stayByTraineeId = Object.fromEntries((stays || []).map((s) => [s.trainee_id, s]))
  const hotelNoShowSet = new Set(
    (trainees || []).filter((t) => t.needs_hotel && isHotelNoShow(t, cls)).map((t) => t.id),
  )

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <BackLink />
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={startFinalTest}
            disabled={startingTest}
            className="rounded-md border border-brand-red bg-white px-3 py-1.5 text-xs font-semibold text-brand-red hover:bg-brand-red hover:text-white disabled:opacity-50"
            title="Send the final assessment by email and SMS to every enrolled, registered trainee"
          >
            {startingTest ? 'Sending…' : 'Start final test →'}
          </button>
          <Link
            to={`/provision/${cls.id}`}
            className="rounded-md border border-brand-navy bg-white px-3 py-1.5 text-xs font-semibold text-brand-navy hover:bg-brand-navy hover:text-white"
          >
            Provision emails →
          </Link>
          {virtualClass ? (() => {
            const room = trainingRooms.find((r) => (viewWeek === 'B' ? r.slug === 'second-week-training' : r.slug === 'first-week-training')) || trainingRooms[0]
            return room ? <a href={`/meet/${room.slug}`} target="_blank" rel="noopener noreferrer" className="rounded-md border border-indigo-600 bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white">🎥 Open training room →</a> : null
          })() : (
          <Link
            to={`/kiosk/${cls.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-md border border-brand-navy bg-white px-3 py-1.5 text-xs font-semibold text-brand-navy hover:bg-brand-navy hover:text-white"
          >
            Open kiosk →
          </Link>
          )}
          {!cls.cancelled_at && (
            <button
              onClick={async () => {
                const list = await loadUpcomingClasses()
                setUpcomingClasses(list)
                setCancellingClass(true)
              }}
              className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
              title="Cancel this entire training and reschedule its trainees"
            >
              🗑️ Cancel class
            </button>
          )}
        </div>
      </div>

      {cls.cancelled_at && (
        <div className="rounded-md border-2 border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">
          <strong>🗑️ This class was cancelled</strong> on{' '}
          {new Date(cls.cancelled_at).toLocaleDateString()}. Trainees who were enrolled have been
          moved to the general holding pool or to their chosen target classes — visit{' '}
          <Link to="/manager" className="underline">Hiring Manager</Link> to manage them.
        </div>
      )}

      {/* Header — scoped to the week you clicked in from, with that week's real
          dates + hours. Also carries the address and the schedule line, so the
          separate "Class week" and "Location" cards below stop repeating them. */}
      <header>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded px-2 py-0.5 text-xs font-bold uppercase tracking-wide ${
            viewWeek === 'B' ? 'bg-indigo-100 text-indigo-800' : 'bg-emerald-100 text-emerald-800'
          }`}>
            {timetable[viewWeek].label}
          </span>
          <h1 className="text-3xl font-semibold tracking-tight">
            {cls.locations?.name || `${cls.region || 'Region'} — TBD`}
          </h1>
          {cls.region && (
            <span className="rounded-full bg-sky-100 px-2.5 py-1 text-xs font-medium text-sky-800">
              {cls.region}
            </span>
          )}
          {isTBD && (
            <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800">
              Location TBD
            </span>
          )}
          {/* One-week classes (Neal, 2026-11-24) have no Week B to switch to. */}
          {!cls.attendance_only && cls.week_start_date && cls.week_end_date &&
            (new Date(`${cls.week_end_date}T12:00:00Z`) - new Date(`${cls.week_start_date}T12:00:00Z`)) / 86400000 > 6 && (
            <Link
              to={`/class/${cls.id}?week=${viewWeek === 'B' ? 'A' : 'B'}`}
              className="text-xs font-medium text-slate-500 underline decoration-dotted hover:text-slate-800"
            >
              see {viewWeek === 'B' ? 'Week A' : 'Week B'} ›
            </Link>
          )}
        </div>
        <p className="mt-2 text-slate-600">
          {cls.attendance_only
            ? formatDateRange(cls.week_start_date, cls.week_end_date)
            : formatDateRange(
                weekWindow(cls.week_start_date, viewWeek, addDaysIso).start,
                weekWindow(cls.week_start_date, viewWeek, addDaysIso).end,
              )}
          {virtualClass ? <> · 🎥 Virtual (online)</> : cls.locations?.street_address && <> · {formatAddress(cls.locations)}</>}
        </p>
        {!cls.attendance_only && (
          <p className="mt-1 text-sm text-slate-500">{vText(shortLine(viewWeek, timetable))}</p>
        )}
      </header>

      {message && (
        <div
          className={
            message.type === 'success'
              ? 'rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800'
              : 'rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800'
          }
        >
          {message.text}
        </div>
      )}

      {cls.attendance_only && (
        <div className="rounded-lg border-2 border-amber-300 bg-amber-50 p-4">
          <div className="flex items-start gap-2">
            <span className="text-2xl leading-none" aria-hidden="true">📋</span>
            <div>
              <div className="font-semibold text-amber-900">Attendance-only meeting</div>
              <p className="mt-1 text-sm text-amber-900">
                This class is flagged attendance-only. No automations will run — no
                registration texts, no provisioning, no final test, no graduation report, no
                hotels, no welcome drip. Add attendees below and use the kiosk on the day of
                the meeting to track who showed up.
              </p>
            </div>
          </div>
        </div>
      )}

      <RosterSummary summary={virtualClass ? { ...summary, needsHotel: 0 } : summary} />

      {viewWeek === 'B' && !cls.attendance_only && <WeekBStatus classId={id} onDropout={dropoutTrainee} />}
      {!cls.attendance_only && <PaperworkGate classId={id} week={viewWeek} />}

      {!cls.attendance_only && <ZoneAssignments trainees={trainees} cls={cls} onSaved={load} />}

      {/* People who stopped turning up are no longer part of this class's roster.
          Neal: "I don't care about these people, they're dead to me — I don't
          want to see them on this page." They're kept behind one collapsed line
          rather than deleted, because they're exactly the list worth re-working
          later. */}
      {registeredNoShow.length > 0 && (
        <details className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2">
          <summary className="cursor-pointer text-sm font-medium text-slate-500">
            {registeredNoShow.length} stopped attending and aren't part of this class any more — show
          </summary>
          <ul className="mt-3 space-y-1 text-sm">
            {registeredNoShow.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2 text-slate-600">
                <span className="font-medium">{t.first_name} {t.last_name}</span>
                <span className="text-xs text-slate-400">{t.phone}{t.email ? ` · ${t.email}` : ''}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-400">
            Kept for re-working later. They get no texts, no hotel, and don't count toward the class.
          </p>
        </details>
      )}

      {cls.attendance_only && (
        <MeetingReportCard cls={cls} enrolled={enrolled} onReload={load} />
      )}

      {!cls.attendance_only && summary.testSubmitted > 0 && (
        <TestResults trainees={enrolled} attemptsByTrainee={attemptsByTrainee} classId={id} />
      )}

      {!cls.attendance_only && summary.testSubmitted > 0 && (
        <GraduationReportCard cls={cls} onReload={load} />
      )}

      {!cls.attendance_only && (
        <DropoutsCard
          cls={cls}
          enrolled={enrolled}
          attemptsByTrainee={attemptsByTrainee}
          onReload={load}
        />
      )}

      {/* Class week (dates + schedule) — editable inline */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm space-y-4">
        <div className="flex items-baseline justify-between">
          <h2 className="text-lg font-semibold">Week &amp; location</h2>
          {!editingWeek && (
            <button
              type="button"
              onClick={startEditWeek}
              className="text-xs font-medium text-slate-600 underline hover:text-slate-900"
            >
              Change dates / schedule
            </button>
          )}
        </div>
        {editingWeek ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-slate-700">
              Start date (day 1)
              <input
                type="date"
                value={weekDraft.start}
                onChange={(e) => setWeekDraft((d) => ({ ...d, start: e.target.value }))}
                className={inputCls}
              />
            </label>
            <label className="block text-sm font-medium text-slate-700">
              End date (last day)
              <input
                type="date"
                value={weekDraft.end}
                onChange={(e) => setWeekDraft((d) => ({ ...d, end: e.target.value }))}
                className={inputCls}
              />
            </label>
            <label className="sm:col-span-2 block text-sm font-medium text-slate-700">
              Schedule details (optional)
              <textarea
                rows={3}
                value={weekDraft.schedule}
                onChange={(e) => setWeekDraft((d) => ({ ...d, schedule: e.target.value }))}
                placeholder="Daily schedule, agenda, hotel info, anything trainees should know."
                className={inputCls}
              />
            </label>
            <div className="sm:col-span-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={cancelEditWeek}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveWeek}
                className="rounded-md bg-brand-navy px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-navy-dark"
              >
                Save
              </button>
            </div>
          </div>
        ) : (
          /* Dates already lead the header — don't say them a second time. Only
             a class-specific schedule override is worth showing here; the
             standard Week A/B hours are on the header line. */
          cls.schedule_details ? (
            <pre className="whitespace-pre-wrap rounded-md border border-slate-200 bg-slate-50 p-3 font-sans text-xs text-slate-600">
              {vText(cls.schedule_details)}
            </pre>
          ) : (
            <p className="text-xs text-slate-500 italic">
              Standard {timetable[viewWeek].label} hours. Use "Change dates / schedule" to add a
              class-specific agenda or hotel note.
            </p>
          )
        )}

        {/* Location lives in the same card — the header already states the venue
            and address, so this is just the place to CHANGE them, not to repeat
            them in a section of its own. */}
        <div className="border-t border-slate-100 pt-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="text-sm font-medium text-slate-700">Region</label>
            <select
              value={cls.region || ''}
              onChange={(e) => updateRegion(e.target.value)}
              className={inputCls}
            >
              <option value="">— Select —</option>
              {FL_REGIONS.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-500">Changing the region clears the training location.</p>
          </div>
          <div>
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-slate-700">Training location</label>
              {!editingLocation && (
                <button
                  type="button"
                  onClick={() => setEditingLocation(true)}
                  className="text-xs font-medium text-slate-600 underline hover:text-slate-900"
                >
                  {isTBD ? 'Assign location' : 'Change'}
                </button>
              )}
            </div>
            {virtualClass && !editingLocation && <p className="mt-1 text-sm font-semibold text-indigo-700">🎥 Virtual class: no training center. Trainees join the training room from their own link.</p>}
            {editingLocation ? (
              <div className="mt-1 space-y-2">
                <select
                  value={locationDraft}
                  onChange={(e) => setLocationDraft(e.target.value)}
                  className={inputCls}
                >
                  <option value="">TBD (location not assigned yet)</option>
                  {locations
                    .filter((l) => !cls.region || l.region === cls.region)
                    .map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name} — {formatAddress(loc)}
                      </option>
                    ))}
                </select>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingLocation(false)
                      setLocationDraft(cls.location_id || '')
                    }}
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={saveLocation}
                    className="rounded-md bg-brand-navy px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-navy-dark"
                  >
                    Save
                  </button>
                </div>
              </div>
            ) : (
              <p className="mt-1 text-sm text-slate-600">
                {cls.locations?.name || <em className="text-amber-700">TBD — not assigned yet</em>}
              </p>
            )}
          </div>
        </div>
        </div>
      </section>

      {/* Quick actions */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex-1 text-sm text-slate-700">
          {cls.attendance_only ? (
            <><strong>{enrolled.length}</strong> attendee{enrolled.length === 1 ? '' : 's'} on the roster.</>
          ) : unsentIds.length > 0 ? (
            <><strong>{unsentIds.length}</strong> trainee{unsentIds.length === 1 ? '' : 's'} haven't registered yet.</>
          ) : (
            'All trainees have registered.'
          )}
        </div>
        {!cls.attendance_only && (
          <>
            <a
              href="/confirm/preview?week=A"
              target="_blank"
              rel="noopener noreferrer"
              title="See exactly what a trainee gets for Week A — the itinerary, address & Get Directions."
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              👀 Preview Week A
            </a>
            <a
              href="/confirm/preview?week=B"
              target="_blank"
              rel="noopener noreferrer"
              title="See exactly what a trainee gets for Week B."
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              👀 Preview Week B
            </a>
            <button
              onClick={sendWeekBConfirmation}
              disabled={sending === 'weekb'}
              title="Fired on the Friday ending Week A: texts + emails everyone who attended Week A the 'confirm your Monday attendance for Week B' itinerary link. Whoever confirms shows on the Hotels page for Week B booking."
              className="rounded-md border border-indigo-300 bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
            >
              {sending === 'weekb' ? 'Sending…' : '📅 Send Week B confirmation'}
            </button>
            <button
              onClick={() => sendWeekBConfirmation({ onlyUnconfirmed: true })}
              disabled={sending === 'weekb-remind'}
              title="Chase ONLY the people who finished Week A and still haven't tapped the link. Anyone who already confirmed is left alone."
              className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
            >
              {sending === 'weekb-remind' ? 'Sending…' : '🔔 Remind unconfirmed'}
            </button>
          </>
        )}
        <button
          onClick={startAddTrainee}
          disabled={addingTrainee}
          className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          + Add trainee
        </button>
        {cls.attendance_only && (
          <BulkImportButton classId={id} onImported={load} />
        )}
        {!cls.attendance_only && unsentIds.length > 0 && (
          <button
            onClick={() => sendSms(unsentIds, 'all')}
            disabled={sending !== null}
            className="rounded-md bg-brand-navy px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-brand-navy-dark disabled:opacity-50"
          >
            {sending === 'all' ? 'Sending…' : `Send registration link to ${unsentIds.length}`}
          </button>
        )}
      </div>

      {/* Week B send receipt — a persistent audit so you never send blind.
          Shows exactly who got it, on which channels, and who was skipped + why. */}
      {weekBResult && (
        <section className="rounded-lg border border-indigo-200 bg-indigo-50 p-5 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-base font-semibold text-indigo-900">
              📅 Week B confirmation — send receipt
            </h2>
            <button
              onClick={() => setWeekBResult(null)}
              className="text-xs font-medium text-indigo-700 hover:underline"
            >
              Dismiss
            </button>
          </div>
          <div className="mt-1 text-xs text-indigo-700">
            {new Date(weekBResult.at).toLocaleString()}
          </div>

          {weekBResult.error ? (
            <div className="mt-3 rounded-md border border-red-300 bg-red-50 p-3 text-sm font-medium text-red-800">
              ❌ Did not send: {weekBResult.error}
            </div>
          ) : (
            <>
              <div className="mt-3 text-sm font-semibold text-indigo-900">
                ✅ Sent to {weekBResult.sent} {weekBResult.sent === 1 ? 'person' : 'people'}
                {weekBResult.skipped ? ` · ${weekBResult.skipped} skipped` : ''}
              </div>

              {(weekBResult.recipients || []).length > 0 && (
                <ul className="mt-2 space-y-1">
                  {weekBResult.recipients.map((r, i) => (
                    <li key={i} className="flex items-center gap-2 text-sm text-slate-700">
                      <span className="text-green-600">✓</span>
                      <span className="font-medium">{r.name}</span>
                      <span className="text-xs text-slate-500">
                        {(r.channels || []).map((c) => (c === 'sms' ? 'text' : c)).join(' + ') || 'sent'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              {/* Skips are SUMMARISED, not listed. Naming all 23 meant a wall of
                  people who stopped coming weeks ago — Neal: "they're dead to me,
                  I don't want to be kept being reminded of them." Only the skips
                  that mean something get names: already-confirmed people are
                  coming on Monday, so they're worth seeing. */}
              {(weekBResult.skipped_list || []).length > 0 && (() => {
                const by = {}
                for (const s of weekBResult.skipped_list) (by[s.reason] ||= []).push(s.name)
                const WORTH_NAMING = ['already confirmed', 'already sent']
                const named = Object.entries(by).filter(([r]) => WORTH_NAMING.includes(r))
                const counted = Object.entries(by).filter(([r]) => !WORTH_NAMING.includes(r))
                return (
                  <div className="mt-3">
                    {named.map(([reason, names]) => (
                      <div key={reason} className="text-sm text-slate-600">
                        <span className="text-xs uppercase tracking-wide text-slate-400">{reason}: </span>
                        {names.join(', ')}
                      </div>
                    ))}
                    {counted.length > 0 && (
                      <div className="mt-1 text-xs text-slate-400">
                        Also skipped: {counted.map(([reason, names]) => `${names.length} ${reason}`).join(' · ')}
                      </div>
                    )}
                  </div>
                )
              })()}

              {(weekBResult.errors || []).length > 0 && (
                <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">
                  ⚠️ {weekBResult.errors.join(' · ')}
                </div>
              )}

              <div className="mt-3 text-xs text-indigo-700">
                Whoever confirms shows up on the Hotels page for Week B booking. Confirmations appear as green badges on each trainee below.
              </div>
            </>
          )}
        </section>
      )}

      {addingTrainee && (
        <section className="rounded-lg border border-slate-200 bg-slate-50 p-6 shadow-sm">
          <h2 className="text-lg font-semibold">Add trainee</h2>
          <TraineeForm
            value={newTraineeDraft}
            onChange={setNewTraineeDraft}
            onSave={saveNewTrainee}
            onCancel={cancelAddTrainee}
            saveLabel="Add trainee"
          />
        </section>
      )}

      {/* Trainee list — for attendance-only classes show ONE simple
          "Attendees" list (no registration concept). Otherwise show
          the normal 3-bucket grouping by registration status. */}
      {cls.attendance_only ? (
        <TraineeGroup
          startDayLabel={startDayLabel}
          onSendPaperwork={sendPaperworkLink}
          paperworkById={paperwork}
          paperworkDetailsById={paperworkDetails}
          title="Attendees"
          emoji="👥"
          color="slate"
          trainees={activeEnrolled}
          empty="No attendees added yet. Click + Add trainee to add one."
          sending={sending}
          hideSend
          onSend={() => {}}
          onHomework={sendHomework}
          onClearDnd={clearDnd}
          onMakeFieldTrainee={makeFieldTrainee}
          editingTraineeId={editingTraineeId}
          traineeDraft={traineeDraft}
          onStartEdit={startEditTrainee}
          onCancelEdit={cancelEditTrainee}
          onSaveEdit={saveEditTrainee}
          onDraftChange={setTraineeDraft}
          onDelete={deleteTrainee}
          stayByTraineeId={stayByTraineeId}
          hotelBusyId={hotelBusyId}
          hotelNoShowSet={hotelNoShowSet}
          onBookHotel={bookHotel}
          virtualClass={virtualClass}
          onCancelHotel={cancelHotel}
          onUnenroll={unenrollTrainee}
          onDropout={dropoutTrainee}
          onReschedule={async (t) => {
            const list = await loadUpcomingClasses()
            setUpcomingClasses(list)
            setReschedulingTrainee(t)
          }}
        />
      ) : (
      [
        ...(todayIsClassDay ? [{ title: 'Signed in today', emoji: '🟢', color: 'green', items: signedInToday, empty: 'No one has signed in yet today.',
          headerAction: signedInToday.length > 0 ? (
            <button
              type="button"
              onClick={() => sendPracticeInspection(signedInToday)}
              disabled={sending === 'practice'}
              title="Text + email the sandbox (practice) Free Roof Inspection signing link to everyone signed in. Nothing they do in it is saved."
              className="rounded-md bg-brand-navy px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-navy-dark disabled:opacity-50"
            >
              {sending === 'practice' ? 'Sending…' : '📲 Send practice inspection to all'}
            </button>
          ) : null,
        }] : []),
        { title: 'Registered', emoji: '✅', color: 'green', items: registeredAttending, empty: 'No trainees have completed registration yet.', showResend: true,
          headerAction: registeredAttending.length > 0 ? (
            <Link
              to="/group-messages"
              onClick={() => { try { sessionStorage.setItem('gm_preset', JSON.stringify({ ids: registeredAttending.map((t) => t.id), label: `Registered · ${formatDateRange(cls.week_start_date, cls.week_end_date)}` })) } catch { /* private mode */ } }}
              className="rounded-md bg-brand-navy px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-navy-dark"
              title="Open Group Messages pre-loaded with these registered trainees — pick SMS / email / both and send."
            >
              📣 Write a message to this group
            </Link>
          ) : null,
        },
        { title: 'Sent, no response', emoji: '⚠️', color: 'amber', items: sentNoResponse, empty: 'No trainees in this state.' },
        { title: 'Not sent yet', emoji: '⚪', color: 'slate', items: notSent, empty: 'All trainees have been sent their link.' },
      ].map((group) => (
        <TraineeGroup
          startDayLabel={startDayLabel}
          onSendPaperwork={sendPaperworkLink}
          paperworkById={paperwork}
          paperworkDetailsById={paperworkDetails}
          key={group.title}
          title={group.title}
          emoji={group.emoji}
          color={group.color}
          trainees={group.items}
          empty={group.empty}
          sending={sending}
          showResend={group.showResend}
          headerAction={group.headerAction}
          onSend={(tid) => sendSms([tid], tid)}
          onHomework={sendHomework}
          onClearDnd={clearDnd}
          onMakeFieldTrainee={makeFieldTrainee}
          editingTraineeId={editingTraineeId}
          traineeDraft={traineeDraft}
          onStartEdit={startEditTrainee}
          onCancelEdit={cancelEditTrainee}
          onSaveEdit={saveEditTrainee}
          onDraftChange={setTraineeDraft}
          onDelete={deleteTrainee}
          stayByTraineeId={stayByTraineeId}
          hotelBusyId={hotelBusyId}
          hotelNoShowSet={hotelNoShowSet}
          onBookHotel={bookHotel}
          virtualClass={virtualClass}
          onCancelHotel={cancelHotel}
          onUnenroll={unenrollTrainee}
          onDropout={dropoutTrainee}
          onReschedule={async (t) => {
            const list = await loadUpcomingClasses()
            setUpcomingClasses(list)
            setReschedulingTrainee(t)
          }}
        />
      ))
      )}

      {/* Holding list — trainees rescheduled INTO this class who
          haven't been admitted to the active roster yet. Section only
          renders when there's at least one. */}
      {holdingHere.length > 0 && (
        <TraineeGroup
          startDayLabel={startDayLabel}
          onSendPaperwork={sendPaperworkLink}
          paperworkById={paperwork}
          paperworkDetailsById={paperworkDetails}
          title="Holding (rescheduled in)"
          emoji="🅿️"
          color="purple"
          trainees={holdingHere}
          empty="No trainees in holding."
          sending={sending}
          showResend
          onSend={(tid) => sendSms([tid], tid)}
          editingTraineeId={editingTraineeId}
          traineeDraft={traineeDraft}
          onStartEdit={startEditTrainee}
          onCancelEdit={cancelEditTrainee}
          onSaveEdit={saveEditTrainee}
          onDraftChange={setTraineeDraft}
          onDelete={deleteTrainee}
          stayByTraineeId={stayByTraineeId}
          hotelBusyId={hotelBusyId}
          hotelNoShowSet={hotelNoShowSet}
          onBookHotel={bookHotel}
          virtualClass={virtualClass}
          onCancelHotel={cancelHotel}
          onUnenroll={unenrollTrainee}
          onDropout={dropoutTrainee}
          onReschedule={async (t) => {
            const list = await loadUpcomingClasses()
            setUpcomingClasses(list)
            setReschedulingTrainee(t)
          }}
          onAdmit={admitFromHolding}
          isHolding
        />
      )}

      {declined.length > 0 && (
        <section className="rounded-lg border border-amber-200 bg-amber-50 p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-amber-900">
            🙅 Declined / withdrew <span className="font-normal text-amber-700">({declined.length})</span>
          </h2>
          <p className="mt-1 text-xs text-amber-800">
            These trainees clicked "Can't make it" on their registration page. They've been
            auto-unenrolled and the system will not send them any more texts. Reasons (when
            given) are below — useful for HR follow-up.
          </p>
          <ul className="mt-4 divide-y divide-amber-200 rounded-md border border-amber-200 bg-white">
            {declined.map((t) => (
              <li
                key={t.id}
                className="flex flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="font-medium text-slate-900">
                    {t.first_name} {t.last_name}
                  </div>
                  <div className="text-slate-500">
                    {t.phone}
                    {t.email && ` · ${t.email}`}
                  </div>
                  {t.declined_reason && (
                    <div className="mt-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs italic text-amber-900">
                      "{t.declined_reason}"
                    </div>
                  )}
                  {t.declined_at && (
                    <div className="mt-1 text-xs text-slate-400">
                      Declined: {new Date(t.declined_at).toLocaleString()}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 gap-2">
                  <button
                    onClick={() => reenrollTrainee(t)}
                    className="rounded-md border border-green-300 bg-white px-2.5 py-1 text-xs font-medium text-green-700 hover:bg-green-50"
                    title="If the trainee changed their mind back, re-enroll them and clear the decline"
                  >
                    Re-enroll
                  </button>
                  <button
                    onClick={() => deleteTrainee(t)}
                    className="rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Provisioning sits BELOW the roster now — a genuine workflow, but the
          roster is what the page is opened for and this was pushing it off-screen. */}
      {!cls.attendance_only && (
        <ProvisioningWorkflowCard
          cls={cls}
          onSendDay2={sendDay2ItReminder}
          onSendCredentials={sendCredentialsToTrainees}
        />
      )}

      {unenrolled.length > 0 && (
        <section className="rounded-lg border border-slate-200 bg-slate-50 p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-700">
            🚫 Unenrolled <span className="font-normal text-slate-500">({unenrolled.length})</span>
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Removed from active roster — won't get further texts or appear on the provisioning page.
            Re-enroll if needed.
          </p>
          <ul className="mt-4 divide-y divide-slate-200 rounded-md border border-slate-200 bg-white">
            {unenrolled.map((t) => (
              <li key={t.id} className="flex flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 line-through opacity-70">
                    {t.first_name} {t.last_name}
                  </div>
                  <div className="text-slate-500">
                    {t.phone}
                    {t.email && ` · ${t.email}`}
                  </div>
                  {t.unenrolled_reason && (
                    <div className="mt-0.5 text-xs text-slate-600">Reason: {t.unenrolled_reason}</div>
                  )}
                  {t.unenrolled_at && (
                    <div className="mt-0.5 text-xs text-slate-400">
                      Unenrolled: {new Date(t.unenrolled_at).toLocaleString()}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 gap-2">
                  <button
                    onClick={() => reenrollTrainee(t)}
                    className="rounded-md border border-green-300 bg-white px-2.5 py-1 text-xs font-medium text-green-700 hover:bg-green-50"
                  >
                    Re-enroll
                  </button>
                  <button
                    onClick={() => deleteTrainee(t)}
                    className="rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Dropped out — collapsed. Same reason as the didn't-return list: these
          people aren't part of the class any more, and a red panel restating why
          on every page load is noise. Reasons and re-enroll are one click away. */}
      {droppedOut.length > 0 && (
        <details className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2">
          <summary className="cursor-pointer text-sm font-medium text-slate-500">
            {droppedOut.length} dropped out of training — show
          </summary>
          <ul className="mt-3 space-y-2 text-sm">
            {droppedOut.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2 text-slate-600">
                <span className="font-medium line-through">{t.first_name} {t.last_name}</span>
                <span className="text-xs text-slate-400">{t.phone}</span>
                {t.dropped_out_reason && <span className="text-xs text-slate-500">— {t.dropped_out_reason}</span>}
                <button
                  type="button"
                  onClick={() => reenrollTrainee(t)}
                  className="ml-auto rounded border border-emerald-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50"
                >
                  Re-enroll
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {reschedulingTrainee && (
        <RescheduleModal
          trainee={reschedulingTrainee}
          upcomingClasses={upcomingClasses}
          onConfirm={(targetClassId) => rescheduleTrainee(reschedulingTrainee, targetClassId)}
          onCancel={() => setReschedulingTrainee(null)}
        />
      )}

      {cancellingClass && (
        <CancelClassModal
          trainees={enrolled}
          upcomingClasses={upcomingClasses}
          onConfirm={cancelClass}
          onCancel={() => setCancellingClass(false)}
        />
      )}
    </div>
  )
}

// 📨 RESEND TRAINING INVITE (Neal, 2026-10-05: Peter Klimek hadn't confirmed Monday and the row only
// had "Resend registration link"). Texts + emails this trainee their own training link again: it
// asks them to confirm, then gets them into class. meet.js resend_class_invite.
function ReinviteButton({ t }) {
  const [st, setSt] = useState(null)
  const go = async () => {
    if (!confirm(`Re-send ${t.first_name || 'this trainee'} their training invite (confirm + join link) by text and email?`)) return
    setSt({ busy: true })
    const j = await fetch('/.netlify/functions/meet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'resend_class_invite', trainee_id: t.id }) }).then((r) => r.json()).catch(() => ({ error: 'Network error' }))
    setSt(j.ok ? { ok: `Sent: ${[j.sms && 'text', j.email && 'email'].filter(Boolean).join(' + ')}` } : { err: j.error || 'Could not send' })
  }
  return (
    <span className="inline-flex items-center gap-2">
      <button onClick={go} disabled={st?.busy} title="Texts + emails their own training link: they tap to confirm they'll be there, and the same link gets them into class." className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50">{st?.busy ? 'Sending…' : '📨 Resend training invite'}</button>
      {st?.ok && <span className="text-xs font-semibold text-emerald-700">{st.ok}</span>}
      {st?.err && <span className="text-xs font-semibold text-red-700">{st.err}</span>}
    </span>
  )
}

// 🔎 AUDIT (Neal, 2026-10-05): for one trainee — did they confirm, every logged notice we sent
// (text / email out, link opened), and GoHighLevel's last texts to their phone with delivery
// status and replies. meet.js trainee_audit. Read-only.
function AuditButton({ t }) {
  const [d, setD] = useState(null)
  const fmt = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
  const open = async () => {
    if (d) { setD(null); return }
    setD({ busy: true })
    const j = await fetch('/.netlify/functions/meet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'trainee_audit', trainee_id: t.id }) }).then((r) => r.json()).catch(() => ({ error: 'Network error' }))
    setD(j)
  }
  const tone = (st) => (/deliver|read/i.test(st) ? 'text-emerald-700' : /fail|undeliver|error/i.test(st) ? 'text-red-700' : 'text-slate-500')
  return (
    <>
      <button onClick={open} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">{d ? '✕ Close audit' : '🔎 Audit'}</button>
      {d && (
        <div className="mt-2 basis-full w-[min(36rem,85vw)] rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
          {d.busy ? 'Checking…' : !d.ok ? <span className="text-red-700">{d.error || 'Could not load.'}</span> : (<>
            <div className="text-sm font-bold text-slate-900">{d.name} · {d.phone || 'no phone'} · {d.email || 'no email'}</div>
            <div className="mt-1">Confirmed: {d.confirmation === 'confirmed' ? <b className="text-emerald-700">✅ yes ({fmt(d.confirmed_at)})</b> : d.confirmation === 'declined' ? <b className="text-red-700">❌ said no ({fmt(d.confirmed_at)})</b> : <b className="text-amber-700">not yet</b>}
              {d.dnd ? <b className="ml-2 text-red-700">· Texts BLOCKED (Do Not Disturb in GoHighLevel): use "Fix texts" in the ⋯ menu</b> : null}</div>
            <div className="mt-2 font-bold text-slate-900">Notices we sent</div>
            {d.notices.length ? d.notices.map((n, i) => (
              <div key={i} className="mt-0.5">{fmt(n.at)} · {n.title} · text {n.sms ? '✅' : '❌'} · email {n.email ? '✅' : '❌'} · {n.opened ? <b className="text-emerald-700">opened {fmt(n.opened)}{n.opens > 1 ? ` (${n.opens}×)` : ''}</b> : <span className="text-amber-700">not opened</span>}</div>
            )) : <div className="mt-0.5 text-slate-500">None logged for this trainee.</div>}
            <div className="mt-2 font-bold text-slate-900">Last texts with their phone (GoHighLevel)</div>
            {d.texts.length ? d.texts.map((x, i) => (
              <div key={i} className="mt-0.5">{fmt(x.at)} · {x.dir === 'inbound' ? <b>↩ they replied</b> : 'we sent'} {x.dir !== 'inbound' && <b className={tone(x.status)}>{x.status || 'sent'}</b>} · <span className="text-slate-500">{x.body}</span></div>
            )) : <div className="mt-0.5 text-slate-500">{d.ghl_found ? 'No texts yet.' : 'No texts on record for this number.'}</div>}
          </>)}
        </div>
      )}
    </>
  )
}

function TraineeGroup({
  virtualClass = false,
  startDayLabel,
  paperworkById,
  paperworkDetailsById,
  onSendPaperwork,
  title,
  emoji,
  color,
  trainees,
  empty,
  sending,
  onSend,
  showResend = false,
  headerAction = null,
  // hideSend = true → no "Send text" button on each row. Used by the
  // attendance-only class view, where there's no registration flow.
  hideSend = false,
  editingTraineeId,
  traineeDraft,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onDraftChange,
  onDelete,
  onUnenroll,
  onDropout,
  onReschedule,
  onHomework,
  onClearDnd,
  onMakeFieldTrainee,
  onAdmit,
  isHolding = false,
  stayByTraineeId = {},
  hotelBusyId = null,
  hotelNoShowSet = new Set(),
  onBookHotel,
  onCancelHotel,
}) {
  const palette = {
    green: 'border-green-200 bg-green-50',
    amber: 'border-amber-200 bg-amber-50',
    slate: 'border-slate-200 bg-white',
    purple: 'border-purple-200 bg-purple-50',
  }[color] || 'border-slate-200 bg-white'

  return (
    <section className={`rounded-lg border ${palette} p-6 shadow-sm`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">
          {emoji} {title} <span className="text-slate-500 font-normal">({trainees.length})</span>
        </h2>
        {headerAction}
      </div>
      {trainees.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600">{empty}</p>
      ) : (
        <ul className="mt-4 divide-y divide-slate-200 rounded-md border border-slate-200 bg-white">
          {trainees.map((t) => {
            const isEditing = editingTraineeId === t.id
            return (
              <li key={t.id} className="px-4 py-3 text-sm">
                {isEditing ? (
                  <TraineeForm
                    value={traineeDraft}
                    onChange={onDraftChange}
                    onSave={onSaveEdit}
                    onCancel={onCancelEdit}
                    saveLabel="Save changes"
                    paperwork={paperworkDetailsById?.[t.id]}
                  />
                ) : (
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900">
                        {t.first_name} {t.last_name}
                        <PaperworkBadge st={paperworkById?.[t.id]} />
                      </div>
                      <div className="text-slate-500">
                        {t.phone}
                        {t.email && ` · ${t.email}`}
                      </div>
                      {(t.street_address || t.city || t.state || t.zip) && (
                        <div className="mt-0.5 text-xs text-slate-500">
                          📍 {formatAddress(t)}
                        </div>
                      )}
                      {t.last_sms_sent_at && (
                        <div className="mt-0.5 text-xs text-slate-400">
                          Last text: {new Date(t.last_sms_sent_at).toLocaleString()}
                        </div>
                      )}
                      {t.registered_at && (
                        <div className="mt-0.5 text-xs text-green-700">
                          Registered: {new Date(t.registered_at).toLocaleString()}
                        </div>
                      )}
                      {t.week_b_hold && (
                        <div className="mt-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[12px] text-amber-900">
                          <b>⏸ On hold for Week B</b>
                          {t.week_b_hold_reason ? <div className="mt-0.5 leading-snug">{t.week_b_hold_reason}</div> : null}
                          <div className="mt-0.5 text-amber-700">Still on the team — not dropped. Clear the hold to bring them into a Week B.</div>
                        </div>
                      )}
                      {t.week_b_confirm_sent_at && (
                        <div className="mt-0.5 text-xs text-indigo-700">
                          📅 Week B confirmation sent: {new Date(t.week_b_confirm_sent_at).toLocaleString()}
                        </div>
                      )}
                      {/* "coming Monday" was hard-coded. A week that gets moved — this
                          one shifted to a Wednesday start — then told three people who
                          HAD confirmed that they were coming on a day nobody is running
                          (Neal, 2026-09-22). Read the day off the class. */}
                      {t.confirmation_status === 'confirmed' && (
                        <div className="mt-0.5 text-xs font-semibold text-green-700">
                          ✅ Confirmed — coming {startDayLabel}
                          {t.confirmation_at ? ` · ${new Date(t.confirmation_at).toLocaleString()}` : ''}
                        </div>
                      )}
                      {t.confirmation_status === 'declined' && (
                        <div className="mt-0.5 text-xs font-semibold text-red-700">
                          ❌ Declined — can't make it
                          {t.confirmation_at ? ` · ${new Date(t.confirmation_at).toLocaleString()}` : ''}
                        </div>
                      )}
                      {/* Awaiting used to depend on week_b_confirm_sent_at alone, so a
                          reschedule sent as a group message showed NOTHING for anyone who
                          had not replied — the seven people you most need to see. Any
                          message that asked them to confirm counts. */}
                      {!t.confirmation_status && (t.week_b_confirm_sent_at || t.last_group_message_sent_at) && (
                        <div className="mt-0.5 text-xs font-semibold text-amber-700">
                          ⏳ Asked to confirm {new Date(t.week_b_confirm_sent_at || t.last_group_message_sent_at).toLocaleDateString()} — no reply yet
                        </div>
                      )}
                      {!t.confirmation_status && !t.week_b_confirm_sent_at && t.last_reminder_sent_at && (
                        <div className="mt-0.5 text-xs font-semibold text-amber-700">
                          ⏳ Confirmation reminder sent, awaiting reply
                        </div>
                      )}
                      {t.needs_hotel && virtualClass && (
                        <div className="mt-0.5 text-xs font-semibold text-slate-500">💻 Virtual class, no hotel needed</div>
                      )}
                      {t.needs_hotel && !virtualClass && (() => {
                        const stay = stayByTraineeId[t.id]
                        if (stay?.cancelled_at) {
                          return (
                            <div className="mt-0.5 text-xs font-semibold text-slate-500">
                              🏨 Hotel cancelled — no-show alerts stopped
                            </div>
                          )
                        }
                        if (!stay) {
                          return (
                            <div className="mt-0.5 text-xs font-semibold text-sky-700">
                              🏨 Needs hotel — not booked yet
                            </div>
                          )
                        }
                        return null
                      })()}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {t.needs_hotel && onBookHotel && !virtualClass && (() => {
                        const stay = stayByTraineeId[t.id]
                        // Not booked yet → the action button.
                        if (!stay) {
                          return (
                            <button
                              onClick={() => onBookHotel(t)}
                              disabled={editingTraineeId !== null || hotelBusyId === t.id}
                              className="rounded-md border border-emerald-400 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                              title="Book this trainee at the meeting venue under their own name"
                            >
                              {hotelBusyId === t.id ? 'Saving…' : '🏨 Book Hotel'}
                            </button>
                          )
                        }
                        // Cancelled → quiet status pill.
                        if (stay.cancelled_at) {
                          return (
                            <span className="rounded-md border border-slate-300 bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-500">
                              ✕ Hotel cancelled
                            </span>
                          )
                        }
                        // Booked → green check + a Cancel Hotel button that only
                        // lights up once the trainee is an actual no-show.
                        const noShow = hotelNoShowSet.has(t.id)
                        return (
                          <>
                            <span className="rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                              ✓ Hotel booked
                            </span>
                            <button
                              onClick={() => onCancelHotel(stay, t)}
                              disabled={editingTraineeId !== null || hotelBusyId === t.id || !noShow}
                              className="rounded-md border border-amber-400 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-white disabled:text-slate-400"
                              title={noShow
                                ? 'Cancel this no-show\'s unused room and stop the hourly alert texts'
                                : 'Only available once the trainee is a no-show (hasn\'t signed into class by class start)'}
                            >
                              {hotelBusyId === t.id ? 'Saving…' : 'Cancel Hotel'}
                            </button>
                          </>
                        )
                      })()}
                      {isHolding && onAdmit && (
                        <button
                          onClick={() => onAdmit(t)}
                          disabled={editingTraineeId !== null}
                          className="rounded-md border border-emerald-400 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                          title="Admit this rescheduled trainee into the active roster"
                        >
                          ✓ Admit to class
                        </button>
                      )}
                      {/* Everything that isn't the action actually due goes behind one
                          menu. Ten buttons a row — with Delete and Dropout sitting
                          beside Edit — is what made this page hard to read, and put
                          two irreversible actions a slip of the mouse away. */}
                      <RowMenu
                        disabled={editingTraineeId !== null}
                        items={[
                          { label: '📄 Send W-9 + agreement link', onClick: () => onSendPaperwork(t) },
                          { label: 'Preview registration form', href: `${window.location.origin}/register/${t.registration_token}` },
                          { label: 'Edit details', onClick: () => onStartEdit(t) },
                          onHomework && { label: sending === 'hw:' + t.id ? 'Sending…' : '📚 Send homework', onClick: () => onHomework(t.id) },
                          onClearDnd && { label: sending === 'dnd:' + t.id ? 'Fixing…' : '📲 Fix texts (clear DND)', onClick: () => onClearDnd(t.id) },
                          onMakeFieldTrainee && { label: sending === 'ft:' + t.id ? 'Flagging…' : '🎓 Make field trainee', onClick: () => onMakeFieldTrainee(t) },
                          onReschedule && { label: '🔄 Reschedule', onClick: () => onReschedule(t) },
                          { label: 'Unenroll', onClick: () => onUnenroll(t), tone: 'warn', divide: true },
                          onDropout && { label: '⛔ Dropout', onClick: () => onDropout(t), tone: 'danger' },
                          { label: 'Delete', onClick: () => onDelete(t), tone: 'danger' },
                        ].filter(Boolean)}
                      />
                      {!hideSend && (
                      <button
                        onClick={() => onSend(t.id)}
                        disabled={sending !== null || editingTraineeId !== null}
                        title="Sends their REGISTRATION link (the sign-up form) by text and email. Not the paperwork link — that one is in the ⋯ menu."
                        className="rounded-md bg-brand-navy px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-navy-dark disabled:opacity-50"
                      >
                        {sending === t.id ? 'Sending…' : showResend ? 'Resend registration link' : 'Send registration link'}
                      </button>
                      )}
                      {!hideSend && t.registration_token && t.confirmation_status !== 'confirmed' && <ReinviteButton t={t} />}
                      {!hideSend && <AuditButton t={t} />}
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

// Zone → the regional manager who actually runs it, read from the roster rather
// than hardcoded. A zone number means nothing to whoever is assigning; the team
// name and the manager's name are what they recognise (Neal, 2026-08-19).
function useZoneManagers() {
  const [byZone, setByZone] = useState({})
  useEffect(() => {
    supabase
      .from('trainees')
      .select('first_name, last_name, managed_region')
      .not('managed_region', 'is', null)
      .then(({ data }) => {
        const m = {}
        for (const r of data || []) {
          const z = String(r.managed_region || '').trim()
          if (z) m[z] = `${r.first_name || ''} ${r.last_name || ''}`.trim()
        }
        setByZone(m)
      })
  }, [])
  // "SQUAD (Zone 3) — Chad Griffith", falling back to the plain label until the
  // managers have loaded (or if a zone has no manager on file).
  return (z) => (byZone[z] ? `${teamLabel(z)} — ${byZone[z]}` : teamLabel(z))
}

function TraineeForm({ value, onChange, onSave, onCancel, saveLabel, paperwork }) {
  const zoneLabel = useZoneManagers()   // same "TEAM (Zone N) — Manager" labelling as the assign card
  if (!value) return null
  const set = (field) => (e) => onChange({ ...value, [field]: e.target.value })
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium text-slate-700">
          First name
          <input type="text" required value={value.first_name} onChange={set('first_name')} className={inputCls} autoComplete="off" />
        </label>
        <label className="block text-xs font-medium text-slate-700">
          Last name
          <input type="text" required value={value.last_name} onChange={set('last_name')} className={inputCls} autoComplete="off" />
        </label>
        <label className="block text-xs font-medium text-slate-700">
          Phone
          <input type="tel" required value={value.phone} onChange={set('phone')} placeholder="555-123-4567" className={inputCls} autoComplete="off" />
        </label>
        <label className="block text-xs font-medium text-slate-700">
          Email (optional)
          <input type="email" value={value.email} onChange={set('email')} className={inputCls} autoComplete="off" />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-slate-700">
          🏨 Needs hotel accommodation?
        </span>
        <NeedsHotelToggle
          value={value.needs_hotel}
          onChange={(v) => onChange({ ...value, needs_hotel: v })}
        />
      </div>
      <div className="rounded-md border border-amber-200 bg-amber-50 p-3">
        <label className="block text-xs font-semibold text-slate-700">
          🗺️ Zone / Team
          <select
            value={value.region || ''}
            onChange={set('region')}
            className={inputCls}
          >
            <option value="">— Not assigned —</option>
            {Object.keys(ZONE_TEAMS).map((z) => (
              <option key={z} value={z}>{zoneLabel(z)}</option>
            ))}
            {value.region && !ZONE_TEAMS[value.region] && (
              <option value={value.region}>{value.region} (current)</option>
            )}
          </select>
        </label>
        {(() => {
          const sug = zoneForCounty(value.county)   // → { zones:[...], split } | null
          const z = sug && sug.zones && sug.zones[0]
          if (value.region || !z || !ZONE_TEAMS[z]) return null
          return (
            <button
              type="button"
              onClick={() => onChange({ ...value, region: z })}
              className="mt-2 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
            >
              💡 Suggested: {zoneLabel(z)}{value.county ? ` · ${value.county} County` : ''} · tap to use
            </button>
          )
        })()}
        <p className="mt-1 text-xs text-amber-700">
          Required before this trainee can take the test — they’re blocked at the test screen until a zone is assigned.
        </p>
      </div>
      {/* WHAT THEY PUT ON THEIR PAPERWORK. Read-only: these sit on a document they
          have signed, so the place to change them is the paperwork, not here. Shown
          because the office looks up a shirt size or an emergency contact from this
          screen and had nowhere to find it (Neal, 2026-08-25). */}
      {paperwork && (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">From their paperwork</div>
          {(() => {
            const rows = [
              ['Shirt size', paperwork.shirt_size],
              ['Goes by', paperwork.preferred_name],
              ['Legal name', paperwork.agent_legal_name],
              ['Date of birth', paperwork.agent_dob ? new Date(`${paperwork.agent_dob}T12:00:00Z`).toLocaleDateString('en-US') : null],
              ['Home address', paperwork.agent_address],
              ['Emergency contact', paperwork.emergency_name],
              ['Emergency number', paperwork.emergency_phone],
              ['Phone on paperwork', paperwork.agent_phone],
              ['Email on paperwork', paperwork.agent_email],
              ['Title', paperwork.sign_title],
              ['Initials', paperwork.agent_initials],
              ['Business', paperwork.business_name],
              ['Pay to', paperwork.pay_direction === 'company' ? 'Their company' : paperwork.pay_direction === 'individual' ? 'Them personally' : null],
            ].filter(([, v]) => v)
            // BANKING IS STATED, NOT OMITTED. A missing field just vanished from
            // this list, so "no bank details yet" looked exactly like "we never
            // asked" — and direct deposit is the thing that stops someone being
            // paid (Neal, 2026-08-25).
            const banked = !!paperwork.banking_completed_at
            rows.push(['Bank', banked ? (paperwork.bank_name || 'on file') : 'NOT PROVIDED YET'])
            if (!paperwork.signed_at) {
              return <p className="mt-1 text-xs text-amber-700">Paperwork not signed yet — nothing to show.</p>
            }
            return (
              <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
                {rows.map(([k, v]) => (
                  <div key={k} className="flex gap-2 text-xs">
                    <dt className="w-36 shrink-0 text-slate-400">{k}</dt>
                    <dd className={v === 'NOT PROVIDED YET' ? 'font-semibold text-amber-700' : 'font-medium text-slate-700'}>{v}</dd>
                  </div>
                ))}
              </dl>
            )
          })()}
          <p className="mt-2 text-[11px] text-slate-400">
            These come from the W-9 and agreement they signed. To change one, they need to redo that form.
          </p>
        </div>
      )}

      <div className="border-t border-slate-200 pt-3">
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          Registration details
        </div>
        <p className="mt-0.5 text-xs text-slate-500">
          Fix anything the attendee mistyped during self-registration.
        </p>
      </div>
      <label className="block text-xs font-medium text-slate-700">
        Years in sales
        <select
          value={value.years_in_sales || ''}
          onChange={set('years_in_sales')}
          className={inputCls}
        >
          <option value="">— Select —</option>
          {YEARS_IN_SALES_OPTIONS.map((opt) => (
            <option key={opt} value={opt}>{opt}</option>
          ))}
        </select>
      </label>
      <label className="block text-xs font-medium text-slate-700">
        Street address
        <input
          type="text"
          value={value.street_address || ''}
          onChange={set('street_address')}
          className={inputCls}
          autoComplete="off"
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-6">
        <label className="block text-xs font-medium text-slate-700 sm:col-span-3">
          City
          <input
            type="text"
            value={value.city || ''}
            onChange={set('city')}
            className={inputCls}
            autoComplete="off"
          />
        </label>
        <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
          State
          <select
            value={value.state || ''}
            onChange={set('state')}
            className={inputCls}
          >
            <option value="">— Select —</option>
            {US_STATES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.code} — {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-medium text-slate-700 sm:col-span-1">
          Zip
          <input
            type="text"
            inputMode="numeric"
            pattern={ZIP_PATTERN}
            maxLength={10}
            value={value.zip || ''}
            onChange={set('zip')}
            className={inputCls}
            autoComplete="off"
            title="5-digit zip, optionally followed by -4 digits"
          />
        </label>
      </div>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onSave}
          className="rounded-md bg-brand-navy px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-navy-dark"
        >
          {saveLabel}
        </button>
      </div>
    </div>
  )
}

function BackLink() {
  return (
    <Link to="/calendar" className="inline-flex items-center text-sm text-slate-600 hover:text-slate-900">
      ← Back to schedule
    </Link>
  )
}

// Pretty-print the failed sends from a bulk SMS call, naming each
// trainee instead of showing only the first raw error. Also detects
// GHL's DND-blocked error and labels it cleanly so admin sees
// "John Doe (DND)" rather than the verbose Bad Request message.
// Caps at the first 4 names with a "+N more" suffix to keep the
// flash readable.
function formatFailures(failures, allTrainees) {
  const byId = new Map((allTrainees || []).map((t) => [t.id, t]))
  const items = failures.map((f) => {
    const t = byId.get(f.trainee_id)
    const name = t ? `${t.first_name} ${t.last_name}` : 'Unknown'
    const reason = classifyError(f.error || '')
    return `${name} (${reason})`
  })
  const head = items.slice(0, 4).join(', ')
  const tail = items.length > 4 ? ` +${items.length - 4} more` : ''
  return head + tail
}

// Map a raw GHL/Resend error string to a short admin-friendly label.
function classifyError(raw) {
  const lc = String(raw).toLowerCase()
  if (lc.includes('unsubscrib')) return 'Unsubscribed — they texted STOP; have them text START to opt back in'
  if (lc.includes('dnd') || lc.includes('do not disturb') || lc.includes('opted out')) return 'DND — opted out of texts'
  if (lc.includes('invalid phone')) return 'Invalid phone'
  if (lc.includes('contact upsert')) return 'Contact create failed'
  if (lc.includes('sms send') || lc.includes('messages')) return 'GHL send failed'
  if (lc.includes('rate') || lc.includes('429')) return 'Rate limited'
  // Fall back to the first 30 chars of the raw error so admin still
  // has something to act on.
  const trimmed = String(raw).trim().slice(0, 30)
  return trimmed || 'Unknown'
}

function todayLocalIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function byName(a, b) {
  const an = `${a.first_name} ${a.last_name}`.toLowerCase()
  const bn = `${b.first_name} ${b.last_name}`.toLowerCase()
  return an < bn ? -1 : an > bn ? 1 : 0
}

// Current date + hour in Florida (America/New_York), DST-safe. Mirrors
// the clock logic in send-hotel-noshow-alert.js so the "Cancel Hotel"
// button only lights up for the same people the hourly nag targets.
function floridaNowParts() {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
  const hour = Number(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hour: '2-digit', hour12: false,
  }).format(new Date()))
  return { today, hour }
}

// A booked trainee is a hotel "no-show" — i.e. the room can be cancelled —
// when it's a class day, we're past the class-start grace (Day 1 noon /
// Day 2+ 10 AM, matching the cron), and they have no confirmed attendance
// today. Until then the Cancel Hotel button stays disabled so HR can't
// cancel a room for someone who simply hasn't badged in yet.
function isHotelNoShow(t, cls) {
  if (!cls) return false
  const start = cls.week_start_date
  const end = cls.week_end_date
  if (!start || !end) return false
  const { today, hour } = floridaNowParts()
  if (today < start || today > end) return false
  const earliestHour = today === start ? 12.5 : 10.5
  if (hour < earliestHour) return false
  const checkedIn = (t.attendance || []).some(
    (a) => a.attendance_date === today && a.confirmed,
  )
  return !checkedIn
}

function computeSummary(trainees, attemptsByTrainee = {}) {
  const total = trainees.length
  const registered = trainees.filter((t) => t.registered).length
  const confirmed = trainees.filter((t) => t.confirmation_status === 'confirmed').length
  const declined = trainees.filter((t) => t.confirmation_status === 'declined').length
  const reminderSentNoResponse = trainees.filter(
    (t) => t.last_reminder_sent_at && !t.confirmation_status,
  ).length
  const needsHotel = trainees.filter((t) => t.needs_hotel).length

  // Test stats
  const attempts = trainees.map((t) => attemptsByTrainee[t.id]).filter(Boolean)
  const submitted = attempts.filter((a) => a.submitted_at)
  const testSubmitted = submitted.length
  // "Not submitted" counts only trainees present on the final day (no-shows are
  // not expected to take the test), matching the TestResults list below.
  const finalDay = latestConfirmedDate(trainees)
  const testNotSubmitted = trainees.filter((t) => !attemptsByTrainee[t.id]?.submitted_at && attendedOn(t, finalDay)).length
  const retentionScores = submitted.filter((a) => a.retention_pct != null).map((a) => Number(a.retention_pct))
  const avgRetention =
    retentionScores.length > 0
      ? Math.round(retentionScores.reduce((a, b) => a + b, 0) / retentionScores.length)
      : null

  return {
    total,
    registered,
    confirmed,
    declined,
    reminderSentNoResponse,
    needsHotel,
    testSubmitted,
    testNotSubmitted,
    avgRetention,
  }
}

function pct(numerator, denominator) {
  if (!denominator) return null
  return Math.round((numerator / denominator) * 100)
}

function ProvisioningWorkflowCard({ cls, onSendDay2, onSendCredentials }) {
  const notifiedAt = cls.day_2_it_notified_at
  const completedAt = cls.it_completed_at
  const provisioned = (cls.trainees || []).filter(
    (t) => t.enrolled !== false && !t.left_company_at && t.company_email,
  )
  // Any provisioned trainee who hasn't been texted yet is eligible —
  // no "attended today" requirement.
  const sentCount = provisioned.filter((t) => t.credentials_sent_at).length
  const eligibleNow = provisioned.filter((t) => !t.credentials_sent_at).length
  const lastSentAt = provisioned
    .map((t) => t.credentials_sent_at)
    .filter(Boolean)
    .sort()
    .pop()
  const canSendCredentials = !!completedAt && eligibleNow > 0

  let credentialsStatusText
  if (provisioned.length === 0) {
    credentialsStatusText = 'Waiting on IT to provision emails.'
  } else if (sentCount === 0) {
    credentialsStatusText = `${eligibleNow} of ${provisioned.length} provisioned trainees are ready to receive their credentials text.`
  } else if (eligibleNow > 0) {
    credentialsStatusText = `${sentCount} texted so far · ${eligibleNow} still need theirs.`
  } else if (sentCount === provisioned.length) {
    credentialsStatusText = `All ${sentCount} trainees received their credentials.`
  } else {
    credentialsStatusText = `${sentCount} texted.`
  }

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">Email provisioning workflow</h2>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onSendDay2}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            title="Manually send the day-2 reminder text to IT subscribers right now."
          >
            📨 Send day-2 IT reminder
          </button>
          <button
            type="button"
            onClick={onSendCredentials}
            disabled={!canSendCredentials}
            className="rounded-md bg-brand-navy px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-navy-dark disabled:cursor-not-allowed disabled:opacity-50"
            title={
              !completedAt
                ? 'Available once IT marks provisioning complete.'
                : eligibleNow === 0
                  ? 'No one to text — every provisioned trainee has already received their credentials.'
                  : `Texts ${eligibleNow} provisioned trainee${eligibleNow === 1 ? '' : 's'} their company email + password and setup link. Anyone already texted is skipped.`
            }
          >
            📤 Send credentials to {eligibleNow > 0 ? `${eligibleNow} trainee${eligibleNow === 1 ? '' : 's'}` : 'trainees'}
          </button>
        </div>
      </div>
      <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
        <WorkflowStep
          label="Day-2 reminder sent to IT"
          stampedAt={notifiedAt}
          pendingText="Cron will fire it (or click the button to force)."
        />
        <WorkflowStep
          label="IT marked provisioning complete"
          stampedAt={completedAt}
          pendingText="Pending — IT clicks the button on the Provision page."
        />
        <WorkflowStep
          label="Credentials texted to trainees"
          stampedAt={provisioned.length > 0 && sentCount === provisioned.length ? lastSentAt : null}
          pendingText={credentialsStatusText}
        />
      </ul>
    </section>
  )
}

function WorkflowStep({ label, stampedAt, pendingText }) {
  return (
    <li className="rounded-md border border-slate-200 bg-slate-50 p-3">
      <div className="font-medium text-slate-800">{label}</div>
      {stampedAt ? (
        <div className="mt-0.5 text-xs text-emerald-700">
          ✓ {new Date(stampedAt).toLocaleString()}
        </div>
      ) : (
        <div className="mt-0.5 text-xs text-slate-500">{pendingText}</div>
      )}
    </li>
  )
}

function RosterSummary({ summary }) {
  if (summary.total === 0) return null
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-semibold">Roster summary</h2>
      {/* One line, not four boxes. Three of them usually read 0 and were taking a
          third of the screen above the roster you actually came to look at. */}
      <div className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-2 text-sm">
        <span><strong className="text-lg font-semibold">{summary.total}</strong> <span className="text-slate-500">scheduled</span></span>
        <span className={summary.registered ? 'text-green-800' : 'text-slate-500'}>
          <strong className="text-lg font-semibold">{summary.registered}</strong> registered
          {summary.total > 0 && <span className="ml-1 text-xs text-slate-400">({pct(summary.registered, summary.total)}%)</span>}
        </span>
        <span className={summary.confirmed ? 'text-green-800' : 'text-slate-500'}>
          <strong className="text-lg font-semibold">{summary.confirmed}</strong> confirmed
        </span>
        {summary.declined > 0 && (
          <span className="text-red-800"><strong className="text-lg font-semibold">{summary.declined}</strong> declined</span>
        )}
        {summary.needsHotel > 0 && (
          <span className="text-sky-900">🏨 <strong className="text-lg font-semibold">{summary.needsHotel}</strong> need hotels</span>
        )}
      </div>
      {summary.reminderSentNoResponse > 0 && (
        <p className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          ⏳ <strong>{summary.reminderSentNoResponse}</strong>{' '}
          trainee{summary.reminderSentNoResponse === 1 ? '' : 's'} got the 24-hour confirmation link
          but hasn't tapped it yet.
        </p>
      )}

      {summary.testSubmitted > 0 && (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Stat
            label="Test submitted"
            value={summary.testSubmitted}
            pct={pct(summary.testSubmitted, summary.total)}
            tone="green"
          />
          <Stat label="Not submitted" value={summary.testNotSubmitted} tone={summary.testNotSubmitted > 0 ? 'amber' : 'slate'} />
          {summary.avgRetention != null && (
            <Stat label="Avg retention" value={`${summary.avgRetention}%`} tone="navy" />
          )}
        </div>
      )}
    </section>
  )
}


// One "…" per row instead of a wall of buttons. Native <details> so keyboard and
// screen readers work for free. Destructive items are separated and red — they
// used to sit inline, immediately beside Edit.

// Day-1 paperwork gate. Neal's rule: the class doesn't start until everyone has
// signed. Banking is shown separately and NEVER blocks — people turn up without
// their account numbers and a daily chaser handles it.
// Open the stored PDFs. The bucket is private, so the link is minted on demand
// and expires in 10 minutes.
function ViewDocs({ traineeId }) {
  const [busy, setBusy] = useState(false)
  async function open() {
    setBusy(true)
    const r = await fetch('/.netlify/functions/trainee-onboarding-api', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'docs', trainee_id: traineeId }),
    })
    const b = await r.json().catch(() => ({}))
    setBusy(false)
    if (!b.ok) { alert(b.error || 'Could not load the documents.'); return }
    if (b.agreement_url) window.open(b.agreement_url, '_blank', 'noopener')
    if (b.w9_url) window.open(b.w9_url, '_blank', 'noopener')
    if (!b.agreement_url && !b.w9_url) alert(`No PDFs stored${b.pdf_error ? ` — ${b.pdf_error}` : ''}.`)
  }
  return (
    <button type="button" onClick={open} disabled={busy}
      className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
      {busy ? 'opening…' : 'view documents'}
    </button>
  )
}

// ── Zone assignments ────────────────────────────────────────────────────────
// Field training starts WEDNESDAY of Week A, and a regional manager can only
// work with a trainee who is in their zone. `rep-zones` reads a trainee's
// `region` to place pre-grads on the manager's team dashboard and the harvest
// map — so no zone means the manager never sees them turn up.
//
// The suggestion machinery already existed but was buried inside the Edit
// trainee modal, firing once, only when a trainee had no zone. Here it's on the
// class page where the whole cohort can be assigned in one pass, before
// Wednesday. Neal assigns; the suggestion is only ever a default.
//
// Goes quiet once everyone has a zone — one green line instead of a panel.
function ZoneAssignments({ trainees, cls, onSaved }) {
  const zoneLabel = useZoneManagers()
  // Only people who have actually CHECKED IN. Not the enrolled roster — that
  // still holds everyone who was ever scheduled, including no-shows and people
  // from earlier weeks, which is why this listed a dozen names for a class of
  // four. Zoning a no-show puts a ghost on a manager's team, and Neal's rule is
  // to assign off who signed in.
  // "Checked in at some point" is too loose — it kept people who came Monday and
  // never returned, so a class of 2 listed 4 (Neal, 2026-08-19). The test is
  // whether they're STILL COMING: present on the most recent day this class
  // actually met. Same rule the Week B roster uses.
  const stillHere = (trainees || []).filter((t) =>
    !t.dropped_out_at && !t.declined_at && t.enrolled !== false && !t.left_company_at)
  const lastMet = stillHere.reduce((mx, t) =>
    (t.attendance || []).reduce((m, a) => (a && a.confirmed && (!m || a.attendance_date > m) ? a.attendance_date : m), mx), null)
  const people = lastMet
    ? stillHere.filter((t) => (t.attendance || []).some((a) => a && a.confirmed && a.attendance_date === lastMet))
    : []
  // Not before TUESDAY (Day 2). Neal assigns zones off who actually SIGNED IN,
  // not off who registered — Monday's roster still includes people who never
  // turn up, and zoning a no-show puts a ghost on a manager's team. Day 2 is
  // also when provisioning fires, so it's one sitting: emails + zones together,
  // a day before field training starts Wednesday.
  const day2 = cls && cls.week_start_date ? addDaysIso(cls.week_start_date, 1) : null
  const todayIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const openYet = !!day2 && todayIso >= day2
  const [suggested, setSuggested] = useState({})   // trainee id -> { zone, county, split }
  const [saving, setSaving] = useState(null)
  const [err, setErr] = useState('')

  // Suggest a zone for anyone who hasn't got one. County first (already on the
  // record for some), otherwise geocode the home address to find it.
  useEffect(() => {
    if (!openYet) return
    let live = true
    const need = people.filter((t) => !t.region)
    for (const t of need) {
      if (suggested[t.id]) continue
      const fromCounty = (c) => {
        const hit = c ? zoneForCounty(c) : null
        if (!hit) return null
        return { zone: hit.zones[0], county: c, split: hit.split }
      }
      const local = fromCounty(t.county)
      if (local) { setSuggested((m) => ({ ...m, [t.id]: local })); continue }
      if (!t.street_address && !t.city && !t.zip) { setSuggested((m) => ({ ...m, [t.id]: { zone: null } })); continue }
      fetch('/.netlify/functions/suggest-zone', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ street_address: t.street_address, city: t.city, state: t.state, zip: t.zip }),
      })
        .then((r) => r.json())
        .then((j) => { if (live) setSuggested((m) => ({ ...m, [t.id]: fromCounty(j && j.county) || { zone: null, county: (j && j.county) || null } })) })
        .catch(() => { if (live) setSuggested((m) => ({ ...m, [t.id]: { zone: null } })) })
    }
    return () => { live = false }
  }, [openYet, people.map((t) => t.id + ':' + (t.region || '')).join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  const assign = async (t, zone) => {
    setSaving(t.id); setErr('')
    const patch = { region: zone || null }
    const c = suggested[t.id] && suggested[t.id].county
    if (zone && c && !t.county) patch.county = c        // keep the county we looked up
    const { error } = await supabase.from('trainees').update(patch).eq('id', t.id)
    if (error) setErr(error.message)
    else if (onSaved) await onSaved()
    setSaving(null)
  }

  if (!people.length || !openYet) return null
  const unassigned = people.filter((t) => !t.region)

  if (!unassigned.length) {
    return (
      <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[13px] font-semibold text-emerald-800">
        ✅ Everyone has a zone — their managers will see them when field training starts Wednesday.
      </div>
    )
  }

  return (
    <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-slate-900">
          🗺️ Assign zones — {unassigned.length} of {people.length} checked in still need one
        </h2>
      </div>
      <p className="mt-1 text-[12.5px] leading-relaxed text-slate-600">
        These are the people who have <b>checked in</b>. Field training starts <b>tomorrow</b>, and a trainee with no zone never shows up on their regional
        manager&rsquo;s team or map, so nobody works with them. The suggestion is based on their home address —
        change it if you want them somewhere else.
      </p>
      {err && <p className="mt-2 text-[12.5px] font-semibold text-red-700">{err}</p>}
      <div className="mt-3 space-y-2">
        {people.map((t) => {
          const sug = suggested[t.id]
          const where = [t.city, t.state].filter(Boolean).join(', ')
          return (
            <div key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-slate-200 bg-white px-3 py-2">
              <div className="min-w-[150px] flex-1">
                <div className="text-[13.5px] font-semibold text-slate-900">{t.first_name} {t.last_name}</div>
                <div className="text-[11.5px] text-slate-500">
                  {where || 'no address on file'}{t.zip ? ` ${t.zip}` : ''}
                  {sug && sug.county ? ` · ${sug.county} County` : ''}
                </div>
              </div>
              {!t.region && sug && sug.zone && (
                <button
                  type="button"
                  disabled={saving === t.id}
                  onClick={() => assign(t, sug.zone)}
                  className="rounded-md border border-indigo-300 bg-white px-2.5 py-1 text-[12px] font-bold text-indigo-700 disabled:opacity-50"
                  title={sug.split ? 'This county is split between two zones — check before accepting' : ''}
                >
                  Use {zoneLabel(sug.zone)}{sug.split ? ' ⚠' : ''}
                </button>
              )}
              {!t.region && sug && !sug.zone && (
                <span className="text-[11.5px] font-semibold text-amber-700">no suggestion — pick one</span>
              )}
              <select
                value={t.region || ''}
                disabled={saving === t.id}
                onChange={(e) => assign(t, e.target.value)}
                className="rounded-md border border-slate-300 px-2 py-1 text-[12.5px]"
              >
                <option value="">— no zone —</option>
                {Object.keys(ZONE_COUNTIES).map((z) => (
                  <option key={z} value={z}>{zoneLabel(z)}</option>
                ))}
              </select>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function PaperworkGate({ classId, week }) {
  const [data, setData] = useState(null)
  const load = () => fetch('/.netlify/functions/trainee-onboarding-api', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'roster', class_id: classId, week }),
  }).then((r) => r.json()).then((b) => b.ok && setData(b)).catch(() => {})
  useEffect(() => { load(); const id = setInterval(load, 20000); return () => clearInterval(id) }, [classId, week])
  if (!data || data.total === 0) return null

  const clear = data.outstanding === 0
  return (
    <section className={`rounded-lg border-2 p-5 shadow-sm ${clear ? 'border-emerald-300 bg-emerald-50' : 'border-amber-300 bg-amber-50'}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className={`text-lg font-bold ${clear ? 'text-emerald-900' : 'text-amber-900'}`}>
          {clear ? '✅ Everyone has signed — you can start' : `⏳ Waiting on ${data.outstanding} of ${data.total} to sign`}
        </h2>
        <button onClick={load} className="text-xs font-medium text-slate-600 underline hover:text-slate-900">Refresh</button>
      </div>
      <p className={`mt-1 text-sm ${clear ? 'text-emerald-800' : 'text-amber-800'}`}>
        W-9 + Independent Contractor Agreement. Texted and emailed to each person when they sign in at the kiosk.
      </p>
      <ul className="mt-3 space-y-1">
        {data.people.map((p) => (
          <li key={p.trainee_id} className="text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className={p.signed ? 'text-emerald-700' : 'text-amber-800'}>{p.signed ? '✓' : '○'}</span>
              <span className={`flex-1 ${p.signed ? 'text-slate-700' : 'font-semibold text-slate-900'}`}>{p.name}</span>
              {!p.signed && <span className="text-xs text-slate-500">{p.phone || p.email || 'no contact'}</span>}
              {p.signed && <ViewDocs traineeId={p.trainee_id} />}
              {p.signed && <TraineeDetails d={p.details} />}
              {p.signed && !p.banking_done && (
                <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-medium text-sky-800">bank details pending</span>
              )}
              {p.signed && p.banking_done && (
                <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">complete</span>
              )}
            </div>
          </li>
        ))}
      </ul>
      {data.banking_outstanding > 0 && (
        <p className="mt-3 text-xs text-slate-600">
          {data.banking_outstanding} still owe direct-deposit details — they're reminded automatically every day, and it does not hold up the class.
        </p>
      )}
    </section>
  )
}


// Paperwork state against a name. Three states only, because that's the whole
// question: have we got their signed W-9 + agreement, and do we have their bank
// details? Banking is shown but never gates anything.
function PaperworkBadge({ st }) {
  if (!st) return null
  if (!st.signed) {
    return <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">📄 paperwork not signed</span>
  }
  if (!st.banking_done) {
    return (
      <>
        <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700">📄 paperwork received</span>
        <span className="ml-1 rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-semibold text-sky-800">bank details pending</span>
      </>
    )
  }
  return <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700">📄 paperwork complete</span>
}

// What they filled in at registration — shirt size, emergency contact, the
// address the paperwork was signed under. Behind a toggle so the roster stays a
// roster, and never showing a TIN, an account number or a routing number: the
// roster endpoint does not return them at all (Neal, 2026-08-25).
function TraineeDetails({ d }) {
  const [open, setOpen] = useState(false)
  if (!d) return null
  const rows = [
    ['Shirt size', d.shirt_size],
    ['Goes by', d.preferred_name],
    ['Legal name', d.legal_name],
    ['Initials', d.initials],
    ['Title', d.title],
    ['Phone', d.phone],
    ['Email', d.email],
    ['Date of birth', d.dob ? new Date(`${d.dob}T12:00:00Z`).toLocaleDateString('en-US') : null],
    ['Address', d.address],
    ['Emergency contact', d.emergency_name],
    ['Emergency phone', d.emergency_phone],
    ['Business', d.business_name],
    ['Bank', d.bank_name],
  ].filter(([, v]) => v)
  if (!rows.length) return null
  return (
    <>
      <button type="button" onClick={() => setOpen((v) => !v)}
        className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">
        {open ? 'Hide details' : `Details (${rows.length})`}
      </button>
      {open && (
        <dl className="mt-1 w-full grid grid-cols-1 gap-x-6 gap-y-0.5 rounded-md border border-slate-200 bg-white px-3 py-2 sm:grid-cols-2">
          {rows.map(([k, v]) => (
            <div key={k} className="flex gap-2 text-xs">
              <dt className="w-32 shrink-0 text-slate-400">{k}</dt>
              <dd className="font-medium text-slate-700">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  )
}

function RowMenu({ items, disabled }) {
  // CLOSES ON CLICK-OUTSIDE, NOT ON MOUSE-OUT.
  //
  // This used to close on onMouseLeave of the <details>. The panel is absolutely
  // positioned with mt-1, so between the ⋯ button and the first menu item there
  // is a four-pixel strip over neither of them — the pointer crosses it on the
  // way down, mouseleave fires, and the menu shuts before you can pick anything.
  // The menu opened and vanished every single time (Neal, 2026-08-25).
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onDown = (e) => { if (el.open && !el.contains(e.target)) el.open = false }
    const onKey = (e) => { if (e.key === 'Escape' && el.open) el.open = false }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) }
  }, [])
  if (!items?.length) return null
  return (
    <details className="relative" ref={ref}>
      <summary
        className={`flex h-7 w-8 cursor-pointer list-none items-center justify-center rounded-md border border-slate-300 bg-white text-sm font-bold text-slate-600 hover:bg-slate-50 ${disabled ? 'pointer-events-none opacity-50' : ''}`}
        title="More actions"
        aria-label="More actions"
      >
        ⋯
      </summary>
      <div className="absolute right-0 z-30 mt-1 w-56 overflow-hidden rounded-md border border-slate-200 bg-white py-1 shadow-lg">
        {items.map((it, i) => {
          const tone =
            it.tone === 'danger' ? 'text-red-700 hover:bg-red-50'
            : it.tone === 'warn' ? 'text-amber-700 hover:bg-amber-50'
            : 'text-slate-700 hover:bg-slate-50'
          const cls = `block w-full px-3 py-1.5 text-left text-xs font-medium ${tone} ${it.divide ? 'mt-1 border-t border-slate-100 pt-2' : ''}`
          if (it.href) {
            return (
              <a key={i} href={it.href} target="_blank" rel="noopener noreferrer" className={cls}>
                {it.label}
              </a>
            )
          }
          return (
            <button
              key={i}
              type="button"
              onClick={(e) => { e.currentTarget.closest('details').open = false; it.onClick() }}
              className={cls}
            >
              {it.label}
            </button>
          )
        })}
      </div>
    </details>
  )
}

function Stat({ label, value, pct: pctValue, tone = 'slate' }) {
  const valueColor = {
    green: 'text-green-700',
    red: 'text-red-700',
    amber: 'text-amber-700',
    navy: 'text-brand-navy',
    slate: 'text-slate-900',
  }[tone] || 'text-slate-900'
  return (
    <div className="rounded-md border border-slate-100 bg-slate-50 p-3">
      <div className={`text-2xl font-bold ${valueColor}`}>
        {value}
        {pctValue !== null && pctValue !== undefined && (
          <span className="ml-1 text-sm font-medium text-slate-500">({pctValue}%)</span>
        )}
      </div>
      <div className="mt-0.5 text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
    </div>
  )
}

// The class's final day = the most recent confirmed attendance date across the
// class (the day the test is given). Used to hide no-shows from the final test.
function latestConfirmedDate(trainees) {
  let d = null
  for (const t of trainees || []) for (const a of t.attendance || []) if (a.confirmed && (!d || a.attendance_date > d)) d = a.attendance_date
  return d
}
function attendedOn(t, date) {
  return !!date && (t.attendance || []).some((a) => a.confirmed && a.attendance_date === date)
}

function TestResults({ trainees, attemptsByTrainee, classId }) {
  // Only show trainees who were there on the final day (or already submitted) —
  // a no-show shouldn't appear as "not submitted."
  const finalDay = latestConfirmedDate(trainees)
  const withAttempts = trainees
    .filter((t) => attemptsByTrainee[t.id]?.submitted_at || attendedOn(t, finalDay))
    .map((t) => ({ trainee: t, attempt: attemptsByTrainee[t.id] }))
    .sort((a, b) => `${a.trainee.first_name} ${a.trainee.last_name}`.localeCompare(`${b.trainee.first_name} ${b.trainee.last_name}`))

  const [expandedAttemptId, setExpandedAttemptId] = useState(null)
  const [sendingId, setSendingId] = useState(null)
  const [bulkSending, setBulkSending] = useState(false)
  const [flash, setFlash] = useState(null)

  const submitted = withAttempts.filter(({ attempt }) => attempt?.submitted_at)
  const unsentSubmitted = submitted.filter(({ trainee }) => !trainee.test_results_link_sent_at)

  async function sendResults(trainee) {
    if (!confirm(`Text ${trainee.first_name} ${trainee.last_name} a link to their results now?`)) return
    setSendingId(trainee.id)
    setFlash(null)
    try {
      const res = await fetch('/.netlify/functions/send-test-results-sms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trainee_ids: [trainee.id] }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok || j.sent_count === 0) {
        const err = (j.results || []).find((r) => !r.ok)?.error || j.error || 'Send failed.'
        setFlash({ kind: 'error', text: err })
      } else {
        setFlash({ kind: 'success', text: `Sent results to ${trainee.first_name} ${trainee.last_name}.` })
        // Mutate locally so the badge updates without a full class reload.
        trainee.test_results_link_sent_at = new Date().toISOString()
      }
    } catch (err) {
      setFlash({ kind: 'error', text: err.message })
    } finally {
      setSendingId(null)
    }
  }

  async function sendToAllUnsent() {
    if (unsentSubmitted.length === 0) {
      setFlash({ kind: 'info', text: 'Nothing to send — every submitted trainee has already received their results link.' })
      return
    }
    if (
      !confirm(
        `Send results to ${unsentSubmitted.length} trainee${unsentSubmitted.length === 1 ? '' : 's'} who haven't received the link yet?`,
      )
    )
      return
    setBulkSending(true)
    setFlash(null)
    try {
      const res = await fetch('/.netlify/functions/send-test-results-sms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ class_id: classId, unsent_only: true }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        setFlash({ kind: 'error', text: j.error || 'Send failed.' })
      } else {
        const failNote = j.fail_count > 0 ? ` · ${j.fail_count} failed` : ''
        setFlash({
          kind: j.fail_count > 0 ? 'error' : 'success',
          text: `Sent ${j.sent_count} text${j.sent_count === 1 ? '' : 's'}${failNote}.`,
        })
        // Mark every unsent one as sent locally so the bulk count updates.
        for (const { trainee } of unsentSubmitted) {
          trainee.test_results_link_sent_at = new Date().toISOString()
        }
      }
    } catch (err) {
      setFlash({ kind: 'error', text: err.message })
    } finally {
      setBulkSending(false)
    }
  }

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">📝 Final test results</h2>
          <p className="text-xs text-slate-500">
            Retention scores from the multiple-choice section. Click <strong>View answers</strong>{' '}
            on any submitted trainee to see exactly which questions they got right or wrong, plus
            their essay responses. Use <strong>Send results</strong> to text the trainee a private
            link to the same view. Essay answers used for testimonials are also aggregated on the{' '}
            <Link to="/testimonials" className="underline">Testimonials page</Link>.
          </p>
        </div>
        {submitted.length > 0 && (
          <button
            type="button"
            onClick={sendToAllUnsent}
            disabled={bulkSending || unsentSubmitted.length === 0}
            className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900 disabled:opacity-40"
          >
            {bulkSending
              ? 'Sending…'
              : unsentSubmitted.length === 0
                ? 'All results sent'
                : `Send to all submitted (${unsentSubmitted.length})`}
          </button>
        )}
      </div>
      {flash && (
        <div
          className={
            'mt-3 rounded-md border p-2 text-xs ' +
            (flash.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : flash.kind === 'info'
                ? 'border-slate-200 bg-slate-50 text-slate-700'
                : 'border-red-200 bg-red-50 text-red-800')
          }
        >
          {flash.text}
        </div>
      )}
      <ul className="mt-4 divide-y divide-slate-200 rounded-md border border-slate-200 bg-white">
        {withAttempts.map(({ trainee, attempt }) => {
          const isExpanded = attempt && expandedAttemptId === attempt.id
          return (
            <li key={trainee.id} className="text-sm">
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="font-medium text-slate-900">
                    {trainee.first_name} {trainee.last_name}
                  </div>
                  {attempt?.submitted_at ? (
                    <div className="text-xs text-slate-500">
                      Submitted {new Date(attempt.submitted_at).toLocaleString()}
                    </div>
                  ) : (
                    <div className="text-xs text-amber-700">Not submitted yet</div>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  {attempt?.submitted_at && attempt.total_mc > 0 ? (
                    <div className="text-right">
                      <div className="text-xl font-bold text-brand-navy">
                        {attempt.correct_count}<span className="text-slate-400">/{attempt.total_mc}</span>
                      </div>
                      {attempt.retention_pct != null && (
                        <div className="text-xs font-medium text-slate-600">{attempt.retention_pct}% retention</div>
                      )}
                    </div>
                  ) : attempt?.submitted_at ? (
                    <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">
                      Submitted
                    </span>
                  ) : (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                      —
                    </span>
                  )}
                  {attempt?.submitted_at && (
                    <div className="flex flex-col gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedAttemptId(isExpanded ? null : attempt.id)
                        }
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        {isExpanded ? 'Hide answers' : 'View answers'}
                      </button>
                      <button
                        type="button"
                        onClick={() => sendResults(trainee)}
                        disabled={sendingId === trainee.id}
                        className="rounded-md bg-slate-800 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-900 disabled:opacity-40"
                        title={
                          trainee.test_results_link_sent_at
                            ? `Already sent ${new Date(trainee.test_results_link_sent_at).toLocaleString()} — clicking will resend`
                            : 'Text this trainee a private link to their results'
                        }
                      >
                        {sendingId === trainee.id
                          ? 'Sending…'
                          : trainee.test_results_link_sent_at
                            ? 'Re-send results'
                            : 'Send results'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
              {isExpanded && <AttemptDetail attemptId={attempt.id} />}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// Expands inline under a trainee row when "View answers" is clicked.
// Pulls every test_responses row for the attempt + the linked
// questions.correct_choice / choices so we can render right/wrong with
// the correct answer highlighted. Essay responses just show the text —
// no right or wrong on those.
function AttemptDetail({ attemptId }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      setData(null)
      setError(null)
      const { data: rows, error: err } = await supabase
        .from('test_responses')
        .select(
          'id, question_prompt, question_type, selected_choice, is_correct, essay_response, use_for_testimonial, use_for_client_review, questions(correct_choice, choices, order_index)',
        )
        .eq('attempt_id', attemptId)
        .order('created_at', { ascending: true })
      if (cancelled) return
      if (err) {
        setError(err.message)
        return
      }
      // Sort by the original question order_index so the trainee's answers
      // show up in the same sequence they took the test.
      const sorted = (rows || []).slice().sort((a, b) => {
        const ai = a.questions?.order_index ?? 999
        const bi = b.questions?.order_index ?? 999
        return ai - bi
      })
      setData(sorted)
    }
    load()
    return () => {
      cancelled = true
    }
  }, [attemptId])

  if (error) {
    return (
      <div className="border-t border-slate-200 bg-red-50 px-4 py-3 text-xs text-red-800">
        Couldn't load answers: {error}
      </div>
    )
  }
  if (data === null) {
    return (
      <div className="border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500">
        Loading answers…
      </div>
    )
  }
  if (data.length === 0) {
    return (
      <div className="border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500">
        No answers recorded for this attempt.
      </div>
    )
  }

  const mc = data.filter((r) => r.question_type === 'multiple_choice')
  const essays = data.filter((r) => r.question_type === 'essay')
  const correctCount = mc.filter((r) => r.is_correct === true).length
  const wrongCount = mc.filter((r) => r.is_correct === false).length

  return (
    <div className="border-t border-slate-200 bg-slate-50 px-4 py-4 space-y-4">
      {mc.length > 0 && (
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Multiple choice ({correctCount} right · {wrongCount} wrong)
          </div>
          <ol className="mt-2 space-y-2">
            {mc.map((r, i) => {
              const correct = r.questions?.correct_choice
              const choices = Array.isArray(r.questions?.choices) ? r.questions.choices : []
              const noKey = correct === null || correct === undefined || correct === ''
              return (
                <li
                  key={r.id}
                  className={
                    'rounded-md border p-3 text-sm shadow-sm ' +
                    (r.is_correct === true
                      ? 'border-emerald-200 bg-white'
                      : r.is_correct === false
                        ? 'border-red-200 bg-white'
                        : 'border-slate-200 bg-white')
                  }
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1">
                      <span className="text-xs font-semibold text-slate-500">Q{i + 1}.</span>{' '}
                      <span className="font-medium text-slate-900">{r.question_prompt}</span>
                    </div>
                    {noKey ? (
                      <span className="shrink-0 rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-700">
                        No correct answer set
                      </span>
                    ) : r.is_correct === true ? (
                      <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                        ✓ Correct
                      </span>
                    ) : (
                      <span className="shrink-0 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-800">
                        ✗ Wrong
                      </span>
                    )}
                  </div>
                  <div className="mt-2 space-y-0.5 text-xs">
                    {choices.length > 0 ? (
                      choices.map((c) => {
                        const isSelected = c === r.selected_choice
                        const isCorrect = !noKey && c === correct
                        return (
                          <div
                            key={c}
                            className={
                              'rounded px-2 py-1 ' +
                              (isCorrect
                                ? 'bg-emerald-50 font-semibold text-emerald-900'
                                : isSelected
                                  ? 'bg-red-50 font-medium text-red-900'
                                  : 'text-slate-600')
                            }
                          >
                            {isCorrect && '✓ '}
                            {isSelected && !isCorrect && '✗ '}
                            {!isCorrect && !isSelected && '· '}
                            {c}
                            {isSelected && <span className="ml-1 text-[10px] uppercase tracking-wide">(their answer)</span>}
                          </div>
                        )
                      })
                    ) : (
                      <div className="text-slate-600">
                        Their answer: <strong>{r.selected_choice || '— blank —'}</strong>
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ol>
        </div>
      )}

      {essays.length > 0 && (
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Essay answers
          </div>
          <ol className="mt-2 space-y-2">
            {essays.map((r, i) => (
              <li key={r.id} className="rounded-md border border-slate-200 bg-white p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1">
                    <span className="text-xs font-semibold text-slate-500">E{i + 1}.</span>{' '}
                    <span className="font-medium text-slate-900">{r.question_prompt}</span>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-1">
                    {r.use_for_testimonial && (
                      <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-800">
                        ⭐ Neal
                      </span>
                    )}
                    {r.use_for_client_review && (
                      <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-800">
                        🏢 Client review
                      </span>
                    )}
                  </div>
                </div>
                <div className="mt-2 whitespace-pre-wrap rounded bg-slate-50 px-3 py-2 text-xs italic text-slate-700">
                  {r.essay_response?.trim() ? `"${r.essay_response.trim()}"` : '— left blank —'}
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  )
}

function blankTrainee() {
  return {
    first_name: '',
    last_name: '',
    phone: '',
    email: '',
    // Tri-state: null until the hiring manager picks Yes or No. Save
    // handler refuses to insert with null so HR can't forget the answer.
    needs_hotel: null,
    years_in_sales: '',
    street_address: '',
    city: '',
    state: '',
    zip: '',
    region: '',
  }
}

const inputCls =
  'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-slate-500 focus:outline-none focus:ring-1 focus:ring-slate-500'

// Tri-state Yes/No toggle for needs_hotel. `value` can be null (undecided
// — both buttons inactive, amber outline nudges the user to choose),
// true (Yes lit green), or false (No lit slate).
// Bulk import — useful for attendance-only meetings where HR has a long
// list (e.g. 70-person company meeting). Accepts a CSV file OR a pasted
// list. Each line is "Full Name" or "Full Name, phone" (header optional).
// Names with a single word land entirely in first_name. No registration
// text is sent — these are attendance-only attendees.
function BulkImportButton({ classId, onImported }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
      >
        📋 Bulk import (CSV)
      </button>
      {open && (
        <BulkImportModal
          classId={classId}
          onClose={() => setOpen(false)}
          onImported={onImported}
        />
      )}
    </>
  )
}

function BulkImportModal({ classId, onClose, onImported }) {
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(null) // { inserted, updated, skipped }

  function onFile(e) {
    const f = e.target.files?.[0]
    if (!f) return
    const reader = new FileReader()
    reader.onload = () => setText(String(reader.result || ''))
    reader.readAsText(f)
  }

  const parsed = parseAttendeeList(text)

  async function importAll() {
    setSaving(true)
    setError(null)

    // Dedupe by phone (normalized to digits-only) against existing
    // trainees so we never create ghost rows for graduates or anyone
    // already in the system. If a row matches an existing trainee:
    //   - never re-insert
    //   - opportunistically fill in missing company_email / email from
    //     the CSV if the existing record was blank (small upgrade pass)
    // If a row has no phone OR matches no existing trainee → insert.
    const { data: existingRows, error: fetchErr } = await supabase
      .from('trainees')
      .select('id, phone, email, company_email, is_active_sales_rep')
    if (fetchErr) {
      setSaving(false)
      setError(`Couldn't check for existing trainees: ${fetchErr.message}`)
      return
    }
    const existingByPhone = new Map()
    for (const row of existingRows || []) {
      const norm = normalizePhoneForDedup(row.phone)
      if (norm) existingByPhone.set(norm, row)
    }

    const toInsert = []
    const updates = [] // { id, patch }
    let skipped = 0

    for (const p of parsed) {
      const norm = normalizePhoneForDedup(p.phone)
      const existing = norm ? existingByPhone.get(norm) : null

      // CSV email might be company or personal — pre-split it.
      const isCompany = p.email && /@shingleusa\.com$/i.test(p.email)
      const csvCompanyEmail = isCompany ? p.email : null
      const csvPersonalEmail = !isCompany ? p.email : null

      if (existing) {
        // Don't recreate. Optionally backfill missing emails.
        const patch = {}
        if (csvCompanyEmail && !existing.company_email) patch.company_email = csvCompanyEmail
        if (csvPersonalEmail && !existing.email) patch.email = csvPersonalEmail
        if (Object.keys(patch).length > 0) updates.push({ id: existing.id, patch })
        else skipped++
        continue
      }

      // Brand-new trainee — insert into this class.
      toInsert.push({
        class_id: classId,
        first_name: p.first_name,
        last_name: p.last_name,
        phone: p.phone || '',
        ...(csvCompanyEmail
          ? { company_email: csvCompanyEmail }
          : csvPersonalEmail
            ? { email: csvPersonalEmail }
            : {}),
        // Attendance-only attendees come in already "enrolled" and (for
        // the attendance-only kiosk path) we don't require them to go
        // through registration. Setting registered=true here lets them
        // also appear if someone flips this class to a real training week
        // later — harmless either way.
        enrolled: true,
        needs_hotel: false,
      })
    }

    // Inserts in one batch
    if (toInsert.length > 0) {
      const { error: insErr } = await supabase.from('trainees').insert(toInsert)
      if (insErr) {
        setSaving(false)
        setError(insErr.message)
        return
      }
    }
    // Updates one-by-one (typically very small set)
    for (const u of updates) {
      const { error: upErr } = await supabase.from('trainees').update(u.patch).eq('id', u.id)
      if (upErr) {
        setSaving(false)
        setError(`Insert succeeded but update for existing trainee failed: ${upErr.message}`)
        return
      }
    }

    setSaving(false)
    setDone({
      inserted: toInsert.length,
      updated: updates.length,
      skipped,
    })
    if (onImported) await onImported()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/60 p-4 overflow-y-auto">
      <div className="my-8 w-full max-w-2xl rounded-lg border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-semibold">📋 Bulk import attendees</h2>
            <p className="mt-1 text-xs text-slate-500">
              Upload a CSV file <strong>or</strong> paste the list below. Two formats work:
            </p>
            <p className="mt-2 text-xs font-semibold text-slate-600">
              Format 1 — simple (no header, one attendee per line):
            </p>
            <pre className="mt-1 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 whitespace-pre">{`John Doe
Jane Smith, 555-123-4567
Bob Johnson, (727) 555-0142`}</pre>
            <p className="mt-2 text-xs font-semibold text-slate-600">
              Format 2 — with header row (auto-detected, any column order):
            </p>
            <pre className="mt-1 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 whitespace-pre">{`First Name,Last Name,Company Number,Personal Number,Company Email
Aaron,Doster,,(305) 979-8248,aaron.doster@shingleusa.com
Anthony,Alongi,(904) 560-5717,(443) 797-3758,AnthonyAlongi@shingleusa.com`}</pre>
            <p className="mt-2 text-xs text-slate-500">
              Recognized columns: <code>First Name</code>, <code>Last Name</code>,{' '}
              <code>Phone</code>/<code>Personal Number</code>/<code>Cell</code>,{' '}
              <code>Company Number</code>, <code>Email</code>/<code>Company Email</code>.
              Personal Number is preferred when both are present; Company Number is the
              fallback. Empty rows are skipped automatically.
            </p>
            <p className="mt-2 text-xs text-amber-700">
              ⚠ <strong>Dedup by phone:</strong> any row whose phone matches an existing trainee
              (graduate, active rep, prior import) is{' '}
              <em>not</em> re-inserted. The existing record stays the source of truth — the only
              thing that gets touched is missing company / personal email, which is back-filled
              from the CSV if the existing record was blank.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            ✕ Close
          </button>
        </div>

        {done ? (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
            <p className="font-semibold">✓ Import done.</p>
            <ul className="mt-2 space-y-0.5 text-xs">
              <li><strong>{done.inserted}</strong> new attendee{done.inserted === 1 ? '' : 's'} added to this class.</li>
              {done.updated > 0 && (
                <li>
                  <strong>{done.updated}</strong> existing trainee
                  {done.updated === 1 ? '' : 's'} updated (missing email filled in from CSV).
                </li>
              )}
              {done.skipped > 0 && (
                <li>
                  <strong>{done.skipped}</strong> row{done.skipped === 1 ? '' : 's'} skipped
                  (already in the system with same phone — no changes needed).
                </li>
              )}
            </ul>
            <p className="mt-2 text-xs text-emerald-700">
              Existing graduates and active reps were not duplicated — their original records stay
              the source of truth.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-3 rounded-md bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              Done
            </button>
          </div>
        ) : (
          <>
            <label className="block">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Upload CSV file
              </span>
              <input
                type="file"
                accept=".csv,.txt,text/csv,text/plain"
                onChange={onFile}
                className="mt-1 block w-full text-sm"
              />
            </label>
            <div className="text-xs text-slate-500">— or —</div>
            <label className="block">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Paste the list
              </span>
              <textarea
                rows={8}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="John Doe&#10;Jane Smith, 555-1234&#10;…"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>

            {parsed.length > 0 && (
              <div className="rounded-md border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900">
                <div className="font-semibold">
                  Preview: {parsed.length} attendee{parsed.length === 1 ? '' : 's'} ready to
                  import
                </div>
                <ul className="mt-2 max-h-48 space-y-0.5 overflow-y-auto">
                  {parsed.slice(0, 20).map((p, i) => (
                    <li key={i}>
                      {i + 1}. {p.first_name} {p.last_name}
                      {p.phone && <span className="text-slate-500"> · {p.phone}</span>}
                      {p.email && <span className="text-slate-500"> · {p.email}</span>}
                    </li>
                  ))}
                  {parsed.length > 20 && (
                    <li className="italic text-slate-500">…and {parsed.length - 20} more</li>
                  )}
                </ul>
              </div>
            )}

            {error && (
              <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                {error}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={importAll}
                disabled={saving || parsed.length === 0}
                className="rounded-md bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-900 disabled:opacity-50"
              >
                {saving ? 'Importing…' : `Import ${parsed.length} attendee${parsed.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// Normalize a phone number for dedup comparison. Strips everything that
// isn't a digit so "(727) 555-0142", "727-555-0142", "7275550142", and
// "+1 727 555 0142" all collapse to the same key. Returns '' for falsy
// input or strings with no digits.
function normalizePhoneForDedup(p) {
  if (!p) return ''
  return String(p).replace(/\D/g, '')
}

// Parses a pasted/CSV list into [{first_name, last_name, phone}, ...].
// Tolerates: header row, empty lines, commas vs tabs, single-name lines,
// "First Last, 555-1234" or "First,Last,555-1234".
// Parses pasted text OR a CSV file into [{first_name, last_name, phone, email}, ...].
// Handles the rich case (5+ columns, header row, quoted fields with
// embedded commas/quotes like "James ""Jimmy""") AND the simple case
// (one name per line, no header).
//
// Header detection: if the first line contains tokens like
// "first name", "phone", "email" etc., we treat it as a header and
// map columns by name. Otherwise we assume a positional layout
// (Name, Phone) and split on the first space.
function parseAttendeeList(text) {
  if (!text) return []
  const rows = parseCsv(text)
  if (rows.length === 0) return []

  const headerCells = rows[0].map(normalizeHeader)
  const headerLooksReal = headerCells.some(
    (h) =>
      /name/.test(h) ||
      /phone|number/.test(h) ||
      /email/.test(h),
  )

  const out = []
  if (headerLooksReal) {
    // Build column index map. Each known field can have multiple
    // header aliases. First column matching wins.
    const idx = mapHeaderColumns(headerCells)
    for (let i = 1; i < rows.length; i++) {
      const cells = rows[i]
      if (!cells.some((c) => c && c.trim())) continue // empty row
      const fullName = (cells[idx.full_name] || '').trim()
      let first = (cells[idx.first_name] || '').trim()
      let last = (cells[idx.last_name] || '').trim()
      if (!first && !last && fullName) {
        const parts = fullName.split(/\s+/)
        first = parts[0] || ''
        last = parts.slice(1).join(' ')
      }
      if (!first) continue
      // Personal phone wins, fall back to company phone.
      const phone =
        (cells[idx.personal_phone] || '').trim() ||
        (cells[idx.phone] || '').trim() ||
        (cells[idx.company_phone] || '').trim()
      const email =
        (cells[idx.email] || '').trim() ||
        (cells[idx.company_email] || '').trim()
      out.push({
        first_name: first,
        last_name: last,
        phone: phone || '',
        email: email || '',
      })
    }
    return out
  }

  // No header → fall back to simple positional parsing.
  for (const cells of rows) {
    if (!cells.length || !cells[0]) continue
    let first_name = ''
    let last_name = ''
    let phone = ''
    if (cells.length === 1) {
      const parts = cells[0].split(/\s+/)
      first_name = parts[0]
      last_name = parts.slice(1).join(' ')
    } else if (cells.length === 2) {
      if (/[\d()+\- .]{7,}/.test(cells[1])) {
        const parts = cells[0].split(/\s+/)
        first_name = parts[0]
        last_name = parts.slice(1).join(' ')
        phone = cells[1]
      } else {
        first_name = cells[0]
        last_name = cells[1]
      }
    } else {
      first_name = cells[0]
      last_name = cells[1]
      phone = cells[2]
    }
    if (!first_name) continue
    out.push({
      first_name: first_name.trim(),
      last_name: (last_name || '').trim(),
      phone: phone ? phone.replace(/\s+/g, ' ').trim() : '',
      email: '',
    })
  }
  return out
}

// Minimal CSV parser — handles quoted fields with embedded commas and
// escaped quotes ("" inside a quoted field). Returns rows as arrays
// of trimmed strings.
function parseCsv(text) {
  const out = []
  let row = []
  let cell = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
    } else {
      if (ch === '"') {
        inQuotes = true
      } else if (ch === ',' || ch === '\t') {
        row.push(cell.trim())
        cell = ''
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++
        row.push(cell.trim())
        cell = ''
        // Skip rows where every cell is empty.
        if (row.some((c) => c)) out.push(row)
        row = []
      } else {
        cell += ch
      }
    }
  }
  // Flush the final row if no trailing newline.
  if (cell || row.length) {
    row.push(cell.trim())
    if (row.some((c) => c)) out.push(row)
  }
  return out
}

function normalizeHeader(h) {
  return String(h || '').toLowerCase().replace(/[_\s-]+/g, ' ').trim()
}

function mapHeaderColumns(headerCells) {
  // For each known field, list the header aliases that should map to it.
  // Order matters within an alias group — first matching column wins.
  const aliasMap = {
    full_name: ['full name', 'name'],
    first_name: ['first name', 'firstname', 'first'],
    last_name: ['last name', 'lastname', 'last'],
    personal_phone: [
      'personal number',
      'personal phone',
      'cell',
      'cell phone',
      'mobile',
      'mobile phone',
    ],
    company_phone: ['company number', 'company phone', 'work phone', 'office phone'],
    phone: ['phone', 'phone number', 'number'],
    email: ['email', 'email address', 'personal email'],
    company_email: ['company email', 'work email'],
  }
  const idx = {
    full_name: -1, first_name: -1, last_name: -1,
    personal_phone: -1, company_phone: -1, phone: -1,
    email: -1, company_email: -1,
  }
  for (const [field, aliases] of Object.entries(aliasMap)) {
    for (let i = 0; i < headerCells.length; i++) {
      if (aliases.includes(headerCells[i])) {
        idx[field] = i
        break
      }
    }
  }
  return idx
}

// Manual "Send / re-send graduation report" button. The auto-cron fires
// once after every enrolled trainee submits the final test, but if that
// run errored (Resend outage, sender not verified, subscriber list
// empty, etc.) the report won't have actually delivered. This card lets
// admin force a re-send. Function POST mode bypasses the
// graduation_report_sent_at filter so it works even after the cron
// stamped a (failed) send.
function GraduationReportCard({ cls, onReload }) {
  const [sending, setSending] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [result, setResult] = useState(null)
  const stampedAt = cls.graduation_report_sent_at

  // Workaround for Resend testing-mode lockdown: pull the PDF and let
  // the admin email it manually from their own inbox. Bypasses Resend
  // entirely. Useful until shingleusa.com is domain-verified.
  async function download() {
    setDownloading(true)
    setResult(null)
    try {
      const res = await fetch('/.netlify/functions/download-graduation-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ class_id: cls.id }),
      })
      if (!res.ok) {
        const txt = await res.text().catch(() => '')
        setResult({ kind: 'error', text: `Download failed: ${txt || res.status}` })
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      // Pull the filename from the Content-Disposition header if present,
      // otherwise fall back to a sensible default.
      const cd = res.headers.get('Content-Disposition') || ''
      const match = cd.match(/filename="?([^"]+)"?/)
      const filename = match?.[1] || `graduating-class-${cls.region || 'class'}-${cls.week_start_date}.pdf`
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      setResult({ kind: 'success', text: `Downloaded ${filename}.` })
    } catch (err) {
      setResult({ kind: 'error', text: err.message })
    } finally {
      setDownloading(false)
    }
  }
  async function fire() {
    const action = stampedAt ? 'Re-send' : 'Send'
    if (!confirm(`${action} the graduation report email to every subscriber now?`)) return
    setSending(true)
    setResult(null)
    // 40-second client timeout so the UI never hangs if Netlify kills
    // the function or the network drops. Surfaces a clear message
    // instead of "Sending…" forever.
    const ctrl = new AbortController()
    const timeoutId = setTimeout(() => ctrl.abort(), 40000)
    try {
      const res = await fetch('/.netlify/functions/send-graduation-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ class_id: cls.id }),
        signal: ctrl.signal,
      })
      const j = await res.json().catch(() => ({}))
      // Log full server response so it's visible in browser dev tools —
      // makes diagnosing weird states (missing env, unexpected shape,
      // etc.) much faster.
      console.log('[graduation report] response', { status: res.status, body: j })

      // Surface SOMETHING no matter what shape came back.
      if (!res.ok) {
        setResult({
          kind: 'error',
          text: `HTTP ${res.status}: ${j.error || JSON.stringify(j).slice(0, 200)}`,
        })
      } else if (j.warning) {
        // Most common: no subscribers configured for the event.
        const diag = (j.recipients_diagnostic || [])
          .map((r) => `${r.name} (email: ${r.has_email ? 'yes' : 'NO'}, channel: ${r.email_channel_on ? 'on' : 'OFF'})`)
          .join('; ')
        setResult({
          kind: 'error',
          text: diag ? `${j.warning}\nSubscribers found: ${diag}` : j.warning,
        })
      } else {
        const cls0 = (j.results || [])[0] || {}
        if (cls0.error) {
          setResult({ kind: 'error', text: cls0.error })
        } else if ((cls0.sent_count ?? 0) === 0) {
          const errSummary = (cls0.errors || [])
            .map((e) => `${e.recipient || e.email}: ${e.error}`)
            .join('; ')
          setResult({
            kind: 'error',
            text: errSummary
              ? `Nothing was delivered. ${errSummary}`
              : `No deliveries (no results in response). Full response logged to browser console.`,
          })
        } else {
          setResult({
            kind: 'success',
            text: `Sent to ${cls0.sent_count} of ${cls0.recipient_count} subscriber${cls0.recipient_count === 1 ? '' : 's'}.`,
          })
          if (onReload) await onReload()
        }
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        setResult({
          kind: 'error',
          text: 'Request timed out after 40s. The function is probably stuck on PDFShift or Resend — check Netlify function logs.',
        })
      } else {
        setResult({ kind: 'error', text: err.message })
      }
    } finally {
      clearTimeout(timeoutId)
      setSending(false)
    }
  }
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">🎓 Graduation report email</h2>
          <p className="mt-1 text-xs text-slate-500">
            PDF roster (name, phone, home address — no test scores) sent to every subscriber of
            the <strong>graduation_class_report</strong> event on /notifications. Cron fires
            automatically when every enrolled trainee has submitted their final test. Use the
            button below if you need to manually fire or re-send it.
          </p>
          {stampedAt ? (
            <p className="mt-2 text-xs text-emerald-700">
              ✓ Previously sent {new Date(stampedAt).toLocaleString()}
            </p>
          ) : (
            <p className="mt-2 text-xs text-amber-700">
              ⏳ Not yet sent for this class.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={download}
            disabled={downloading || sending}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            title="Download the PDF so you can email it manually — useful if Resend isn't delivering yet."
          >
            {downloading ? 'Generating…' : '⬇ Download PDF'}
          </button>
          <button
            type="button"
            onClick={fire}
            disabled={sending || downloading}
            className="rounded-md bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-900 disabled:opacity-50"
          >
            {sending ? 'Sending…' : stampedAt ? 'Re-send report' : 'Send report now'}
          </button>
        </div>
      </div>
      {result && (
        <div
          className={
            'mt-3 rounded-md border p-2 text-xs ' +
            (result.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800')
          }
        >
          {result.text}
        </div>
      )}
    </section>
  )
}

// Meeting attendance + info-update breakdown for attendance-only
// classes. Cross-tabs roster into four buckets (attended × updated)
// and surfaces actions for the two buckets that need follow-up:
//   * "Attended but still needs to update" — text them the update-info
//     link RIGHT NOW so they fill it in while still at the meeting.
//   * "Did not attend & still needs to update" — text them too so we
//     don't lose the moment.
// Plus a "📄 Download PDF report" button for record-keeping.
function MeetingReportCard({ cls, enrolled, onReload }) {
  const [busyKind, setBusyKind] = useState(null) // 'pdf' | 'send-attended' | 'send-noshow' | 'deactivate-noshow'
  const [result, setResult] = useState(null)
  const meetingDate = cls.week_start_date

  // Bucket the enrolled roster. attendance is nested on each trainee
  // (loaded in the main ClassDetail query). Compare attendance_date
  // strings exactly — Postgres returns 'YYYY-MM-DD'.
  const buckets = useMemo(() => {
    const out = {
      attendedUpdated: [],
      attendedNotUpdated: [],
      noShowUpdated: [],
      noShowNotUpdated: [],
    }
    for (const t of enrolled) {
      const attended = (t.attendance || []).some(
        (a) => a.confirmed && a.attendance_date === meetingDate,
      )
      const updated = !!t.info_updated_at
      if (attended && updated) out.attendedUpdated.push(t)
      else if (attended) out.attendedNotUpdated.push(t)
      else if (updated) out.noShowUpdated.push(t)
      else out.noShowNotUpdated.push(t)
    }
    // Sort each bucket alphabetically for stable display.
    const byName = (a, b) =>
      `${a.first_name} ${a.last_name}`.localeCompare(`${b.first_name} ${b.last_name}`)
    for (const k of Object.keys(out)) out[k].sort(byName)
    return out
  }, [enrolled, meetingDate])

  const totals = {
    enrolled: enrolled.length,
    attended: buckets.attendedUpdated.length + buckets.attendedNotUpdated.length,
    noShow: buckets.noShowUpdated.length + buckets.noShowNotUpdated.length,
    updated: buckets.attendedUpdated.length + buckets.noShowUpdated.length,
    needsUpdate: buckets.attendedNotUpdated.length + buckets.noShowNotUpdated.length,
  }

  async function downloadPdf() {
    setBusyKind('pdf')
    setResult(null)
    try {
      const res = await fetch('/.netlify/functions/download-meeting-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ class_id: cls.id, attendance_date: meetingDate }),
      })
      if (!res.ok) {
        const txt = await res.text().catch(() => '')
        setResult({ kind: 'error', text: `Download failed: ${txt || res.status}` })
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const cd = res.headers.get('Content-Disposition') || ''
      const match = cd.match(/filename="?([^"]+)"?/)
      const filename = match?.[1] || `meeting-report-${cls.region}-${meetingDate}.pdf`
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      setResult({ kind: 'success', text: `Downloaded ${filename}` })
    } catch (err) {
      setResult({ kind: 'error', text: err.message })
    } finally {
      setBusyKind(null)
    }
  }

  // Bulk-deactivate a set of trainees — flips is_active_sales_rep=false
  // so they drop off the Group Messages "All active sales reps" list
  // immediately. Used for the "Did not attend & didn't update info"
  // bucket — these reps clearly aren't engaging with the system, so
  // we stop wasting broadcast slots on them. Reversible: HR can flip
  // them back to active on /active-reps if they re-engage later.
  async function deactivateTrainees(traineeIds, kind, label) {
    if (traineeIds.length === 0) return
    if (!confirm(
      `Mark ${traineeIds.length} ${label} as no-longer-active sales reps?\n\n` +
      `They'll be removed from Group Messages "All active sales reps" broadcasts. ` +
      `Reversible: you can re-activate any of them on /active-reps if they re-engage.`,
    )) return
    setBusyKind(kind)
    setResult(null)
    try {
      const { error } = await supabase
        .from('trainees')
        .update({ is_active_sales_rep: false, became_active_rep_at: null })
        .in('id', traineeIds)
      if (error) {
        setResult({ kind: 'error', text: error.message })
        return
      }
      setResult({
        kind: 'success',
        text: `Marked ${traineeIds.length} rep${traineeIds.length === 1 ? '' : 's'} as no-longer-active. They're off the broadcast list.`,
      })
      if (onReload) await onReload()
    } catch (err) {
      setResult({ kind: 'error', text: err.message })
    } finally {
      setBusyKind(null)
    }
  }

  // Fire the update-info SMS to a specific subset of trainees, using
  // the existing send-group-message function in trainee_ids mode.
  // Uses the saved update_info_request_sms template (wording editable
  // on /message-templates).
  async function sendUpdateInfoTo(traineeIds, kind, label) {
    if (traineeIds.length === 0) return
    if (!confirm(
      `Send the /update-info link via SMS to ${traineeIds.length} ${label}?\n\n` +
      `Uses the saved "update_info_request_sms" template (editable on /message-templates).`,
    )) return
    setBusyKind(kind)
    setResult(null)
    try {
      const res = await fetch('/.netlify/functions/send-group-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: 'all_active_reps', // overridden by trainee_ids on the server
          trainee_ids: traineeIds,
          channels: { sms: true, email: false },
          sms_template_key: 'update_info_request_sms',
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setResult({ kind: 'error', text: body.error || `HTTP ${res.status}` })
        return
      }
      const sent = body.counts?.sms_sent ?? 0
      const failed = body.counts?.sms_failed ?? 0
      setResult({
        kind: failed > 0 ? 'partial' : 'success',
        text: `📱 SMS sent: ${sent}${failed ? ` · ${failed} failed` : ''}`,
      })
      if (onReload) await onReload()
    } catch (err) {
      setResult({ kind: 'error', text: err.message })
    } finally {
      setBusyKind(null)
    }
  }

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">📊 Meeting attendance &amp; info-update</h2>
          <p className="mt-1 text-xs text-slate-500">
            Live breakdown for the meeting on{' '}
            <strong>{formatDateLong(meetingDate)}</strong>. Updates as reps sign in (or close
            sign-ins on the kiosk to lock the roster). The two "needs to update" buckets have
            an "📧 Send link now" button — text them their <code>/update-info</code> link while
            they're still at the meeting.
          </p>
        </div>
        <button
          type="button"
          onClick={downloadPdf}
          disabled={!!busyKind}
          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {busyKind === 'pdf' ? 'Generating…' : '📄 Download PDF report'}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <StatTile num={totals.enrolled} label="Enrolled" />
        <StatTile num={totals.attended} label="Attended" tone="emerald" />
        <StatTile num={totals.noShow} label="No-show" tone="slate" />
        <StatTile num={totals.updated} label="Info updated" tone="emerald" />
        <StatTile num={totals.needsUpdate} label="Info missing" tone="amber" />
      </div>

      <BucketBlock
        title="✅ Attended & updated info"
        tone="emerald"
        trainees={buckets.attendedUpdated}
      />
      <BucketBlock
        title="⚠️ Attended but still needs to update info"
        tone="amber"
        trainees={buckets.attendedNotUpdated}
        actionLabel={`📧 Send update-info link to these ${buckets.attendedNotUpdated.length}`}
        actionDesc="They're at the meeting — text them now and they can fill it in on their phone."
        actionBusy={busyKind === 'send-attended'}
        onAction={() =>
          sendUpdateInfoTo(
            buckets.attendedNotUpdated.map((t) => t.id),
            'send-attended',
            'attendee(s) at the meeting',
          )
        }
      />
      <BucketBlock
        title="👻 Did not attend, info already updated"
        tone="slate"
        trainees={buckets.noShowUpdated}
      />
      <BucketBlock
        title="❌ Did not attend & still needs to update info"
        tone="rose"
        trainees={buckets.noShowNotUpdated}
        actionLabel={`📧 Send update-info link to these ${buckets.noShowNotUpdated.length}`}
        actionDesc="Catch-up text — they missed the meeting and still owe their info."
        actionBusy={busyKind === 'send-noshow'}
        onAction={() =>
          sendUpdateInfoTo(
            buckets.noShowNotUpdated.map((t) => t.id),
            'send-noshow',
            'no-show(s)',
          )
        }
        secondaryLabel={`🚪 Mark these ${buckets.noShowNotUpdated.length} as no-longer-active`}
        secondaryDesc="No meeting + no info update = not engaged. Drops them from future broadcasts. Reversible on /active-reps."
        secondaryBusy={busyKind === 'deactivate-noshow'}
        onSecondary={() =>
          deactivateTrainees(
            buckets.noShowNotUpdated.map((t) => t.id),
            'deactivate-noshow',
            'no-show(s) who haven\'t updated',
          )
        }
      />

      {result && (
        <div
          className={
            'rounded-md border p-2 text-xs ' +
            (result.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : result.kind === 'partial'
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : 'border-red-200 bg-red-50 text-red-800')
          }
        >
          {result.text}
        </div>
      )}
    </section>
  )
}

function StatTile({ num, label, tone = 'slate' }) {
  const toneMap = {
    slate: 'border-slate-200 bg-slate-50 text-slate-700',
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    amber: 'border-amber-200 bg-amber-50 text-amber-800',
    rose: 'border-rose-200 bg-rose-50 text-rose-800',
  }
  return (
    <div className={`rounded-md border px-3 py-2 ${toneMap[tone]}`}>
      <div className="text-xl font-semibold leading-tight">{num}</div>
      <div className="text-[10px] uppercase tracking-wide opacity-80">{label}</div>
    </div>
  )
}

function BucketBlock({
  title,
  tone = 'slate',
  trainees,
  actionLabel,
  actionDesc,
  actionBusy,
  onAction,
  // Optional secondary action — e.g. "Mark as no-longer-active" on
  // the no-show bucket, sitting next to the primary "Send link" action.
  secondaryLabel,
  secondaryDesc,
  secondaryBusy,
  onSecondary,
}) {
  const toneMap = {
    slate: 'border-slate-200',
    emerald: 'border-emerald-200',
    amber: 'border-amber-300 bg-amber-50',
    rose: 'border-rose-300 bg-rose-50',
  }
  return (
    <details className={`rounded-md border ${toneMap[tone]} p-3`}>
      <summary className="flex cursor-pointer items-center justify-between gap-2 text-sm font-semibold">
        <span>
          {title}{' '}
          <span className="ml-1 font-normal text-slate-500">({trainees.length})</span>
        </span>
        {trainees.length > 0 && (
          <span className="text-xs font-normal text-slate-500">click to expand</span>
        )}
      </summary>
      {trainees.length === 0 ? (
        <p className="mt-2 text-xs italic text-slate-500">— none —</p>
      ) : (
        <>
          <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2 md:grid-cols-3">
            {trainees.map((t) => (
              <li key={t.id} className="text-slate-700">
                · {t.first_name} {t.last_name}
              </li>
            ))}
          </ul>
          {onAction && actionLabel && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onAction}
                disabled={actionBusy || secondaryBusy}
                className="rounded-md bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
              >
                {actionBusy ? 'Sending…' : actionLabel}
              </button>
              {actionDesc && <span className="text-xs text-slate-600">{actionDesc}</span>}
            </div>
          )}
          {onSecondary && secondaryLabel && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onSecondary}
                disabled={actionBusy || secondaryBusy}
                className="rounded-md border border-slate-400 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {secondaryBusy ? 'Working…' : secondaryLabel}
              </button>
              {secondaryDesc && <span className="text-xs text-slate-600">{secondaryDesc}</span>}
            </div>
          )}
        </>
      )}
    </details>
  )
}

// Card for marking enrolled trainees who never submitted a final test as
// dropouts (sets enrolled, left_company_at=false). Only shown for non-attendance_only
// classes whose week has ended — otherwise the rule doesn't apply and the
// button would be confusing. Without this, no-shows pollute the "all
// enrolled" broadcast list and any other "active trainees" report.
function DropoutsCard({ cls, enrolled, left_company_at, attemptsByTrainee, onReload }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)

  // Compute candidates locally (no extra DB call). Server re-verifies.
  const noShows = enrolled.filter((t) => {
    const a = attemptsByTrainee[t.id]
    return !a || !a.submitted_at
  })
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const end = cls.week_end_date ? new Date(cls.week_end_date + 'T00:00:00') : null
  const weekEnded = end && end < today

  // Hide entirely if there's nothing to do (saves visual noise on
  // current/future classes that aren't ready for cleanup yet).
  if (!weekEnded || noShows.length === 0) return null

  async function fire() {
    const msg =
      `Mark ${noShows.length} no-show${noShows.length === 1 ? '' : 's'} as dropout${noShows.length === 1 ? '' : 's'}?\n\n` +
      `This unenrolls them (enrolled=false) so they stop appearing in active reports + group broadcasts. ` +
      `Reversible: HR can set enrolled=true again if anyone was flagged in error.`
    if (!confirm(msg)) return
    setBusy(true)
    setResult(null)
    try {
      const res = await fetch('/.netlify/functions/mark-class-dropouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ class_id: cls.id }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setResult({ kind: 'error', text: body.error || `HTTP ${res.status}` })
      } else {
        setResult({
          kind: 'success',
          text: `Flagged ${body.flagged} trainee${body.flagged === 1 ? '' : 's'} as dropouts.`,
        })
        if (onReload) await onReload()
      }
    } catch (err) {
      setResult({ kind: 'error', text: err.message || 'Network error' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rounded-lg border border-amber-200 bg-amber-50 p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-amber-900">⚠ No-shows from this ended class</h2>
          <p className="mt-1 text-sm text-amber-900">
            <strong>{noShows.length}</strong> enrolled trainee{noShows.length === 1 ? '' : 's'}{' '}
            never submitted a final test. The class week ended on{' '}
            <strong>{cls.week_end_date}</strong> — these are effectively dropouts and should be
            removed from the active list so they stop showing up in "All enrolled" group
            broadcasts and other active-trainee reports.
          </p>
          <ul className="mt-2 max-h-32 overflow-auto text-xs text-amber-800">
            {noShows.map((t) => (
              <li key={t.id}>
                · {t.first_name} {t.last_name} {t.phone ? <span className="text-amber-700">({t.phone})</span> : null}
              </li>
            ))}
          </ul>
        </div>
        <button
          type="button"
          onClick={fire}
          disabled={busy}
          className="shrink-0 rounded-md bg-amber-700 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
        >
          {busy
            ? 'Flagging…'
            : `Mark ${noShows.length} as dropout${noShows.length === 1 ? '' : 's'}`}
        </button>
      </div>
      {result && (
        <div
          className={
            'mt-3 rounded-md border p-2 text-xs ' +
            (result.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800')
          }
        >
          {result.text}
        </div>
      )}
    </section>
  )
}

function NeedsHotelToggle({ value, onChange }) {
  const undecided = value !== true && value !== false
  const base = 'px-3 py-1 text-xs font-semibold transition'
  return (
    <div
      className={
        'inline-flex overflow-hidden rounded-md border ' +
        (undecided ? 'border-amber-400 ring-2 ring-amber-100' : 'border-slate-300')
      }
    >
      <button
        type="button"
        onClick={() => onChange(true)}
        className={
          base +
          ' border-r ' +
          (value === true
            ? 'bg-emerald-600 text-white border-emerald-600'
            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50')
        }
      >
        Yes
      </button>
      <button
        type="button"
        onClick={() => onChange(false)}
        className={
          base +
          ' ' +
          (value === false
            ? 'bg-slate-700 text-white'
            : 'bg-white text-slate-700 hover:bg-slate-50')
        }
      >
        No
      </button>
    </div>
  )
}

// Modal for rescheduling a single trainee. Two destination options:
//   • General holding pool (no class) — class_id becomes null, holding=true
//   • A specific class — class_id = that class, holding=true (lands in
//     that class's holding list, waiting for hiring manager admit)
// Empty upcomingClasses list still lets you pick general holding.
function RescheduleModal({ trainee, upcomingClasses, onConfirm, onCancel }) {
  const [choice, setChoice] = useState('general') // 'general' | classId string
  const [submitting, setSubmitting] = useState(false)
  async function go() {
    setSubmitting(true)
    const targetId = choice === 'general' ? null : choice
    const ok = await onConfirm(targetId)
    if (!ok) setSubmitting(false)
  }
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/60 p-4 overflow-y-auto">
      <div className="my-8 w-full max-w-lg rounded-lg border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">🔄 Reschedule {trainee.first_name} {trainee.last_name}</h2>
            <p className="mt-1 text-xs text-slate-500">
              Move this trainee to a different class's holding list, or park them in the general
              holding pool until you decide. They'll show up in the Hiring Manager page for
              admission either way.
            </p>
          </div>
          <button
            onClick={onCancel}
            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
          >
            ✕
          </button>
        </div>
        <div className="space-y-2">
          <label className="flex items-start gap-2 rounded-md border border-slate-200 bg-slate-50 p-3 cursor-pointer hover:bg-slate-100">
            <input
              type="radio"
              name="resched-dest"
              checked={choice === 'general'}
              onChange={() => setChoice('general')}
              className="mt-0.5"
            />
            <div>
              <div className="text-sm font-medium">📥 General holding pool (no class)</div>
              <div className="text-xs text-slate-500">
                Park them with no class assigned. The Hiring Manager can assign them to a specific
                class later.
              </div>
            </div>
          </label>
          {upcomingClasses.length === 0 ? (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              No upcoming classes available to schedule into. Use the general holding pool above,
              then assign from the Hiring Manager page once a class exists.
            </p>
          ) : (
            <div className="max-h-64 space-y-1 overflow-y-auto rounded-md border border-slate-200 p-2">
              {upcomingClasses.map((c) => (
                <label
                  key={c.id}
                  className="flex items-start gap-2 rounded-md p-2 cursor-pointer hover:bg-slate-50"
                >
                  <input
                    type="radio"
                    name="resched-dest"
                    checked={choice === c.id}
                    onChange={() => setChoice(c.id)}
                    className="mt-0.5"
                  />
                  <div className="text-sm">
                    <div className="font-medium">
                      {c.locations?.name || `${c.region || 'Region'} — TBD`}
                      {c.region && (
                        <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-800">
                          {c.region}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500">
                      {formatDateRange(c.week_start_date, c.week_end_date)}
                      {' · '}{(c.trainees || []).length} trainee{(c.trainees || []).length === 1 ? '' : 's'} enrolled
                    </div>
                  </div>
                </label>
              ))}
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <button
            onClick={onCancel}
            disabled={submitting}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={go}
            disabled={submitting}
            className="rounded-md bg-brand-navy px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-navy-dark disabled:opacity-50"
          >
            {submitting ? 'Moving…' : 'Reschedule'}
          </button>
        </div>
      </div>
    </div>
  )
}

// Modal for cancelling the entire class. Lets admin pick a destination
// per trainee (general holding or any upcoming class). Defaults all
// trainees to general holding so a single click confirms in the
// "I just want them all parked" case.
function CancelClassModal({ trainees, upcomingClasses, onConfirm, onCancel }) {
  // Map<trainee_id, targetClassId|null>. null = general holding.
  const [targets, setTargets] = useState(() => new Map(trainees.map((t) => [t.id, null])))
  const [submitting, setSubmitting] = useState(false)
  function setTarget(traineeId, value) {
    setTargets((prev) => {
      const next = new Map(prev)
      next.set(traineeId, value === 'general' ? null : value)
      return next
    })
  }
  async function go() {
    setSubmitting(true)
    await onConfirm(targets)
    // onConfirm will close the modal on success via setCancellingClass(false)
  }
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/60 p-4 overflow-y-auto">
      <div className="my-8 w-full max-w-2xl rounded-lg border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">🗑️ Cancel this entire class</h2>
            <p className="mt-1 text-xs text-slate-500">
              The class will be marked cancelled and {trainees.length} trainee{trainees.length === 1 ? '' : 's'} will
              be moved. Pick where each one goes — the default is the general holding pool, where
              the Hiring Manager can assign them later.
            </p>
          </div>
          <button
            onClick={onCancel}
            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
          >
            ✕
          </button>
        </div>
        {trainees.length === 0 ? (
          <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
            This class has no enrolled, left_company_at trainees — cancelling it won't move anyone.
          </p>
        ) : (
          <div className="max-h-96 overflow-y-auto rounded-md border border-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left">Trainee</th>
                  <th className="px-3 py-2 text-left">Destination</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {trainees.map((t) => (
                  <tr key={t.id}>
                    <td className="px-3 py-2">
                      <div className="font-medium">{t.first_name} {t.last_name}</div>
                      <div className="text-xs text-slate-500">{t.phone || '—'}</div>
                    </td>
                    <td className="px-3 py-2">
                      <select
                        value={targets.get(t.id) || 'general'}
                        onChange={(e) => setTarget(t.id, e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        <option value="general">📥 General holding pool</option>
                        {upcomingClasses.map((c) => (
                          <option key={c.id} value={c.id}>
                            {(c.locations?.name || `${c.region || 'Region'} — TBD`)}
                            {' · '}{formatDateRange(c.week_start_date, c.week_end_date)}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button
            onClick={onCancel}
            disabled={submitting}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Keep class
          </button>
          <button
            onClick={go}
            disabled={submitting}
            className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            {submitting ? 'Cancelling…' : `Cancel class & move ${trainees.length}`}
          </button>
        </div>
      </div>
    </div>
  )
}

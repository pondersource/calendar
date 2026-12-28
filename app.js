// calendar — events in the storage you connect (iCalendar on a Solid Pod), or in
// this browser as long as you connect none. Month grid + agenda + add/edit/delete.
import RemoteStorage from 'remotestoragejs'
import Widget from 'remotestorage-widget'
import { addDays, changesTo, dayOf, newEvent, placeOf, placesOf, repeats, unknownZone } from './src/dates.js'
import { openEvents } from './src/storage.js'
import { replacedNotices } from './src/replaced.js'

// The build of our Pages workflow has Atomic's SDK next to the app.
RemoteStorage.Atomic.loadSDK = () => import(new URL('atomic-sdk/index.mjs', document.baseURI).href)

// The shared data modules are a script of their own, see index.html.
const remoteStorage = new RemoteStorage({ modules: [window.PonderSourceModules.Calendar] })
remoteStorage.access.claim('calendar', 'rw')
// Not all of /calendar/: on a Solid Pod that folder also has the documents of the native format.
remoteStorage.caching.enable('/calendar/events/')
// Public ids of the Ponder Source apps, no secrets. Each provider has to know
// the address of this app before its login works.
remoteStorage.setApiKeys({
  googledrive: '682507954614-erhifm4fj4dt7ft6duto0smcp54fmi6i.apps.googleusercontent.com',
  dropbox: 'gaezgoax9khjilj',
  onedrive: '580dcb92-f05e-4ec9-ac33-48f005b8bd01'
})
new Widget(remoteStorage, { solidProviders: { allowAnyProvider: true } }).attach('storage')

const appEl = document.getElementById('app')
const noticesEl = document.createElement('div')
noticesEl.setAttribute('role', 'alert')
appEl.before(noticesEl)
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const pad2 = (n) => String(n).padStart(2, '0')
const message = (err) => String(err?.message || err?.error?.message || err)

// --- state ---
const nowD = new Date()
let VY = nowD.getFullYear(), VM = nowD.getMonth()  // viewed month
let SEL = dayOf(nowD)                               // selected day (agenda focus)

function toast(msg) {
  let t = document.querySelector('.toast')
  if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t) }
  t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 5000)
}

let STORE = null
let EVENTS = []

async function refresh() {
  EVENTS = await STORE.list()
  paint()
  paintNotices()
}

/** Tells which edits were replaced by those of another device, and offers them back. */
function paintNotices() {
  const { replaced } = STORE
  noticesEl.replaceChildren(...replacedNotices(replaced.list(), {
    nameOf: (event) => event.title || '(untitled)',
    async restore(path) {
      try { await replaced.restore(path) } catch (err) { toast(message(err)) }
      await refresh()
    },
    forget(path) { replaced.forget(path); paintNotices() }
  }))
}

/** The events that replace one day of a repeating event have its uid. */
const changedDays = (item) => EVENTS.filter((x) => x.source === item.source && x.event.uid === item.event.uid && x.event.recurrenceId)

/** Every event on every day from `from` to `until`: { day: [{ item, place, complete }] } */
function eventsByDay(from, until) {
  const byDay = {}
  EVENTS.forEach((item) => {
    const { places, complete } = placesOf(item.event, until, item.event.recurrenceId ? [] : changedDays(item).map((x) => x.event))
    places.forEach((place) => {
      const last = place.last < until ? place.last : until
      for (let d = place.first > from ? place.first : from; d <= last; d = addDays(d, 1)) (byDay[d] = byDay[d] || []).push({ item, place, complete })
    })
  })
  return byDay
}

function paint() {
  const today = dayOf(new Date())
  const days = new Date(VY, VM + 1, 0).getDate()
  const firstDay = `${VY}-${pad2(VM + 1)}-01`, lastDay = `${VY}-${pad2(VM + 1)}-${pad2(days)}`
  const byDay = eventsByDay(firstDay, lastDay)
  const selected = SEL >= firstDay && SEL <= lastDay ? byDay[SEL] : eventsByDay(SEL, SEL)[SEL]
  // Everything is drawn again, so remember where the keyboard was.
  const focused = appEl.contains(document.activeElement) && document.activeElement.dataset.k

  // month grid
  const first = new Date(VY, VM, 1).getDay()
  let cells = ''
  for (let i = 0; i < first; i++) cells += '<div class="cell blank"></div>'
  for (let d = 1; d <= days; d++) {
    const ds = `${VY}-${pad2(VM + 1)}-${pad2(d)}`
    const has = byDay[ds] && byDay[ds].length
    const label = `${fmtDay(ds)}${has ? `, ${has} event${has === 1 ? '' : 's'}` : ''}`
    cells += `<button class="cell${ds === SEL ? ' sel' : ''}${ds === today ? ' today' : ''}" data-d="${ds}" data-k="${ds}" aria-label="${esc(label)}" aria-pressed="${ds === SEL}">${d}${has ? '<i class="dot"></i>' : ''}</button>`
  }

  // All-day events first, then by the time on this day.
  const timeOn = ({ place }) => place.start && place.first === SEL ? place.start : ''
  const dayEvents = (selected || []).slice().sort((a, b) => timeOn(a).localeCompare(timeOn(b)))

  appEl.innerHTML = `
    <div class="cal-head">
      <button class="nav prev" data-k="prev" aria-label="Previous month">‹</button>
      <h1>${MONTHS[VM]} ${VY}</h1>
      <button class="nav next" data-k="next" aria-label="Next month">›</button>
    </div>
    <div class="weekdays">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((w) => `<span>${w}</span>`).join('')}</div>
    <div class="grid">${cells}</div>
    <div class="agenda-head">
      <span class="agenda-date">${fmtDay(SEL)}</span>
      <button class="add" data-k="add">+ Event</button>
    </div>
    <div class="agenda"></div>
    <p class="note muted" role="status">${esc(statusText())}</p>`

  appEl.querySelector('.prev').onclick = () => { VM--; if (VM < 0) { VM = 11; VY-- } paint() }
  appEl.querySelector('.next').onclick = () => { VM++; if (VM > 11) { VM = 0; VY++ } paint() }
  appEl.querySelectorAll('.cell[data-d]').forEach((c) => { c.onclick = () => { SEL = c.dataset.d; paint() } })
  appEl.querySelector('.add').onclick = () => editEvent(null)

  if (focused) appEl.querySelector(`[data-k="${focused}"]`)?.focus()

  const ag = appEl.querySelector('.agenda')
  if (!dayEvents.length) { ag.innerHTML = '<p class="muted">No events. Tap “+ Event”.</p>'; return }
  dayEvents.forEach((entry) => {
    const { item, place } = entry, e = item.event
    const el = document.createElement('div')
    el.className = 'event'
    el.innerHTML = `<span class="ev-time">${esc(timeText(place))}</span>
      <button class="ev-body"><span class="ev-title">${esc(e.title || '(untitled)')}</span>${detailsOf(entry).map((text) => `<span class="ev-loc">${esc(text)}</span>`).join('')}</button>
      ${replacesDay(item) ? '' : '<button class="ev-x ghost" title="Delete" aria-label="Delete">×</button>'}`
    el.querySelector('.ev-body').onclick = () => editEvent(item, place)
    const x = el.querySelector('.ev-x')
    if (x) x.onclick = () => removeEvent(item)
    ag.appendChild(el)
  })
}

/** One day of a series. Without this event the series would show its original day again. */
const replacesDay = (item) => item.event.recurrenceId && EVENTS.some((x) => x.source === item.source && x.event.uid === item.event.uid && repeats(x.event))

function timeText(place) {
  if (!place.start) return 'all-day'
  if (place.first === SEL) return place.start
  return place.last === SEL && place.lastDay === SEL ? `to ${place.end}` : 'all-day'
}

function detailsOf({ item: { event }, place, complete }) {
  const short = (ds) => localDay(ds).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  const range = place.first !== place.last && (place.start
    ? `${short(place.first)} ${place.start} – ${short(place.lastDay)} ${place.end}` : `${short(place.first)} – ${short(place.last)}`)
  const repeat = repeats(event) && (complete ? '↻ Repeats' : '↻ Repeats, but this app can’t show all its days')
  const zone = unknownZone(event) && `Time zone “${unknownZone(event)}”, not converted to yours`
  return [range, event.location, repeat, event.recurrenceId && '↻ Changed day of a repeating event', zone].filter(Boolean)
}

function statusText() {
  const { loading, error, skipped } = STORE.status
  if (error) return `The events in your Solid Pod could not be loaded: ${error}`
  if (loading) return 'Loading events from your Solid Pod…'
  return skipped ? `${skipped} ${skipped === 1 ? 'file' : 'files'} in your Solid Pod could not be read as events.` : ''
}

async function removeEvent(item) {
  const e = item.event, name = e.title || '(untitled)'
  if (!confirm(repeats(e) ? `Delete “${name}” on all its days? It is a repeating event.` : `Delete “${name}”?`)) return
  const others = repeats(e) ? changedDays(item) : []
  try {
    await STORE.remove(item)
    for (const other of others) await STORE.remove(other)
  } catch (err) { toast(message(err)) }
  await refresh()
}

const localDay = (ds) => { const [y, m, d] = ds.split('-').map(Number); return new Date(y, m - 1, d) }
const fmtDay = (ds) => localDay(ds).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })

// add/edit event form (overlay)
function editEvent(item, place) {
  const e = item ? item.event : {}
  const series = item && repeats(e)
  // Of a series the form shows the day that was clicked, otherwise the event itself.
  const p = !item ? { first: SEL, lastDay: SEL, start: '09:00', end: '10:00' } : series ? place : placeOf(e)
  const ov = document.createElement('div'); ov.className = 'ev-overlay'
  ov.innerHTML = `
    <form class="ev-modal" role="dialog" aria-modal="true" aria-label="${item ? 'Edit event' : 'New event'}" novalidate>
      <div class="ev-modal-title">${item ? 'Edit event' : 'New event'}</div>
      <input class="f-title" placeholder="Title" aria-label="Title" value="${esc(e.title || '')}">
      <fieldset class="ev-when"${series ? ' disabled' : ''}>
        <label class="ev-check"><input class="f-allday" type="checkbox"${p.start ? '' : ' checked'}> All day</label>
        <div class="ev-times">
          <label>Date <input class="f-date" type="date" value="${esc(p.first)}"></label>
          <label>End date <input class="f-last" type="date" value="${esc(p.lastDay)}"></label>
        </div>
        <div class="ev-times ev-clock">
          <label>Start <input class="f-start" type="time" value="${esc(p.start || '09:00')}"></label>
          <label>End <input class="f-end" type="time" value="${esc(p.end || '10:00')}"></label>
        </div>
      </fieldset>
      ${series ? '<p class="muted ev-hint">This event repeats. Your changes are for all its days. The dates and times can’t be changed here.</p>' : ''}
      <input class="f-loc" placeholder="Location (optional)" aria-label="Location" value="${esc(e.location || '')}">
      <textarea class="f-desc" rows="2" placeholder="Notes (optional)" aria-label="Notes"></textarea>
      <p class="ev-error" role="alert"></p>
      <div class="ev-actions"><button class="ev-save">Save</button><button type="button" class="ev-cancel ghost">Cancel</button></div>
    </form>`
  const $ = (name) => ov.querySelector(name)
  $('.f-desc').value = e.description || ''
  const read = () => ({
    name: $('.f-title').value, location: $('.f-loc').value, notes: $('.f-desc').value,
    allDay: $('.f-allday').checked, first: $('.f-date').value, last: $('.f-last').value,
    start: $('.f-start').value, end: $('.f-end').value
  })
  const before = read()
  const showClock = () => { $('.ev-clock').hidden = $('.f-allday').checked }
  showClock()
  $('.f-allday').onchange = showClock
  // The end moves along with the start, so that the event keeps its length.
  let from = before
  const keepLength = () => {
    const now = read()
    if (!now.first || !now.start || !now.last || !now.end) return
    const ms = (day, time) => Date.parse(`${day}T${time}Z`)
    const end = new Date(ms(now.last, now.end) + ms(now.first, now.start) - ms(from.first, from.start)).toISOString()
    $('.f-last').value = end.slice(0, 10)
    $('.f-end').value = end.slice(11, 16)
    from = now
  }
  $('.f-date').onchange = $('.f-start').onchange = keepLength

  document.body.appendChild(ov)
  $('.f-title').focus()
  ov.onclick = (x) => { if (x.target === ov) ov.remove() }
  ov.onkeydown = (x) => { if (x.key === 'Escape') ov.remove() }
  $('.ev-cancel').onclick = () => ov.remove()
  $('form').onsubmit = async (submitted) => {
    submitted.preventDefault()
    if ($('.ev-save').disabled) return
    $('.ev-save').disabled = true
    $('.ev-error').textContent = ''
    try {
      const values = read()
      if (item) {
        const changes = changesTo(e, before, values)
        if (Object.keys(changes).length) await STORE.update(item, changes)
      } else await STORE.create(newEvent(values, crypto.randomUUID()))
      ov.remove()
      if (!item || values.first !== before.first) {
        SEL = values.first
        VY = +SEL.slice(0, 4); VM = +SEL.slice(5, 7) - 1
      }
      await refresh()
    } catch (err) {
      $('.ev-error').textContent = message(err)
      $('.ev-save').disabled = false
    }
  }
}

remoteStorage.on('ready', () => {
  // It is ready again after a disconnect.
  if (STORE) return
  STORE = openEvents(remoteStorage, () => refresh().catch((err) => toast(message(err))))
  refresh()
  document.addEventListener('visibilitychange', () => { if (!document.hidden) STORE.refresh() })
})

// calendar — events on your pod, using iCalendar (ical:Vevent) — the sibling of
// tasks' ical:Vtodo. One Vcalendar file under /public/calendar/ with an embedded
// component:[] of Vevents. Month grid + agenda + add/edit/delete.

const appEl = document.getElementById('app')
const CAL = new URL('../../calendar/calendar.jsonld', location.href) // <pod>/public/calendar/calendar.jsonld

const authFetch = (url, opts) => ((window.xlogin && window.xlogin.authFetch) || fetch)(url, opts)
const loggedIn = () => !!(window.xlogin && window.xlogin.id)
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

const CONTEXT = {
  ical: 'http://www.w3.org/2002/12/cal/ical#', dct: 'http://purl.org/dc/terms/',
  summary: 'ical:summary', dtstart: 'ical:dtstart', dtend: 'ical:dtend', location: 'ical:location',
  description: 'ical:description', component: 'ical:component', name: 'dct:title',
  Vcalendar: 'ical:Vcalendar', Vevent: 'ical:Vevent'
}
const compOf = (d) => (d && (Array.isArray(d.component) ? d.component : (d.component ? [d.component] : []))) || []
const dayOf = (ev) => ('' + (ev.dtstart || '')).slice(0, 10)
const timeOf = (ev) => { const t = ('' + (ev.dtstart || '')).slice(11, 16); return t || '' }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const pad2 = (n) => String(n).padStart(2, '0')
const dateStr = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
const today = dateStr(new Date())

// --- pod I/O ---
let DOC = null
async function loadDoc() {
  try { const r = await authFetch(CAL, { headers: { Accept: 'application/ld+json' } }); if (r.ok) return r.json() } catch { /* none */ }
  return { '@context': CONTEXT, '@id': '#this', '@type': 'Vcalendar', name: 'My calendar', component: [] }
}
async function save() {
  const put = () => authFetch(CAL, { method: 'PUT', headers: { 'Content-Type': 'application/ld+json' }, body: JSON.stringify(DOC, null, 2) })
  let r = await put()
  if (!r.ok && (r.status === 404 || r.status === 409)) {
    await authFetch(new URL('../../calendar/', location.href), { method: 'PUT', headers: { 'Content-Type': 'text/turtle' }, body: '' }).catch(() => {})
    r = await put()
  }
  if (!r.ok) throw new Error(`save failed (${r.status})`)
}

// --- state ---
const nowD = new Date()
let VY = nowD.getFullYear(), VM = nowD.getMonth()  // viewed month
let SEL = today                                     // selected day (agenda focus)

function toast(msg) {
  let t = document.querySelector('.toast')
  if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t) }
  t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 2200)
}

async function render() {
  if (!loggedIn()) { appEl.innerHTML = '<h1>Calendar</h1><div class="signin-note">Sign in (login pill, bottom-right) to read and edit your calendar.</div>'; return }
  if (!DOC) { appEl.innerHTML = '<p class="sub muted">Loading…</p>'; DOC = await loadDoc() }
  paint()
}

function paint() {
  const events = compOf(DOC)
  const byDay = {}
  events.forEach((e) => { const d = dayOf(e); if (d) (byDay[d] = byDay[d] || []).push(e) })

  // month grid
  const first = new Date(VY, VM, 1).getDay()
  const days = new Date(VY, VM + 1, 0).getDate()
  let cells = ''
  for (let i = 0; i < first; i++) cells += '<div class="cell blank"></div>'
  for (let d = 1; d <= days; d++) {
    const ds = `${VY}-${pad2(VM + 1)}-${pad2(d)}`
    const has = byDay[ds] && byDay[ds].length
    cells += `<button class="cell${ds === SEL ? ' sel' : ''}${ds === today ? ' today' : ''}" data-d="${ds}">${d}${has ? '<i class="dot"></i>' : ''}</button>`
  }

  const dayEvents = (byDay[SEL] || []).slice().sort((a, b) => (a.dtstart || '').localeCompare(b.dtstart || ''))

  appEl.innerHTML = `
    <div class="cal-head">
      <button class="nav prev">‹</button>
      <h1>${MONTHS[VM]} ${VY}</h1>
      <button class="nav next">›</button>
    </div>
    <div class="weekdays">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((w) => `<span>${w}</span>`).join('')}</div>
    <div class="grid">${cells}</div>
    <div class="agenda-head">
      <span class="agenda-date">${fmtDay(SEL)}</span>
      <button class="add">+ Event</button>
    </div>
    <div class="agenda"></div>`

  appEl.querySelector('.prev').onclick = () => { VM--; if (VM < 0) { VM = 11; VY-- } paint() }
  appEl.querySelector('.next').onclick = () => { VM++; if (VM > 11) { VM = 0; VY++ } paint() }
  appEl.querySelectorAll('.cell[data-d]').forEach((c) => { c.onclick = () => { SEL = c.dataset.d; paint() } })
  appEl.querySelector('.add').onclick = () => editEvent(null)

  const ag = appEl.querySelector('.agenda')
  if (!dayEvents.length) { ag.innerHTML = '<p class="muted">No events. Tap “+ Event”.</p>'; return }
  dayEvents.forEach((e) => {
    const el = document.createElement('div')
    el.className = 'event'
    el.innerHTML = `<span class="ev-time">${esc(timeOf(e) || 'all-day')}</span>
      <span class="ev-body"><span class="ev-title">${esc(e.summary || '(untitled)')}</span>${e.location ? `<span class="ev-loc">${esc(e.location)}</span>` : ''}</span>
      <button class="ev-x ghost" title="Delete">×</button>`
    el.querySelector('.ev-body').onclick = () => editEvent(e)
    el.querySelector('.ev-x').onclick = async () => { DOC.component = compOf(DOC).filter((x) => x['@id'] !== e['@id']); try { await save(); paint() } catch (err) { toast(String(err.message || err)) } }
    ag.appendChild(el)
  })
}

const fmtDay = (ds) => { const [y, m, d] = ds.split('-').map(Number); const dt = new Date(y, m - 1, d); return dt.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }) }

// add/edit event form (overlay)
function editEvent(ev) {
  const e = ev || { dtstart: SEL + 'T09:00', dtend: SEL + 'T10:00', summary: '', location: '', description: '' }
  const date = dayOf(e) || SEL
  const ov = document.createElement('div'); ov.className = 'ev-overlay'
  ov.innerHTML = `
    <div class="ev-modal">
      <div class="ev-modal-title">${ev ? 'Edit event' : 'New event'}</div>
      <input class="f-title" placeholder="Title" value="${esc(e.summary || '')}">
      <label>Date <input class="f-date" type="date" value="${esc(date)}"></label>
      <div class="ev-times">
        <label>Start <input class="f-start" type="time" value="${esc(timeOf(e) || '09:00')}"></label>
        <label>End <input class="f-end" type="time" value="${esc(('' + (e.dtend || '')).slice(11, 16) || '10:00')}"></label>
      </div>
      <input class="f-loc" placeholder="Location (optional)" value="${esc(e.location || '')}">
      <textarea class="f-desc" rows="2" placeholder="Notes (optional)">${esc(e.description || '')}</textarea>
      <div class="ev-actions"><button class="ev-save">Save</button><button class="ev-cancel ghost">Cancel</button></div>
    </div>`
  document.body.appendChild(ov)
  ov.onclick = (x) => { if (x.target === ov) ov.remove() }
  ov.querySelector('.ev-cancel').onclick = () => ov.remove()
  ov.querySelector('.ev-save').onclick = async () => {
    const title = ov.querySelector('.f-title').value.trim()
    if (!title) { toast('Add a title'); return }
    const d = ov.querySelector('.f-date').value || SEL
    const st = ov.querySelector('.f-start').value, en = ov.querySelector('.f-end').value
    const rec = {
      '@id': ev ? ev['@id'] : '#ev' + Date.now(), '@type': 'Vevent',
      summary: title, dtstart: st ? `${d}T${st}` : d, dtend: en ? `${d}T${en}` : undefined,
      location: ov.querySelector('.f-loc').value.trim() || undefined,
      description: ov.querySelector('.f-desc').value.trim() || undefined
    }
    Object.keys(rec).forEach((k) => rec[k] === undefined && delete rec[k])
    const comp = compOf(DOC)
    DOC.component = ev ? comp.map((x) => x['@id'] === ev['@id'] ? rec : x) : [...comp, rec]
    SEL = d
    try { await save(); ov.remove(); paint() } catch (err) { toast(String(err.message || err)) }
  }
}

render()
document.addEventListener('xlogin', render)
document.addEventListener('xlogout', render)

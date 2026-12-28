// The events of the storage that someone connected, or of this browser as long
// as they connect none, through the shared Calendar data module.
//
// - Every storage: one JSON document per event, /calendar/events/<id>.json.
// - A Solid Pod: new events are iCalendar-RDF documents, which other apps can
//   find through the private type index. The JSON events of before are shown
//   next to them, and a change goes back to where the event came from.

import { placeOf } from './dates.js'
import { replacedEdits } from './replaced.js'

const FOLDER = '/calendar/events/'

/** What the page shows of an event, for the notice of an edit that was replaced. */
function shown(event) {
  const { first, start, last, lastDay, end } = placeOf(event)
  const when = start ? `${first} ${start} – ${lastDay === first ? '' : lastDay + ' '}${end}`
    : last === first ? first : `${first} – ${last}`
  return { Title: event.title, When: when, Location: event.location, Notes: event.description }
}

export function openEvents(remoteStorage, onChange) {
  const json = remoteStorage.scope(FOLDER)
  const calendar = remoteStorage.calendar
  let pod // The Pod's events, while one is connected
  let timer
  const replaced = replacedEdits(json, {
    type: 'event', folder: '',
    fields(value) {
      try { return shown(calendar.fromJSON(value)) } catch { return { Event: 'can’t be read' } }
    }
  })
  const fileOf = id => encodeURIComponent(id) + '.json'
  // The module's own create() first asks the server whether the new random id
  // exists, which fails offline, and its update() can't remove a field.
  const save = (id, event) => json.storeObject('event', fileOf(id), calendar.toJSON(event))

  async function jsonItems() {
    const items = []
    // `false`: what this browser has. Syncing brings the rest and then calls back.
    for (const [file, value] of Object.entries(await json.getAll('', false) || {})) {
      if (typeof value !== 'object' || !file.endsWith('.json')) continue
      const id = decodeURIComponent(file.slice(0, -5))
      try {
        items.push({ id, source: 'json', event: calendar.fromJSON(value) })
      } catch (error) {
        // One broken event must not hide the others.
        console.warn(`Skipped ${file}: ${error.message}`)
      }
    }
    return items
  }

  function changed() {
    clearTimeout(timer)
    timer = setTimeout(() => {
      // While it disconnects, rs.js can't read. It says 'ready' again after that.
      if (!remoteStorage.local || remoteStorage.sync) onChange()
    }, 50)
  }

  function openPod() {
    const session = remoteStorage.solid.getSession()
    const mine = pod = {
      items: new Map(), loading: false, error: undefined, skipped: 0, writes: 0,
      records: calendar.native({
        backend: 'solid', webId: session.info.webId, root: remoteStorage.solid.getPodURL(),
        async fetch(...request) {
          const response = await session.fetch(...request)
          // Otherwise a login that ended would look like an empty calendar.
          if (response.status === 401) throw new Error('Your Solid login has ended. Connect again.')
          return response
        },
        onUnreadable(address, error) {
          mine.unreadable++
          console.warn(`Skipped ${address}: ${error.message}`)
        }
      })
    }
    loadPod()
  }

  /** Solid doesn't tell about changes of other apps, so the page asks for this when someone returns to it. */
  async function loadPod() {
    const mine = pod
    if (!mine || mine.loading) return
    mine.loading = true
    changed()
    try {
      let events, writes
      do {
        writes = mine.writes
        mine.unreadable = 0
        events = await mine.records.getAll()
        // What was saved while it was reading may be missing from the result.
      } while (writes !== mine.writes)
      mine.items = new Map(Object.entries(events))
      mine.skipped = mine.unreadable
      mine.error = undefined
    } catch (error) {
      mine.error = error.message
    }
    mine.loading = false
    if (mine === pod) changed()
  }

  /** One change in the Pod. Its result is shown at once, without reading all events again. */
  async function write(change) {
    const mine = pod
    if (!mine) throw new Error('The Solid Pod is no longer connected.')
    await change(mine)
    mine.writes++
  }

  function connected() {
    if (remoteStorage.backend === 'solid') openPod()
    else pod = undefined
    changed()
  }

  remoteStorage.on('connected', connected)
  remoteStorage.on('disconnected', () => { pod = undefined; replaced.clear(); changed() })
  remoteStorage.on('ready', changed)
  json.on('change', changed)
  if (remoteStorage.connected && !pod) connected()

  return {
    async list() {
      return [
        ...await jsonItems(),
        ...[...pod?.items || []].map(([id, event]) => ({ id, source: 'pod', event }))
      ]
    },
    /** What the page should tell about the Pod. */
    get status() {
      return pod ? { loading: pod.loading, error: pod.error, skipped: pod.skipped } : {}
    },
    refresh: loadPod,
    /** Edits of JSON events that another device replaced. The Pod refuses such an edit instead. */
    replaced,
    async create(event) {
      if (!pod) return void await save(crypto.randomUUID(), event)
      await write(async mine => { const id = await mine.records.create(event); mine.items.set(id, event) })
    },
    async update({ id, source }, changes) {
      if (source === 'pod') {
        return write(async mine => { const event = await mine.records.update(id, changes); mine.items.set(id, event) })
      }
      const value = await json.getObject(fileOf(id), false)
      if (!value) throw new Error('This event was deleted.')
      const next = Object.fromEntries(Object.entries({ ...calendar.fromJSON(value), ...changes })
        .filter(([, field]) => field !== undefined))
      await save(id, next)
    },
    async remove({ id, source }) {
      if (source === 'pod') {
        return write(async mine => { await mine.records.delete(id); mine.items.delete(id) })
      }
      await calendar.delete(id)
    }
  }
}

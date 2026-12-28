// The events of the storage that someone connected, or of this browser as long
// as they connect none, through the shared Calendar data module.
//
// - Solid, Linked Web Storage, NextGraph and Atomic: new events are in the own
//   format of that storage, where other apps can find them. A copy on this
//   device makes them work without a connection.
// - Every other storage: one JSON document per event, /calendar/events/<id>.json.
//
// The JSON events of before are shown next to the others, and a change goes back
// to where the event came from. moveAll() moves them to the own format.
import { asCopy, eventOf, IDENTITY, KEEP_BOTH, newRecord, recordOf, records } from './native.js'
import { placeOf } from './dates.js'
import { replacedEdits } from './replaced.js'

/** For the fields of a record that a storage could not keep. */
const WORDS = {
  when: 'its exact times', recurrence: 'how it repeats', recurrenceId: 'which day of a series it replaces',
  sources: 'what another calendar stored with it'
}
const FOLDER = '/calendar/events/'

/** What the page shows of an event, for the notice of an edit that was replaced. */
function visible(event) {
  const { first, start, last, lastDay, end } = placeOf(event)
  const when = start ? `${first} ${start} – ${lastDay === first ? '' : lastDay + ' '}${end}`
    : last === first ? first : `${first} – ${last}`
  return { Title: event.title, When: when, Location: event.location, Notes: event.description }
}

/**
 * `nativeSession` is the one of the data modules. `onChange()` is called when the
 * page has to be drawn again, and `onConflict(title)` when an event became two.
 */
export function openEvents(remoteStorage, { nativeSession, onChange, onConflict = () => {}, ...options }) {
  const json = remoteStorage.scope(FOLDER)
  const calendar = remoteStorage.calendar
  const skipped = new Set()
  let state = { connected: false, syncing: false, unsent: 0 }
  let left = 0 // Changes that had not been sent when someone disconnected
  let shown = 0
  let timer
  const replaced = replacedEdits(json, {
    type: 'event', folder: '',
    fields(value) {
      try { return visible(calendar.fromJSON(value)) } catch { return { Event: 'can’t be read' } }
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

  // Before the session gets to hear it, because it then forgets what it has.
  remoteStorage.on('disconnected', () => { left = state.unsent; skipped.clear(); replaced.clear() })
  remoteStorage.on('connected', () => { left = 0 })
  const session = nativeSession(remoteStorage, {
    name: 'calendar', identity: IDENTITY, keepBoth: KEEP_BOTH,
    open(connection) {
      const native = calendar.native({
        ...connection,
        onUnreadable(address, error) { skipped.add(address); connection.onUnreadable(address, error) }
      })
      const all = records(native, connection.backend)
      return { ...all, getAll() { skipped.clear(); return all.getAll() } }
    },
    asCopy(record) { onConflict(record.title); return asCopy(record) },
    onChange: changed,
    onStatus(status) { state = status; changed() },
    ...options
  })
  remoteStorage.on('ready', changed)
  json.on('change', changed)

  async function nativeItems() {
    const items = await session.current?.list() || []
    shown = items.length
    return items.map(({ id, nativeId, record, unsent, error }) =>
      ({ id, source: 'native', event: eventOf(record, nativeId || id), unsent, error, saved: Boolean(nativeId) }))
  }

  function native() {
    if (!session.current) throw new Error('This storage is no longer connected.')
    return session.current
  }

  /** Moves the events of one uid together: a series would show a day twice without its changed days. */
  async function move(items, backend) {
    const current = native()
    const before = new Set((await current.list()).map(({ id }) => id))
    const made = []
    try {
      // The changed days first: these are what a storage may not be able to keep.
      for (const { event } of [...items].sort((a, b) => Boolean(b.event.recurrenceId) - Boolean(a.event.recurrenceId))) {
        made.push(await current.adopt(newRecord(event, backend)))
      }
      for (const { id, event } of items) {
        const { sources, ...now } = await json.getObject(fileOf(id), false) || {}
        if (JSON.stringify(now) !== JSON.stringify(event.sources.json)) throw new Error('It was changed in the meantime.')
      }
    } catch (error) {
      for (const id of made) if (!before.has(id)) await current.delete(id)
      throw error.lost ? new Error(`This storage can’t keep ${error.lost.map(name => WORDS[name] || `“${name}”`).join(', ')}.`) : error
    }
    for (const { id } of items) await calendar.delete(id)
  }

  return {
    async list() { return [...await jsonItems(), ...await nativeItems()] },
    /**
     * What the page should tell. `backend` is undefined for a storage without a
     * format of its own.
     */
    get status() {
      return { ...state, backend: session.backend, loading: state.syncing && !shown, skipped: skipped.size, left }
    },
    /** Edits of JSON events that another device replaced. Of the others both versions are kept. */
    replaced,
    ready: session.ready,
    sync: session.sync,
    close: session.close,
    async create(event) {
      if (session.current) await session.current.create(newRecord(event, session.backend))
      else await save(crypto.randomUUID(), event)
    },
    async update({ id, source }, changes) {
      if (source === 'native') {
        const before = await native().get(id)
        if (!before) throw new Error('This event was deleted.')
        const event = { ...eventOf(before, id), ...changes }
        const after = 'start' in changes || 'end' in changes || event.recurrenceId
          ? newRecord(event, session.backend) : recordOf(event, session.backend)
        // `uid` is not a field of the form, and Atomic has none.
        const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(name => name !== 'uid')
        return void await native().update(id, Object.fromEntries(names
          .filter(name => JSON.stringify(before[name]) !== JSON.stringify(after[name])).map(name => [name, after[name]])))
      }
      const value = await json.getObject(fileOf(id), false)
      if (!value) throw new Error('This event was deleted.')
      const next = Object.fromEntries(Object.entries({ ...calendar.fromJSON(value), ...changes })
        .filter(([, field]) => field !== undefined))
      await save(id, next)
    },
    async remove({ id, source }) {
      if (source === 'native') await native().delete(id)
      else await calendar.delete(id)
    },
    /** Back to the event as the storage has it, after that refused a change. */
    undo: ({ id }) => native().revert(id),
    /**
     * Moves the JSON events to the own format of the storage. An original is only
     * deleted after its new version was read back complete. Gives how many moved,
     * and [{title, reason}] of those that stay.
     */
    async moveAll() {
      const groups = new Map()
      for (const item of await jsonItems()) groups.set(item.event.uid, [...groups.get(item.event.uid) || [], item])
      const result = { moved: 0, stayed: [] }
      for (const items of groups.values()) {
        try {
          await move(items, session.backend)
          result.moved += items.length
        } catch (error) {
          for (const { event } of items) result.stayed.push({ title: event.title, reason: error.message })
        }
      }
      changed()
      return result
    }
  }
}

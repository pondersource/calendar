// How an event goes into the own format of a storage, and comes back from it.
// No page and no storage here.
//
// Between the two an event is a record of which the fields can be compared one
// by one: `when` holds start, end and duration together, because a start of one
// device with an end of another one could be a time that nobody chose.
import { pinned, repeats } from './dates.js'

const LISTS = ['rules', 'dates', 'excludedDates']
const given = fields => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))

/**
 * Two records with the same values here are the same event. That is everything that
 * a person can see, and the uid, which older rows in Atomic don't have.
 */
export const IDENTITY = ['uid', 'recurrenceId', 'title', 'when', 'recurrence', 'location', 'description']
/** When two devices changed one of these, both versions stay. */
export const KEEP_BOTH = ['title', 'when', 'recurrence', 'location', 'description']

/** The record of an event that came out of a storage. */
export function recordOf(event) {
  // rs.js adds the address of the JSON schema to a JSON document.
  const { uid, start, end, duration, recurrence, sources, '@context': schema, ...rest } = event
  const { json, ...origins } = sources || {}
  // One storage leaves out an empty list, and another one gives it.
  const series = Object.entries(recurrence || {}).filter(([name, value]) => !LISTS.includes(name) || value?.length)
  return given({
    ...rest,
    uid,
    when: given({ start, end, duration }),
    recurrence: series.length ? Object.fromEntries(series) : undefined,
    sources: Object.keys(origins).length ? origins : undefined
  })
}

export function eventOf({ when, uid, ...rest }, fallback) {
  return { ...rest, uid: uid || fallback, ...when }
}

/**
 * The record for an event that someone made or changed here. Throws when the
 * storage would keep another time than the event has.
 */
export function newRecord(event, backend) {
  if (backend !== 'atomic') return recordOf(event)
  if (event.recurrenceId) throw new Error('Atomic can’t keep a changed day of a repeating event yet.')
  if (repeats(event)) return recordOf(event)
  // Also refuses a time without a known zone.
  const start = pinned(event.start), end = event.end && pinned(event.end)
  // Atomic keeps the names of the time zones of an event that has a length, or no
  // end. Otherwise it only keeps the moment, and so it does here.
  const hasLength = !end || Date.parse(end.value) > Date.parse(start.value)
  if (hasLength && isNamed(event.start, start) && (!end || isNamed(event.end, end))) return recordOf(event)
  return recordOf({ ...event, start, end })
}

/** Whether a time has a named zone, in which it exists: not one that the clock change skips. */
const isNamed = (time, exact) => Boolean(time.timezone) && exact.value.slice(0, 19) === time.value

/** A second version after a conflict is an event of its own. */
export function asCopy({ recurrenceId, ...record }) {
  return { ...record, uid: crypto.randomUUID() }
}

/** The records of a storage, from what the Calendar data module gives. */
export function records(native, backend) {
  // A row in Atomic that was saved without a uid has its address there. Left out here,
  // so that it is the same record as the copy that this device may have from before.
  const record = (id, { uid, ...event }) =>
    recordOf(backend === 'atomic' && uid === id ? event : { uid, ...event })
  return {
    get: async id => record(id, await native.get(id)),
    getAll: async () => Object.fromEntries(Object.entries(await native.getAll()).map(([id, event]) => [id, record(id, event)])),
    create: async value => native.create(eventOf(value, crypto.randomUUID())),
    update: async (id, changes) => record(id, await native.update(id, event => {
      const { when, ...rest } = changes(record(id, event))
      return when ? { ...rest, start: when.start, end: when.end, duration: when.duration } : rest
    })),
    delete: id => native.delete(id)
  }
}

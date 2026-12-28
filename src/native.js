// How an event goes into the own format of a storage, and comes back from it.
// No page and no storage here.
//
// Between the two an event is a record of which the fields can be compared one
// by one: `when` holds start, end and duration together, because a start of one
// device with an end of another one could be a time that nobody chose.
import { pinned, repeats } from './dates.js'

const LISTS = ['rules', 'dates', 'excludedDates']
const given = fields => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))

/** Two records with the same values here are the same event. That is everything that a person can see, and the uid. */
export const IDENTITY = ['uid', 'recurrenceId', 'title', 'when', 'recurrence', 'location', 'description']
/** When two devices changed one of these, both versions stay. */
export const KEEP_BOTH = ['title', 'when', 'recurrence', 'location', 'description']

/** The record of an event that came out of a storage. Atomic has no field for a uid: there it is the address of the row. */
export function recordOf(event, backend) {
  // rs.js adds the address of the JSON schema to a JSON document.
  const { uid, start, end, duration, recurrence, sources, '@context': schema, ...rest } = event
  const { json, ...origins } = sources || {}
  // One storage leaves out an empty list, and another one gives it.
  const series = Object.entries(recurrence || {}).filter(([name, value]) => !LISTS.includes(name) || value?.length)
  return given({
    ...rest,
    uid: backend === 'atomic' ? undefined : uid,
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
  if (backend !== 'atomic') return recordOf(event, backend)
  if (event.recurrenceId) throw new Error('Atomic can’t keep a changed day of a repeating event yet.')
  // A series keeps the name of its time zone. Of another event Atomic keeps the moment, not that name.
  if (repeats(event)) return recordOf(event, backend)
  return recordOf({ ...event, start: pinned(event.start), end: event.end && pinned(event.end) }, backend)
}

/** A second version after a conflict is an event of its own. */
export function asCopy({ recurrenceId, ...record }) {
  return { ...record, uid: crypto.randomUUID() }
}

/** The records of a storage, from what the Calendar data module gives. */
export function records(native, backend) {
  const record = event => recordOf(event, backend)
  return {
    get: async id => record(await native.get(id)),
    getAll: async () => Object.fromEntries(Object.entries(await native.getAll()).map(([id, event]) => [id, record(event)])),
    create: async value => native.create(eventOf(value, crypto.randomUUID())),
    update: async (id, changes) => record(await native.update(id, event => {
      const { when, ...rest } = changes(record(event))
      return when ? { ...rest, start: when.start, end: when.end, duration: when.duration } : rest
    })),
    delete: id => native.delete(id)
  }
}

// On which days and at which times of this device an event falls, and which
// fields of an event the form changes. No page and no storage here.
//
// An event has the form of the Calendar data module: a `value` such as
// 2026-12-28 (all day), 2026-12-28T09:00:00 with or without a `timezone`, or
// 2026-12-28T08:00:00Z. The end of an all-day event is the first day after it.
import ICAL from 'ical.js'
import { addDays, dayOf, eventFrom, span } from '../atomic/calendar-0.1.0.js'

export { addDays, dayOf }

/** So many days of a series are looked at. More than 50 years of a daily one. */
const MOST = 20000
const DAY = 86400000

const isDay = time => time.value.length === 10
const offsetOf = time => /(?:Z|[+-]\d{2}:\d{2})$/.exec(time.value.slice(10))?.[0]
const iso = ms => new Date(ms).toISOString()

// --- time zones ---

const clocks = new Map()
/** The clock of a time zone, or null when this browser doesn't know the name. */
function clockOf(zone) {
  if (!clocks.has(zone)) {
    let clock = null
    try {
      if (zone) {
        clock = new Intl.DateTimeFormat('en-US', {
          timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
          hour: 'numeric', minute: 'numeric', second: 'numeric'
        })
      }
    } catch { /* A name of another system, such as "W. Europe Standard Time". */ }
    clocks.set(zone, clock)
  }
  return clocks.get(zone)
}

/** What the clock shows at an instant, as milliseconds in UTC. */
function reading(ms, clock) {
  const part = Object.fromEntries(clock.formatToParts(ms).map(({ type, value }) => [type, Number(value)]))
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second)
}

/** The instant of a local time in the zone of `like`. Without a known zone that is the time of this device. */
function instantOf(local, like) {
  const offset = offsetOf(like)
  if (offset) return Date.parse(local + offset)
  const clock = clockOf(like.timezone)
  if (!clock) return new Date(local).getTime()
  const wanted = Date.parse(local + 'Z')
  const offsets = [wanted - DAY, wanted + DAY].map(ms => reading(ms, clock) - ms)
  // A time that the clock change skips moves on, of a repeated one we take the first.
  const exact = offsets.map(offset => wanted - offset).filter(ms => reading(ms, clock) === wanted)
  return exact.length ? Math.min(...exact) : wanted - offsets[0]
}

/** The other way round: the local time of an instant in the zone of `like`. */
function localOf(ms, like) {
  const offset = offsetOf(like)
  if (offset) return iso(ms + Date.parse('1970-01-01T00:00:00Z') - Date.parse('1970-01-01T00:00:00' + offset)).slice(0, 19)
  const clock = clockOf(like.timezone)
  return iso(clock ? reading(ms, clock) : ms - new Date(ms).getTimezoneOffset() * 60000).slice(0, 19)
}

const localPart = time => time.value.slice(0, 19)
const exact = time => instantOf(localPart(time), time)

/** The time zone of an event when this browser doesn't know it, so that the page can say so. */
export const unknownZone = event =>
  event.start.timezone && !clockOf(event.start.timezone) ? event.start.timezone : undefined

/** The same moment, with the offset of its time zone instead of the name. */
export function pinned(time) {
  if (isDay(time) || offsetOf(time)) return time
  if (!clockOf(time.timezone)) {
    throw new Error(time.timezone ? `The time zone “${time.timezone}” is unknown here, so the time could change.`
      : 'This event has no time zone, so its time could change.')
  }
  const ms = exact(time), local = localOf(ms, time)
  const minutes = Math.round((Date.parse(local + 'Z') - ms) / 60000)
  const two = number => String(number).padStart(2, '0')
  return { value: `${local}${minutes < 0 ? '-' : '+'}${two(Math.floor(Math.abs(minutes) / 60))}:${two(Math.abs(minutes) % 60)}` }
}

// --- the days of one event ---

function durationOf(event) {
  const { isNegative, weeks, days, hours, minutes, seconds } = ICAL.Duration.fromString(event.duration)
  return isNegative ? { days: 0, ms: 0 } : { days: weeks * 7 + days, ms: ((hours * 60 + minutes) * 60 + seconds) * 1000 }
}

/** Where the event falls on this device when it starts at this local time in its own zone. */
function occurrence(event, local) {
  const { start, end } = event
  if (isDay(start)) {
    const days = end ? Math.round((Date.parse(end.value) - Date.parse(start.value)) / DAY)
      : event.duration ? durationOf(event).days : 1
    const last = addDays(local, Math.max(days, 1) - 1)
    return { first: local, last, lastDay: last }
  }
  const from = instantOf(local, start)
  let to = from
  if (end) to += exact(end) - exact(start)
  else if (event.duration) {
    const { days, ms } = durationOf(event)
    to = instantOf(addDays(local.slice(0, 10), days) + local.slice(10), start) + ms
  }
  to = Math.max(from, to)
  // `last` is the last day it covers, `lastDay` the day of its end: not the same when it ends at midnight.
  return { ...span({ 'atomic-calendar-start': iso(from), 'atomic-calendar-end': iso(to) }), lastDay: dayOf(new Date(to)) }
}

/** The event as it stands, without its repeats. */
export const placeOf = event => occurrence(event, localPart(event.start))

// --- repeats ---

export const repeats = event =>
  Boolean(event.recurrence?.rules?.length || event.recurrence?.dates?.length)

/**
 * ical.js never returns from some rules, such as FREQ=DAILY;BYMONTHDAY=-1. A rule
 * may come from any app, so only the kinds that are known to work are expanded.
 */
function canExpand(rule) {
  const { FREQ, INTERVAL = '1', COUNT, UNTIL, WKST, ...by } =
    Object.fromEntries(rule.toUpperCase().split(';').map(part => part.split('=')))
  const only = (...names) => Object.keys(by).every(name => names.includes(name))
  const plainDays = !/\d/.test(by.BYDAY || '')
  switch (FREQ) {
    case 'DAILY': return only() || INTERVAL === '1' && plainDays && only('BYDAY', 'BYMONTH')
    case 'WEEKLY': return plainDays && only('BYDAY', 'BYMONTH')
    case 'MONTHLY': return only('BYMONTHDAY') || only('BYDAY', 'BYSETPOS')
    case 'YEARLY': return only('BYMONTH', 'BYMONTHDAY') || only('BYMONTH', 'BYDAY')
  }
  return false
}

/** Adds the days of one rule up to and including `limit`. False when some are missing. */
function addRule(starts, rule, { start }, limit) {
  if (!canExpand(rule)) return false
  const recur = ICAL.Recur.fromString(rule)
  const first = ICAL.Time.fromString(localPart(start))
  if (recur.until && !isDay(start)) {
    const until = recur.until.toString()
    // The rule is expanded in the local time of the event, so its end has to be in that time too.
    recur.until = ICAL.Time.fromString(until.length === 10 ? until + 'T23:59:59'
      : until.endsWith('Z') ? localOf(Date.parse(until), start) : until)
  }
  // ical.js moves 29 February to 1 March in other years. The standard leaves such a day out.
  const monthDays = recur.parts.BYMONTHDAY || [first.day]
  const dayOnly = recur.freq === 'YEARLY' && !recur.parts.BYDAY && monthDays.every(day => day > 0)
  const iterator = recur.iterator(first)
  for (let count = 0; count < MOST; count++) {
    const next = iterator.next()
    if (!next || next.toString().slice(0, 10) > limit) return true
    if (!dayOnly || monthDays.includes(next.day)) starts.add(next.toString())
  }
  return false
}

const known = new WeakMap()

/**
 * Every time the event falls on a day up to and including `until`, and whether
 * those are all of them. `changed` are the events that replace one day of it.
 */
export function placesOf(event, until, changed = []) {
  if (!repeats(event)) return { places: [placeOf(event)], complete: true }
  const replaced = changed.map(other => other.recurrenceId)
  const key = JSON.stringify([until, replaced])
  if (known.get(event)?.key === key) return known.get(event)
  const { start, recurrence: { rules = [], dates = [], excludedDates = [] } } = event
  const local = time => {
    if (isDay(start)) return time.value.slice(0, 10)
    if (isDay(time)) return time.value + start.value.slice(10, 19)
    return time.timezone === start.timezone && offsetOf(time) === offsetOf(start) ? localPart(time) : localOf(exact(time), start)
  }
  // The day may be another one in the time zone of the event.
  const limit = addDays(until, 1)
  const starts = new Set([localPart(start), ...dates.map(local)])
  let complete = true
  for (const rule of rules) {
    try {
      if (!addRule(starts, rule, event, limit)) complete = false
    } catch {
      complete = false
    }
  }
  for (const time of [...excludedDates, ...replaced]) starts.delete(local(time))
  const result = { key, complete, places: [...starts].filter(day => day.slice(0, 10) <= limit).sort().map(day => occurrence(event, day)) }
  known.set(event, result)
  return result
}

// --- the form ---

/** The time that someone entered here, written in the kind of time that the event already had. */
function written(entered, like) {
  if (like && !isDay(like)) {
    const { timezone } = like
    return { value: localOf(Date.parse(entered), like) + (offsetOf(like) || ''), ...(timezone ? { timezone } : {}) }
  }
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return { value: entered.slice(0, 19), ...(clockOf(timezone) ? { timezone } : {}) }
}

/** Start and end of what the form holds. Throws when they make no sense. */
function timesFrom(values, event) {
  const fields = eventFrom({ ...values, name: 'any' })
  if (values.allDay) return { start: { value: values.first }, end: { value: fields['atomic-calendar-end-day'] } }
  const [from, to] = [fields['atomic-calendar-start'], fields['atomic-calendar-end']]
  return {
    start: written(from, event?.start),
    // An event may not end at the moment it starts. Without an end it is a moment.
    end: Date.parse(from) === Date.parse(to) ? undefined : written(to, event?.end || event?.start)
  }
}

export function newEvent(values, uid) {
  const title = values.name.trim()
  if (!title) throw new Error('Add a title')
  const event = {
    uid, title, ...timesFrom(values),
    location: values.location.trim(), description: values.notes.trim()
  }
  return Object.fromEntries(Object.entries(event).filter(([, value]) => value))
}

/**
 * Only the fields that someone changed in the form, so that everything else of
 * the event stays as another app wrote it. `undefined` removes a field.
 */
export function changesTo(event, before, values) {
  const changes = {}
  const differs = (...names) => names.some(name => before[name] !== values[name])
  for (const [name, field] of [['name', 'title'], ['location', 'location'], ['notes', 'description']]) {
    if (differs(name)) changes[field] = values[name].trim() || undefined
  }
  if ('title' in changes && !changes.title) throw new Error('Add a title')
  if (!differs('first', 'last', 'allDay', 'start', 'end')) return changes
  if (repeats(event)) throw new Error('The dates of a repeating event can’t be changed here.')

  const { start, end } = timesFrom(values, event)
  const setEnd = () => {
    changes.end = end
    if (event.duration) changes.duration = undefined
  }
  if (differs('allDay')) {
    changes.start = start
    setEnd()
    return changes
  }
  if (differs('first', 'start')) changes.start = start
  if (event.end) {
    if (differs('last', 'end')) setEnd()
    return changes
  }
  // Its length may still be right: then an event with a duration, or without an end, stays one.
  const moved = placeOf({ ...event, ...changes })
  if (moved.lastDay !== values.last || moved.end !== values.end && !values.allDay) setEnd()
  return changes
}

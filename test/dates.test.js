import assert from 'node:assert/strict'
import test from 'node:test'
import { changesTo, newEvent, placeOf, placesOf, unknownZone } from '../src/dates.js'

// `npm test` runs this in two time zones, so nothing here may depend on one.
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
const event = (fields) => ({ uid: 'x', title: 'Trip', ...fields })
const at = (value, timezone) => ({ value, ...(timezone ? { timezone } : {}) })
const form = (fields) => ({
  name: 'Trip', location: '', notes: '', allDay: false,
  first: '2026-12-28', last: '2026-12-28', start: '09:00', end: '10:30', ...fields
})
/** What the form shows for an event, as in app.js. */
const shown = (e) => {
  const p = placeOf(e)
  return form({ name: e.title, first: p.first, last: p.lastDay, allDay: !p.start, start: p.start || '09:00', end: p.end || '10:00' })
}
const days = (e, until, changed) => placesOf(e, until, changed).places.map((p) => p.first)
const series = (rule, start, more) => event({ start: at(start), recurrence: { rules: [rule] }, ...more })

test('an instant falls on the day and time of this device', () => {
  const expected = {
    'Europe/Amsterdam': { first: '2026-12-29', start: '00:30', end: '01:30' },
    'America/Los_Angeles': { first: '2026-12-28', start: '15:30', end: '16:30' }
  }[zone]
  assert.ok(expected, 'run the tests with npm test')
  for (const [start, end] of [
    [at('2026-12-28T23:30:00Z'), at('2026-12-29T00:30:00Z')],
    [at('2026-12-28T18:30:00-05:00'), at('2026-12-28T19:30:00-05:00')],
    [at('2026-12-29T08:30:00', 'Asia/Tokyo'), at('2026-12-29T09:30:00', 'Asia/Tokyo')]
  ]) {
    const { first, start: from, end: to } = placeOf(event({ start, end }))
    assert.deepEqual({ first, start: from, end: to }, expected)
  }
})

test('all-day events and times without a zone are the same everywhere', () => {
  assert.deepEqual(placeOf(event({ start: at('2026-03-28'), end: at('2026-03-31') })),
    { first: '2026-03-28', last: '2026-03-30', lastDay: '2026-03-30' })
  assert.equal(placeOf(event({ start: at('2026-03-28') })).last, '2026-03-28')
  assert.equal(placeOf(event({ start: at('2026-03-28'), duration: 'P1W' })).last, '2026-04-03')
  const local = placeOf(event({ start: at('2026-03-28T22:00:00'), duration: 'P1DT2H' }))
  assert.deepEqual([local.start, local.last, local.lastDay, local.end], ['22:00', '2026-03-29', '2026-03-30', '00:00'])
})

test('a zone that the browser does not know is told, not guessed', () => {
  const odd = event({ start: at('2026-12-28T09:00:00', 'Office time') })
  assert.equal(unknownZone(odd), 'Office time')
  assert.equal(placeOf(odd).start, '09:00')
  assert.equal(unknownZone(event({ start: at('2026-12-28T09:00:00', 'Asia/Tokyo') })), undefined)
})

test('repeats keep the local time of the event through a clock change', () => {
  const weekly = event({ start: at('2026-10-19T09:00:00', 'Europe/Amsterdam'), duration: 'PT1H', recurrence: { rules: ['FREQ=WEEKLY'] } })
  const { places, complete } = placesOf(weekly, '2026-11-03')
  assert.equal(complete, true)
  assert.deepEqual(places.map((p) => p.start), zone === 'Europe/Amsterdam'
    ? ['09:00', '09:00', '09:00'] : ['00:00', '01:00', '00:00'])
})

test('repeats end where the rule says so', () => {
  assert.deepEqual(days(series('FREQ=DAILY;COUNT=2', '2026-12-28'), '2027-02-01'), ['2026-12-28', '2026-12-29'])
  // Until 10:00 in Tokyo on the 29th, given in UTC.
  assert.equal(days(event({ start: at('2026-12-28T10:00:00', 'Asia/Tokyo'), recurrence: { rules: ['FREQ=DAILY;UNTIL=20261229T010000Z'] } }), '2027-01-09').length, 2)
  // An end day without a time includes that day.
  assert.equal(days(series('FREQ=DAILY;UNTIL=20261229', '2026-12-28T10:00:00'), '2027-01-09').length, 2)
})

test('leaves out excluded and changed days, and adds extra ones', () => {
  const base = series('FREQ=DAILY;COUNT=4', '2026-12-28T10:00:00')
  base.recurrence.excludedDates = [at('2026-12-29T10:00:00')]
  base.recurrence.dates = [at('2027-01-05T10:00:00')]
  const changed = event({ start: at('2026-12-30T15:00:00'), recurrenceId: at('2026-12-30T10:00:00') })
  assert.deepEqual(days(base, '2027-01-31', [changed]), ['2026-12-28', '2026-12-31', '2027-01-05'])
  assert.deepEqual(days(base, '2027-01-01', [changed]), ['2026-12-28', '2026-12-31'])
})

test('a birthday on 29 February only shows in leap years', () => {
  assert.deepEqual(days(series('FREQ=YEARLY', '2024-02-29'), '2028-12-31'), ['2024-02-29', '2028-02-29'])
})

test('a rule that can not be expanded shows its first day and says so', () => {
  // ical.js 2.2.1 would never return from the first four.
  for (const rule of ['FREQ=DAILY;BYMONTHDAY=-1', 'FREQ=DAILY;INTERVAL=7;BYDAY=SU', 'FREQ=MONTHLY;BYMONTH=2;BYDAY=5SU',
    'FREQ=WEEKLY;BYDAY=MO;BYWEEKNO=1', 'FREQ=SECONDLY', 'FREQ=YEARLY;BYDAY=54MO']) {
    const { places, complete } = placesOf(series(rule, '2026-12-28'), '2027-12-31')
    assert.deepEqual([rule, complete, places.length], [rule, false, 1])
  }
})

test('a new event has the time zone of the device', () => {
  assert.deepEqual(newEvent(form({ name: ' <b>Trip</b> ', location: ' Home ' }), 'id'), {
    uid: 'id', title: '<b>Trip</b>', location: 'Home',
    start: at('2026-12-28T09:00:00', zone), end: at('2026-12-28T10:30:00', zone)
  })
  assert.deepEqual(newEvent(form({ allDay: true, last: '2026-12-30' }), 'id'),
    { uid: 'id', title: 'Trip', start: at('2026-12-28'), end: at('2026-12-31') })
  assert.equal(newEvent(form({ end: '09:00' }), 'id').end, undefined)
  assert.throws(() => newEvent(form({ name: ' ' }), 'id'), /title/)
  assert.throws(() => newEvent(form({ end: '08:00' }), 'id'), /ends before/)
})

test('saving without a change changes nothing, in every kind of time', () => {
  for (const e of [
    event({ start: at('2026-12-28T23:30:15Z'), end: at('2026-12-29T00:30:45Z') }),
    event({ start: at('2026-12-28T09:00:00', 'Asia/Tokyo'), duration: 'P1DT1H' }),
    event({ start: at('2026-12-28T22:00:00'), end: at('2026-12-29T00:00:00') }),
    event({ start: at('2026-12-28') }), event({ start: at('2026-12-28T09:00:00') })
  ]) assert.deepEqual(changesTo(e, shown(e), shown(e)), {})
})

test('gives only the changed fields, and undefined for an emptied one', () => {
  const e = event({ start: at('2026-12-28T09:00:00Z'), location: 'Home' }), before = { ...shown(e), location: 'Home' }
  assert.deepEqual(changesTo(e, before, { ...before, name: 'Walk', location: ' ' }), { title: 'Walk', location: undefined })
  assert.throws(() => changesTo(e, before, { ...before, name: '' }), /title/)
  const untitled = { ...e, title: undefined }, empty = { ...before, name: '' }
  assert.deepEqual(changesTo(untitled, empty, { ...empty, notes: 'x' }), { description: 'x' })
})

test('a changed time keeps the zone or the UTC of the event', () => {
  const moved = (e) => { const v = shown(e); return changesTo(e, v, { ...v, first: '2026-12-20', last: '2026-12-20', start: '12:00', end: '13:00' }) }
  const noon = new Date('2026-12-20T12:00').getTime()
  const tokyo = moved(event({ start: at('2026-12-28T09:00:00', 'Asia/Tokyo'), end: at('2026-12-28T10:00:00', 'Asia/Tokyo') }))
  assert.equal(tokyo.start.timezone, 'Asia/Tokyo')
  assert.equal(Date.parse(tokyo.start.value + '+09:00'), noon)
  assert.equal(Date.parse(tokyo.end.value + '+09:00'), noon + 3600000)
  const utc = moved(event({ start: at('2026-12-28T09:00:00Z'), end: at('2026-12-28T10:00:00Z') }))
  assert.equal(utc.start.value, new Date(noon).toISOString().slice(0, 19) + 'Z')
  assert.deepEqual(moved(event({ start: at('2026-12-28T09:00:00'), duration: 'PT1H' })), { start: at('2026-12-20T12:00:00') })
})

test('a new length replaces a duration, and a new kind of event both times', () => {
  const e = event({ start: at('2026-12-28T09:00:00'), duration: 'PT1H' }), before = shown(e)
  assert.deepEqual(changesTo(e, before, { ...before, end: '12:00' }), { end: at('2026-12-28T12:00:00'), duration: undefined })
  assert.deepEqual(changesTo(e, before, { ...before, allDay: true }),
    { start: at('2026-12-28'), end: at('2026-12-29'), duration: undefined })
  const day = event({ start: at('2026-12-28') }), dayBefore = shown(day)
  assert.deepEqual(changesTo(day, dayBefore, { ...dayBefore, allDay: false }),
    { start: at('2026-12-28T09:00:00', zone), end: at('2026-12-28T10:00:00', zone) })
  assert.deepEqual(changesTo(day, dayBefore, { ...dayBefore, last: '2026-12-29' }), { end: at('2026-12-30') })
})

test('the dates of a repeating event can not be changed', () => {
  const e = series('FREQ=DAILY', '2026-12-28T09:00:00'), before = shown(e)
  assert.deepEqual(changesTo(e, before, { ...before, name: 'Walk' }), { title: 'Walk' })
  assert.throws(() => changesTo(e, before, { ...before, first: '2026-12-27' }), /repeating/)
})

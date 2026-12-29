import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { openEvents } from '../src/storage.js'

/** The part of a browser's localStorage that the app uses. */
const kept = new Map()
globalThis.localStorage = {
  getItem: key => kept.get(key) ?? null,
  setItem: (key, value) => { kept.set(key, value) },
  removeItem: key => { kept.delete(key) }
}

const RemoteStorage = createRequire(import.meta.url)('remotestoragejs')
const { Calendar, nativeSession } = new Function(readFileSync(new URL('../vendor/data-modules-85baf0b.js', import.meta.url), 'utf8') +
  ';return PonderSourceModules')()

const root = 'https://pod.example/', webId = root + 'profile/card#me'
const ICAL = 'http://www.w3.org/2002/12/cal/ical#', solid = 'http://www.w3.org/ns/solid/terms#'

/** The documents of a Pod with a private type index, behind the fetch of a session. */
function fakePod(documents = {}) {
  let version = 0
  const etags = {}
  const pod = {
    status: 200, offline: false,
    documents: {
      [root + 'profile/card']: `<#me> <${solid}privateTypeIndex> </private.ttl> .`,
      [root + 'private.ttl']: `<> a <${solid}TypeIndex> . <#r> <${solid}forClass> <${ICAL}Vevent> ; <${solid}instanceContainer> </agenda/> .`,
      ...documents
    },
    get events() { return Object.keys(pod.documents).filter(name => name.startsWith(root + 'agenda/')) },
    async fetch(url, { method = 'GET', body } = {}) {
      if (pod.offline) throw new TypeError('Failed to fetch')
      if (pod.status !== 200) return new Response(null, { status: pod.status })
      if (method === 'PUT') { pod.documents[url] = body; etags[url] = ++version; return new Response(null, { status: 201 }) }
      if (method === 'DELETE') { delete pod.documents[url]; return new Response(null, { status: 205 }) }
      const text = url.endsWith('/')
        ? Object.keys(pod.documents).filter(name => name.startsWith(url)).map(name => `<${url}> <http://www.w3.org/ns/ldp#contains> <${name}> .`).join('\n')
        : pod.documents[url]
      return text === undefined ? new Response(null, { status: 404 }) : new Response(text, { headers: { ETag: `"${etags[url] || 0}"` } })
    }
  }
  return pod
}

/** Just enough of the store that rs.js gives for Atomic. */
function fakeAtomic() {
  const core = 'https://atomicdata.dev/properties/', rows = new Map()
  const resource = (subject, values) => ({
    subject, get: name => values[name], async set(name, value) { values[name] = value }, async remove(name) { delete values[name] },
    async save() { rows.set(subject, this) }, async destroy() { rows.delete(subject) }
  })
  return {
    rows,
    query: async ({ property, value, page }) => page ? []
      : [...rows.values()].filter(row => [row.get(property)].flat().includes(value)).map(row => row.subject),
    async getResource(subject) {
      if (!rows.has(subject)) throw Object.assign(new Error('not found'), { type: 'NotFound' })
      return rows.get(subject)
    },
    newResource: async ({ parent, isA, propVals }) =>
      resource('did:ad:' + crypto.randomUUID(), { [core + 'parent']: parent, [core + 'isA']: isA, ...propVals })
  }
}

/** What a browser keeps in IndexedDB. Pages of the same `device` share it. */
const newDevice = () => ({ accounts: {}, storage: fakeLocalStorage() })
function fakeLocalStorage() {
  const items = {}
  return { getItem: name => items[name] ?? null, setItem(name, value) { items[name] = value }, removeItem(name) { delete items[name] } }
}
function keepFor(accounts) {
  return account => {
    const entries = accounts[account] ||= new Map()
    return {
      all: async () => structuredClone([...entries.values()]),
      get: async id => structuredClone(entries.get(id)),
      async change(id, update) {
        const next = update(structuredClone(entries.get(id)))
        if (next) entries.set(id, structuredClone(next))
        else entries.delete(id)
        return structuredClone(next)
      }
    }
  }
}

/** A real remoteStorage.js that keeps its data in memory. `connect` plays the login. */
async function start({ backend = 'solid', device = newDevice() } = {}) {
  kept.clear()
  const remoteStorage = new RemoteStorage({ modules: [Calendar] })
  remoteStorage.access.claim('calendar', 'rw')
  remoteStorage.caching.enable('/calendar/events/')
  await new Promise(resolve => remoteStorage.on('ready', resolve))
  const handlers = {}, conflicts = []
  let pod
  const client = {
    scope: path => remoteStorage.scope(path), calendar: remoteStorage.calendar, backend, connected: false,
    on(name, handler) { (handlers[name] ||= []).push(handler) },
    removeEventListener() {},
    solid: { getPodURL: () => root, getSession: () => ({ fetch: (...request) => pod.fetch(...request), info: { webId, isLoggedIn: true } }) },
    atomic: { getNativeConnection: async () => ({ backend: 'atomic', parent: 'did:ad:app', store: pod }) }
  }
  const store = openEvents(client, {
    nativeSession, onChange() {}, onConflict: title => conflicts.push(title), keepFor: keepFor(device.accounts), storage: device.storage
  })
  const emit = name => Promise.all((handlers[name] || []).map(handler => handler()))
  return {
    store, remoteStorage, conflicts,
    async connect(to) { pod = to; client.connected = true; await emit('connected') },
    async disconnect() { client.connected = false; await emit('disconnected') }
  }
}

const event = { uid: 'x', title: 'Trip', location: 'Home', start: { value: '2026-12-28' } }
const meeting = { uid: 'm', title: 'Meeting', start: { value: '2026-12-28T09:00:00', timezone: 'Europe/Amsterdam' }, end: { value: '2026-12-28T10:00:00', timezone: 'Europe/Amsterdam' } }
/** A time that belongs to no time zone. */
const floating = { uid: 'f', title: 'Floating', start: { value: '2026-12-28T09:00:00' } }
const titles = async store => (await store.list()).map(item => [item.source, item.event.title])
const native = async store => (await store.list()).filter(item => item.source === 'native')

test('keeps events in this browser, and removes an emptied field', async () => {
  const { store } = await start()
  await store.create({ ...event, theirs: 'kept' })
  await store.update((await store.list())[0], { location: undefined, title: 'Walk' })
  const [item] = await store.list()
  assert.equal(item.event.title, 'Walk')
  assert.equal(item.event.theirs, 'kept')
  assert.ok(!('location' in item.event))
  assert.equal(store.status.backend, undefined)
  await store.remove(item)
  assert.deepEqual(await store.list(), [])
})

test('one broken document does not hide the others', async () => {
  const { store, remoteStorage } = await start()
  await store.create(event)
  await remoteStorage.scope('/calendar/events/').storeFile('application/json', 'odd.json', '{"title":"no start"}')
  assert.deepEqual(await titles(store), [['json', 'Trip']])
})

test('shows the events of a Pod next to those of before, and writes each back where it came from', async () => {
  const { store, connect, disconnect } = await start()
  await store.create({ ...event, title: 'Before' })
  const theirs = root + 'agenda/other.ttl'
  const pod = fakePod({ [theirs]: `<#e> a <${ICAL}Vevent> ; <${ICAL}uid> "o" ; <${ICAL}summary> "Theirs" ; <${ICAL}dtstart> "2026-12-28T09:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime> ; <${ICAL}organizer> <https://them.example/#me> .` })
  await connect(pod)
  assert.deepEqual(await titles(store), [['json', 'Before'], ['native', 'Theirs']])

  const [before, other] = await store.list()
  await store.update(before, { title: 'Before, changed' })
  await store.update(other, { title: 'Theirs, changed' })
  await store.create({ ...event, title: 'New' })
  await store.sync()
  assert.match(pod.documents[theirs], /Theirs, changed/)
  assert.match(pod.documents[theirs], /organizer/)
  const made = pod.events.filter(name => name !== theirs)
  assert.equal(made.length, 1, 'a new event goes to the folder in the private type index')
  assert.deepEqual(await titles(store), [['json', 'Before, changed'], ['native', 'Theirs, changed'], ['native', 'New']])

  await store.remove((await store.list())[2])
  await store.sync()
  assert.equal(pod.documents[made[0]], undefined)
  await disconnect()
  assert.deepEqual(await titles(store), [['json', 'Before, changed']])
})

test('an event that was read back does not look changed', async () => {
  const { store, connect } = await start()
  const pod = fakePod()
  await connect(pod)
  await store.create(meeting)
  await store.sync()
  const document = pod.documents[pod.events[0]]
  await store.sync()
  const [item] = await store.list()
  assert.ok(!item.unsent && !item.error)
  assert.deepEqual(item.event, meeting)
  assert.equal(pod.documents[pod.events[0]], document)
})

test('works without a connection, also after opening the page again', async () => {
  const device = newDevice(), pod = fakePod()
  const first = await start({ device })
  await first.connect(pod)
  pod.offline = true
  await first.store.create(meeting)
  await first.store.sync()
  assert.equal(first.store.status.unsent, 1)
  assert.match(first.store.status.error, /fetch/)
  first.store.close()

  const second = await start({ device })
  assert.deepEqual(await titles(second.store), [['native', 'Meeting']])
  await second.store.update((await second.store.list())[0], { title: 'Meeting, moved' })
  pod.offline = false
  await second.connect(pod)
  assert.equal(second.store.status.unsent, 0)
  assert.equal(pod.events.length, 1)
  assert.match(pod.documents[pod.events[0]], /Meeting, moved/)
})

test('says what was not saved when someone disconnects, and saves it the next time', async () => {
  const { store, connect, disconnect } = await start()
  const pod = fakePod()
  await connect(pod)
  pod.offline = true
  await store.create(meeting)
  await store.sync()
  await disconnect()
  assert.equal(store.status.left, 1)
  assert.deepEqual(await titles(store), [])
  pod.offline = false
  await connect(pod)
  assert.equal(store.status.left, 0)
  assert.equal(pod.events.length, 1)
})

test('counts a deletion that was not sent', async () => {
  const { store, connect, disconnect } = await start()
  const pod = fakePod()
  await connect(pod)
  await store.create(meeting)
  await store.sync()
  pod.offline = true
  await store.remove((await store.list())[0])
  await store.sync()
  assert.equal(store.status.unsent, 1)
  await disconnect()
  assert.equal(store.status.left, 1)
})

test('both versions stay when two devices change the time, and the second one is an event of its own', async () => {
  const pod = fakePod()
  const one = await start(), two = await start()
  await one.connect(pod)
  await one.store.create(meeting)
  await one.store.sync()
  await two.connect(pod)
  // Only the start here, and only the end there: together that would be another time.
  await one.store.update((await one.store.list())[0], { start: { value: '2026-12-28T09:30:00', timezone: 'Europe/Amsterdam' } })
  await two.store.update((await two.store.list())[0], { end: { value: '2026-12-28T09:15:00', timezone: 'Europe/Amsterdam' } })
  await one.store.sync()
  await two.store.sync()
  assert.deepEqual(two.conflicts, ['Meeting'])
  const items = await native(two.store)
  assert.deepEqual(items.map(item => [item.event.start.value.slice(11, 16), item.event.end.value.slice(11, 16)]).sort(), [['09:00', '09:15'], ['09:30', '10:00']])
  assert.equal(new Set(items.map(item => item.event.uid)).size, 2)
  // Different fields go together.
  await one.store.sync()
  const same = store => native(store).then(list => list.find(item => item.event.uid === 'm'))
  await one.store.update(await same(one.store), { title: 'Talk' })
  await two.store.update(await same(two.store), { location: 'Hall' })
  await one.store.sync()
  await two.store.sync()
  const merged = (await same(two.store)).event
  assert.deepEqual([merged.title, merged.location], ['Talk', 'Hall'])
})

test('an event that can not be deleted comes back', async () => {
  const { store, connect } = await start()
  const pod = fakePod({ [root + 'agenda/a.ttl']: `<#e> a <${ICAL}Vevent> ; <${ICAL}summary> "A" ; <${ICAL}dtstart> "2026-12-28" . <#other> <${ICAL}summary> "B" .` })
  await connect(pod)
  await store.remove((await store.list())[0])
  assert.deepEqual(await titles(store), [])
  await store.sync()
  assert.deepEqual(await titles(store), [['native', 'A']])
  assert.match((await store.list())[0].error, /other data/)
})

test('a refused change says why, and can be undone', async () => {
  const { store, connect } = await start()
  const pod = fakePod()
  await connect(pod)
  await store.create(meeting)
  await store.sync()
  const fetch = pod.fetch
  pod.fetch = async (url, options = {}) => options.method === 'PUT' ? new Response(null, { status: 403 }) : fetch(url, options)
  await store.update((await store.list())[0], { title: 'Refused' })
  await store.sync()
  const [item] = await store.list()
  assert.equal(item.event.title, 'Refused')
  assert.ok(item.error && item.unsent && item.saved)
  await store.undo(item)
  const [after] = await store.list()
  assert.deepEqual([after.event.title, after.unsent, after.error], ['Meeting', false, undefined])
})

test('a login that ended does not look like an empty calendar', async () => {
  const { store, connect } = await start()
  const pod = fakePod({ [root + 'agenda/a.ttl']: `<#e> a <${ICAL}Vevent> ; <${ICAL}summary> "A" ; <${ICAL}dtstart> "2026-12-28" .`, [root + 'agenda/b.ttl']: 'broken' })
  await connect(pod)
  assert.deepEqual(await titles(store), [['native', 'A']])
  assert.equal(store.status.skipped, 1)
  pod.status = 401
  await store.sync()
  assert.match(store.status.error, /login has ended/)
  assert.deepEqual(await titles(store), [['native', 'A']])
})

test('moves the events of before, and keeps what the storage can not hold', async () => {
  const { store, connect } = await start()
  await store.create(meeting)
  await store.create({ ...event, uid: 'odd', title: 'Odd', theirs: 'a field of another app' })
  await store.create({ ...event, uid: 's', title: 'Series', recurrence: { rules: ['FREQ=DAILY;COUNT=3'] } })
  await store.create({ ...event, uid: 's', title: 'Changed day', recurrenceId: { value: '2026-12-29' }, start: { value: '2026-12-30' } })
  const pod = fakePod()
  await connect(pod)
  const { moved, stayed } = await store.moveAll()
  assert.equal(moved, 3)
  assert.deepEqual(stayed.map(({ title }) => title), ['Odd'])
  assert.match(stayed[0].reason, /can’t keep “theirs”/)
  assert.deepEqual((await titles(store)).sort(), [['json', 'Odd'], ['native', 'Changed day'], ['native', 'Meeting'], ['native', 'Series']])
  assert.equal(pod.events.length, 3)
})

test('moves nothing without a connection', async () => {
  const { store, connect } = await start()
  await store.create(meeting)
  const pod = fakePod()
  await connect(pod)
  pod.offline = true
  const { moved, stayed } = await store.moveAll()
  assert.deepEqual([moved, stayed.length], [0, 1])
  assert.deepEqual(await titles(store), [['json', 'Meeting']])
})

test('Atomic keeps the uid of an event and the name of its time zone', async () => {
  const { store, connect } = await start({ backend: 'atomic' })
  const atomic = fakeAtomic()
  await connect(atomic)
  await store.create(meeting)
  await store.sync()
  let [item] = await store.list()
  assert.ok(!item.unsent && !item.error)
  assert.deepEqual(item.event, meeting)
  await store.update(item, { title: 'Talk', start: { value: '2026-12-28T08:00:00', timezone: 'Europe/Amsterdam' } })
  await store.sync();
  [item] = await store.list()
  assert.deepEqual(item.event, { ...meeting, title: 'Talk', start: { value: '2026-12-28T08:00:00', timezone: 'Europe/Amsterdam' } })
  assert.ok(!item.unsent && !item.error)
  // A time that belongs to no zone would become that of whoever saves it.
  await assert.rejects(store.create({ ...meeting, start: { value: '2026-12-28T09:00:00' } }), /no time zone/)
  await assert.rejects(store.create({ ...event, recurrenceId: { value: '2026-12-28' } }), /changed day/)
})

test('Atomic keeps the moment of an event for which it can not keep the time zones', async () => {
  const amsterdam = value => ({ value, timezone: 'Europe/Amsterdam' })
  const cases = {
    'no length': [{ start: meeting.start, end: meeting.start }, '2026-12-28T09:00:00+01:00', '2026-12-28T09:00:00+01:00'],
    'ends before it starts': [{ start: meeting.start, end: amsterdam('2026-12-28T08:00:00') }, '2026-12-28T09:00:00+01:00', '2026-12-28T08:00:00+01:00'],
    'no length, in two zones': [{ start: meeting.start, end: { value: '2026-12-28T03:00:00', timezone: 'America/New_York' } }, '2026-12-28T09:00:00+01:00', '2026-12-28T03:00:00-05:00'],
    'zone at the start only': [{ start: meeting.start, end: { value: '2026-12-28T09:00:00Z' } }, '2026-12-28T09:00:00+01:00', '2026-12-28T09:00:00Z'],
    'zone at the end only': [{ start: { value: '2026-12-28T08:00:00Z' }, end: meeting.end }, '2026-12-28T08:00:00Z', '2026-12-28T10:00:00+01:00'],
    'skipped by the clock change': [{ start: amsterdam('2026-03-29T02:30:00'), end: amsterdam('2026-03-29T04:00:00') }, '2026-03-29T03:30:00+02:00', '2026-03-29T04:00:00+02:00'],
    'no end': [{ start: meeting.start }, meeting.start],
    'two zones': [{ start: meeting.start, end: { value: '2026-12-28T05:00:00', timezone: 'America/New_York' } }, meeting.start, { value: '2026-12-28T05:00:00', timezone: 'America/New_York' }]
  }
  const { store, connect } = await start({ backend: 'atomic' })
  for (const [title, [times]] of Object.entries(cases)) await store.create({ uid: title, title, ...times })
  await connect(fakeAtomic())
  // Moving reads each one back and compares it.
  assert.deepEqual(await store.moveAll(), { moved: Object.keys(cases).length, stayed: [] })
  for (const { event } of await store.list()) {
    const [, from, to] = cases[event.uid]
    const time = value => typeof value === 'string' ? { value } : value
    assert.deepEqual([event.start, event.end], [time(from), time(to)], event.uid)
  }
})

test('an event in Atomic that loses its length and gets it back', async () => {
  const { store, connect } = await start({ backend: 'atomic' })
  await connect(fakeAtomic())
  await store.create(meeting)
  await store.sync()
  const change = async changes => {
    await store.update((await store.list())[0], changes)
    await store.sync()
    const [{ event, unsent, error }] = await store.list()
    assert.ok(!unsent && !error)
    return event
  }
  const moment = { value: '2026-12-28T09:00:00+01:00' }
  assert.deepEqual(await change({ end: meeting.start }), { ...meeting, start: moment, end: moment })
  assert.deepEqual(await change({ end: { value: '2026-12-28T10:00:00+01:00' } }), { ...meeting, start: moment, end: { value: '2026-12-28T10:00:00+01:00' } })
})

test('a row in Atomic without a uid has its address as uid', async () => {
  const ontology = 'https://ontola.github.io/atomic-plugins/ontology/', term = ontology + 'properties/atomic-calendar-'
  const sourceId = 'https://atomicdata.dev/work/v1/source-id'
  const atomic = fakeAtomic()
  for (const name of ['Changed', 'Deleted']) {
    await (await atomic.newResource({ parent: 'did:ad:table', isA: [ontology + 'classes/event-v1'], propVals: {
      'https://atomicdata.dev/properties/name': name, [term + 'day']: '2026-12-28',
      [term + 'start']: '2026-12-28T09:00:00+01:00', [term + 'end']: '2026-12-28T10:00:00+01:00' } })).save()
  }
  const [changed, deleted] = atomic.rows.keys()
  const device = newDevice(), { store, connect } = await start({ backend: 'atomic', device })
  await connect(atomic)
  const event = { uid: changed, title: 'Changed', start: { value: '2026-12-28T09:00:00+01:00' }, end: { value: '2026-12-28T10:00:00+01:00' } }
  assert.deepEqual((await store.list()).map(item => item.event), [event, { ...event, uid: deleted, title: 'Deleted' }])
  // The copy on a device from before had no uid either, so a deletion that waits there is still sent.
  const [entries] = Object.values(device.accounts)
  assert.ok([...entries.values()].every(({ base }) => !('uid' in base)))
  await store.remove((await store.list())[1])
  await store.update((await store.list())[0], { title: 'New title', start: { value: '2026-12-28T08:00:00+01:00' } })
  await store.sync()
  assert.deepEqual((await store.list()).map(item => [item.event, item.unsent, item.error]),
    [[{ ...event, title: 'New title', start: { value: '2026-12-28T08:00:00+01:00' } }, false, undefined]])
  assert.deepEqual([...atomic.rows.keys()], [changed])
  assert.equal(atomic.rows.get(changed).get(sourceId), undefined)
})

test('moves to Atomic only what keeps its time, and a series with its changed days or not at all', async () => {
  const { store, connect } = await start({ backend: 'atomic' })
  const rules = ['FREQ=DAILY;COUNT=3']
  await store.create(meeting)
  await store.create(floating)
  // The same but for the uid.
  await store.create({ ...meeting, uid: 'm2' })
  await store.create({ ...meeting, uid: 'r', title: 'Repeats', recurrence: { rules } })
  await store.create({ ...event, uid: 's', title: 'Series', recurrence: { rules } })
  await store.create({ ...event, uid: 's', title: 'Changed day', recurrenceId: { value: '2026-12-29' }, start: { value: '2026-12-30' } })
  await store.create({ ...floating, uid: 'u', title: 'Floating series', recurrence: { rules } })
  const atomic = fakeAtomic()
  await connect(atomic)
  const { moved, stayed } = await store.moveAll()
  assert.equal(moved, 3)
  assert.deepEqual(stayed.map(({ title }) => title).sort(), ['Changed day', 'Floating', 'Floating series', 'Series'])
  await store.sync()
  const events = Object.fromEntries((await native(store)).map(({ event }) => [event.uid, event]))
  assert.deepEqual(events, { m: meeting, m2: { ...meeting, uid: 'm2' }, r: { ...meeting, uid: 'r', title: 'Repeats', recurrence: events.r.recurrence } })
  assert.deepEqual(events.r.recurrence.rules, rules)
})

test('remembers an edit that another device replaced, and saves it again', async () => {
  const { store, remoteStorage } = await start()
  await store.create({ ...event, title: 'Mine' })
  const client = remoteStorage.scope('/calendar/events/')
  const [path] = Object.keys(await client.getListing('', false))
  const mine = await client.getObject(path, false)
  const now = { ...mine, title: 'Theirs' }
  await client.storeObject('event', path, now)
  // What rs.js emits when both devices changed the document.
  remoteStorage.local._emit('change', { path: '/calendar/events/' + path, origin: 'conflict', oldValue: mine, newValue: now })

  const [edit] = store.replaced.list()
  assert.deepEqual(edit.changes, [{ label: 'Title', mine: 'Mine', now: 'Theirs' }])
  await store.replaced.restore(edit.path)
  assert.deepEqual((await store.list()).map(({ event }) => event.title), ['Mine'])
  assert.deepEqual(store.replaced.list(), [])
})

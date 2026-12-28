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
const { Calendar } = new Function(readFileSync(new URL('../vendor/data-modules-4e1a78a.js', import.meta.url), 'utf8') +
  ';return PonderSourceModules')()

const root = 'https://pod.example/', webId = root + 'profile/card#me'
const ICAL = 'http://www.w3.org/2002/12/cal/ical#', solid = 'http://www.w3.org/ns/solid/terms#'

/** The documents of a Pod with a private type index, behind the fetch of a session. */
function fakePod(documents = {}) {
  const pod = {
    status: 200,
    documents: {
      [root + 'profile/card']: `<#me> <${solid}privateTypeIndex> </private.ttl> .`,
      [root + 'private.ttl']: `<> a <${solid}TypeIndex> . <#r> <${solid}forClass> <${ICAL}Vevent> ; <${solid}instanceContainer> </agenda/> .`,
      ...documents
    },
    async fetch(url, { method = 'GET', body } = {}) {
      if (pod.status !== 200) return new Response(null, { status: pod.status })
      if (method === 'PUT') { pod.documents[url] = body; return new Response(null, { status: 201 }) }
      if (method === 'DELETE') { delete pod.documents[url]; return new Response(null, { status: 205 }) }
      const text = url.endsWith('/')
        ? Object.keys(pod.documents).filter(name => name.startsWith(url)).map(name => `<${url}> <http://www.w3.org/ns/ldp#contains> <${name}> .`).join('\n')
        : pod.documents[url]
      return text === undefined ? new Response(null, { status: 404 }) : new Response(text, { headers: { ETag: `"${text.length}"` } })
    }
  }
  return pod
}

/** A real remoteStorage.js that keeps its data in memory. `connect` plays the login of a Pod. */
async function start() {
  kept.clear()
  const remoteStorage = new RemoteStorage({ modules: [Calendar] })
  remoteStorage.access.claim('calendar', 'rw')
  remoteStorage.caching.enable('/calendar/events/')
  await new Promise(resolve => remoteStorage.on('ready', resolve))
  const handlers = {}
  let changed = () => {}
  const store = openEvents({
    scope: path => remoteStorage.scope(path), calendar: remoteStorage.calendar, backend: 'solid', connected: false,
    on: (name, handler) => { handlers[name] = handler },
    solid: { getPodURL: () => root, getSession: () => ({ fetch: (...request) => pod.fetch(...request), info: { webId } }) }
  }, () => changed())
  let pod
  const settled = async () => { while (store.status.loading) await new Promise(resolve => { changed = resolve }) }
  return {
    store, settled, remoteStorage,
    connect: async to => { pod = to; handlers.connected(); await settled() },
    disconnect: () => handlers.disconnected()
  }
}

const event = { uid: 'x', title: 'Trip', location: 'Home', start: { value: '2026-12-28' } }
const titles = async store => (await store.list()).map(item => [item.source, item.event.title])

test('keeps events in this browser, and removes an emptied field', async () => {
  const { store } = await start()
  await store.create({ ...event, theirs: 'kept' })
  await store.update((await store.list())[0], { location: undefined, title: 'Walk' })
  const [item] = await store.list()
  assert.equal(item.event.title, 'Walk')
  assert.equal(item.event.theirs, 'kept')
  assert.ok(!('location' in item.event))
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
  assert.deepEqual(await titles(store), [['json', 'Before'], ['pod', 'Theirs']])

  const [before, other] = await store.list()
  await store.update(before, { title: 'Before, changed' })
  await store.update(other, { title: 'Theirs, changed' })
  assert.match(pod.documents[theirs], /Theirs, changed/)
  assert.match(pod.documents[theirs], /organizer/)

  await store.create({ ...event, title: 'New' })
  const made = Object.keys(pod.documents).filter(name => name.startsWith(root + 'agenda/') && name !== theirs)
  assert.equal(made.length, 1, 'a new event goes to the folder in the private type index')
  assert.deepEqual(await titles(store), [['json', 'Before, changed'], ['pod', 'Theirs, changed'], ['pod', 'New']])

  await store.remove((await store.list())[2])
  assert.equal(pod.documents[made[0]], undefined)
  disconnect()
  assert.deepEqual(await titles(store), [['json', 'Before, changed']])
})

test('a login that ended does not look like an empty calendar', async () => {
  const { store, connect, settled } = await start()
  const pod = fakePod({ [root + 'agenda/a.ttl']: `<#e> a <${ICAL}Vevent> ; <${ICAL}summary> "A" ; <${ICAL}dtstart> "2026-12-28" .`, [root + 'agenda/b.ttl']: 'broken' })
  await connect(pod)
  assert.deepEqual(await titles(store), [['pod', 'A']])
  assert.equal(store.status.skipped, 1)
  pod.status = 401
  store.refresh()
  await settled()
  assert.match(store.status.error, /login has ended/)
  assert.deepEqual(await titles(store), [['pod', 'A']])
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

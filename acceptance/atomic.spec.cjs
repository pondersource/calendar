// Events as rows on Atomic. The stand-in for rs.js has no Atomic, so this test
// gives it one: a store that keeps its rows here, in the test.
const { test: base, expect } = require('@playwright/test');
const { fixtures } = require('./rs-stub/playwright.cjs');

const test = base.extend(fixtures);

const CORE = 'https://atomicdata.dev/properties/';
const TERM = 'https://ontola.github.io/atomic-plugins/ontology/properties/atomic-calendar-';
const EVENT = 'https://ontola.github.io/atomic-plugins/ontology/classes/event-v1';
const SOURCE_ID = 'https://atomicdata.dev/work/v1/source-id';

/** Runs in the page, before the app. */
function addAtomic() {
  const call = (...request) => globalThis.__atomicCall(...request);
  const resource = (subject, values) => ({
    subject,
    get: name => values[name],
    async set(name, value) { values[name] = value; },
    async remove(name) { delete values[name]; },
    async save() { await call('save', subject, values); return 'persisted'; },
    async destroy() { await call('destroy', subject); },
  });
  const store = {
    async query({ property, value, page }) { return page ? [] : call('query', property, value); },
    async getResource(subject) {
      const values = await call('get', subject);
      if (!values) throw Object.assign(new Error('not found'), { type: 'NotFound' });
      return resource(subject, values);
    },
    async newResource({ parent, isA, propVals }) {
      const core = 'https://atomicdata.dev/properties/';
      return resource('did:ad:' + crypto.randomUUID(), { [core + 'parent']: parent, [core + 'isA']: isA, ...propVals });
    },
  };
  let remoteStorage;
  Object.defineProperty(globalThis, '__rsStub', {
    get: () => remoteStorage,
    set(made) {
      remoteStorage = made;
      made.atomic = { getNativeConnection: async () => ({ backend: 'atomic', parent: 'did:ad:app', store }) };
    },
  });
}

/** Connects the page with an Atomic drive that has these rows. */
async function connectAtomic(page, storage, rows) {
  for (const device of storage.devices) device.session = device.login('atomic');
  await page.exposeFunction('__atomicCall', (action, ...args) => {
    const [subject, values] = args;
    if (action === 'query') return [...rows].filter(([, row]) => [row[args[0]]].flat().includes(args[1])).map(([id]) => id);
    if (action === 'get') return rows.get(subject) || null;
    if (action === 'save') rows.set(subject, values);
    if (action === 'destroy') rows.delete(subject);
    return null;
  });
  await page.addInitScript(addAtomic);
  await page.clock.setFixedTime('2026-09-14T08:00:00+02:00');
  await page.goto('/');
}

const button = (page, name) => page.getByRole('button', { name, exact: true });
const event = (page, title) => page.locator('.event').filter({ hasText: title });
const row = (rows, title) => [...rows.values()].find(values => values[CORE + 'name'] === title && values[CORE + 'isA'].includes(EVENT));
const amsterdam = value => ({ value, timezone: 'Europe/Amsterdam' });

async function change(page, title, fields) {
  await event(page, title).getByRole('button', { name: title }).click();
  for (const [label, value] of Object.entries(fields)) await page.getByLabel(label, { exact: true }).fill(value);
  await button(page, 'Save').click();
  await expect(page.getByRole('dialog')).toBeHidden();
}

test('an event moves to Atomic with its uid and the name of its time zone, and keeps them', async ({ page, storage }) => {
  const rows = new Map();
  await storage.write('/calendar/events/dentist.json', {
    uid: 'dentist', title: 'Dentist', start: amsterdam('2026-09-14T09:00:00'), end: amsterdam('2026-09-14T09:30:00'),
  });
  // Atomic can't keep the name of the zone of an event that ends when it starts, but it does keep the moment.
  await storage.write('/calendar/events/reminder.json', {
    uid: 'reminder', title: 'Reminder', start: amsterdam('2026-09-14T11:00:00'), end: amsterdam('2026-09-14T11:00:00'),
  });
  await connectAtomic(page, storage, rows);
  await page.getByRole('button', { name: /^Move/ }).click();
  await expect.poll(() => storage.paths()).toEqual([]);
  const moved = row(rows, 'Dentist');
  expect(moved).toMatchObject({ [SOURCE_ID]: 'dentist', [TERM + 'start']: '2026-09-14T09:00:00+02:00' });
  expect(moved[TERM + 'recurrence'].event.start.timeZone).toBe('Europe/Amsterdam');

  expect(row(rows, 'Reminder')).toMatchObject({
    [SOURCE_ID]: 'reminder', [TERM + 'start']: '2026-09-14T11:00:00+02:00', [TERM + 'end']: '2026-09-14T11:00:00+02:00',
  });
  expect(row(rows, 'Reminder')).not.toHaveProperty([TERM + 'recurrence']);

  await change(page, 'Dentist', { Start: '10:00' });
  await expect.poll(() => row(rows, 'Dentist')).toMatchObject({
    [SOURCE_ID]: 'dentist', [TERM + 'start']: '2026-09-14T10:00:00+02:00', [TERM + 'end']: '2026-09-14T10:30:00+02:00',
  });
  expect(row(rows, 'Dentist')[TERM + 'recurrence'].event.start.timeZone).toBe('Europe/Amsterdam');

  // An event that the form gives no length has no end, and keeps its zone too.
  await change(page, 'Dentist', { End: '10:00' });
  await expect.poll(() => row(rows, 'Dentist')).not.toHaveProperty([TERM + 'end']);
  expect(row(rows, 'Dentist')[TERM + 'recurrence'].event.start.timeZone).toBe('Europe/Amsterdam');
  await page.reload();
  await expect(event(page, 'Dentist')).toContainText('10:00');
  await expect(event(page, 'Dentist')).not.toContainText('could not be saved');
  await expect(event(page, 'Reminder')).toContainText('11:00');
});

test('a row that was saved in Atomic without a uid can be changed and deleted', async ({ page, storage }) => {
  const old = 'did:ad:old';
  const rows = new Map([[old, {
    [CORE + 'parent']: 'did:ad:table', [CORE + 'isA']: [EVENT], [CORE + 'name']: 'Lunch', [TERM + 'day']: '2026-09-14',
    [TERM + 'start']: '2026-09-14T12:00:00+02:00', [TERM + 'end']: '2026-09-14T13:00:00+02:00',
  }]]);
  await connectAtomic(page, storage, rows);
  await change(page, 'Lunch', { Title: 'Late lunch', Start: '13:00' });
  await expect.poll(() => rows.get(old)).toMatchObject({ [CORE + 'name']: 'Late lunch', [TERM + 'start']: '2026-09-14T13:00:00+02:00' });
  expect(rows.get(old)).not.toHaveProperty([SOURCE_ID]);
  page.once('dialog', dialog => dialog.accept());
  await event(page, 'Late lunch').getByRole('button', { name: 'Delete' }).click();
  await expect.poll(() => rows.size).toBe(0);
});

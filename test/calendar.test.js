import assert from 'node:assert/strict';
import test from 'node:test';
import {addDays, appTable, eventFrom, instant, span} from '../atomic/calendar-0.1.0.js';
import {fakeStore} from './fake-store.js';

process.env.TZ = 'Europe/Amsterdam';
const prefix = 'calendar-event/v1:';
const names = ['day', 'end-day', 'all-day', 'start', 'end', 'location', 'notes'].map(name => 'atomic-calendar-' + name);
const values = {name: 'Trip', first: '2026-12-28', last: '2026-12-28', start: '09:00', end: '10:30', location: '', notes: ''};

test('adds days across months and clock changes', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-28', 2), '2026-03-30');
});

test('writes local times with their offset', () => {
  assert.equal(instant('2026-12-28', '09:00'), '2026-12-28T09:00:00+01:00');
  assert.equal(instant('2026-07-01', '09:00'), '2026-07-01T09:00:00+02:00');
});

test('a timed event comes back as it was entered', () => {
  assert.deepEqual(span(eventFrom(values)), {first: '2026-12-28', last: '2026-12-28', start: '09:00', end: '10:30'});
});

test('an all-day event ends before its end day', () => {
  const event = eventFrom({...values, last: '2026-12-30', allDay: true});
  assert.equal(event['atomic-calendar-end-day'], '2026-12-31');
  assert.equal(event['atomic-calendar-start'], undefined);
  assert.deepEqual(span(event), {first: '2026-12-28', last: '2026-12-30'});
});

test('an event that ends at midnight does not cover the next day', () => {
  assert.equal(span(eventFrom({...values, last: '2026-12-29', end: '00:00'})).last, '2026-12-28');
});

test('refuses an event without a title or that ends before it starts', () => {
  assert.throws(() => eventFrom({...values, name: ''}), /title/);
  assert.throws(() => eventFrom({...values, end: '08:00'}), /ends before/);
  assert.throws(() => eventFrom({...values, last: '2026-12-27'}), /ends before/);
});

test('keeps an event without columns, and moves it into them once they exist', async () => {
  const store = fakeStore();
  await (await appTable(store, prefix, names)).save(eventFrom({...values, allDay: true}));
  store.getColumns = async () => Object.fromEntries(names.map(name => [name, 'https://example.org/' + name]));
  const table = await appTable(store, prefix, names);
  await table.moveToColumns();
  const [row] = store.rows.values();
  assert.equal(row.get('https://example.org/atomic-calendar-all-day'), true);
  assert.equal(row.get('https://atomicdata.dev/properties/description'), undefined);
  assert.equal((await table.list())[0]['atomic-calendar-day'], '2026-12-28');
});

// The app with a stand-in for rs.js, so the test itself holds the storage.
const { test: base, expect } = require('@playwright/test');
const { fixtures } = require('./rs-stub/playwright.cjs');

const test = base.extend(fixtures);

const button = (page, name) => page.getByRole('button', { name, exact: true });
const events = page => page.locator('.event');
const event = (page, title) => events(page).filter({ hasText: title });
/** A day in the month grid. Its name also tells how many events it has. */
const day = (page, name) => page.getByRole('button', { name });
const saved = storage => storage.paths().map(path => storage.json(path));
const titles = storage => saved(storage).map(({ title }) => title).sort();

/** Opens the calendar on Monday 14 September 2026. */
async function open(page) {
  await page.clock.setFixedTime('2026-09-14T08:00:00+02:00');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'September 2026' })).toBeVisible();
}

async function add(page, title) {
  await button(page, '+ Event').click();
  await page.getByRole('textbox', { name: 'Title' }).fill(title);
  await button(page, 'Save').click();
  await expect(event(page, title)).toBeVisible();
}

async function remove(page, title) {
  page.once('dialog', dialog => dialog.accept());
  await event(page, title).getByRole('button', { name: 'Delete' }).click();
  await expect(event(page, title)).toHaveCount(0);
}

const amsterdam = value => ({ value, timezone: 'Europe/Amsterdam' });
/** An event as this app saves it, for a test that starts with one in the storage. */
const dentist = { uid: 'dentist', title: 'Dentist', start: amsterdam('2026-09-14T09:00:00'), end: amsterdam('2026-09-14T09:30:00') };
const dentistPath = '/calendar/events/dentist.json';

test('an event is saved, changed and deleted', async ({ page, storage }) => {
  await open(page);
  await button(page, '+ Event').click();
  await button(page, 'Save').click();
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText('Add a title');
  await page.getByRole('textbox', { name: 'Title' }).fill('Choir');
  await page.getByRole('textbox', { name: 'Location' }).fill('Town hall');
  await page.getByLabel('Start', { exact: true }).fill('19:30');
  // The end moves along with the start.
  await expect(page.getByLabel('End', { exact: true })).toHaveValue('20:30');
  await button(page, 'Save').click();
  await expect(event(page, 'Choir')).toContainText('19:30');
  await expect(event(page, 'Choir')).toContainText('Town hall');
  await expect(day(page, 'Monday, September 14, 1 event')).toBeVisible();

  const values = { title: 'Choir', location: 'Town hall', start: amsterdam('2026-09-14T19:30:00'), end: amsterdam('2026-09-14T20:30:00') };
  await expect.poll(() => saved(storage)).toEqual([expect.objectContaining(values)]);
  const [path] = storage.paths();
  expect(path).toMatch(/^\/calendar\/events\/[\w-]+\.json$/);

  await event(page, 'Choir').getByRole('button', { name: 'Choir' }).click();
  await page.getByRole('textbox', { name: 'Location' }).fill('');
  await page.getByLabel('Date', { exact: true }).fill('2026-10-01');
  await button(page, 'Save').click();
  await expect(page.getByRole('heading', { name: 'October 2026' })).toBeVisible();
  await expect(day(page, 'Thursday, October 1, 1 event')).toBeVisible();
  await expect.poll(() => storage.json(path)).toMatchObject({ start: amsterdam('2026-10-01T19:30:00'), end: amsterdam('2026-10-01T20:30:00') });
  expect(storage.json(path)).not.toHaveProperty('location');
  expect(storage.paths()).toEqual([path]);

  await remove(page, 'Choir');
  await expect.poll(() => storage.paths()).toEqual([]);
});

test('an all-day event covers all its days, also in the next month', async ({ page, storage }) => {
  await open(page);
  await button(page, '+ Event').click();
  await page.getByRole('textbox', { name: 'Title' }).fill('Holiday');
  await page.getByLabel('All day').check();
  await expect(page.getByLabel('Start', { exact: true })).toBeHidden();
  await page.getByLabel('Date', { exact: true }).fill('2026-09-29');
  await page.getByLabel('End date').fill('2026-10-02');
  await button(page, 'Save').click();
  await expect(event(page, 'Holiday')).toContainText('all-day');
  await expect(day(page, /September \d+, 1 event$/)).toHaveCount(2);
  await button(page, 'Next month').click();
  await expect(day(page, /October \d+, 1 event$/)).toHaveCount(2);
  // The saved end is the first day after the event, as in iCalendar.
  await expect.poll(() => saved(storage)).toEqual([expect.objectContaining({ start: { value: '2026-09-29' }, end: { value: '2026-10-03' } })]);
});

test('two devices show the same events', async ({ page, newDevice }) => {
  await open(page);
  await add(page, 'Lunch');
  const other = await newDevice();
  await open(other);
  await event(other, 'Lunch').getByRole('button', { name: 'Lunch' }).click();
  await other.getByRole('textbox', { name: 'Title' }).fill('Late lunch');
  await button(other, 'Save').click();
  await expect(event(page, 'Late lunch')).toBeVisible();
  await remove(page, 'Late lunch');
  await expect(events(other)).toHaveCount(0);
});

test('events of another app appear, on every day they repeat', async ({ page, storage }) => {
  await open(page);
  await storage.write('/calendar/events/broken.json', { title: 'No start' });
  await storage.write(dentistPath, dentist);
  await expect(event(page, 'Dentist')).toContainText('09:00');
  await storage.write(dentistPath, { ...dentist, title: 'Gym', recurrence: { rules: ['FREQ=WEEKLY'] } });
  await expect(event(page, 'Gym')).toContainText('Repeats');
  // The 14th, 21st and 28th.
  await expect(day(page, /September \d+, 1 event$/)).toHaveCount(3);

  await day(page, /September 21/).click();
  await event(page, 'Gym').getByRole('button', { name: 'Gym' }).click();
  await expect(page.getByLabel('Date', { exact: true })).toBeDisabled();
  await page.getByRole('textbox', { name: 'Notes' }).fill('Bring shoes');
  await button(page, 'Save').click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect.poll(() => storage.json(dentistPath)).toMatchObject({
    title: 'Gym', description: 'Bring shoes', start: dentist.start, recurrence: { rules: ['FREQ=WEEKLY'] },
  });
});

test('changes made offline are saved when the connection is back', async ({ page, storage }) => {
  await storage.write(dentistPath, dentist);
  await open(page);
  await expect(event(page, 'Dentist')).toBeVisible();
  storage.offline = true;
  await add(page, 'Lunch');
  await remove(page, 'Dentist');
  await page.reload();
  await expect(events(page)).toHaveText(/Lunch/);
  expect(titles(storage)).toEqual(['Dentist']);

  storage.offline = false;
  await storage.notify();
  await expect.poll(() => titles(storage)).toEqual(['Lunch']);
});

test('an edit that another device replaced is shown and can be taken back', async ({ page, storage }) => {
  await storage.write(dentistPath, dentist);
  await open(page);
  storage.offline = true;
  await event(page, 'Dentist').getByRole('button', { name: 'Dentist' }).click();
  await page.getByRole('textbox', { name: 'Location' }).fill('Main Street 1');
  await button(page, 'Save').click();
  await expect(event(page, 'Dentist')).toContainText('Main Street 1');
  await storage.write(dentistPath, { ...dentist, start: amsterdam('2026-09-14T09:15:00') });
  storage.offline = false;
  await storage.notify();

  const notice = page.getByRole('alert');
  await expect(notice).toContainText('“Dentist” was changed on another device too. That version replaced yours.');
  await expect(notice.getByRole('listitem')).toHaveText([
    'When: 2026-09-14 09:15 – 09:30. Yours: 2026-09-14 09:00 – 09:30',
    'Location: empty. Yours: Main Street 1',
  ]);
  // It is not lost when the page closes.
  await page.reload();
  await button(page, 'Use my version').click();
  await expect(notice).toBeEmpty();
  await expect(event(page, 'Dentist')).toContainText('Main Street 1');
  await expect.poll(() => storage.json(dentistPath)).toMatchObject({ location: 'Main Street 1', start: dentist.start });
});

test.describe('without a connection', () => {
  test.use({ connected: false });

  test('events made before connecting move to the storage', async ({ page, storage }) => {
    await storage.write(dentistPath, dentist);
    await open(page);
    await add(page, 'Lunch');
    await page.reload();
    await expect(events(page)).toHaveText(/Lunch/);
    expect(storage.paths()).toEqual([dentistPath]);

    await page.locator('.rs-box-initial').click();
    await page.locator('button.rs-choose-rs').click();
    await page.locator('input[name=rs-user-address]').fill(storage.userAddress);
    await page.locator('button.rs-connect').click();
    await expect(events(page)).toHaveCount(2);
    await expect.poll(() => titles(storage)).toEqual(['Dentist', 'Lunch']);
  });
});

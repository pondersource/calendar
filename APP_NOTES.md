# Notes on Calendar

What is specific to this app. The rules that all our forks share are in
[AGENTS.md](AGENTS.md).

- **Upstream:** [solid-apps/calendar](https://github.com/solid-apps/calendar)
- **Default branch:** `gh-pages`, as upstream.
- **Live site:** <https://calendar.pondersource.com>, published on every push to
  `gh-pages` (`.github/workflows/pages.yml`). The Pages source of the repository
  has to be "GitHub Actions".

## Code

| File | |
| --- | --- |
| `app.js`, `index.html`, `style.css` | The page, close to upstream. |
| `src/dates.js` | Days, time zones, repeats, and what the form changes. No page or storage. |
| `src/storage.js` | The events of the connected storage, and moving the JSON events. |
| `src/native.js` | How an event goes into the own format of a storage and comes back. |
| `src/replaced.js` | Remembers an edit that rs.js replaced with one from another device (a `conflict` event), and the notice that offers it back. Contacts has the same file. |
| `vendor/data-modules-85baf0b.js` | `remotestorage/dist/modules.js` of [pondersource/data-modules](https://github.com/pondersource/data-modules), commit 85baf0b ([PR 38](https://github.com/pondersource/data-modules/pull/38)). A script of its own that sets `PonderSourceModules`. |
| `atomic/calendar-<version>.js` | The version for an Atomic drive: one module that exports `view()`, with no build step. `src/dates.js` uses its date functions. |

## Storage

- On Solid, Linked Web Storage, NextGraph and Atomic we use `calendar.native()`
  through `nativeSession()` of the data modules, not `nativeSolid()`. Only
  `native()` looks in the type indexes of a Pod, so only that finds events of
  other apps. The session keeps a copy in IndexedDB, sends changes later when
  there is no connection, and remembers the account until someone disconnects.
- The session compares records one field at a time. `src/native.js` therefore puts
  start, end and duration in one field, `when`: a start from one device with an
  end from another could be a time that nobody chose. When two devices change the
  same field, both versions stay and the second gets a new uid.
- `IDENTITY` has every field that a person can see, not only the uid. The session
  uses it to find an event of which the answer got lost. Only the uid would not
  do, because an older row in Atomic has none.
- On Atomic the module keeps the uid and the names of the time zones next to the
  fields of `event-v1`. A single event keeps those names only if it has a length,
  or no end. `newRecord` therefore gives an event that ends when it starts the
  offset of its time zone, which keeps the moment. It does the same when only one
  of the two times has a named zone, or when the clock change skips a time. An event
  without a known zone and a changed day of a series are refused, with the reason.
- The module gives the address of a row in Atomic as the uid when the row has none,
  as those that version 7885378 of the module saved. `records()` leaves that out
  of the record, so that it stays equal to the copy that a device already has. Else
  a deletion that was still waiting there would look like a conflict.
- `moveAll()` moves the JSON events. It deletes an original only after `adopt()`
  read the new version back complete. The events of one uid move together or not
  at all.
- A login on Linked Web Storage doesn't survive a reload. The page then shows the
  copy, and says that there is no connection.
- Only `/calendar/events/` is cached, because on a Solid Pod `/calendar/` also
  has the native documents, which rs.js would sync for nothing.
- `src/storage.js` writes the JSON documents itself, in the module's format:
  `create()` of the module needs a connection when a storage is connected, and
  `update()` can't remove a field. Use the module's functions once it can.

## Dates

- An edit sends only the fields that changed. A changed time keeps the zone, the
  UTC or the lack of a zone that the event had.
- ical.js 2.2.1 never returns from some repeat rules, such as
  `FREQ=DAILY;BYMONTHDAY=-1`, which would freeze the page. `canExpand` lets only
  kinds of rules through that were tried with many random values. Do the same
  before you add a kind.

## The Atomic version

It keeps each event as a row. It uses the columns of the shared Event type in
atomic-plugins (`ontology/classes/event-v1`), such as `atomic-calendar-day` and
`atomic-calendar-start`, when the table has all that the app needs. Until then it
keeps those fields as JSON in the description, and moves them once the columns
exist. Keep these names: Atomic's own Calendar view looks for them. The end day
is the first day an event no longer covers.

## Checks

Use Node.js 22 and `npm ci`.

- `npm test` runs the unit tests in two time zones
- `npm run build`
- `npm --prefix acceptance test` for the browser tests, after
  `npm ci --prefix acceptance` and
  `npx --prefix acceptance playwright install chromium`. Most of them replace
  rs.js with [acceptance/rs-stub](acceptance/rs-stub/README.md);
  `remotestorage.spec.cjs` uses the real one with a local storage server.

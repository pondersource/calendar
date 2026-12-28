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
| `src/storage.js` | The events of the connected storage. |
| `src/replaced.js` | Remembers an edit that rs.js replaced with one from another device (a `conflict` event), and the notice that offers it back. Contacts has the same file. |
| `vendor/data-modules-4e1a78a.js` | `remotestorage/dist/modules.js` of [pondersource/data-modules](https://github.com/pondersource/data-modules), commit 4e1a78a. A script of its own that sets `PonderSourceModules`. |
| `atomic/calendar-<version>.js` | The version for an Atomic drive: one module that exports `view()`, with no build step. `src/dates.js` uses its date functions. |

## Storage

- On a Solid Pod we use `calendar.native({backend: 'solid'})` of the data module,
  not `nativeSolid()`. Only `native()` looks in the type indexes, so only that
  finds events of other apps. It also registers the folder of new events.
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

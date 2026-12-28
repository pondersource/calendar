# Notes on Calendar

What is specific to this app. The rules that all our forks share are in
[AGENTS.md](AGENTS.md).

- **Upstream:** [solid-apps/calendar](https://github.com/solid-apps/calendar)
- **Default branch:** `gh-pages`, as upstream. This fork has no live site.

## Code

- `index.html`, `app.js` and `style.css` are the original app, for a Solid pod.
- `atomic/calendar-<version>.js` is the version for an Atomic drive: one module
  that exports `view()`, with no build step.

The Atomic version keeps each event as a row. It uses the columns of the shared
Event type in atomic-plugins (`ontology/classes/event-v1`), such as
`atomic-calendar-day` and `atomic-calendar-start`, when the table has all that
the app needs. Until then it keeps those fields as JSON in the description, and
moves them once the columns exist. Keep these names: Atomic's own Calendar view
looks for them. The end day is the first day an event no longer covers.

## Checks

Use Node.js 22. There is nothing to install.

- `npm test`

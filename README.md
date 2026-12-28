# calendar

A month calendar with your events in your own storage. No account needed: until
you connect a storage, your events stay in this browser.

**Month grid + agenda**, add / edit / delete events, all-day events and events
of several days. This is Ponder Source's version of
[solid-apps/calendar](https://github.com/solid-apps/calendar), which works on a
Solid Pod only.

## Where your events are

Connect a storage with the button at the top right: remoteStorage, Nextcloud,
Solid, Dropbox, Google Drive, OneDrive and others. The app asks for the
`calendar` folder.

| Storage | How an event is kept |
| --- | --- |
| Every other storage, and this browser | One private JSON file, `calendar/events/<id>.json` |
| Solid, Linked Web Storage, NextGraph | One private RDF document with an iCalendar `ical:Vevent` |
| Atomic | A row of the published Event type, which Atomic's own calendar also shows |

On a Solid Pod the app finds events of other apps through your type indexes. A
new event goes to the folder that your private type index names for events, or
else to `calendar/`, which is then added to that index if you have one.

On these four storages the app also works without a connection. It keeps a copy in
this browser, and saves your changes when the storage can be reached again. If
two devices changed the same thing in the meantime, you get both versions.

Events that you made before you connected such a storage stay JSON files. The app
shows both kinds together, and saves a change where the event came from. A button
below the calendar moves them to the storage's own format. An event that the
storage can't hold completely stays a JSON file, and the app says why.

The upstream app keeps all events in one file in a public folder,
`public/calendar/calendar.jsonld`. This version does not write there, and only
shows those events if a type index of the Pod points to the file.

## Limits

- A change by another app shows when you come back to the page, or else within
  five minutes.
- Changes that were not saved yet when you disconnect a storage stay in this
  browser. Connect the same storage again to see and save them.
- Atomic keeps the moment of an event, but not the name of its time zone, except
  for a repeating event. It can't keep a changed day of a repeating event, or an
  event without a time zone.
- After a reload, Linked Web Storage asks you to connect again.
- Repeating events are shown on their days, with a label. Some unusual rules are
  not worked out; those events say so and show on the days that are known. The
  app can't make a repeating event or change its dates.
- An event in a document with other data can be changed, but not deleted.

## Development

Node.js 22: `npm ci`, `npm test`, `npm run build`. See [APP_NOTES.md](APP_NOTES.md).

## License

AGPL-3.0-only. Parts by others are in [REDISTRIBUTION.md](REDISTRIBUTION.md).

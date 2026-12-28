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
| Every storage, and this browser | One private JSON file, `calendar/events/<id>.json` |
| A Solid Pod | One private Turtle document with an iCalendar `ical:Vevent` |

On a Solid Pod the app finds events of other apps through your type indexes. A
new event goes to the folder that your private type index names for events, or
else to `calendar/`, which is then added to that index if you have one.

Events that you made before you connected the Pod stay JSON files, also in the
Pod. The app shows both kinds together, and saves a change where the event came
from. Nothing is converted.

The upstream app keeps all events in one file in a public folder,
`public/calendar/calendar.jsonld`. This version does not write there, and only
shows those events if a type index of the Pod points to the file.

## Limits

- Events of a Solid Pod, other than the JSON files, need a connection. A change
  by another app shows when you reload the page or come back to it.
- Repeating events are shown on their days, with a label. Some unusual rules are
  not worked out; those events say so and show on the days that are known. The
  app can't make a repeating event or change its dates.
- An event in a document with other data can be changed, but not deleted.

## Development

Node.js 22: `npm ci`, `npm test`, `npm run build`. See [APP_NOTES.md](APP_NOTES.md).

## License

AGPL-3.0-only. Parts by others are in [REDISTRIBUTION.md](REDISTRIBUTION.md).

# calendar

Events on your Solid pod. Optional (install from the store), not a default app.

**Month grid + agenda**, add / edit / delete events, on the **iCalendar
`ical:Vevent`** model — the sibling of [tasks](https://github.com/solid-apps/tasks)'
`ical:Vtodo`, so Vtodo + Vevent give you a real agenda on one vocabulary.

## Data model

One `Vcalendar` file at `<pod>/public/calendar/calendar.jsonld` with an embedded
`component:[]` of `Vevent`s:

```jsonc
{ "@context": { "ical":"…cal/ical#", "dct":"…dc/terms/",
    "summary":"ical:summary", "dtstart":"ical:dtstart", "dtend":"ical:dtend",
    "location":"ical:location", "component":"ical:component",
    "Vcalendar":"ical:Vcalendar", "Vevent":"ical:Vevent" },
  "@id":"#this", "@type":"Vcalendar", "name":"My calendar",
  "component": [ { "@id":"#ev…", "@type":"Vevent", "summary":"Lunch",
                   "dtstart":"2026-05-26T13:00", "dtend":"2026-05-26T14:00",
                   "location":"…" } ] }
```

Reads/writes use `window.xlogin.authFetch`; sign in (login pill) to edit.

## License

AGPL-3.0-only.

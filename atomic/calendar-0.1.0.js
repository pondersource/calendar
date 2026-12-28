// Calendar for Atomic, after https://github.com/solid-apps/calendar
// SPDX-License-Identifier: AGPL-3.0-only

const core = 'https://atomicdata.dev/properties/';
const parent = core + 'parent';
const isA = core + 'isA';
const name = core + 'name';
const description = core + 'description';

/**
 * The rows of this app's table. When the table has all of `columnNames`, each
 * field is a column. Until Atomic makes those columns, the fields are kept as
 * JSON in the description; `moveToColumns` moves them once the columns exist.
 */
export async function appTable(store, prefix, columnNames) {
  const {table, rowClass} = await store.getData();
  if (!table || !rowClass) throw new Error('This app needs a table in Atomic.');
  const columns = (await store.getColumns?.(rowClass)) ?? {};
  const typed = columnNames.every(column => columns[column]);

  /** The fields kept as JSON, `undefined` for a row without them. */
  function savedAsText(row) {
    const text = row.get(description);
    if (typeof text !== 'string' || !text.startsWith(prefix)) return;
    return JSON.parse(text.slice(prefix.length));
  }

  function read(row) {
    const record = {subject: row.subject, name: row.get(name) || ''};
    let old;
    try {
      old = savedAsText(row);
    } catch {
      return {...record, broken: true};
    }
    for (const column of columnNames) {
      const value = (typed ? row.get(columns[column]) : undefined) ?? old?.[column];
      if (value !== undefined) record[column] = value;
    }
    return {...record, old: Boolean(old)};
  }

  function fill(row, record) {
    row.set(name, record.name);
    if (!typed) {
      row.set(description, asText(record));
      return;
    }
    for (const column of columnNames) {
      if (hasValue(record[column])) row.set(columns[column], record[column]);
      else if (row.get(columns[column]) !== undefined) row.remove(columns[column]);
    }
    if (row.get(description)?.startsWith(prefix)) row.remove(description);
  }

  function hasValue(value) {
    return value !== undefined && value !== '' && value !== false;
  }

  function fieldsOf(record) {
    return Object.fromEntries(columnNames
      .filter(column => hasValue(record[column]))
      .map(column => [column, record[column]]));
  }

  function asText(record) {
    return prefix + JSON.stringify(fieldsOf(record));
  }

  async function own(subject) {
    const row = await store.getResource(subject);
    if (row.error || row.get(parent) !== table || !row.get(isA)?.includes(rowClass)) {
      throw new Error('This is not a row of this app.');
    }
    return row;
  }

  return {
    async list() {
      return (await store.getRows({table, rowClass})).map(read);
    },
    async moveToColumns() {
      if (!typed) return;
      for (const row of await store.getRows({table, rowClass})) {
        const record = read(row);
        if (!record.old) continue;
        fill(row, record);
        try {
          await row.save();
        } catch {
          // Someone who may only read keeps seeing the row as it is.
          return;
        }
      }
    },
    async save(record) {
      if (record.subject) {
        const row = await own(record.subject);
        fill(row, record);
        await row.save();
        return;
      }
      const fields = typed
        ? Object.fromEntries(Object.entries(fieldsOf(record))
            .map(([column, value]) => [columns[column], value]))
        : {[description]: asText(record)};
      await store.newResource({
        parent: table, isA: [rowClass], propVals: {[name]: record.name, ...fields}
      });
    },
    async remove(subject) {
      await (await own(subject)).destroy();
    },
    subscribe: draw => store.subscribe(table, draw)
  };
}

function element(tag, properties = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(properties)) {
    if (key === 'role' || key.startsWith('aria-')) node.setAttribute(key, value);
    else node[key] = value;
  }
  node.append(...children);
  return node;
}

async function confirmed(store, title) {
  return store.ui?.confirm ? store.ui.confirm({title, danger: true}) : window.confirm(title);
}

/**
 * The names of Atomic's shared Event type, so that its own Calendar view can
 * show the same rows: a day, and for a timed event the exact instants.
 */
const [DAY, END_DAY, ALL_DAY, START, END, LOCATION, NOTES] = [
  'day', 'end-day', 'all-day', 'start', 'end', 'location', 'notes'
].map(field => 'atomic-calendar-' + field);
const columnNames = [DAY, END_DAY, ALL_DAY, START, END, LOCATION, NOTES];

const pad = (number, length = 2) => String(number).padStart(length, '0');
export const dayOf = date => `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const timeOf = date => `${pad(date.getHours())}:${pad(date.getMinutes())}`;
const localDate = (day, time = '00:00') => new Date(`${day}T${time}`);

export function addDays(day, count) {
  const date = localDate(day, '12:00');
  date.setDate(date.getDate() + count);
  return dayOf(date);
}

/** A local day and time with its UTC offset, such as 2026-12-28T09:00:00+01:00. */
export function instant(day, time) {
  const date = localDate(day, time);
  const offset = -date.getTimezoneOffset();
  const size = Math.abs(offset);
  return `${dayOf(date)}T${timeOf(date)}:00${offset < 0 ? '-' : '+'}${pad(Math.floor(size / 60))}:${pad(size % 60)}`;
}

/** What an event covers on this device: its days, and its times if it has any. */
export function span(event) {
  const start = event[START] && new Date(event[START]);
  if (start && !Number.isNaN(start.getTime())) {
    const end = event[END] ? new Date(event[END]) : start;
    // An event that ends at midnight does not cover the day that starts then.
    const last = new Date(Math.max(start.getTime(), end.getTime() - 1));
    return {first: dayOf(start), last: dayOf(last), start: timeOf(start), end: timeOf(end)};
  }
  const first = event[DAY] || '';
  // The end day is the first day that the event no longer covers.
  const last = event[END_DAY] && event[END_DAY] > first ? addDays(event[END_DAY], -1) : first;
  return {first, last};
}

/** The event that the form describes. `last` is the last day it covers. */
export function eventFrom({name, first, last, allDay, start, end, location, notes}) {
  if (!name) throw new Error('Enter a title.');
  if (!first) throw new Error('Enter a date.');
  const until = last || first;
  if (until < first) throw new Error('The event ends before it starts.');
  const event = {name, [DAY]: first, [LOCATION]: location, [NOTES]: notes};
  if (allDay) {
    return {...event, [ALL_DAY]: true, [END_DAY]: addDays(until, 1)};
  }
  if (!start || !end) throw new Error('Enter a start and end time.');
  event[START] = instant(first, start);
  event[END] = instant(until, end);
  if (new Date(event[END]) < new Date(event[START])) throw new Error('The event ends before it starts.');
  if (until > first) event[END_DAY] = addDays(until, 1);
  return event;
}

const css = `
  .calendar { padding: 1.25rem; }
  .calendar header { display: flex; align-items: center; gap: .5rem; }
  .calendar header h1 { margin: 0; flex: 1; font-size: 1.4rem; }
  .calendar header h2 { margin: 0; flex: 1; font-size: 1.15rem; }
  .calendar .month { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 2px; margin-block: .75rem; text-align: center; }
  .calendar .month button { display: grid; align-content: center; justify-items: center; gap: .15rem; min-height: 2.9rem; padding: .2rem; font: inherit; }
  .calendar .month [aria-current] { font-weight: 700; text-decoration: underline; }
  .calendar .month [aria-pressed="true"] { outline: 2px solid var(--t-color-main, Highlight); outline-offset: -2px; }
  .calendar .dot { width: .4rem; height: .4rem; border-radius: 50%; }
  .calendar .dot.busy { background: var(--t-color-main, Highlight); }
  .calendar form { display: grid; gap: .65rem; margin-block: .75rem; }
  .calendar label { display: grid; gap: .2rem; }
  .calendar label.check { display: flex; align-items: center; }
  .calendar .pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: .65rem; }
  .calendar form input:not([type="checkbox"]), .calendar textarea { box-sizing: border-box; width: 100%; font: inherit; }
  .calendar ul { padding: 0; margin: 0; list-style: none; }
  .calendar li { display: flex; flex-wrap: wrap; gap: .75rem; padding-block: .75rem; border-block-start: 1px solid #8884; }
  .calendar .time { flex: 0 0 6.5rem; }
  .calendar .what { flex: 1 1 10rem; min-width: 0; overflow-wrap: anywhere; }
  .calendar .what h3 { margin: 0; font-size: 1.05rem; }
  .calendar .what p { margin: .15rem 0 0; white-space: pre-wrap; }
  .calendar .actions { display: flex; gap: .5rem; align-items: start; }
  .calendar [hidden] { display: none; }
`;

export async function view({root, store}) {
  const table = await appTable(store, 'calendar-event/v1:', columnNames);
  let events = [];
  let editing;
  let selected = dayOf(new Date());
  let month = selected.slice(0, 7);

  const title = element('h1', {'aria-live': 'polite'});
  const before = element('button', {type: 'button', textContent: '‹', 'aria-label': 'Previous month'});
  const after = element('button', {type: 'button', textContent: '›', 'aria-label': 'Next month'});
  const now = element('button', {type: 'button', textContent: 'Today'});
  const grid = element('div', {className: 'month'});
  const dayTitle = element('h2');
  const add = element('button', {type: 'button', className: 'atomic-button', textContent: 'Add event'});
  const status = element('p', {role: 'status'});
  const list = element('ul');

  const fields = {
    name: element('input', {autocomplete: 'off'}),
    allDay: element('input', {type: 'checkbox'}),
    first: element('input', {type: 'date'}),
    last: element('input', {type: 'date'}),
    start: element('input', {type: 'time'}),
    end: element('input', {type: 'time'}),
    location: element('input', {autocomplete: 'off'}),
    notes: element('textarea', {rows: 2})
  };
  const label = (text, key) => element('label', {}, text, fields[key]);
  const times = element('div', {className: 'pair'}, label('Start time', 'start'), label('End time', 'end'));
  const save = element('button', {type: 'submit', className: 'atomic-button'});
  const cancel = element('button', {type: 'button', textContent: 'Cancel'});
  const form = element('form', {hidden: true, noValidate: true},
    label('Title', 'name'),
    element('div', {className: 'pair'}, label('First day', 'first'), label('Last day', 'last')),
    element('label', {className: 'check'}, fields.allDay, 'All day'),
    times, label('Location', 'location'), label('Notes', 'notes'),
    element('div', {className: 'actions'}, save, cancel));

  const main = element('main', {className: 'calendar atomic-ui'},
    element('header', {}, title, before, now, after), grid,
    element('header', {}, dayTitle, add), form, status, list);
  root.replaceChildren(element('style', {textContent: css}), main);

  function open(event) {
    editing = event;
    const {first, last, start, end} = event ? span(event) : {first: selected, last: selected, start: '09:00', end: '10:00'};
    fields.name.value = event?.name ?? '';
    fields.first.value = first;
    fields.last.value = last;
    fields.allDay.checked = Boolean(event && !start);
    fields.start.value = start ?? '09:00';
    fields.end.value = end ?? '10:00';
    fields.location.value = event?.[LOCATION] ?? '';
    fields.notes.value = event?.[NOTES] ?? '';
    times.hidden = fields.allDay.checked;
    save.textContent = event ? 'Save event' : 'Add';
    form.hidden = false;
    fields.name.focus();
  }

  function close() {
    editing = undefined;
    form.hidden = true;
  }

  function show(day) {
    selected = day;
    month = day.slice(0, 7);
    draw();
  }

  function turn(months) {
    const date = localDate(month + '-01', '12:00');
    date.setMonth(date.getMonth() + months);
    show(dayOf(date));
  }

  const on = day => events.filter(({first, last}) => first && first <= day && day <= last);

  function row({event, first, last, start, end}) {
    const what = element('div', {className: 'what'}, element('h3', {textContent: event.name || 'No title'}));
    if (event.broken) what.append(element('p', {textContent: 'The saved details of this event cannot be read.'}));
    for (const line of [event[LOCATION], event[NOTES]]) if (line) what.append(element('p', {textContent: line}));
    if (last > first) {
      const shortDay = day => localDate(day, '12:00').toLocaleDateString(undefined, {day: 'numeric', month: 'short'});
      what.append(element('p', {textContent: `${shortDay(first)} – ${shortDay(last)}`}));
    }
    const change = element('button', {type: 'button', textContent: 'Edit', 'aria-label': 'Edit ' + event.name});
    change.onclick = () => open(event);
    const remove = element('button', {type: 'button', textContent: 'Delete', 'aria-label': 'Delete ' + event.name});
    remove.onclick = () => run(async () => {
      if (!await confirmed(store, `Delete ${event.name || 'this event'}?`)) return;
      await table.remove(event.subject);
      if (editing?.subject === event.subject) close();
      return 'Event deleted.';
    });
    return element('li', {},
      element('div', {className: 'time', textContent: event.broken ? '' : start ? `${start} – ${end}` : 'All day'}),
      what, element('div', {className: 'actions'}, ...(event.broken ? [remove] : [change, remove])));
  }

  function draw() {
    const first = localDate(month + '-01', '12:00');
    title.textContent = first.toLocaleDateString(undefined, {month: 'long', year: 'numeric'});
    // Weeks start on Monday.
    const monday = addDays(month + '-01', -((first.getDay() + 6) % 7));
    const cells = [];
    for (let i = 0; i < 7; i++) {
      cells.push(element('span', {textContent: localDate(addDays(monday, i), '12:00').toLocaleDateString(undefined, {weekday: 'short'})}));
    }
    const today = dayOf(new Date());
    for (let day = monday; day.slice(0, 7) <= month; day = addDays(day, 1)) {
      if (day.slice(0, 7) < month) {
        cells.push(element('span'));
        continue;
      }
      const count = on(day).length;
      const full = localDate(day, '12:00').toLocaleDateString(undefined, {day: 'numeric', month: 'long', year: 'numeric'});
      const cell = element('button', {
        type: 'button', 'aria-label': count ? `${full}, ${count} ${count === 1 ? 'event' : 'events'}` : full,
        'aria-pressed': String(day === selected)
      }, String(Number(day.slice(8))), element('i', {className: count ? 'dot busy' : 'dot'}));
      if (day === today) cell.setAttribute('aria-current', 'date');
      cell.onclick = () => show(day);
      cells.push(cell);
    }
    grid.replaceChildren(...cells);

    dayTitle.textContent = localDate(selected, '12:00').toLocaleDateString(undefined, {weekday: 'long', day: 'numeric', month: 'long'});
    // An event without a readable day would otherwise be nowhere.
    const lost = events.filter(({first}) => !first);
    const shown = [...on(selected).sort((a, b) => (a.start ?? '').localeCompare(b.start ?? '')), ...lost];
    list.replaceChildren(...shown.map(row));
    if (!shown.length) list.append(element('li', {textContent: 'No events on this day.'}));
  }

  async function refresh() {
    events = (await table.list()).map(event => ({event, ...span(event)}));
    draw();
  }

  /**
   * Runs one change at a time. It says what came of it last, when the app
   * takes input again.
   */
  async function run(change) {
    if (main.inert) return;
    main.inert = true;
    status.textContent = '';
    let message;
    try {
      message = await change();
    } catch (error) {
      message = error.message;
    }
    try {
      await refresh();
    } catch (error) {
      message = error.message;
    }
    main.inert = false;
    status.textContent = message ?? '';
  }

  before.onclick = () => turn(-1);
  after.onclick = () => turn(1);
  now.onclick = () => show(dayOf(new Date()));
  add.onclick = () => open();
  cancel.onclick = close;
  fields.allDay.onchange = () => { times.hidden = fields.allDay.checked; };
  fields.first.onchange = () => { if (fields.last.value < fields.first.value) fields.last.value = fields.first.value; };
  form.onsubmit = submitted => {
    submitted.preventDefault();
    run(async () => {
      const values = Object.fromEntries(Object.entries(fields).map(([key, input]) => [key, input.value.trim()]));
      const event = eventFrom({...values, allDay: fields.allDay.checked});
      const isNew = !editing;
      await table.save({...event, subject: editing?.subject});
      close();
      selected = event[DAY];
      month = selected.slice(0, 7);
      return isNew ? 'Event added.' : 'Event saved.';
    });
  };

  await run(() => table.moveToColumns());
  table.subscribe(() => { if (!main.inert) refresh().catch(() => {}); });
}

// The rules: what each square shows, and how a change is written into a month file or the config.
// Shared by the web app and the laptop desk widget (desk\daily_widget.ahk runs this file in
// Windows' built-in IE11 script engine), so ES5 only: var and function, no arrows, let,
// classes or template strings.

var Core = (function () {
  var WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

  // ---- Dates: 'YYYY-MM-DD' strings in local time; weeks start on Monday

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parse(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function addDays(s, n) { var d = parse(s); d.setDate(d.getDate() + n); return ymd(d); }
  function diffDays(a, b) { return Math.round((parse(b) - parse(a)) / 86400000); }
  function today() { return ymd(new Date()); }
  function hhmm(d) { d = d || new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function weekday(s) { return parse(s).getDay(); }
  function monday(s) { return addDays(s, -((weekday(s) + 6) % 7)); }
  function monthOf(s) { return s.slice(0, 7); }
  function daysInMonth(s) { var d = parse(s); return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); }

  // n whole weeks, Monday to Sunday, the last one being this week
  function weeks(now, n) {
    var start = addDays(monday(now), -7 * (n - 1)), out = [];
    for (var i = 0; i < 7 * n; i++) out.push(addDays(start, i));
    return out;
  }

  // The dates from a to b, both included
  function span(a, b) {
    var out = [];
    for (var d = a; d <= b; d = addDays(d, 1)) out.push(d);
    return out;
  }

  // ---- Lifecycle: item.status = [["2026-10-17", "active"], ["2026-12-01", "archived"], ...]
  // Before the first date it didn't exist yet. Only active items are on screen; the data stays.

  function statusOn(item, date) {
    var s = null, h = item.status || [];
    for (var i = 0; i < h.length; i++) if (h[i][0] <= date) s = h[i][1];
    return s;
  }
  function find(list, id) { for (var i = 0; i < (list || []).length; i++) if (list[i].id === id) return list[i]; return null; }

  // ---- Tasks

  function dayOf(data, date) {
    var m = data[monthOf(date)];
    return (m && m.days && m.days[date]) || null;
  }

  function entryOf(task, data, date) {
    var d = dayOf(data, date);
    return (d && d.tasks && d.tasks[task.id]) || null;
  }

  function isDone(task, data, date) {
    var d = dayOf(data, date);
    if (!d) return false;
    if (task.kind === 'gym' && d.gym) return true;
    if (task.kind === 'cardio' && d.heart && cardioMin(task, d.heart) >= (task.min || 30)) return true;
    return !!(d.tasks && d.tasks[task.id] && d.tasks[task.id].done);
  }

  // The due window holding date, as [first, last] day, or null when the task isn't due that day.
  // weekly: on its day; day: ["sat", "sun"] (days in a row): any of them, once (the weekend: Digital Detox and
  // fasting, 2026-11-02); with weeks: 2 (and from: the last day of its first window) every other week
  function windowOf(task, date) {
    if (task.kind === 'weekly') {
      var days = typeof task.day === 'string' ? [task.day] : task.day || [], k = days.indexOf(WEEKDAYS[weekday(date)]);
      if (k < 0) return null;
      var a = addDays(date, -k), b = addDays(a, days.length - 1), every = task.weeks > 1 && task.from ? 7 * task.weeks : 0;
      return !every || diffDays(task.from, b) % every === 0 ? [a, b] : null;
    }
    if (task.kind === 'every') {
      var start = addDays(task.from, Math.floor(diffDays(task.from, date) / task.days) * task.days);
      return [start, addDays(start, task.days - 1)];
    }
    if (task.kind === 'monthEnd') {
      var n = daysInMonth(date), first = n - task.days + 1;
      return +date.slice(8) >= first ? [date.slice(0, 8) + pad(first), date.slice(0, 8) + pad(n)] : null;
    }
    return [date, date];
  }

  function doneBetween(task, data, a, b) {
    for (var d = a; d <= b; d = addDays(d, 1)) if (isDone(task, data, d)) return true;
    return false;
  }

  // A record (caffeine) that broke its rule that day: not with `onlyWith` (gym), or two days in a row.
  function broken(task, data, date, config) {
    var other = task.onlyWith && find(config && config.tasks, task.onlyWith);
    if (other && !isDone(other, data, date)) return true;
    return !!task.notInARow && isDone(task, data, addDays(date, -1));
  }

  // What one square shows:
  //   done    the task's color
  //   flag    done, but against its rule (caffeine on a day without gym): color with a dot
  //   todo    today, still open
  //   missed  grey with a small dot
  //   open    possible that day, nothing to show (faint square, tappable)
  //   rest    gym after restAfter gym days in a row: a rest day, nothing to tick (done anyway: flag)
  //   future  a day still to come
  //   none    not due that day (no square)
  //   off     paused / archived then
  // Days before it was tracked can still be ticked afterwards: they show as done or open, never missed.
  function cell(task, data, date, now, config) {
    now = now || today();
    var st = statusOn(task, date), before = st === null && date <= now;
    // a tick from a time it was off the screen (removed, then brought back) still shows (2026-12-03)
    if (st !== 'active' && !before) return isDone(task, data, date) ? 'done' : 'off';
    var w = windowOf(task, date);
    if (!w) return 'none';
    var done = isDone(task, data, date);
    if (task.kind === 'gym' && mustRest(task, data, date)) return done ? 'flag' : 'rest';
    if (date > now) return done ? 'done' : 'future';
    if (task.kind === 'record') return !done ? 'open' : date < now && broken(task, data, date, config) ? 'flag' : 'done';
    if (done) return 'done';
    if (task.kind === 'cardio' && cardioMin(task, (dayOf(data, date) || {}).heart) == null) return date === now ? 'todo' : 'open';
    if (before || task.kind === 'gym' || task.kind === 'week' || task.must === false) return date === now ? 'todo' : 'open';
    if (w[0] !== w[1]) {
      // A window of several days (24h fast, month end): done once anywhere in it is enough.
      if (doneBetween(task, data, w[0], w[1] < now ? w[1] : now)) return 'open';
      if (date === now) return 'todo';
      return date === w[1] ? 'missed' : 'open';
    }
    return date === now ? 'todo' : 'missed';
  }

  // gym with restAfter: n: the day after n gym days in a row is a rest day
  function mustRest(task, data, date) {
    var n = task.restAfter || 0;
    if (!n) return false;
    for (var i = 1; i <= n; i++) if (!isDone(task, data, addDays(date, -i))) return false;
    return true;
  }

  function weekCount(task, data, date) {
    var m = monday(date), n = 0;
    for (var i = 0; i < 7; i++) if (isDone(task, data, addDays(m, i))) n++;
    return n;
  }

  // Days done in a row up to today (or up to yesterday, while today is still open): a practice's "7/30" (streak: 30)
  function streak(task, data, now) {
    var d = isDone(task, data, now) ? now : addDays(now, -1), n = 0;
    while (n < 3660 && isDone(task, data, d)) { n++; d = addDays(d, -1); }
    return n;
  }

  // cardio: the minutes that day at or above its bpm (Apple Health's heart rate, in steps of 10 bpm); null when
  // the day's heart rate is only a low and a high per hour (Mi Fitness): no minutes to count
  var HR_FROM = 80, HR_TO = 190;
  function cardioMin(task, heart) {
    if (!heart || !heart.min) return null;
    var b = Math.max(HR_FROM, Math.min(HR_TO, Math.floor(((task && task.bpm) || 110) / 10) * 10));
    return heart.min[b] || 0;
  }
  function cardioTask(config) {
    var l = (config && config.tasks) || [];
    for (var i = 0; i < l.length; i++) if (l[i].kind === 'cardio') return l[i];
    return null;
  }

  // A few words beside the name: "2/3" (gym this week), "5 days left" (fast, month end), "in 7 days"
  // (every other week, till the next one), "18/30 min" (cardio today, once there's heart rate for today).
  function hint(task, data, now) {
    now = now || today();
    if (task.streak) return streak(task, data, now) + '/' + task.streak;
    if (task.kind === 'gym' || task.kind === 'week') return weekCount(task, data, now) + '/' + task.perWeek;
    if (task.kind === 'cardio') {
      var hd = dayOf(data, now), cm = hd && cardioMin(task, hd.heart);
      return cm != null ? cm + '/' + (task.min || 30) + ' min' : hd && hd.heart && hd.heart.max ? 'top ' + hd.heart.max : '';
    }
    if (task.kind === 'weekly' && task.weeks > 1 && task.from) {
      // the days until its next window starts ('' while in one)
      for (var n = 0, ww; n <= 7 * task.weeks && !(ww = windowOf(task, addDays(now, n))); n++);
      n = ww && ww[0] > now ? diffDays(now, ww[0]) : 0;
      return n === 0 ? '' : n === 1 ? 'tomorrow' : 'in ' + n + ' days';
    }
    if (task.kind === 'every' || task.kind === 'monthEnd') {
      var w = windowOf(task, now);
      if (!w) return '';
      if (doneBetween(task, data, w[0], now)) return 'done';
      var left = diffDays(now, w[1]) + 1;
      return left === 1 ? 'last day' : left + ' days left';
    }
    return '';
  }

  function rowOf(item, cells, extra) {
    var r = { id: item.id, name: item.name, color: item.color || '', cells: cells };
    for (var k in extra) if (extra.hasOwnProperty(k)) r[k] = extra[k];
    return r;
  }

  // The grid: one row per task active today (in config order), one cell per date. quiet: not due today (still
  // open) nor tomorrow, so its name is greyed (he asked 2026-10-19: what's not coming up shouldn't draw the eye).
  function rows(config, data, dates, now) {
    now = now || today();
    var out = [], tasks = config.tasks || [], tom = addDays(now, 1), a, b;
    for (var i = 0; i < tasks.length; i++) {
      var t = tasks[i], cells = [];
      if (statusOn(t, now) !== 'active') continue;
      for (var j = 0; j < dates.length; j++) {
        var e = entryOf(t, data, dates[j]);
        cells.push({ date: dates[j], state: cell(t, data, dates[j], now, config), note: (e && e.note) || '' });
      }
      a = cell(t, data, now, now, config);
      b = cell(t, data, tom, now, config);
      out.push(rowOf(t, cells, { kind: t.kind, goal: t.goal || '', optional: t.must === false, hint: hint(t, data, now),
        quiet: !(a === 'todo' || b === 'future' || b === 'done') }));
    }
    return out;
  }

  // Supplements: taken (with the time) or not; never "missed". Like tasks, days before one was
  // tracked can be ticked afterwards.
  function suppOf(s, data, date) {
    var d = dayOf(data, date);
    return (d && d.supps && d.supps[s.id]) || null;
  }
  // A supplement's dose the last time it was taken before date (or what its note began with then, "0.25g"), else its
  // usual one. Powders (powder: true) are weighed each time, so the app asks with this filled in.
  function lastDose(s, data, date) {
    for (var i = 1, m; i <= 90; i++) {
      var e = suppOf(s, data, addDays(date, -i));
      if (e && e.taken) {
        if (e.dose) return e.dose;
        m = e.note && (/^\s*(\d*[.,]?\d+)\s*(m?g)\b/i.exec(e.note) || /^\s*(\d*[.,]?\d+)\s*$/.exec(e.note));
        if (m) return m[1].replace(',', '.') + ' ' + (m[2] || 'g');
      }
    }
    return s.dose || '';
  }
  function suppRows(config, data, dates, now) {
    now = now || today();
    var out = [], list = config.supplements || [];
    for (var i = 0; i < list.length; i++) {
      var s = list[i], cells = [];
      if (statusOn(s, now) !== 'active') continue;
      for (var j = 0; j < dates.length; j++) {
        var e = suppOf(s, data, dates[j]), d = dates[j], on = statusOn(s, d);
        var st = e && e.taken ? 'done' : on !== 'active' && !(on === null && d <= now) ? 'off' : d > now ? 'future' : 'open';
        cells.push({ date: d, state: st, note: (e && e.note) || '', t: (e && e.t) || '', dose: (e && e.dose) || '' });
      }
      out.push(rowOf(s, cells, { kind: 'supplement', optional: false, hint: s.dose || '', powder: !!s.powder }));
    }
    return out;
  }

  // ---- Changes to a month file ({ "days": { "2026-10-17": {...} } })
  // Every op can be applied twice safely: after a sync conflict it's applied again to the newer file.

  function apply(m, op) {
    m.days = m.days || {};
    var d = m.days[op.date] || (m.days[op.date] = {});
    var i, t, e = op.entry;
    // The first version wrote supplements and feelings as "log" entries: read those as the new kinds
    if (op.type === 'log' && e && e.kind === 'supplement') op = { type: 'supp', date: op.date, id: e.item, on: true, t: e.t, dose: e.dose };
    else if (op.type === 'log' && e) op = { type: 'dayNote', date: op.date, note: { id: e.id, t: e.t, text: e.text || '' } };
    if (op.type === 'task') {
      d.tasks = d.tasks || {};
      t = d.tasks[op.id] || (d.tasks[op.id] = {});
      if (op.done) t.done = true; else delete t.done;
    } else if (op.type === 'note') {
      d.tasks = d.tasks || {};
      t = d.tasks[op.id] || (d.tasks[op.id] = {});
      if (op.text) { t.note = op.text; if (op.at) t.noteAt = op.at; } else { delete t.note; delete t.noteAt; }
    } else if (op.type === 'supp') {
      d.supps = d.supps || {};
      t = d.supps[op.id] || (d.supps[op.id] = {});
      if (op.on) { t.taken = true; if (op.t) t.t = op.t; if (op.dose) t.dose = op.dose; }
      else { delete t.taken; delete t.t; delete t.dose; }
    } else if (op.type === 'suppNote') {
      d.supps = d.supps || {};
      t = d.supps[op.id] || (d.supps[op.id] = {});
      if (op.text) { t.note = op.text; if (op.at) t.noteAt = op.at; } else { delete t.note; delete t.noteAt; }
    } else if (op.type === 'healthNote') {
      // A note on a health row's day (id: "steps", "sleep"), kept apart from the numbers Apple Health replaces
      d.health = d.health || {};
      if (op.text) d.health[op.id] = op.at ? { note: op.text, noteAt: op.at } : { note: op.text };
      else delete d.health[op.id];
      i = 0;
      for (t in d.health) if (d.health.hasOwnProperty(t)) i++;
      if (!i) delete d.health;
    } else if (op.type === 'dayText') {
      // The day's note: what it went into, how it went (one text per day). Older days had a list of
      // timed notes; writing the text takes those in.
      if (op.text) d.text = op.text; else delete d.text;
      delete d.notes;
    } else if (op.type === 'pc') {
      // The laptop's time tracker for that day (desk widget): screen time and client work
      if (op.pc) d.pc = op.pc; else delete d.pc;
    } else if (op.type === 'sleep') {
      if (op.sleep) d.sleep = op.sleep; else delete d.sleep;
    } else if (op.type === 'steps') {
      // Apple Health's step count for the day (the phone's Shortcut): the most it has said for that day (a run
      // before the band synced, or the next morning's look back, doesn't lower it)
      if (!op.steps) delete d.steps;
      else if (!d.steps || op.steps.n >= d.steps.n) d.steps = op.steps;
    } else if (op.type === 'heart') {
      // Apple Health's heart rate that day, summed up (healthOps); a count from as many samples or more replaces it
      // (a later run sees the whole day; one that only reached the day's end doesn't undo it). One from before the
      // hours were kept (no hours) always gives way.
      if (!op.heart) delete d.heart;
      else if (!d.heart || !d.heart.hours || op.heart.n >= (d.heart.n || 0)) d.heart = op.heart;
    } else if (op.type === 'healthSleep') {
      // Apple Health's In Bed times for the night ending that day, added to what's there (a later run only
      // adds); a night typed in from screenshots (with stages) is left as it is
      if (!(d.sleep && d.sleep.deep != null)) {
        var at = joinSpans(((d.sleep && d.sleep.at) || []).concat(op.at || []));
        d.sleep = d.sleep || {};
        d.sleep.at = at;
        d.sleep.min = spanMinutes(at);
        if (!d.sleep.from) d.sleep.from = 'Apple Health';
      }
    } else if (op.type === 'dayNote') {
      // How the day went: notes with the time they're about (when written, or a moment picked on the day
      // line); "" = no time (a summary). The older single text becomes the first of them.
      d.notes = d.notes || [];
      if (d.text) { d.notes.unshift({ id: 'day', t: '', text: d.text }); delete d.text; }
      for (i = 0; i < d.notes.length && d.notes[i].id !== op.note.id; i++);
      if (op.note.text) d.notes[i] = op.note; else if (i < d.notes.length) d.notes.splice(i, 1);
    } else if (op.type === 'unlog' || op.type === 'undayNote') {
      if (op.id === 'day') delete d.text;
      d.notes = (d.notes || []).filter(function (n) { return n.id !== op.id; });
      d.log = (d.log || []).filter(function (n) { return n.id !== op.id; });
    } else if (op.type === 'gymDay') {
      if (op.on) d.gym = d.gym || {}; else delete d.gym;
    } else if (op.type === 'gymNote') {
      d.gym = d.gym || {};
      if (op.text) d.gym.note = op.text; else delete d.gym.note;
    } else if (op.type === 'gymEx') {
      // The whole list of sets for one exercise that day; an empty list removes the exercise.
      d.gym = d.gym || {};
      var ex = d.gym.ex || [];
      for (i = 0; i < ex.length && ex[i].name !== op.name; i++);
      if (op.sets.length) {
        ex[i] = ex[i] || { name: op.name };
        ex[i].sets = op.sets;
        if (op.note !== undefined) { if (op.note) ex[i].note = op.note; else delete ex[i].note; }
      } else if (i < ex.length) ex.splice(i, 1);
      if (ex.length) d.gym.ex = ex; else delete d.gym.ex;
    }
    tidy(m, op.date);
    return m;
  }

  function isEmpty(o) { for (var k in o) if (o.hasOwnProperty(k)) return false; return true; }

  function tidy(m, date) {
    var d = m.days[date], k;
    for (var part in { tasks: 1, supps: 1 }) {
      if (!d[part]) continue;
      for (k in d[part]) if (d[part].hasOwnProperty(k) && isEmpty(d[part][k])) delete d[part][k];
      if (isEmpty(d[part])) delete d[part];
    }
    if (d.notes && !d.notes.length) delete d.notes;
    if (d.log && !d.log.length) delete d.log;
    if (isEmpty(d)) delete m.days[date];
  }

  // A ticked box on an earlier day: unticking it asks first (so a slip while ticking today's boxes
  // doesn't wipe a past day).
  function isSet(state) { return state === 'done' || state === 'flag'; }

  // The day's notes, by time; ones without a time (summaries) last
  function dayNotes(data, date) {
    var d = dayOf(data, date) || {}, out = [];
    if (d.text) out.push({ id: 'day', t: '', text: d.text });
    for (var i = 0; i < (d.notes || []).length; i++) out.push(d.notes[i]);
    return out.sort(function (a, b) { return (a.t || '99') < (b.t || '99') ? -1 : (a.t || '99') > (b.t || '99') ? 1 : 0; });
  }
  // ... as text, one per line ("14:32 text")
  function dayText(data, date) {
    var n = dayNotes(data, date), out = [];
    for (var i = 0; i < n.length; i++) out.push((n[i].t ? n[i].t + '  ' : '') + n[i].text);
    return out.join('\n');
  }

  // ---- Changes to config.json:
  //   { type: 'status', list: 'tasks'|'supplements', id, date, status }   archive, restore
  //   { type: 'rename', list, id, name }
  //   { type: 'add', list, item }                                          a new task or supplement
  //   { type: 'order', list, ids }                                         the list in this order

  //   { type: 'set', list, id, field, value }                             one field ('' or null: removed), the goals' aim etc.

  function isConfigOp(op) { return op.type === 'status' || op.type === 'rename' || op.type === 'add' || op.type === 'order' || op.type === 'progress' || op.type === 'gymHide' || op.type === 'cardHide' || op.type === 'set'; }

  // Moving an item up (dir -1) or down (1) past the next one on screen (archived ones stay where they are)
  function moveOp(c, list, id, dir, date) {
    var l = (c[list] || []).slice(), i = -1, j, k, ids = [];
    for (k = 0; k < l.length; k++) if (l[k].id === id) i = k;
    if (i < 0) return null;
    for (j = i + dir; j >= 0 && j < l.length && statusOn(l[j], date || today()) !== 'active'; j += dir);
    if (j < 0 || j >= l.length) return null;
    l.splice(j, 0, l.splice(i, 1)[0]);
    for (k = 0; k < l.length; k++) ids.push(l[k].id);
    return { type: 'order', list: list, ids: ids };
  }

  // Colors for new items: the first one no other item uses
  var COLORS = ['#ED93B1', '#9FE1CB', '#FAC775', '#85B7EB', '#F0997B', '#AFA9EC', '#C0DD97', '#F5C4B3', '#B5D4F4', '#D3D1C7',
    '#5DCAA5', '#EFC26B', '#97C459', '#C9A37A'];

  // A new item: id from the name (or random for emoji-only names), its own color, active from today
  function newItem(c, list, name, extra) {
    var all = (c.tasks || []).concat(c.supplements || []), used = {}, ids = {}, i, k;
    for (i = 0; i < all.length; i++) { used[(all[i].color || '').toUpperCase()] = 1; ids[all[i].id] = 1; }
    var base = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || newId(), id = base;
    for (i = 2; ids[id]; i++) id = base + '_' + i;
    var item = { id: id, name: name }, color = COLORS[0];
    for (i = 0; i < COLORS.length; i++) if (!used[COLORS[i]]) { color = COLORS[i]; break; }
    for (k in extra) if (extra.hasOwnProperty(k)) item[k] = extra[k];
    if (!item.color) item.color = color;            // (a goal's practice: its sphere's color)
    item.status = [[today(), 'active']];
    return { type: 'add', list: list, item: item };
  }

  function applyConfig(c, op) {
    var i;
    // the gym progress page: his order of the exercises, how many on its first page
    if (op.type === 'progress') { c.progress = { order: op.order, first: op.first }; return c; }
    // gym exercises off the picker (his ask, 2026-11-08: "so they don't clutter"); their history stays
    if (op.type === 'gymHide') {
      var hid = c.gymHidden || [], k = hid.indexOf(op.name);
      if (op.on && k < 0) hid.push(op.name);
      if (!op.on && k >= 0) hid.splice(k, 1);
      if (hid.length) c.gymHidden = hid; else delete c.gymHidden;
      return c;
    }
    // page cards off the page (his ask, 2026-11-08: "the rest can be archived"); the archive brings them back
    if (op.type === 'cardHide') {
      var ch = c.cardsHidden || [], j = ch.indexOf(op.card);
      if (op.on && j < 0) ch.push(op.card);
      if (!op.on && j >= 0) ch.splice(j, 1);
      if (ch.length) c.cardsHidden = ch; else delete c.cardsHidden;
      return c;
    }
    if (op.type === 'order') {
      var l = c[op.list] || [], byId = {}, out = [];
      for (i = 0; i < l.length; i++) byId[l[i].id] = l[i];
      for (i = 0; i < op.ids.length; i++) if (byId[op.ids[i]]) { out.push(byId[op.ids[i]]); delete byId[op.ids[i]]; }
      for (i = 0; i < l.length; i++) if (byId[l[i].id]) out.push(l[i]);
      c[op.list] = out;
      return c;
    }
    if (op.type === 'add') {
      c[op.list] = c[op.list] || [];
      if (!find(c[op.list], op.item.id)) c[op.list].push(op.item);
      return c;
    }
    var item = find(c[op.list], op.id);
    if (!item) return c;
    if (op.type === 'rename') { if (op.name) item.name = op.name; return c; }
    if (op.type === 'set') {
      if (op.field === 'id' || op.field === 'status') return c;
      if (op.value === '' || op.value === null || op.value === undefined) delete item[op.field]; else item[op.field] = op.value;
      return c;
    }
    if (op.type !== 'status') return c;
    var h = item.status || (item.status = []);
    while (h.length && h[h.length - 1][0] >= op.date) h.pop();
    if (statusOn(item, op.date) !== op.status) h.push([op.date, op.status]);
    return c;
  }

  // ---- To-dos: todo.json = { "items": [{ id, text, on, t, done, rep }], "repeat": [...] }. on = the day it's planned
  // for (the day it was added, or one picked: tomorrow, a day to come), t = when it was written; done = "YYYY-MM-DD
  // HH:MM"; rep = the repeating to-do it came from. On screen it sits on its own day, so an open one slides left as
  // the days pass. All of them stay in the file.

  function isTodoOp(op) { return /^todo(Add|Done|Edit|Del|Auto|Stop)$/.test(op.type); }

  function applyTodo(j, op) {
    j.items = j.items || [];
    // a monthly rule stopped (2026-12-07: he can stop one himself, in the app or the widget; the rule is kept)
    if (op.type === 'todoStop') { for (i = 0; i < (j.repeat || []).length; i++) if (j.repeat[i].id === op.id) j.repeat[i].stop = op.stop; return j; }
    var id = op.item ? op.item.id : op.id, i, k = -1;
    for (i = 0; i < j.items.length; i++) if (j.items[i].id === id) k = i;
    var it = k >= 0 ? j.items[k] : null;
    if (op.type === 'todoAdd') { if (!it) j.items.push(op.item); if (op.item.rep) repeatMade(j, op.item); }
    else if (it && op.type === 'todoDone') { if (op.done) it.done = op.done; else delete it.done; }
    else if (it && op.type === 'todoEdit') {
      if (op.text) it.text = op.text;
      if (op.on) it.on = op.on;
      // desc: a few lines under it, seen when it's open (2026-12-03); goal: the goal it's a step of; '' takes them off
      if (op.desc !== undefined) { if (op.desc) it.desc = op.desc; else delete it.desc; }
      if (op.goal !== undefined) { if (op.goal) it.goal = op.goal; else delete it.goal; }
    }
    else if (it && op.type === 'todoDel') j.items.splice(k, 1);
    else if (it && op.type === 'todoAuto') it.auto = op.auto;
    return j;
  }

  // Repeating to-dos (he asked 2026-10-19 and 10-21): todo.json "repeat": [{ id, text, day, last, stop }], a to-do
  // every month on that day (the month's last day when it's shorter). On that day the app or the widget, whichever
  // looks first, adds it as an ordinary to-do, id "<rule>-YYYY-MM", rep = the rule; the rule's last = that month, so
  // one done or deleted doesn't come back. stop = the day it stopped (kept, not deleted): "stop repeating" in the
  // app's open row or the widget's menu (todoStop, 2026-12-07). A new one, another day: ask Claude.
  function repeatsDue(j, now) {
    var out = [], l = (j && j.repeat) || [], m = now.slice(0, 7), i, r, on;
    for (i = 0; i < l.length; i++) {
      r = l[i];
      on = m + '-' + pad(Math.min(r.day, daysInMonth(now)));
      if (on > now || (r.last && r.last >= m) || (r.stop && r.stop <= on)) continue;
      out.push(repeatTodo(r, on));
    }
    return out;
  }
  // A rule's to-do for its day `on`: the change that adds it (also early: the widget ticks, changes or deletes one
  // still to come, 2026-11-23)
  function repeatTodo(r, on) { return { type: 'todoAdd', item: { id: r.id + '-' + on.slice(0, 7), text: r.text, on: on, t: '', rep: r.id } }; }
  function repeatMade(j, item) {
    var l = j.repeat || [], m = item.on.slice(0, 7);
    for (var i = 0; i < l.length; i++) if (l[i].id === item.rep && !(l[i].last >= m)) l[i].last = m;
  }
  function repeatOf(j, item) {
    var l = (j && j.repeat) || [];
    for (var i = 0; i < l.length; i++) if (item && l[i].id === item.rep) return l[i];
    return null;
  }

  // Steps as shown: the band's count and the ~1,000 he walks at home without it (he asked 2026-10-21). The month
  // files keep the band's count.
  var HOME_STEPS = 1000;
  function stepsOf(day) { return day && day.steps && day.steps.n > 0 ? day.steps.n + HOME_STEPS : null; }

  // auto: a to-do for Claude (2026-12-02, "+ for Claude"): item.auto = { s: 'new' }; the "Auto tasks" chat
  // (D:\code\auto-todo) works on it in its own session and moves s on: 'working', 'ready' (drafts ready),
  // 'ask' (needs him); run = its folder there. Only that chat changes it (todoAuto).
  function newTodo(text, date, auto) {
    var now = new Date(), op = { type: 'todoAdd', item: { id: newId(), text: text, on: date || ymd(now), t: hhmm(now) } };
    if (auto) op.item.auto = { s: 'new' };
    return op;
  }

  // The to-dos on screen: the open ones, and a done one for 15 minutes after it was ticked, then it makes room (he
  // asked 2026-10-20; until then a done one stayed till midnight). They all stay in todo.json.
  var DONE_SHOWN = 15;
  function todosShown(j, now, at) {
    var out = [], l = (j && j.items) || [], t = realMinutes(at || stamp());
    for (var i = 0; i < l.length; i++) if (!l[i].goal && (!l[i].done || t - realMinutes(l[i].done) < DONE_SHOWN)) out.push(l[i]);
    return out.sort(function (a, b) { var x = a.on + (a.t || ''), y = b.on + (b.t || ''); return x < y ? -1 : x > y ? 1 : 0; });
  }

  // The to-dos as the desk widget and the app's to-do card show them (2026-11-02): for each day from first to last
  // with something, [how many, done, open] (today: with the open ones from earlier days; the monthly ones still to
  // come counted on their day), and the list of day sel: today's = todosShown up to today, another day's = all of
  // its own, oldest written first; then the monthly ones to come on sel ({ id: the one it will get, text, on, rep: the
  // rule, coming: true }). A to-do already made from a rule has rep too, but no coming: it's an ordinary one (until
  // 2026-11-23 both were told apart by rep alone, so a made one showed ↻ and couldn't be ticked).
  // allDone: today's list with all that were done today (the widget, on a click on today: 2026-11-02).
  function todoDays(j, now, sel, first, last, allDone) {
    var l = [], rep = (j && j.repeat) || [], days = {}, list = [], i, t, k, c, m, on, r;
    for (i = 0; i < ((j && j.items) || []).length; i++) if (!j.items[i].goal) l.push(j.items[i]);     // a goal's steps: not to-dos
    j = { items: l, repeat: rep };
    function count(d) { return days[d] || (days[d] = [0, 0, 0]); }
    for (i = 0; i < l.length; i++) {
      t = l[i]; k = !t.done && t.on < now ? now : t.on;
      if (k < first || k > last) continue;
      c = count(k); c[0]++; c[t.done ? 1 : 2]++;
    }
    var shown = sel === now ? todosShown(j, now) : l.slice().sort(function (a, b) { var x = a.t || '', y = b.t || ''; return x < y ? -1 : x > y ? 1 : 0; });
    for (i = 0; i < shown.length; i++) if (sel === now ? shown[i].on <= now : shown[i].on === sel) list.push(shown[i]);
    if (allDone && sel === now) for (i = 0; i < l.length; i++) if (l[i].done && l[i].done.slice(0, 10) === now && list.indexOf(l[i]) < 0) list.push(l[i]);
    for (i = 0; i < rep.length; i++) {
      r = rep[i];
      for (m = first.slice(0, 7); m <= last.slice(0, 7); m = addDays(m + '-28', 7).slice(0, 7)) {
        on = m + '-' + pad(Math.min(r.day, daysInMonth(m + '-01')));
        if (on < first || on > last || on < now || (r.last && r.last >= m) || (r.stop && r.stop <= on)) continue;
        c = count(on); c[0]++; c[2]++;
        if (on === sel) list.push({ id: r.id + '-' + m, text: r.text, on: on, rep: r.id, coming: true });
      }
    }
    return { days: days, list: list };
  }

  // ---- Goals (2026-11-26, his ask: the next step in each main area always in sight). config.json:
  //   spheres  [{ id, name, color, status }]                     the areas (finances, personal brand, health), in order
  //   goals    [{ id, sphere, name, aim, why, review, status }]  aim: how he'll know he got there; why: what it's for;
  //                                                               review: the day to look back at it (YYYY-MM-DD)
  // A practice = a task with goal: <goal id> (kind daily, or week + perWeek: n times a week, never missed; streak: n =
  // "7/30" days in a row). A step = a to-do with goal: <goal id> (todo.json items; not on the to-do list): something
  // done in a day; ticked, the next one is typed. The widget and the app's goals card draw goalView.
  function goalView(config, j, data, now) {
    now = now || today();
    var sph = (config && config.spheres) || [], goals = (config && config.goals) || [], tasks = (config && config.tasks) || [];
    var items = (j && j.items) || [], t = realMinutes(stamp()), out = [], i, k, n, g, s, week = [], mon = monday(now);
    for (i = 0; i < 7; i++) week.push(addDays(mon, i));
    function byStamp(a, b) { var x = a.on + (a.t || ''), y = b.on + (b.t || ''); return x < y ? -1 : x > y ? 1 : 0; }
    for (i = 0; i < sph.length; i++) {
      s = sph[i];
      if (statusOn(s, now) !== 'active') continue;
      for (k = 0; k < goals.length; k++) {
        g = goals[k];
        if (g.sphere !== s.id || statusOn(g, now) !== 'active') continue;
        var steps = [], recent = [], prac = [];
        for (n = 0; n < items.length; n++) {
          if (items[n].goal !== g.id) continue;
          if (!items[n].done) steps.push(items[n]);
          else if (t - realMinutes(items[n].done) < DONE_SHOWN) recent.push(items[n]);
        }
        for (n = 0; n < tasks.length; n++) {
          var p = tasks[n], cells = [];
          if (p.goal !== g.id || statusOn(p, now) !== 'active') continue;
          for (var w = 0; w < 7; w++) cells.push(cell(p, data, week[w], now, config));
          prac.push({ task: p, cells: cells, dates: week, hint: hint(p, data, now), done: isDone(p, data, now),
            rest: isDone(p, data, now) || (p.kind === 'week' && weekCount(p, data, now) >= p.perWeek) });
        }
        out.push({ sphere: s, goal: g, color: s.color || '', steps: steps.sort(byStamp), recent: recent.sort(byStamp), practices: prac });
      }
    }
    return out;
  }
  // A new step for a goal (a to-do of its own, for today)
  function newStep(goal, text) { var op = newTodo(text, ''); op.item.goal = goal; return op; }

  function stamp(d) { d = d || new Date(); return ymd(d) + ' ' + hhmm(d); }

  // ---- Apple Health, from the phone's Shortcut: inbox/YYYY-MM-DD-HHMM.txt with entries like
  //   steps 8432                                         that day's steps so far
  //   sleep 2026-10-18T23:08:00+02:00 2026-10-19T02:07:00+02:00     a sleep interval (Mi Fitness: In Bed times)
  //   hr 2026-10-19T17:02:00+02:00 128                   a heart rate sample, beats a minute
  // -> 'steps', 'healthSleep' and 'heart' changes. Times ISO 8601 or "2026-10-19 17:02". Forgiving: the entries
  // can be on lines or not, in any order; only the word, the times and the numbers count. A night belongs to the
  // day it ends on (ending after 18:00: the next day's night).

  var WHEN = /(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})(?::\d{2}(?:[.,]\d+)?)?(Z|[+\-]\d{2}:?\d{2})?/g;
  // The times in s as local "YYYY-MM-DD HH:MM" (one with a time zone: in this device's)
  function whens(s) {
    var out = [], m, d;
    WHEN.lastIndex = 0;
    while ((m = WHEN.exec(s))) {
      var t = m[1] + ' ' + pad(+m[2]) + ':' + m[3];
      if (m[4]) {
        d = new Date(m[1] + 'T' + pad(+m[2]) + ':' + m[3] + ':00' + (m[4] === 'Z' ? 'Z' : m[4].replace(/^([+\-]\d{2}):?(\d{2})$/, '$1:$2')));
        if (!isNaN(d.getTime())) t = stamp(d);
      }
      out.push(t);
    }
    return out;
  }
  // A count as the phone writes it: "8432", "8,432", "8 432", "8432.6", "8 432,6" -> 8432
  function count(s) {
    var m = /\d[\d .,\u00a0\u202f]*/.exec(s);
    if (!m) return NaN;
    return parseInt(m[0].replace(/[ \u00a0\u202f]+$/, '').replace(/[.,]\d{1,2}$/, '').replace(/\D/g, ''), 10);
  }
  // The biggest count on any of the lines (the phone may add a "0" line under the steps)
  function bigCount(s) {
    var l = String(s).split(/[\r\n]+/), best = NaN, n;
    for (var i = 0; i < l.length; i++) if (!isNaN(n = count(l[i])) && !(n <= best)) best = n;
    return best;
  }
  // The dates of the times in s as written (the phone's own day, whatever this device's time zone)
  function phoneDays(s) {
    var out = [], m;
    WHEN.lastIndex = 0;
    while ((m = WHEN.exec(s))) out.push(m[1]);
    return out;
  }
  // The count on each line that has one
  function lineCounts(s) {
    var l = String(s).split(/[\r\n]+/), out = [], n;
    for (var i = 0; i < l.length; i++) if (!isNaN(n = count(l[i]))) out.push(n);
    return out;
  }
  function stampOf(s) { var w = whens(s); return w.length ? w[0] : null; }
  function minutesOf(s) { return parse(s.slice(0, 10)).getTime() / 60000 + +s.slice(11, 13) * 60 + +s.slice(14, 16); }
  function joinSpans(list) {
    var l = list.slice().sort(function (x, y) { return x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0; }), out = [];
    for (var i = 0; i < l.length; i++) {
      var last = out[out.length - 1];
      if (last && l[i][0] <= last[1]) { if (l[i][1] > last[1]) last[1] = l[i][1]; } else out.push([l[i][0], l[i][1]]);
    }
    return out;
  }
  // How long the stretches took, in real minutes: across the clocks changing (the last Sunday of October and of
  // March) a night is an hour longer or shorter than its times say. (minutesOf counts on the clock face.)
  function realMinutes(s) { return new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16)).getTime() / 60000; }
  function spanMinutes(list) { var m = 0; for (var i = 0; i < list.length; i++) m += realMinutes(list[i][1]) - realMinutes(list[i][0]); return Math.round(m); }

  // One day's heart rate samples [minutes, bpm], repeats dropped (Mi Fitness writes the same ones on every sync) ->
  // { hours: { "13": [89, 126], … }: the lowest and highest each hour, max, n (samples), from, at }. When they're
  // readings through the day (not just a low and a high on each hour, which is all Mi Fitness gives Health), also
  // min: { 80: …, 90: …, … }: minutes at or above each bpm (a sample counts till the next one, 5 minutes at most),
  // and cardio: the stretches at or above the cardio box's bpm, "17:02-17:48 …" (as the time tracker's).
  function heartDay(samples, date, bpm, at) {
    var seen = {}, list = [], hours = {}, onHour = 0, min = {}, max = 0, spans = [], base = parse(date).getTime() / 60000, cardio = [], b, i, h;
    for (i = 0; i < samples.length; i++) if (!seen[samples[i].join(' ')]) { seen[samples[i].join(' ')] = 1; list.push(samples[i]); }
    list.sort(function (x, y) { return x[0] - y[0]; });
    for (i = 0; i < list.length; i++) {
      h = String(Math.floor((list[i][0] - base) / 60));
      hours[h] = hours[h] ? [Math.min(hours[h][0], list[i][1]), Math.max(hours[h][1], list[i][1])] : [list[i][1], list[i][1]];
      if ((list[i][0] - base) % 60 === 0) onHour++;
      if (list[i][1] > max) max = list[i][1];
    }
    var out = { hours: hours, max: max, n: list.length, from: 'Apple Health', at: at };
    if (onHour * 2 >= list.length) return out;
    for (i = 0; i < list.length; i++) {
      var t = list[i][0], v = list[i][1], dur = i + 1 < list.length ? Math.min(5, list[i + 1][0] - t) : 1;
      for (b = HR_FROM; b <= HR_TO && v >= b; b += 10) min[b] = (min[b] || 0) + dur;
      if (v >= bpm) {
        var last = spans[spans.length - 1], x = t - base, y = x + Math.max(dur, 1);
        if (last && x <= last[1] + 2) last[1] = Math.max(last[1], y); else spans.push([x, y]);
      }
    }
    for (b in min) if (min.hasOwnProperty(b)) { min[b] = Math.round(min[b]); if (!min[b]) delete min[b]; }
    function hm(x) { x = Math.max(0, Math.min(1439, Math.round(x))); return pad(Math.floor(x / 60)) + ':' + pad(x % 60); }
    for (i = 0; i < spans.length; i++) if (spans[i][1] - spans[i][0] >= 2) cardio.push(hm(spans[i][0]) + '-' + hm(spans[i][1]));
    out.min = min;
    out.cardio = cardio.join(' ');
    return out;
  }

  function healthOps(name, text, config) {
    var m = /(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})/.exec(name), day = m ? m[1] : today(), at = m ? day + ' ' + m[2] + ':' + m[3] : stamp();
    var s = String(text || ''), re = /\b(steps|sleep|hr)\b([\s\S]*?)(?=\b(?:steps|sleep|hr)\b|$)/gi, e, ops = [], steps = {}, nights = {}, beats = {}, k, n;
    while ((e = re.exec(s))) {
      var kind = e[1].toLowerCase(), times = whens(e[2]), rest = e[2].replace(WHEN, ' ');
      if (kind === 'steps') {
        // "steps 1318": the file's day (the biggest number; the phone adds a "0" line). With dates, a day each, the
        // date as the phone wrote it: "steps 2026-10-18T00:00:00+02:00 9234", or the samples' days and then their
        // counts, a line each in the same order ("steps 2026-10-18T…\n2026-10-19T… 9234\n1318"). A 0 is no count.
        var days = phoneDays(e[2]), nums = lineCounts(rest), j;
        if (!days.length) { n = bigCount(rest); if (n > 0 && !(n <= steps[day])) steps[day] = n; }
        else if (nums.length === days.length || days.length === 1) {
          for (j = 0; j < days.length && j < nums.length; j++) if ((n = nums[j]) > 0 && !(n <= steps[days[j]])) steps[days[j]] = n;
        }
      } else if (kind === 'sleep') {
        if (times.length < 2 || !(times[0] < times[1])) continue;
        k = +times[1].slice(11, 13) >= 18 ? addDays(times[1].slice(0, 10), 1) : times[1].slice(0, 10);
        (nights[k] = nights[k] || []).push([times[0], times[1]]);
      } else if (times.length && (n = count(rest)) >= 25 && n <= 250) {
        k = times[0].slice(0, 10);
        (beats[k] = beats[k] || []).push([minutesOf(times[0]), n]);
      }
    }
    for (k in steps) if (steps.hasOwnProperty(k)) ops.push({ type: 'steps', date: k, steps: { n: steps[k], at: at } });
    for (k in nights) if (nights.hasOwnProperty(k)) ops.push({ type: 'healthSleep', date: k, at: joinSpans(nights[k]) });
    var ct = cardioTask(config), bpm = (ct && ct.bpm) || 110;
    for (k in beats) if (beats.hasOwnProperty(k)) ops.push({ type: 'heart', date: k, heart: heartDay(beats[k], k, bpm, at) });
    return ops;
  }

  // ---- Files: readable JSON, days in order, short arrays and objects on one line

  function serialize(m) {
    var days = {}, keys = [];
    for (var k in m.days) if (m.days.hasOwnProperty(k)) keys.push(k);
    keys.sort();
    for (var i = 0; i < keys.length; i++) days[keys[i]] = m.days[keys[i]];
    var out = {};
    for (k in m) if (m.hasOwnProperty(k)) out[k] = k === 'days' ? days : m[k];
    return format(out, '') + '\n';
  }

  function serializeConfig(c) { return format(c, '') + '\n'; }
  function serializeTodo(j) { return format(j, '') + '\n'; }

  function format(v, ind) {
    var flat = JSON.stringify(v);
    if (v === null || typeof v !== 'object' || flat.length + ind.length <= 100) return flat;
    var inner = ind + ' ', parts = [];
    if (Object.prototype.toString.call(v) === '[object Array]') {
      for (var i = 0; i < v.length; i++) parts.push(inner + format(v[i], inner));
      return '[\n' + parts.join(',\n') + '\n' + ind + ']';
    }
    for (var k in v) if (v.hasOwnProperty(k)) parts.push(inner + JSON.stringify(k) + ': ' + format(v[k], inner));
    return '{\n' + parts.join(',\n') + '\n' + ind + '}';
  }

  // ---- Base64 of UTF-8 text (the GitHub API sends file contents this way)

  function toB64(s) { return btoa(unescape(encodeURIComponent(s))); }
  function fromB64(b) { return decodeURIComponent(escape(atob(b.replace(/\s/g, '')))); }

  function newId() { return Math.random().toString(36).slice(2, 8); }

  return {
    WEEKDAYS: WEEKDAYS, pad: pad, ymd: ymd, parse: parse, addDays: addDays, diffDays: diffDays, today: today,
    hhmm: hhmm, weekday: weekday, monday: monday, monthOf: monthOf, weeks: weeks, span: span, statusOn: statusOn, find: find,
    dayOf: dayOf, entryOf: entryOf, isDone: isDone, windowOf: windowOf, cell: cell, weekCount: weekCount, streak: streak,
    goalView: goalView, newStep: newStep,
    hint: hint, rows: rows, suppOf: suppOf, suppRows: suppRows, isSet: isSet, apply: apply, dayText: dayText,
    dayNotes: dayNotes, lastDose: lastDose, isConfigOp: isConfigOp, newItem: newItem, moveOp: moveOp, applyConfig: applyConfig,
    isTodoOp: isTodoOp, applyTodo: applyTodo, newTodo: newTodo, todosShown: todosShown, todoDays: todoDays, repeatsDue: repeatsDue,
    repeatTodo: repeatTodo, repeatOf: repeatOf, stepsOf: stepsOf, HOME_STEPS: HOME_STEPS, realMinutes: realMinutes, stamp: stamp,
    serializeTodo: serializeTodo, healthOps: healthOps, joinSpans: joinSpans, cardioMin: cardioMin, cardioTask: cardioTask,
    serialize: serialize, serializeConfig: serializeConfig, toB64: toB64, fromB64: fromB64, newId: newId
  };
})();

if (typeof module !== 'undefined') module.exports = Core;

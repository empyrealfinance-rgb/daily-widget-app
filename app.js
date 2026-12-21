// One page: to-dos, tasks and supplements as ledgers, weeks Monday to Sunday, the weeks to come to the
// right (swipe on to plan; they all move together; the date at the top brings them back). A box with a
// note gets a small dot in its corner; the note itself stays out of sight.
//   click a box                                   done / not done (gym: the gym panel; supplement: taken now);
//                                                 unticking an earlier day asks first
//   right-click, Ctrl/Alt+click, long-press a box its note (Enter saves, Esc closes); a day of steps or sleep too
//   click a date                                  that day's journal; a day to come: a new to-do for it
//   click a name                                  rename it (Enter saves), move it up or down, Archive
//   the empty box under the to-dos                type a new to-do in place (Enter adds it, Esc drops it)
//   +                                             a new task or supplement
// To-dos: each on the day it's planned for (today, or a day picked), so an open one slides left as days
// pass; a done one is ticked and crossed out, and makes room 15 minutes later. Under the lists, today: the day as
// a line (sleep, screen time, client work from the laptop's time tracker) and the journal: notes with the
// time they're about (right-click the line for a moment of the day). The chart button: everything for a
// week, month or year.
// Drawn from Store's data with Core's rules; every change goes through Store.change().

(() => {
  const $ = sel => document.querySelector(sel);
  const main = $('#main'), pop = $('#pop'), sheetEl = $('#sheet'), statusEl = $('#status');

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const pretty = d => { const x = Core.parse(d); return `${WD[x.getDay()]} ${x.getDate()} ${MONTHS[x.getMonth()]}`; };
  const rel = d => {
    const n = Core.diffDays(d, Core.today());
    return n === 0 ? 'today' : n === 1 ? 'yesterday' : n < 7 ? `${n} days ago` : pretty(d);
  };

  // A color per task, or the classic green for all (settings)
  const GREEN = '#4b8458';
  const prefs = { colors: true };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem('dw.prefs') || '{}')); } catch {}
  const savePrefs = () => { try { localStorage.setItem('dw.prefs', JSON.stringify(prefs)); } catch {} };
  const colorOf = item => (prefs.colors && item.color) || GREEN;
  const listOf = (cfg, list) => (list === 'supps' ? cfg.supplements : cfg.tasks) || [];

  // ---- Drawing the page

  let deferred = false;
  const typing = () => { const a = document.activeElement; return !!a && /^(INPUT|TEXTAREA)$/.test(a.tagName); };

  function render() {
    deferred = false;
    $('#title').textContent = pretty(Core.today());
    renderStatus();
    if (!Store.ready()) { main.innerHTML = setupView(); return; }
    const cfg = Store.config(), data = Store.data(), now = Core.today();
    if (!(cfg.tasks || []).length && !(cfg.supplements || []).length) {
      main.innerHTML = `<p class="muted center">${Store.status().state === 'error' ? esc(Store.status().error) : 'Loading…'}</p>`;
      return;
    }
    const active = list => (list || []).filter(t => Core.statusOn(t, now) === 'active');
    const labels = active(cfg.tasks).map(t => [t.name, Core.hint(t, data, now)])
      .concat(active(cfg.supplements).map(s => [s.name, s.dose || '']));
    // a repeating to-do's day: add it (quiet: no second draw from inside this one)
    const due = Core.repeatsDue(Store.todo(), now);
    if (due.length) { const q = quiet; quiet = true; due.forEach(op => Store.change(op)); quiet = q; }
    const L = shown = layout(labels), dates = calendar(now, L.weeks);
    const scroll = scrollState();
    const tasks = Core.rows(cfg, data, dates, now).filter(r => r.cells.some(c => c.state !== 'none' && c.state !== 'off'));
    const supps = Core.suppRows(cfg, data, dates, now);
    const health = healthRows(data, dates, now);
    const cards = {
      todo: todoCard(cfg, data, now), screen: screenCard(data, now), today: todayCard(data, now), gym: gymCard(data, now),
      health: health.length ? ledger('health', health, dates, L) : '', journal: journalCard(data, now),
      tasks: ledger('tasks', tasks, dates, L), supps: supps.length ? ledger('supps', supps, dates, L) : '',
    };
    const nArch = nArchived(cfg);
    // at the bottom: the archive (the "gym progress" button there went 2026-11-08: the gym card has "progress")
    main.innerHTML = cardOrder().filter(k => !(cfg.cardsHidden || []).includes(k)).map(k => cards[k]).join('') + '<div class="pagebtns">' +
      (nArch ? `<button class="arcbtn" data-act="archive">archive · ${nArch}</button>` : '') + '</div>';
    // folded cards: only their title row (prefs.fold, kept on this device)
    main.querySelectorAll('.card[data-card]').forEach(c => c.classList.toggle('folded', !!(prefs.fold || {})[c.dataset.card]));
    restoreScroll(scroll);
    homeKeeper.disconnect();
    main.querySelectorAll('.ledger .scroller').forEach(sc => homeKeeper.observe(sc));
    fade();
    main.querySelectorAll('.dtext, .tk.open .tkta').forEach(grow);
  }

  function renderStatus() {
    const st = Store.status(), n = Store.waiting();
    let text = '';
    if (!Store.ready()) text = 'set up';
    else if (st.state === 'error') text = 'sync problem';
    else if (st.state === 'offline') text = n ? `offline · ${n} waiting` : 'offline';
    else if (n || st.state === 'syncing') text = 'saving…';
    else if (st.state === 'ok') text = 'saved';
    statusEl.textContent = text;
    statusEl.classList.toggle('problem', st.state === 'error');
  }

  function setupView() {
    return `<div class="card narrow"><h3>Connect to GitHub</h3>
      <p class="muted">This app keeps your data in your private daily-widget repo. It needs a token for that repo, once per device.</p>
      <button class="btn primary" data-act="settings">Open settings</button></div>`;
  }

  // The name column is as wide as the longest name (with its hint), so short names (an emoji) leave
  // room for the boxes. Wide screens show as many weeks as fit, a phone shows one and swipes back.
  const GAP = 4, WEEK_GAP = 10;
  const ruler = document.createElement('canvas').getContext('2d');
  function textWidth(text, px) {
    ruler.font = `${px}px ${getComputedStyle(document.body).fontFamily}`;
    return ruler.measureText(text).width;
  }
  function layout(labels) {
    const narrow = innerWidth < 500;
    const inner = Math.min(main.clientWidth || innerWidth, 1200) - (narrow ? 16 + 20 : 24 + 28);   // main and card padding
    let label = textWidth('supplements', 12);
    for (const [name, hint] of labels) label = Math.max(label, textWidth(name, narrow ? 13.5 : 14) + (hint ? 6 + textWidth(hint, 11) : 0));
    label = Math.min(Math.ceil(label) + (prefs.colors ? 9 : 0) + 14, narrow ? 150 : 240);
    const avail = inner - label - WEEK_GAP;
    let cell = 24;
    const fit = Math.floor((avail + WEEK_GAP) / (7 * cell + 6 * GAP + WEEK_GAP));
    if (fit < 2) {
      // a phone: seven days in view, whichever they are (a week's gap among them or not): what's left over goes to
      // the names, so no sliver of another day shows
      cell = Math.max(20, Math.min(34, Math.floor((avail - 6 * GAP - WEEK_GAP) / 7)));
      label = Math.max(label, inner - 2 * WEEK_GAP - 7 * cell - 6 * GAP);
    }
    // how many of the oldest days in view fade out: 4 on a phone, a week when two fit, two weeks when more do
    const fadeDays = fit < 2 ? 4 : fit < 3 ? 7 : 14;
    return { label, cell, weeks: fit >= 2 ? Math.min(fit, 8) : 6, fadeDays };
  }

  // The days on the page: the weeks that fit (a phone: six, to swipe back to), then two months to come, to
  // swipe on to.
  function calendar(now, weeks) {
    return Core.span(Core.addDays(Core.monday(now), -7 * (weeks - 1)), Core.addDays(Core.monday(Core.addDays(now, 7 * 8)), 6));
  }

  // Older days fade out toward the left edge of what's in view, the oldest faintest; it follows a
  // swipe back. Today and days to come never fade. Positions are all read first, then set, so the page is laid
  // out once per frame.
  let shown = null, fading = false;
  function fade() {
    fading = false;
    if (!shown) return;
    const now = Core.today(), L = shown, set = [];
    const span = L.fadeDays * (L.cell + GAP) + (L.fadeDays > 7 ? WEEK_GAP : 0);
    main.querySelectorAll('.ledger').forEach(card => {
      const x0 = card.querySelector('.scroller').getBoundingClientRect().left + L.label + WEEK_GAP;
      card.querySelectorAll('.sq[data-date], .dh').forEach(el => {
        if ((el.dataset.date || el.dataset.day) >= now) return;
        const t = (el.getBoundingClientRect().left - x0) / span;
        set.push([el, t >= 1 ? '1' : Math.max(0.2, 0.2 + 0.8 * t).toFixed(2)]);
      });
    });
    for (const [el, v] of set) if (el.style.getPropertyValue('--fade') !== v) el.style.setProperty('--fade', v);
  }

  // The ledgers move together: the one being swiped (or wheeled) leads, the others follow it.
  let driver = null, atHome = true;
  const lead = ev => { driver = ev.target.closest ? ev.target.closest('.scroller') : null; };
  main.addEventListener('touchstart', lead, { passive: true, capture: true });
  main.addEventListener('wheel', lead, { passive: true, capture: true });
  main.addEventListener('pointerdown', lead, true);
  main.addEventListener('scroll', ev => {
    const sc = ev.target;
    if (sc === driver) {
      main.querySelectorAll('.ledger .scroller').forEach(o => { if (o !== sc && Math.abs(o.scrollLeft - sc.scrollLeft) > 1) o.scrollLeft = sc.scrollLeft; });
      atHome = Math.abs(sc.scrollLeft - homeLeft(sc)) < 4;
    }
    if (!fading) { fading = true; requestAnimationFrame(fade); }
  }, true);

  // Where the ledgers open: tomorrow at the right edge, as on the widget (a phone: the five days before today,
  // today, tomorrow); swipe on for the days to come. A redraw keeps them where they were swiped to (or at that
  // spot, when they weren't); the date at the top brings them back.
  function homeLeft(sc) {
    const dh = sc.querySelector(`.dh[data-day="${Core.addDays(Core.today(), 1)}"]`);
    return dh ? Math.max(0, dh.offsetLeft + dh.offsetWidth + 1 - sc.clientWidth) : sc.scrollWidth;
  }
  // A launch can lay the page out at another width first, or hidden (the Home Screen app does): while the
  // ledgers are at home, they stay there whatever width they end up with.
  const homeKeeper = new ResizeObserver(() => {
    if (atHome) main.querySelectorAll('.ledger .scroller').forEach(sc => { sc.scrollLeft = homeLeft(sc); });
  });
  function scrollState() {
    const sc = main.querySelector('.ledger .scroller');
    return sc ? { left: sc.scrollLeft } : null;
  }
  function restoreScroll(s) {
    main.querySelectorAll('.ledger .scroller').forEach(sc => { sc.scrollLeft = !s || atHome ? homeLeft(sc) : s.left; });
  }
  $('#title').addEventListener('click', () => {
    driver = null;
    atHome = true;
    main.querySelectorAll('.ledger .scroller').forEach(sc => sc.scrollTo({ left: homeLeft(sc), behavior: 'smooth' }));
  });

  // One card: tasks, supplements or health. Weekday letters and dates over the columns (a month's name on
  // its 1st), the rows, and + to add.
  function ledger(list, rows, dates, L) {
    const now = Core.today(), weeks = [];
    for (let i = 0; i < dates.length; i += 7) weeks.push(dates.slice(i, i + 7));
    const head = `<div class="lrow head"><div class="lab"><span class="title grip">${{ todo: 'to-do', tasks: 'tasks', supps: 'supplements', health: 'health' }[list]}</span></div>` +
      weeks.map(w => `<div class="wk">${w.map((d, i) => {
        const n = +d.slice(8), lbl = n === 1 ? MONTHS[+d.slice(5, 7) - 1] : n;
        return `<button class="dh${d === now ? ' today' : ''}${n === 1 ? ' m1' : ''}" data-day="${d}" title="${pretty(d)}"><span>${'MTWTFSS'[i]}</span>${lbl}</button>`;
      }).join('')}</div>`).join('') + '</div>';
    const body = list === 'health' ? rows.map(r =>
      `<div class="lrow${r.tall ? ' tall' : ''}"><div class="lab"><span class="name"><i style="background:${r.color}"></i><span class="n">${r.name}</span>` +
      `${r.hint ? `<span class="hint">${r.hint}</span>` : ''}</span></div>` +
      weeks.map(w => `<div class="wk">${w.map(d => (r.name === 'sleep' ? night(r, d, L) : stepsCell(r, d, L))).join('')}</div>`).join('') + '</div>').join('') : rows.map(r => {
      const c = colorOf(r);
      return `<div class="lrow"><div class="lab"><button class="name${r.quiet ? ' quiet' : ''}" data-info="${r.id}" data-list="${list}">` +
        (prefs.colors && r.color ? `<i style="background:${c}"></i>` : '') +
        `<span class="n">${esc(r.name)}</span>${r.hint ? `<span class="hint">${esc(r.hint)}</span>` : ''}</button></div>` +
        weeks.map((w, wi) => `<div class="wk">${w.map((d, di) => box(r, r.cells[wi * 7 + di], list, c)).join('')}</div>`).join('') +
        '</div>';
    }).join('');
    // today's column: a warm band behind it, fading out at its ends
    const ti = dates.indexOf(now), tx = L.label + WEEK_GAP + Math.floor(ti / 7) * (7 * L.cell + 6 * GAP + WEEK_GAP) + (ti % 7) * (L.cell + GAP);
    const band = ti < 0 ? '' : `<i class="tcol" style="left:${tx - 3}px;width:${L.cell + 6}px"></i>`;
    return `<section class="card ledger" data-list="${list}" data-card="${list}" ` +
      `style="--cell:${L.cell}px;--label:${L.label}px;--gap:${GAP}px;--wgap:${WEEK_GAP}px">` +
      `<div class="scroller">${band}${head}${body}</div>` +
      (list === 'health' ? '' : `<button class="addb" data-add="${list}" aria-label="Add">+</button>`) + '</section>';
  }

  // ---- Health: Apple Health's steps and the nights' sleep, a day each (docs/HEALTH.md); a row shows once it has
  // a day. Beside the name, the last 7 days' average.
  //   steps  a taller row: the day as a bar like Apple Health's, 12,000 = the row, the count on top of it; a faint
  //          mark at 7,000 (the goal), a bar that reaches it solid
  //   sleep  a taller row: the night as a vertical line, its length the time asleep (up to 12 hours), broken
  //          where he woke up; a faint mark at 8 hours; the hours under it
  // A day of either takes a note like a box (right-click, Ctrl/Alt+click, long-press; day.health.<row>.note).
  const STEPS = '#6cb4c4', SLEEP = '#8e8bd6', STEP_GOAL = 7000, STEP_TOP = 12000;
  function healthRows(data, dates, now) {
    const steps = {}, sleep = {}, nights = {}, notes = { steps: {}, sleep: {} };
    for (const d of dates) {
      const day = Core.dayOf(data, d);
      if (Core.stepsOf(day)) steps[d] = Core.stepsOf(day);
      if (day && day.sleep && day.sleep.min) { sleep[d] = day.sleep.min; nights[d] = day.sleep; }
      for (const k in (day && day.health) || {}) if (notes[k] && day.health[k].note) notes[k][d] = day.health[k].note;
    }
    const avg = (vals, fmt) => {
      const l = [];
      for (let i = 0; i < 7; i++) { const v = vals[Core.addDays(now, -i)]; if (v != null) l.push(v); }
      return l.length ? 'avg ' + fmt(Math.round(l.reduce((a, b) => a + b, 0) / l.length)) : '';
    };
    const out = [];
    if (Object.keys(steps).length) out.push({ name: 'steps', color: STEPS, vals: steps, fmt: kSteps, hint: avg(steps, kSteps), notes: notes.steps, tall: true });
    if (Object.keys(sleep).length) out.push({ name: 'sleep', color: SLEEP, vals: sleep, nights, fmt: hm, hint: avg(sleep, hm), notes: notes.sleep, tall: true });
    return out;
  }
  const kSteps = n => (n < 1000 ? String(Math.round(n)) : n < 9950 ? (n / 1000).toFixed(1) + 'k' : Math.round(n / 1000) + 'k');
  const nSteps = n => Math.round(n).toLocaleString('en-US');
  // A health cell: a button for its note on the days so far (a dot in the corner when it has one)
  function hcell(r, d, cls, style, title, inner) {
    if (d > Core.today()) return `<span class="sq ${cls}"></span>`;
    const note = r.notes[d];
    return `<button class="sq ${cls}${note ? ' noted' : ''}" data-hrow="${r.name}" data-date="${d}" style="${style}" ` +
      `title="${esc(title + (note ? ' · ' + note : ''))}">${inner}</button>`;
  }
  // A day's steps: a bar, 12,000 = the row (less the count on top), solid once it reaches the goal
  function stepsCell(r, d, L) {
    const v = r.vals[d], title = `${pretty(d)}: ${v != null ? nSteps(v) + ' steps' : 'no steps'}`;
    const room = Math.round(L.cell * 3) - 14, per = room / STEP_TOP, style = `--g:${Math.round(STEP_GOAL * per)}px;--c:${r.color}`;
    if (v == null) return hcell(r, d, 'st', style, title, '');
    const h = Math.max(3, Math.min(room, v * per)).toFixed(1);
    return hcell(r, d, `st${v >= STEP_GOAL ? ' goal' : ''}`, style, title, `<b>${nSteps(v)}</b><i style="height:${h}px"></i>`);
  }
  // A night: the time asleep as a vertical line, 12 hours = the row's height (less the hours under it). Broken where
  // he woke up: at the wake-ups' times from the screenshots' stage chart (wakes), else at the gaps between Apple
  // Health's In Bed stretches, else, for a night from the screenshots (woke = how many times), evenly.
  function night(r, d, L) {
    const s = r.nights[d], rowH = Math.round(L.cell * 3), room = rowH - 14, per = room / 720;
    const guide = `--g:${Math.round(14 + 480 * per)}px`;
    if (!s) return hcell(r, d, 'sl', guide, `${pretty(d)}: no sleep`, '');
    const spans = (s.at || []).map(([a, b]) => Core.diffDays(a.slice(0, 10), b.slice(0, 10)) * 1440 + toMin(b.slice(11)) - toMin(a.slice(11))).filter(m => m > 0);
    const exact = wakeParts(s), woke = exact ? exact.length - 1 : s.woke != null ? s.woke : Math.max(0, spans.length - 1);
    const parts = exact || (spans.length === woke + 1 ? spans : Array(woke + 1).fill(1));
    const sum = parts.reduce((a, b) => a + b, 0), len = Math.min(room, s.min * per);
    const segs = parts.map(p => `<i style="height:${Math.max(2, len * p / sum - (woke ? 2 : 0)).toFixed(1)}px"></i>`).join('');
    return hcell(r, d, 'sl', `${guide};--c:${r.color}`, `${pretty(d)}: slept ${hm(s.min)}, woke ${woke}×`,
      `<span class="ln">${segs}</span><b>${hm(s.min)}</b>`);
  }
  // The stretches asleep between the wake-ups (wakes: [["02:14", 6], …], when and how many minutes), from falling
  // asleep to getting up; null when there are none or they don't fit the night
  function wakeParts(s) {
    if (!s.wakes || !s.wakes.length || !s.at || !s.at.length) return null;
    const t0 = s.at[0][0], t1 = s.at[s.at.length - 1][1], a = toMin(t0.slice(11));
    const z = Core.diffDays(t0.slice(0, 10), t1.slice(0, 10)) * 1440 + toMin(t1.slice(11)), out = [];
    let cur = a;
    for (const [hhmm, m] of s.wakes) {
      let w = toMin(hhmm);
      if (w < a) w += 1440;
      out.push(w - cur);
      cur = w + (m || 0);
    }
    out.push(z - cur);
    return out.every(x => x > 0) ? out : null;
  }
  // A health day's note (steps or sleep), like a box's
  function healthNotePop(el) {
    const { hrow, date } = el.dataset, day = Core.dayOf(Store.data(), date) || {};
    const cur = (day.health && day.health[hrow] && day.health[hrow].note) || '';
    const what = hrow === 'steps' ? (day.steps ? nSteps(Core.stepsOf(day)) + ' steps' : '') : (day.sleep && day.sleep.min ? 'slept ' + hm(day.sleep.min) : '');
    openPop(el, `<div class="ph"><i style="background:${hrow === 'steps' ? STEPS : SLEEP}"></i>${hrow} · ${pretty(date)}${what ? ' · ' + what : ''}</div>` +
      `<textarea rows="1">${esc(cur)}</textarea>`, {
      save: () => {
        const text = pop.querySelector('textarea').value.trim();
        if (text !== cur) Store.change({ type: 'healthNote', date, id: hrow, text, at: Core.stamp() });
      },
    });
  }

  // ---- Moving the cards: hold a card's title for half a second, then drag it up or down. The order is kept on
  // this device (prefs.pageOrder); a card added later goes to the end. Since 2026-11-08 (his ask, "that's it for now,
  // the rest can be archived"): to-do, gym, screen time, journal; today and health in the archive (config cardsHidden).
  // A new key, so the order dragged before (prefs.pageCards) doesn't keep the old one.
  // 2026-12-01 (his ask): gym right under the to-dos, above goals; moved there once on every device (prefs.gymUp)
  const CARDS = ['todo', 'gym', 'screen', 'journal', 'today', 'health'];      // (goals: in the today list since 2026-12-03)
  if (!prefs.gymUp) {
    const o = (prefs.pageOrder || []).filter(k => k !== 'gym'), i = o.indexOf('todo');
    if (o.length) { o.splice(i + 1, 0, 'gym'); prefs.pageOrder = o; }
    prefs.gymUp = true;
    savePrefs();
  }
  const CARD_NAMES = { todo: 'to-do', goals: 'goals', gym: 'gym', screen: 'screen time', journal: 'journal', today: 'today', health: 'health' };
  // a card new since the order was dragged goes after the one before it in CARDS (goals: under the to-dos)
  function cardOrder() {
    const o = (prefs.pageOrder || []).filter(k => CARDS.includes(k));
    CARDS.forEach((k, i) => { if (!o.includes(k)) o.splice(i ? o.indexOf(CARDS[i - 1]) + 1 : 0, 0, k); });
    return o;
  }
  let drag = null, dragEnded = 0;
  // A tap on a card's title folds it to its title row, or unfolds it (2026-12-01, his ask: "fold all of them or unfold
  // just the ones I need, and make it stick"); a hold still drags it. Kept on this device (prefs.fold).
  function foldCard(k) {
    prefs.fold = Object.assign({}, prefs.fold);
    if (prefs.fold[k]) delete prefs.fold[k]; else prefs.fold[k] = true;
    savePrefs();
    render();
  }
  main.addEventListener('pointerdown', ev => {
    const card = ev.target.closest('.grip') && ev.target.closest('.card[data-card]');
    if (!card || drag) return;
    const d = drag = { card, id: ev.pointerId, x: ev.clientX, y: ev.clientY, on: false };
    d.timer = setTimeout(() => {
      d.on = true;
      d.grab = d.y - card.getBoundingClientRect().top;
      card.classList.add('lifted');
      if (navigator.vibrate) navigator.vibrate(10);
    }, 450);
  });
  function endDrag(keep) {
    const d = drag;
    drag = null;
    if (!d) return;
    clearTimeout(d.timer);
    if (!d.on) return;
    d.card.classList.remove('lifted');
    dragEnded = Date.now();
    d.card.style.transform = '';
    if (keep) {
      const shown = [...main.querySelectorAll('.card[data-card]')].map(c => c.dataset.card);
      prefs.pageOrder = [...shown, ...cardOrder().filter(k => !shown.includes(k))];
      savePrefs();
    }
    render();
  }
  addEventListener('pointermove', ev => {
    const d = drag;
    if (!d || ev.pointerId !== d.id) return;
    if (!d.on) {                                      // moved before the half second: a swipe, not a hold
      if (Math.abs(ev.clientX - d.x) > 8 || Math.abs(ev.clientY - d.y) > 8) { clearTimeout(d.timer); drag = null; }
      return;
    }
    const c = d.card, prev = c.previousElementSibling, next = c.nextElementSibling;
    c.style.transform = '';
    const mid = el => el.getBoundingClientRect().top + el.offsetHeight / 2;
    if (prev && prev.matches('.card[data-card]') && ev.clientY < mid(prev)) main.insertBefore(c, prev);
    else if (next && next.matches('.card[data-card]') && ev.clientY > mid(next)) main.insertBefore(next, c);
    c.style.transform = `translateY(${ev.clientY - d.grab - c.getBoundingClientRect().top}px)`;
    if (ev.clientY < 60) scrollBy(0, -12); else if (ev.clientY > innerHeight - 60) scrollBy(0, 12);
  });
  addEventListener('pointerup', ev => { if (drag && ev.pointerId === drag.id) endDrag(true); });
  addEventListener('pointercancel', ev => { if (drag && ev.pointerId === drag.id) endDrag(drag.on); });
  addEventListener('touchmove', ev => { if (drag && drag.on) ev.preventDefault(); }, { passive: false });

  // ---- Today (2026-12-03, his pick "A" of three drafts: "simpler and actually functional, less buggy"; until then a
  // month over the to-dos, three day meters, ↑ ↓ moving a to-do's day while typing, and a goals card of its own).
  // One list. On top what's due today: the tracked tasks (config tasks due today, the box is today's), the
  // supplements, the to-dos for today and the open ones from earlier days ("‹ Wed"); under LATER the to-dos for days to
  // come and the tracked tasks due another day, by day. A tap on a name opens it right there, one at a time: its name
  // and description as plain text fields (arrows, Home, End move the caret; only a day chip changes the day), how
  // often (once / daily / weekly), its day, the last three weeks of a tracked one, its goal, remove. Nothing opens
  // above it, so the page doesn't jump. "+ new" opens the same fields at the end of today's list. Remove: off every
  // screen, "removed · undo" for a few seconds; a to-do is deleted, a task or supplement gets status 'removed' (its
  // history stays; Claude brings it back on request). Goals' steps (to-dos with goal) and practices (tasks with goal)
  // are rows like any other; the goal is a chip in the open view. A to-do: once (todo.json); daily / weekly: a task.
  const AMB = '#FFB547', BLU = '#2E7BFF', FADE_MS = 2300;
  // open: the row open ('d:<to-do id>', 't:<task id>', 's:<supplement id>'); form: the new one being written; removed:
  // the last one removed, for its undo; fading: ticked to-dos fading out (id -> when)
  const tk = { open: null, form: null, removed: null, fading: new Map(), allSteps: false };
  const late = (d, now) => '‹ ' + (Core.diffDays(d, now) < 7 ? WD[Core.weekday(d)] : `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1]}`);
  const dayWord = d => {
    const n = Core.diffDays(Core.today(), d);
    return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n > 1 && n < 7 ? WD[Core.weekday(d)] : `${WD[Core.weekday(d)]} ${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1]}`;
  };
  const todoItems = () => Store.todo().items || [];
  const findTodo = id => todoItems().find(x => x.id === id);
  const activeOf = (list, now) => (list || []).filter(t => Core.statusOn(t, now) === 'active');
  const WDS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const goalColor = gid => { const cfg = Store.config(), g = Core.find(cfg.goals, gid), s = g && Core.find(cfg.spheres, g.sphere); return (s && s.color) || ''; };

  // The boxes' colors: the desk widget's gradient by row, "sunrise" (2026-12-07, his ask: "цвета сделай так же как на
  // виджете"), tasks then supplements; settings' "a color per task" off: all green
  const GRAD = [0xF2C46D, 0xEE9F78, 0xE0819A, 0xC783B8, 0x9A86C8];
  function gradColor(n, total) {
    const t = total > 1 ? n / (total - 1) * (GRAD.length - 1) : 0, i = Math.min(GRAD.length - 2, Math.floor(t)), k = t - i;
    let out = 0;
    for (const sh of [16, 8, 0]) out |= Math.round(((GRAD[i] >> sh) & 255) * (1 - k) + ((GRAD[i + 1] >> sh) & 255) * k) << sh;
    return '#' + out.toString(16).padStart(6, '0');
  }

  function todoCard(cfg, data, now) {
    const tasks = activeOf(cfg.tasks, now), supps = activeOf(cfg.supplements, now);
    const due = tasks.filter(t => Core.windowOf(t, now));
    // every box with its last seven days, today last (2026-12-07, his pick B: a week back from today, whatever day it
    // is); a task not due today is in the list too, its week to see (until then under "later")
    const days7 = Core.span(Core.addDays(now, -6), now), cells = {};
    for (const r of Core.rows(cfg, data, days7, now)) cells['t:' + r.id] = r.cells;
    for (const r of Core.suppRows(cfg, data, days7, now)) cells['s:' + r.id] = r.cells;
    const nRows = tasks.length + supps.length, colorAt = i => (prefs.colors ? gradColor(i, nRows) : GREEN);
    const items = todoItems().filter(t => !t.done || tk.fading.has(t.id));
    const byStamp = (a, b) => ((a.on + (a.t || '')) < (b.on + (b.t || '')) ? -1 : 1);
    // three blocks (his ask 2026-12-21): the to-dos for today (overdue ones too), the dailies, and the next step
    // toward a goal - one per goal, two at most on screen ("just 1 task that I should be focusing on"), the rest
    // behind "more steps"; a goal's practices stay with the dailies
    const plain = items.filter(t => !t.goal), steps = items.filter(t => t.goal);
    const nowTodos = plain.filter(t => t.on <= now).sort(byStamp), laterTodos = plain.filter(t => t.on > now && t.on <= Core.addDays(now, 30));   // "later": the next 30 days only (his ask 2026-12-09)
    const goalOrder = Core.goalView(cfg, Store.todo(), data, now).map(v => v.goal.id);
    const byGoal = new Map();
    for (const t of steps.slice().sort(byStamp)) { if (!byGoal.has(t.goal)) byGoal.set(t.goal, []); byGoal.get(t.goal).push(t); }
    const gids = [...byGoal.keys()].sort((a, b) => ((goalOrder.indexOf(a) + 1 || 99) - (goalOrder.indexOf(b) + 1 || 99)));
    const shownSteps = [], moreSteps = [];
    for (const gid of gids) {
      const list = byGoal.get(gid), at = list.findIndex(t => !tk.fading.has(t.id));
      const head = at < 0 ? list : list.slice(0, at + 1);        // a step just ticked stays while it fades, the next one under it
      (shownSteps.length < 2 ? shownSteps : moreSteps).push(...head);
      moreSteps.push(...list.slice(head.length));
    }
    const taken = s => !!(Core.suppOf(s, data, now) || {}).taken;
    const nDue = due.length + supps.length + nowTodos.length;
    const nDone = due.filter(t => Core.isDone(t, data, now)).length + supps.filter(taken).length + nowTodos.filter(t => tk.fading.has(t.id)).length;
    const letters = '<div class="tkwk">' + days7.map(d => `<span${d === now ? ' class="now"' : ''}>${'SMTWTFS'[Core.weekday(d)]}</span>`).join('') + '</div>';
    let html = '<div class="tksub tk1">to-do</div>' + nowTodos.map(t => todoRow(t, now)).join('') + removedLine() +
      (tk.form ? newForm() : '<button class="tdnew tknew" data-tknew>+ new</button>') +
      '<div class="tksub">daily</div>' + letters + tasks.map((t, i) => taskRow(t, cfg, data, now, cells['t:' + t.id], colorAt(i))).join('') +
      supps.map((s, i) => suppRow(s, data, now, cells['s:' + s.id], colorAt(tasks.length + i))).join('');
    if (shownSteps.length) {
      html += '<div class="tksub">next step</div>' + shownSteps.map(t => todoRow(t, now)).join('');
      if (moreSteps.length) html += tk.allSteps ? moreSteps.map(t => todoRow(t, now)).join('') + '<button class="tdnew tknew" data-tkmore>fewer steps</button>'
        : `<button class="tdnew tknew" data-tkmore>${moreSteps.length} more step${moreSteps.length === 1 ? '' : 's'}</button>`;
    }
    const later = laterTodos.map(t => [t.on, t.on + (t.t || ''), () => todoRow(t, now)]).sort((a, b) => (a[1] < b[1] ? -1 : 1));
    if (later.length) {
      html += '<div class="tksub">later</div>';
      let last = null;
      for (const [d, , rowOf] of later) {
        if (d !== last) { html += `<div class="tkday">${d ? dayWord(d) : 'not soon'}</div>`; last = d; }
        html += rowOf();
      }
    }
    return `<section class="card tdc tkc" data-card="todo"><div class="tdtitle tkt"><span class="title grip">today</span>` +
      `<span class="tkcount">${nDone}/${nDue}</span></div><div class="tdlist">${html}</div></section>`;
  }

  // A row: the name (a tap opens it), a few words, its box; open: its fields under it
  function tkRow(key, color, name, tags, boxHtml, cls, style) {
    const open = tk.open === key;
    return `<div class="tdbar tk${open ? ' open' : ''}${cls || ''}" style="--c:${color}${style || ''}"><div class="tkh">` +
      `<button class="tdw" data-tko="${key}" data-todo="${key}">${esc(name)}</button>${tags}${boxHtml}</div>${open ? openBody(key) : ''}</div>`;
  }
  function todoRow(t, now) {
    const f = tk.fading.get(t.id), color = (t.goal && goalColor(t.goal)) || (t.on <= now ? AMB : BLU);
    const tags = autoChip(t) + (!t.done && t.on < now ? `<span class="tdlate">${late(t.on, now)}</span>` : '') + (t.desc ? '<span class="tkd">≡</span>' : '');
    return tkRow('d:' + t.id, color, t.text, tags, `<button class="tdx" data-ttick="${t.id}" aria-label="${f ? 'Not done' : 'Done'}">${f ? '✓' : ''}</button>`,
      f ? ' gone' : '', f ? `;--d:${f - Date.now()}ms` : '');
  }
  // a tracked task or a supplement: its seven days' boxes (Core.rows / suppRows cells), today's last
  const weekBoxes = (r, week, list, c) => `<span class="tkbx wk">${(week || []).map(cl => box(r, cl, list, c)).join('')}</span>`;
  function taskRow(t, cfg, data, now, week, c) {
    const h = Core.windowOf(t, now) ? Core.hint(t, data, now) : '';
    const tags = (h ? `<span class="tdlate">${esc(h)}</span>` : '') + (t.desc ? '<span class="tkd">≡</span>' : '');
    return tkRow('t:' + t.id, c, t.name, tags, weekBoxes({ id: t.id }, week, 'tasks', c), Core.isDone(t, data, now) ? ' did' : '');
  }
  function suppRow(s, data, now, week, c) {
    const e = Core.suppOf(s, data, now), on = !!(e && e.taken);
    week = (week || []).map(cl => (cl.date === now && cl.state === 'open' ? Object.assign({}, cl, { state: 'todo' }) : cl));   // today's: outlined
    return tkRow('s:' + s.id, c, s.name, s.dose ? `<span class="tdlate">${esc(s.dose)}</span>` : '',
      weekBoxes({ id: s.id, powder: s.powder }, week, 'supps', c), on ? ' did' : '');
  }
  const removedLine = () => (tk.removed ? `<div class="tkgone"><span>removed · ${esc(tk.removed.label)}</span><button data-tkundo>undo</button></div>` : '');
  // A to-do for Claude: where its session is (Core.newTodo; the "Auto tasks" chat moves it on)
  const AUTO_SAYS = { new: 'queued', working: 'working', ready: 'drafts ready', ask: 'needs you' };
  function autoChip(t) {
    return t.auto && !t.done ? `<span class="tdauto s-${esc(t.auto.s)}">${AUTO_SAYS[t.auto.s] || esc(t.auto.s)}</span>` : '';
  }

  // ---- The open row and the new one: the same fields
  const lbl = s => `<div class="tkl">${s}</div>`;
  const chip = (on, attrs, text) => `<button class="chip${on ? ' on' : ''}" ${attrs}>${text}</button>`;
  const kindChips = (key, sel) => '<div class="chips">' + ['once', 'daily', 'weekly'].map(k => chip(k === sel, `data-k="${key}" data-tkk="${k}"`, k)).join('') + '</div>';
  function dayChipsTk(key, sel) {
    const now = Core.today();
    let out = '<div class="chips">';
    for (let i = 0; i < 7; i++) { const d = Core.addDays(now, i); out += chip(d === sel, `data-k="${key}" data-tkday="${d}"`, i === 0 ? 'today' : i === 1 ? 'tomorrow' : WD[Core.weekday(d)]); }
    const far = sel && sel > Core.addDays(now, 6);
    return out + `<label class="chip tkother${far ? ' on' : ''}">${far ? dayWord(sel) : 'other day'}<input type="date" class="tkdp" data-k="${key}" value="${far ? sel : ''}" aria-label="Another day"></label></div>`;
  }
  const wdChips = (key, day) => { const sel = typeof day === 'string' ? [day] : day || []; return '<div class="chips">' + WDS.map(w => chip(sel.includes(w), `data-k="${key}" data-tkwd="${w}"`, w)).join('') + '</div>'; };
  function goalChips(key, sel) {
    const cfg = Store.config(), now = Core.today(), gs = activeOf(cfg.goals, now);
    if (!gs.length) return '';
    return lbl('goal') + '<div class="chips">' + chip(!sel, `data-k="${key}" data-tkgoal=""`, 'none') +
      gs.map(g => chip(g.id === sel, `data-k="${key}" data-tkgoal="${g.id}" style="--gc:${goalColor(g.id) || 'var(--muted)'}"`, esc(g.name))).join('') + '</div>';
  }
  // what a tracked task's kind is in the three words, or null for the special ones (gym, a fast, n times a week...)
  const plainKind = t => (t.kind === 'daily' ? 'daily' : t.kind === 'weekly' && !(t.weeks > 1) && (typeof t.day === 'string' || (t.day || []).length === 1) ? 'weekly' : null);
  function kindWords(t) {
    const days = [].concat(t.day || []).join(' / ');
    return { gym: `gym · ${t.perWeek || ''} a week`, week: `${t.perWeek} times a week`, record: 'when it happens', cardio: 'cardio, from the heart rate',
      every: `every ${t.days} days`, monthEnd: `the last ${t.days} days of the month`, weekly: (t.weeks > 1 ? `every ${t.weeks} weeks, ` : 'once, ') + days }[t.kind] || t.kind;
  }
  function history(item, list) {
    const cfg = Store.config(), data = Store.data(), now = Core.today(), c = colorOf(item);
    let out = '';
    for (let i = -20; i <= 0; i++) {
      const d = Core.addDays(now, i);
      if (list === 'supps') { const e = Core.suppOf(item, data, d); out += box({ id: item.id, powder: item.powder }, { date: d, state: e && e.taken ? 'done' : 'open', note: (e && e.note) || '', dose: (e && e.dose) || '' }, 'supps', c); }
      else { const e = Core.entryOf(item, data, d); out += box({ id: item.id }, { date: d, state: Core.cell(item, data, d, now, cfg), note: (e && e.note) || '' }, 'tasks', c); }
    }
    return `<div class="tkhist">${out}</div>`;
  }
  function openBody(key) {
    const k = key[0], id = key.slice(2), cfg = Store.config();
    const it = k === 'd' ? findTodo(id) : Core.find(k === 't' ? cfg.tasks : cfg.supplements, id);
    if (!it) return '';
    let h = `<div class="tkb">${lbl('name')}<input class="tkin" data-f="name" value="${esc(k === 'd' ? it.text : it.name)}" aria-label="Name" autocomplete="off" enterkeyhint="done">` +
      `${lbl('description')}<textarea class="tkta" data-f="desc" rows="1" aria-label="Description">${esc(it.desc || '')}</textarea>`;
    let meta = '';
    if (k === 'd') {
      const r = Core.repeatOf(Store.todo(), it);
      h += lbl('how often') + kindChips(key, 'once') + lbl('day') + dayChipsTk(key, it.on) + goalChips(key, it.goal || '');
      meta = [it.auto ? 'for Claude: ' + (AUTO_SAYS[it.auto.s] || esc(it.auto.s)) + (it.auto.run ? ' · ' + esc(it.auto.run) : '') : '',
        r ? 'every month, the ' + nth(r.day) : '', it.t ? 'written ' + dayWord(it.on > Core.today() ? Core.today() : it.on).replace('today', '') + ' ' + it.t : ''].filter(Boolean).join(' · ');
    } else if (k === 't') {
      const pk = plainKind(it);
      h += lbl('how often') + (pk ? kindChips(key, pk) : `<div class="tkinfo">${esc(kindWords(it))}</div>`);
      if (pk === 'weekly') h += lbl('day') + wdChips(key, it.day);
      h += lbl('last 3 weeks') + history(it, 'tasks') + goalChips(key, it.goal || '');
    } else {
      h += lbl('dose') + `<input class="tkin" data-f="dose" value="${esc(it.dose || '')}" aria-label="Dose" autocomplete="off" enterkeyhint="done">` + lbl('last 3 weeks') + history(it, 'supps');
    }
    // a monthly one: "stop repeating" (2026-12-07: everything shown must be switchable off by him, here or on the widget)
    const rule = k === 'd' ? Core.repeatOf(Store.todo(), it) : null, stop = rule && !rule.stop ? `<button class="tkrm" data-tkstop="${esc(rule.id)}">stop repeating</button>` : '';
    return h + `<div class="tkacts"><span class="tkmeta">${meta}</span>${stop}<button class="tkrm" data-tkrm="${key}">remove</button></div></div>`;
  }
  function newForm() {
    const f = tk.form;
    return `<div class="tdbar tk open tkform" style="--c:${f.auto ? '#9678FF' : AMB}"><div class="tkb">${lbl('new')}` +
      `<input class="tkin tkfn" value="${esc(f.name)}" aria-label="Name" autocomplete="off" enterkeyhint="done">` + lbl('how often') + kindChips('new', f.kind) +
      (f.kind === 'once' ? lbl('day') + dayChipsTk('new', f.on) : f.kind === 'weekly' ? lbl('day') + wdChips('new', f.day) : '') +
      (f.showDesc ? lbl('description') + `<textarea class="tkta tkfd" rows="1" aria-label="Description">${esc(f.desc)}</textarea>` : '') +
      `<div class="tkacts"><span class="chips tkopts">${f.showDesc ? '' : '<button class="chip" data-k="new" data-tkdesc>+ description</button>'}` +
      (f.kind === 'once' ? chip(f.auto, 'data-k="new" data-tkauto', 'for Claude') : '') + '</span>' +
      '<button class="tkrm" data-tkcancel>cancel</button><button class="btn small primary" data-tkadd>add</button></div></div></div>';
  }

  // ---- Changes
  function readForm() {
    const f = tk.form, n = main.querySelector('.tkfn'), d = main.querySelector('.tkfd');
    if (!f) return;
    if (n) f.name = n.value;
    if (d) f.desc = d.value;
  }
  function renderForm(focusDesc) {
    readForm();
    const el = main.querySelector('.tkform');
    if (!el) return render();
    el.outerHTML = newForm();
    const g = main.querySelector(focusDesc ? '.tkfd' : '.tkfn');
    if (g) { if (g.tagName === 'TEXTAREA') grow(g); g.focus(); g.setSelectionRange(g.value.length, g.value.length); }
  }
  function startNew(on) {
    commitOpen();
    tk.open = null;
    tk.form = { name: '', kind: 'once', on: on || Core.today(), day: WDS[(Core.weekday(Core.today()) + 6) % 7], desc: '', showDesc: false, auto: false, goal: '' };
    render();
    const n = main.querySelector('.tkfn');
    if (n) { n.focus(); n.scrollIntoView({ block: 'nearest' }); }
  }
  function addNew() {
    readForm();
    const f = tk.form;
    tk.form = null;
    const name = f ? f.name.trim() : '';
    if (name) {
      const desc = f.desc.trim(), cfg = Store.config();
      quiet = true;
      if (f.kind === 'once') { const op = Core.newTodo(name, f.on, f.auto); if (desc) op.item.desc = desc; Store.change(op); }
      else Store.change(Core.newItem(cfg, 'tasks', name, Object.assign({ kind: f.kind }, f.kind === 'weekly' ? { day: f.day } : {}, desc ? { desc } : {})));
      quiet = false;
    }
    render();
  }
  // The open row's text fields, saved when they're left (or before any tap that redraws)
  function commitOpen() {
    const row = main.querySelector('.tk.open:not(.tkform)'), key = tk.open;
    if (!row || !key) return;
    const k = key[0], id = key.slice(2), cfg = Store.config(), val = f => { const el = row.querySelector(`[data-f="${f}"]`); return el ? el.value.trim() : null; };
    const name = val('name'), desc = val('desc'), dose = val('dose');
    quiet = true;
    if (k === 'd') {
      const t = findTodo(id);
      if (t) { const op = { type: 'todoEdit', id }; if (name && name !== t.text) op.text = name; if (desc !== null && desc !== (t.desc || '')) op.desc = desc; if (op.text || op.desc !== undefined) Store.change(op); }
    } else {
      const list = k === 't' ? 'tasks' : 'supplements', it = Core.find(cfg[list], id);
      if (it) {
        if (name && name !== it.name) Store.change({ type: 'rename', list, id, name });
        if (desc !== null && desc !== (it.desc || '')) Store.change({ type: 'set', list, id, field: 'desc', value: desc });
        if (dose !== null && dose !== (it.dose || '')) Store.change({ type: 'set', list, id, field: 'dose', value: dose });
      }
    }
    quiet = false;
  }
  function openRow(key) {
    commitOpen();
    if (tk.form) { readForm(); if (!tk.form.name.trim()) tk.form = null; }
    tk.open = tk.open === key ? null : key;
    render();
  }
  // a chip of the open row: how often, the day, the weekday, the goal
  function changeOpen(key, ds) {
    commitOpen();
    const k = key[0], id = key.slice(2), cfg = Store.config(), now = Core.today();
    if (k === 'd') {
      const t = findTodo(id);
      if (!t) return;
      if (ds.tkday) Store.change({ type: 'todoEdit', id, on: ds.tkday });
      else if (ds.tkgoal !== undefined) Store.change({ type: 'todoEdit', id, goal: ds.tkgoal });
      else if (ds.tkk && ds.tkk !== 'once') {
        // once -> tracked: the same words become a task (the to-do, never done, goes); one that was a task just before
        // (from) is that task again, its history with it
        const day = ds.tkk === 'weekly' ? WDS[(Core.weekday(now) + 6) % 7] : '', was = t.from && Core.find(cfg.tasks, t.from);
        let tid;
        if (was) {
          tid = was.id;
          const set = (field, value) => Store.change({ type: 'set', list: 'tasks', id: tid, field, value });
          set('kind', ds.tkk); set('day', day); set('desc', t.desc || ''); set('goal', t.goal || '');
          if (t.text !== was.name) Store.change({ type: 'rename', list: 'tasks', id: tid, name: t.text });
          Store.change({ type: 'status', list: 'tasks', id: tid, date: now, status: 'active' });
        } else {
          const op = Core.newItem(cfg, 'tasks', t.text, Object.assign({ kind: ds.tkk }, day ? { day } : {}, t.desc ? { desc: t.desc } : {}, t.goal ? { goal: t.goal } : {}));
          Store.change(op);
          tid = op.item.id;
        }
        Store.change({ type: 'todoDel', id });
        tk.open = 't:' + tid;
      }
    } else if (k === 't') {
      const t = Core.find(cfg.tasks, id);
      if (!t) return;
      const set = (field, value) => Store.change({ type: 'set', list: 'tasks', id, field, value });
      if (ds.tkwd) set('day', ds.tkwd);
      else if (ds.tkgoal !== undefined) set('goal', ds.tkgoal);
      else if (ds.tkk === 'daily') { set('kind', 'daily'); set('day', ''); }
      else if (ds.tkk === 'weekly') { set('kind', 'weekly'); set('day', WDS[(Core.weekday(now) + 6) % 7]); }
      else if (ds.tkk === 'once') {
        // tracked -> once: a to-do for today; the task is removed (its ticks stay in the month files)
        const op = Core.newTodo(t.name, now);
        if (t.desc) op.item.desc = t.desc;
        if (t.goal) op.item.goal = t.goal;
        op.item.from = t.id;
        Store.change(op);
        Store.change({ type: 'status', list: 'tasks', id, date: now, status: 'removed' });
        tk.open = 'd:' + op.item.id;
      }
    }
    render();
    const row = main.querySelector('.tk.open');
    if (row) row.scrollIntoView({ block: 'nearest' });
  }
  function removeRow(key) {
    commitOpen();
    const k = key[0], id = key.slice(2), cfg = Store.config(), now = Core.today();
    clearTimeout(tk.removed && tk.removed.timer);
    if (k === 'd') {
      const t = findTodo(id);
      if (!t) return;
      tk.removed = { key, item: JSON.parse(JSON.stringify(t)), label: t.text };
      Store.change({ type: 'todoDel', id });
    } else {
      const list = k === 't' ? 'tasks' : 'supplements', it = Core.find(cfg[list], id);
      if (!it) return;
      tk.removed = { key, list, id, label: it.name };
      Store.change({ type: 'status', list, id, date: now, status: 'removed' });
    }
    tk.removed.label = tk.removed.label.length > 28 ? tk.removed.label.slice(0, 27) + '…' : tk.removed.label;
    tk.open = null;
    const r = tk.removed;
    r.timer = setTimeout(() => { if (tk.removed === r) { tk.removed = null; if (typing() || !pop.hidden) deferred = true; else render(); } }, 6000);
    render();
  }
  function undoRemove() {
    const r = tk.removed;
    if (!r) return;
    clearTimeout(r.timer);
    tk.removed = null;
    if (r.item) Store.change({ type: 'todoAdd', item: r.item });
    else Store.change({ type: 'status', list: r.list, id: r.id, date: Core.today(), status: 'active' });
    tk.open = r.key;
    render();
  }
  // A to-do's box: done, the bar fills and fades out (FADE_MS), then the list closes up; again while it fades: undone
  function tickTodo(id) {
    const t = findTodo(id);
    if (!t) return;
    if (tk.fading.has(id)) tk.fading.delete(id);
    else if (!t.done) {
      const t0 = Date.now();
      tk.fading.set(id, t0);
      if (tk.open === 'd:' + id) tk.open = null;
      setTimeout(() => {
        if (tk.fading.get(id) !== t0) return;
        tk.fading.delete(id);
        if (typing() || !pop.hidden) deferred = true; else render();
      }, FADE_MS);
    }
    Store.change({ type: 'todoDone', id, done: t.done ? null : Core.stamp() });
  }
  // The today card's taps; true when it was one of them
  function todayTap(ds) {
    if (ds.tko) return openRow(ds.tko), true;
    if (ds.ttick) return tickTodo(ds.ttick), true;
    if ('tknew' in ds) return startNew(), true;
    if ('tkundo' in ds) return undoRemove(), true;
    if (ds.tkrm) return removeRow(ds.tkrm), true;
    if (ds.tkmore !== undefined) { tk.allSteps = !tk.allSteps; render(); return true; }
    if (ds.tkstop) { Store.change({ type: 'todoStop', id: ds.tkstop, stop: Core.today() }); render(); return true; }
    if ('tkadd' in ds) return addNew(), true;
    if ('tkcancel' in ds) { tk.form = null; render(); return true; }
    if (ds.k === 'new' && tk.form) {
      readForm();
      const f = tk.form;
      if (ds.tkk) { f.kind = ds.tkk; if (f.kind !== 'once') f.auto = false; }
      else if (ds.tkday) f.on = ds.tkday;
      else if (ds.tkwd) f.day = ds.tkwd;
      else if ('tkauto' in ds) f.auto = !f.auto;
      else if ('tkdesc' in ds) { f.showDesc = true; renderForm(true); return true; }
      renderForm();
      return true;
    }
    if (ds.k && (ds.tkk || ds.tkday || ds.tkwd || ds.tkgoal !== undefined)) return changeOpen(ds.k, ds), true;
    return false;
  }
  // while one of its fields has the focus, a tap on a button keeps it (so the tap lands before any redraw); the tap
  // itself saves the fields first. The new one's chips keep the phone's keyboard up.
  const tkField = () => { const a = document.activeElement; return a && a.matches && a.matches('.tkin, .tkta') ? a : null; };
  main.addEventListener('pointerdown', ev => { if (tkField() && ev.target.closest('button')) ev.preventDefault(); });
  main.addEventListener('change', ev => {
    if (!ev.target.matches('.tkdp') || !ev.target.value) return;
    const key = ev.target.dataset.k;
    if (key === 'new' && tk.form) { tk.form.on = ev.target.value; renderForm(); } else changeOpen(key, { tkday: ev.target.value });
  });
  main.addEventListener('focusout', ev => { if (ev.target.matches('.tk.open:not(.tkform) .tkin, .tk.open:not(.tkform) .tkta')) commitOpen(); });
  main.addEventListener('input', ev => { if (ev.target.matches('.tkta')) grow(ev.target); });
  main.addEventListener('keydown', ev => {
    const el = ev.target;
    if (!el.matches('.tkin, .tkta')) return;
    const inForm = !!el.closest('.tkform');
    if (ev.key === 'Escape') { ev.preventDefault(); if (inForm) { tk.form = null; render(); } else { el.blur(); tk.open = null; render(); } }
    else if (ev.key === 'Enter' && el.matches('.tkin')) { ev.preventDefault(); if (inForm) addNew(); else el.blur(); }
  });

  // A box. A powder taken shows its dose on it, in the middle, dark on the color (his pick of three, 2026-10-21).
  function box(r, c, list, color) {
    if (c.state === 'none' || c.state === 'off') return '<span class="sq"></span>';
    if (c.state === 'rest') return `<span class="sq s-rest" data-date="${c.date}" title="rest day"></span>`;
    const dose = r.powder && c.state === 'done' ? shortDose(c.dose) : '';
    return `<button class="sq s-${c.state}${c.note ? ' noted' : ''}${dose ? ' dz' : ''}" style="--c:${color}" ` +
      `data-id="${r.id}" data-list="${list}" data-date="${c.date}"${c.dose ? ` title="${esc(c.dose)}"` : ''}>${dose ? `<b>${dose}</b>` : ''}</button>`;
  }

  // ---- Today: the day as a line from midnight to midnight, and the day's note

  const hm = min => `${Math.floor(min / 60)}:${Core.pad(Math.round(min) % 60)}`;
  const toMin = t => +t.slice(0, 2) * 60 + +t.slice(3, 5);
  const spansOf = at => String(at || '').split(' ').filter(Boolean).map(x => x.split('-').map(toMin));

  // Sleep is kept on the day you woke up: { at: [["2026-10-17 23:08", "2026-10-18 02:07"], ...], min, ... }.
  // A day's line takes that morning's (and naps), and the evening's from the next day's record.
  function sleepOn(data, date) {
    const out = { spans: [], woke: null, slept: null };
    const clip = (a, b) => {
      const x = Core.diffDays(date, a.slice(0, 10)) * 1440 + toMin(a.slice(11)), y = Core.diffDays(date, b.slice(0, 10)) * 1440 + toMin(b.slice(11));
      return y <= 0 || x >= 1440 ? null : [Math.max(0, x), Math.min(1440, y), x, y];
    };
    for (const d of [date, Core.addDays(date, 1)]) {
      for (const [a, b] of ((Core.dayOf(data, d) || {}).sleep || {}).at || []) {
        const c = clip(a, b);
        if (!c) continue;
        out.spans.push(c);
        if (d === date && c[3] < 15 * 60) out.woke = Math.max(out.woke ?? 0, c[3]);
        if (d !== date && c[2] >= 15 * 60 && (out.slept == null || c[2] < out.slept)) out.slept = c[2];
      }
    }
    return out;
  }

  // The day's heart rate as its lowest and highest ("pulse 44–152")
  function pulse(heart) {
    const v = Object.values(heart.hours || {});
    return v.length ? `<span>pulse ${Math.min(...v.map(x => x[0]))}–${Math.max(...v.map(x => x[1]))}</span>` : '';
  }

  function todayCard(data, date) {
    const day = Core.dayOf(data, date) || {}, pc = day.pc || {}, sl = sleepOn(data, date), sleep = day.sleep;
    const ct = Core.cardioTask(Store.config()), heart = day.heart;
    const pct = m => (m / 1440 * 100).toFixed(2) + '%';
    const bar = (a, b, cls, color) => `<i class="${cls}" style="left:${pct(a)};width:max(2px,${pct(b - a)})${color ? ';background:' + color : ''}"></i>`;
    const woke = sl.woke ?? 7 * 60, slept = sl.slept ?? 23 * 60;
    const nowMin = date === Core.today() ? new Date().getHours() * 60 + new Date().getMinutes() : null;
    let line = `<i class="awake" style="left:${pct(woke)};width:${pct(Math.max(0, slept - woke))}"></i>`;
    for (const [a, b] of sl.spans) line += bar(a, b, 'sl');
    for (const [a, b] of spansOf(pc.screen && pc.screen.at)) line += bar(a, b, 'scr');
    for (const w of pc.work || []) for (const [a, b] of spansOf(w.at)) line += bar(a, b, 'wk', w.color);
    // no heart rate on the line (2026-10-20, his call: his walks are always in the 110+ range, the marks said little)
    const mark = (m, real) => `<span class="mk${real ? ' real' : ''}" style="left:${pct(m)}"><b>${hm(m % 1440)}</b></span>`;
    if (nowMin != null) line += `<i class="now" style="left:${pct(nowMin)}"></i>`;
    const notes = Core.dayNotes(data, date);
    for (const n of notes) if (n.t) line += `<button class="nmk" style="left:${pct(toMin(n.t))}" data-note="${n.id}" data-ndate="${date}" aria-label="${n.t}"></button>`;
    const sums = [
      sleep && sleep.min ? `<span>slept ${hm(sleep.min)}</span>` : '',
      day.steps ? `<span>${Core.stepsOf(day).toLocaleString('en-US')} steps</span>` : '',
      heart ? (Core.cardioMin(ct, heart) != null ? `<span>cardio ${Core.cardioMin(ct, heart)} min</span>` : pulse(heart)) : '',
    ].join('');
    return `<section class="card today" data-card="today"><div class="th"><span class="title grip">today</span><span class="sums">${sums}</span></div>` +
      `<div class="dline" data-ldate="${date}">${line}</div>` +
      `<div class="marks">${mark(woke, sl.woke != null)}${mark(Math.min(slept, 1439), sl.slept != null)}</div>` +
      `<div class="hours">${hours()}</div></section>`;
  }

  // Screen time today, as the analysis shows it: the time at the computer, then each client's work
  function screenCard(data, date) {
    const pc = (Core.dayOf(data, date) || {}).pc || {};
    const nums = [
      pc.screen ? `<div><b>${hm(pc.screen.min)}</b><span>screen</span></div>` : '',
      ...(pc.work || []).map(w => `<div><b><i class="cdot" style="background:${esc(w.color)}"></i>${hm(w.min)}</b><span>${esc(w.client)}</span></div>`),
    ].join('');
    return `<section class="card" data-card="screen"><span class="title grip">screen time</span>` +
      (nums ? `<div class="anums">${nums}</div>` : '<p class="muted small">nothing yet today</p>') + '</section>';
  }

  // Gym (his note, 2026-11-02: "a separate node, functional, adding the session here directly"): today's exercises
  // and their sets (tap one: change it), + exercise (the picker, for today), progress; the week's count by the title
  function gymCard(data, date) {
    const t = (Store.config().tasks || []).find(x => x.kind === 'gym'), g = (Core.dayOf(data, date) || {}).gym, ex = (g && g.ex) || [];
    let last = '';
    if (!ex.length) for (let d = Core.addDays(date, -1), i = 0; i < 60 && !last; i++, d = Core.addDays(d, -1)) if ((Core.dayOf(data, d) || {}).gym) last = d;
    return `<section class="card gymc" data-card="gym" style="--c:${t ? colorOf(t) : GREEN}"><div class="th"><span class="title grip">gym</span>` +
      `<span class="sums">${t ? `<span>${Core.weekCount(t, data, date)}/${t.perWeek} this week</span>` : ''}</span></div>` +
      ex.map(e => `<button class="gx" data-gex="${esc(e.name)}"><span>${esc(e.name)}</span><small>${esc(fmtSets(e.sets))}</small></button>`).join('') +
      (!ex.length ? `<p class="muted small">${g ? 'went, no details' : last ? `nothing today · last: ${pretty(last)}` : 'nothing today'}</p>` : '') +
      // just "+ exercise" (2026-12-01: routines and progress off the card, "don't need / don't use"; an exercise's own
      // progress chip still opens progress, and gym.json routines stay in the file)
      '<div class="gxb"><button class="tdnew" data-gadd>+ exercise</button></div></section>';
  }

  // The journal: a wide + on top opens the field for a new line; the newest line first (he asked 2026-10-19)
  function journalCard(data, date) {
    return `<section class="card" data-card="journal"><span class="title grip">journal</span>` +
      `<button class="jadd" data-jadd aria-label="Add to the journal">+</button>` +
      `<textarea class="dtext" id="dtext" rows="1" data-date="${date}" hidden></textarea>` +
      Core.dayNotes(data, date).slice().reverse().map(n => `<button class="jn" data-note="${n.id}" data-ndate="${date}"><span class="jt">${n.t || ''}</span>` +
        `<span class="jx">${esc(n.text)}</span></button>`).join('') + '</section>';
  }

  // A journal line: Enter (or leaving the field) adds it with the time it was written. The page redraws a
  // moment later, so a click that took the focus (a box) still lands.
  let quiet = false;
  // Every hour under the line (every other one on a phone)
  function hours() {
    const step = innerWidth < 500 ? 2 : 1;
    let out = '';
    for (let h = 0; h <= 24; h += step) out += `<span style="left:${(h / 24 * 100).toFixed(3)}%">${h}</span>`;
    return out;
  }

  const newNote = (date, t, text) => ({ type: 'dayNote', date, note: { id: Core.newId(), t, at: Core.stamp(), text } });
  function saveDayText(ta) {
    const text = ta.value.trim(), date = ta.dataset.date;
    if (!text) return;
    ta.value = '';
    quiet = true;
    Store.change(newNote(date, date === Core.today() ? Core.hhmm() : '', text));
    quiet = false;
    setTimeout(() => { if (deferred && !typing() && pop.hidden) render(); }, 300);
  }
  main.addEventListener('input', ev => { if (ev.target.matches('.dtext')) grow(ev.target); });
  // The wide + over the journal: the field takes its place; left empty, the + comes back
  function openJournal(b) {
    const ta = b.nextElementSibling;
    b.hidden = true;
    ta.hidden = false;
    grow(ta);
    ta.focus();
  }
  main.addEventListener('focusout', ev => {
    if (ev.target.matches('.dtext')) {
      saveDayText(ev.target);
      ev.target.hidden = true;
      ev.target.previousElementSibling.hidden = false;
    }
  });
  main.addEventListener('keydown', ev => {
    if (ev.target.matches('.dtext') && ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); ev.target.blur(); }
  });

  // ---- Taps

  function tap(el) {
    const { id, list, date } = el.dataset, cfg = Store.config(), data = Store.data(), now = Core.today();
    if (date > now) return;
    const s = list === 'supps' ? Core.find(cfg.supplements, id) : null, t = s ? null : Core.find(cfg.tasks, id);
    if (t && t.kind === 'gym') return openGym(date);
    const on = s ? !(Core.suppOf(s, data, date) || {}).taken : !Core.isDone(t, data, date);
    const write = dose => Store.change(s ? { type: 'supp', date, id, on, t: date === now ? Core.hhmm() : '', dose: dose != null ? dose : s.dose || '' }
      : { type: 'task', date, id, done: on });
    if (!on && date < now) return untickPop(el, s || t, date, () => write());
    if (on && s && s.powder) return dosePop(el, s, date, write);
    write();
  }

  // A powder: how much this time, last time's dose filled in. Enter (or a click elsewhere) ticks it with that dose;
  // Esc leaves it unticked. A bare number takes last time's unit ("0.3" -> "0.3 g").
  function dosePop(el, s, date, write) {
    const prev = Core.lastDose(s, Store.data(), date), unit = (/(m?g)\s*$/i.exec(prev) || [, 'g'])[1];
    openPop(el, `<div class="ph"><i style="background:${colorOf(s)}"></i>${esc(s.name)} · ${pretty(date)}</div>` +
      `<label class="dosel">dose<input class="dose" value="${esc(prev)}" inputmode="decimal" autocomplete="off"></label>`, {
      save: () => {
        let v = pop.querySelector('input.dose').value.trim().replace(',', '.');
        if (/^\d*\.?\d+$/.test(v)) v += ' ' + unit;
        write(v);
      },
    });
  }
  // "0.25 g" -> ".25", "5 g" -> "5": the number on a powder's box
  const shortDose = d => { const m = /\d*[.,]?\d+/.exec(String(d || '')); return m ? m[0].replace(',', '.').replace(/^0\./, '.') : ''; };

  // Unticking an earlier day asks first: Enter (or Untick) unticks, Esc or a click elsewhere keeps it.
  function untickPop(el, item, date, untick) {
    openPop(el, `<div class="ph"><i style="background:${colorOf(item)}"></i>${esc(item.name)} · ${pretty(date)}</div>` +
      '<div class="row end"><button class="btn small" data-pop="keep">Keep</button>' +
      '<button class="btn small danger" data-pop="untick">Untick</button></div>', {
      keep: () => closePop(false),
      untick: () => { closePop(false); untick(); },
    });
    pop.querySelector('[data-pop="untick"]').focus();
  }

  // ---- The little popover: a box's note, a day's notes, a name

  let popActs = null, swallowClick = false;

  function openPop(anchor, html, acts) {
    popActs = acts || {};
    pop.innerHTML = html;
    pop.hidden = false;
    pop.classList.remove('show');
    if (innerWidth < 600) {
      pop.style.cssText = `left:12px;right:12px;top:${$('header').getBoundingClientRect().bottom + 8}px`;
    } else {
      const r = anchor.getBoundingClientRect(), w = 320;
      let top = r.bottom + 8;
      if (top + pop.offsetHeight > innerHeight - 12) top = Math.max(12, r.top - 8 - pop.offsetHeight);
      pop.style.cssText = `width:${w}px;left:${Math.max(12, Math.min(r.left - 10, innerWidth - w - 12))}px;top:${top}px`;
    }
    requestAnimationFrame(() => pop.classList.add('show'));
    const ta = pop.querySelector('textarea, input');
    if (ta) { if (ta.tagName === 'TEXTAREA') grow(ta); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  }

  function closePop(save) {
    if (pop.hidden) return;
    const acts = popActs;
    popActs = null;
    if (save && acts && acts.save) acts.save();
    pop.hidden = true;
    pop.classList.remove('show');
    pop.innerHTML = '';
    if (deferred) render();
  }

  const grow = ta => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 2 + 'px'; };
  // A note field (the gym's notes): one line at rest, unfolded to all its lines while it's typed in (his ask
  // 2026-12-03); past half the screen it scrolls (CSS max-height). Shift+Enter: a new line; Enter: done.
  document.addEventListener('focusin', ev => { if (ev.target.matches && ev.target.matches('textarea.unfold')) grow(ev.target); });
  document.addEventListener('input', ev => { if (ev.target.matches && ev.target.matches('textarea.unfold')) grow(ev.target); });
  document.addEventListener('focusout', ev => { if (ev.target.matches && ev.target.matches('textarea.unfold')) { ev.target.style.height = ''; ev.target.scrollTop = 0; } });

  function notePop(el) {
    const { id, list, date } = el.dataset, data = Store.data();
    const item = Core.find(listOf(Store.config(), list), id);
    const e = list === 'supps' ? Core.suppOf(item, data, date) : Core.entryOf(item, data, date);
    const cur = (e && e.note) || '';
    const taken = list === 'supps' && e && e.taken ? ` · ${[e.t, e.dose].filter(Boolean).join(' ')}` : '';
    openPop(el, `<div class="ph"><i style="background:${colorOf(item)}"></i>${esc(item.name)} · ${pretty(date)}${esc(taken)}</div><textarea rows="1">${esc(cur)}</textarea>`, {
      save: () => {
        const text = pop.querySelector('textarea').value.trim();
        if (text !== cur) Store.change({ type: list === 'supps' ? 'suppNote' : 'note', date, id, text, at: Core.stamp() });
      },
    });
  }

  // A date: that day's journal, and a line to add (no time: written afterwards); a day to come: a to-do for it
  const datePop = el => (el.dataset.day > Core.today() ? startNew(el.dataset.day) : dayPop(el));
  function dayPop(el) {
    const date = el.dataset.day, notes = Core.dayNotes(Store.data(), date);
    openPop(el, `<div class="ph">${pretty(date)}</div>` +
      notes.map(n => `<button class="jn" data-pop="edit" data-note="${n.id}"><span class="jt">${n.t || ''}</span>` +
        `<span class="jx">${esc(n.text)}</span></button>`).join('') + '<textarea rows="1"></textarea>', {
      save: () => {
        const text = pop.querySelector('textarea').value.trim();
        if (text) Store.change(newNote(date, date === Core.today() ? Core.hhmm() : '', text));
      },
      edit: b => { closePop(true); journalPop(el, date, b.dataset.note); },
    });
  }

  // One journal line: change it (Enter), or Delete
  function journalPop(el, date, id) {
    const n = Core.dayNotes(Store.data(), date).find(x => x.id === id);
    if (!n) return;
    openPop(el, `<div class="ph">${pretty(date)}${n.t ? ' · ' + n.t : ''}</div><textarea rows="1">${esc(n.text)}</textarea>` +
      '<div class="row end"><button class="btn small" data-pop="del">Delete</button></div>', {
      save: () => {
        const text = pop.querySelector('textarea').value.trim();
        if (text && text !== n.text) Store.change({ type: 'dayNote', date, note: Object.assign({}, n, { text }) });
      },
      del: b => {
        if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = 'Delete?'; return; }
        Store.change({ type: 'undayNote', date, id });
        closePop(false);
      },
    });
  }

  // A moment on the day line (right-click, long-press, Ctrl/Alt+click): a journal line for that time
  function momentPop(line, x) {
    const r = line.getBoundingClientRect(), date = line.dataset.ldate;
    const min = Math.max(0, Math.min(1435, Math.round((x - r.left) / r.width * 1440 / 5) * 5));
    const t = Core.pad(Math.floor(min / 60)) + ':' + Core.pad(min % 60);
    openPop(line, `<div class="ph">${pretty(date)} · ${t}</div><textarea rows="1"></textarea>`, {
      save: () => {
        const text = pop.querySelector('textarea').value.trim();
        if (text) Store.change(newNote(date, t, text));
      },
    });
  }

  const nth = n => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
  // The day chips: today, tomorrow, the rest of the coming week, and a date field for any day
  function dayChips(sel) {
    const now = Core.today();
    let out = '<div class="chips">';
    for (let i = 0; i < 7; i++) {
      const d = Core.addDays(now, i);
      out += `<button class="chip${d === sel ? ' on' : ''}" data-pop="day" data-day="${d}">${i === 0 ? 'today' : i === 1 ? 'tomorrow' : WD[Core.weekday(d)]}</button>`;
    }
    return out + `<input type="date" class="dpick" value="${sel}" aria-label="Day"></div>`;
  }
  const pickedDay = def => (pop.querySelector('.dpick') || {}).value || def;
  function pickDay(b) {
    pop.querySelector('.dpick').value = b.dataset.day;
    pop.querySelectorAll('.chip[data-day]').forEach(x => x.classList.toggle('on', x === b));
    pop.querySelector('.nm').focus();
  }

  // A new task (daily, on a weekday, or on a weekday every other week) or supplement (with its dose).
  // Enter adds it.
  function addPop(el) {
    const list = el.dataset.add, wd = Core.WEEKDAYS[Core.weekday(Core.today())];
    const chips = list === 'supps' ? '<input class="dose" aria-label="Dose" autocomplete="off">' :
      '<div class="chips">' + [['daily', 'daily'], ['weekly', 'weekly'], ['weeks2', 'every 2 weeks']]
        .map(([k, t], i) => `<button class="chip${i ? '' : ' on'}" data-pop="kind" data-kind="${k}">${t}</button>`).join('') + '</div>' +
      '<div class="chips days" hidden>' + ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
        .map(d => `<button class="chip${d === wd ? ' on' : ''}" data-pop="day" data-day="${d}">${d}</button>`).join('') + '</div>';
    openPop(el, `<div class="ph">${list === 'supps' ? 'new supplement' : 'new task'}</div>` +
      `<input class="nm" aria-label="Name" autocomplete="off" autocapitalize="off">${chips}`, {
      save: () => {
        const name = pop.querySelector('.nm').value.trim();
        if (!name) return;
        const cfg = Store.config();
        if (list === 'supps') return Store.change(Core.newItem(cfg, 'supplements', name, { dose: pop.querySelector('.dose').value.trim() }));
        const kind = pop.querySelector('.chips .on').dataset.kind, day = pop.querySelector('.days .on').dataset.day;
        // every other week starts on the next such day (a week from today if it's today)
        let first = Core.addDays(Core.today(), 1);
        while (Core.WEEKDAYS[Core.weekday(first)] !== day) first = Core.addDays(first, 1);
        Store.change(Core.newItem(cfg, 'tasks', name, kind === 'weekly' ? { kind: 'weekly', day } :
          kind === 'weeks2' ? { kind: 'weekly', day, weeks: 2, from: first } : { kind: 'daily' }));
      },
      kind: b => {
        pop.querySelectorAll('[data-kind]').forEach(x => x.classList.toggle('on', x === b));
        pop.querySelector('.days').hidden = b.dataset.kind === 'daily';
        pop.querySelector('.nm').focus();
      },
      day: b => { pop.querySelectorAll('[data-day]').forEach(x => x.classList.toggle('on', x === b)); pop.querySelector('.nm').focus(); },
    });
  }

  // A name: edit it in place (Enter saves; emoji welcome), or remove the row (status 'removed', history kept).
  function namePop(el) {
    const { info: id, list } = el.dataset, item = Core.find(listOf(Store.config(), list), id);
    const which = list === 'supps' ? 'supplements' : 'tasks';
    const move = dir => {
      const op = Core.moveOp(Store.config(), which, id, dir);
      if (!op) return;
      closePop(true);
      Store.change(op);
      render();
      const again = main.querySelector(`.name[data-info="${id}"][data-list="${list}"]`);
      if (again) namePop(again);
    };
    openPop(el, `<input class="nm" value="${esc(item.name)}" aria-label="Name" autocomplete="off" autocapitalize="off">` +
      '<div class="row end"><button class="btn small" data-pop="up" aria-label="Move up">↑</button>' +
      '<button class="btn small" data-pop="down" aria-label="Move down">↓</button>' +
      '<span class="grow"></span><button class="btn small" data-pop="archive">Remove</button></div>', {
      save: () => {
        const name = pop.querySelector('input').value.trim();
        if (name && name !== item.name) Store.change({ type: 'rename', list: which, id, name });
      },
      up: () => move(-1),
      down: () => move(1),
      archive: () => {
        Store.change({ type: 'status', list: which, id, date: Core.today(), status: 'removed' });
        closePop(false);
      },
    });
  }

  pop.addEventListener('click', ev => {
    const b = ev.target.closest('[data-pop]');
    if (b && popActs && popActs[b.dataset.pop]) popActs[b.dataset.pop](b);
  });
  pop.addEventListener('input', ev => { if (ev.target.tagName === 'TEXTAREA') grow(ev.target); });
  pop.addEventListener('change', ev => {
    if (ev.target.matches('.dpick')) pop.querySelectorAll('.chip[data-day]').forEach(x => x.classList.toggle('on', x.dataset.day === ev.target.value));
  });
  pop.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') { ev.preventDefault(); closePop(false); }
    else if (ev.key === 'Enter' && !ev.shiftKey && /^(TEXTAREA|INPUT)$/.test(ev.target.tagName)) {
      ev.preventDefault();
      if (popActs && popActs.enter) popActs.enter(); else closePop(true);
    }
  });
  // A click outside saves and closes it (and doesn't also tick a box)
  document.addEventListener('pointerdown', ev => {
    if (!pop.hidden && !pop.contains(ev.target)) { closePop(true); swallowClick = true; }
  }, true);

  // ---- Clicks, right-clicks, long presses on the page

  let press = null;
  main.addEventListener('pointerdown', ev => {
    const el = ev.target.closest('.sq[data-id], .sq[data-hrow], .dh, .name, [data-todo], .dline');
    if (!el || ev.pointerType === 'mouse' || (el.matches('.dh') && el.dataset.day > Core.today())) return;
    press = { el, x: ev.clientX, y: ev.clientY, long: false };
    press.timer = setTimeout(() => { press.long = true; longPress(el, press.x); }, 450);
  });
  const cancelPress = () => { if (press) clearTimeout(press.timer); };
  main.addEventListener('pointermove', ev => { if (press && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > 10) cancelPress(); });
  main.addEventListener('pointerup', cancelPress);
  main.addEventListener('pointercancel', cancelPress);

  function longPress(el, x) {
    if (el.dataset.todo) openRow(el.dataset.todo);
    else if (el.dataset.hrow) healthNotePop(el);
    else if (el.matches('.dline')) momentPop(el, x);
    else if (el.matches('.sq')) notePop(el); else if (el.matches('.dh')) datePop(el); else namePop(el);
  }

  main.addEventListener('contextmenu', ev => {
    const el = ev.target.closest('.sq[data-id], .sq[data-hrow], .dh, .name, [data-todo], .dline');
    if (!el) return;
    ev.preventDefault();
    if (!press || !press.long) longPress(el.matches('.nmk') ? el.parentNode : el, ev.clientX);
  });

  main.addEventListener('click', ev => {
    if (swallowClick) { swallowClick = false; return; }
    const line = ev.target.closest('.dline');
    if (line && !ev.target.closest('button') && (ev.ctrlKey || ev.altKey || ev.metaKey)) return momentPop(line, ev.clientX);
    const tt = ev.target.closest('.title.grip'), tc = tt && tt.closest('.card[data-card]');
    if (tc && Date.now() - dragEnded > 500) return foldCard(tc.dataset.card);
    const el = ev.target.closest('button');
    if (!el) return;
    if (press && press.long && press.el === el) { press = null; return; }
    press = null;
    const ds = el.dataset;
    // a field of the today list in focus: saved and left first (but a chip of the new one keeps it, and the keyboard)
    const fld = tkField();
    if (fld && !(fld.closest('.tkform') && el.closest('.tkform') && !('tkadd' in ds) && !('tkcancel' in ds))) { commitOpen(); fld.blur(); }
    if (todayTap(ds)) return;
    if (ds.note) return journalPop(el, ds.ndate, ds.note);
    if (ds.hrow) return ev.ctrlKey || ev.altKey || ev.metaKey ? healthNotePop(el) : null;
    if ('jadd' in ds) return openJournal(el);
    if (ds.id && ds.date) return ev.ctrlKey || ev.altKey || ev.metaKey ? notePop(el) : tap(el);
    if (ds.day) return datePop(el);
    if (ds.info) return namePop(el);
    if (ds.add) return addPop(el);
    if (ds.act === 'settings') return openSettings();
    if (ds.act === 'archive') return openSheet(archiveView);
    if (ds.act === 'progress') return openProgress(null);
    if (ds.act === 'routines') return openRoutines();
    if ('gadd' in ds) { openGym(Core.today()); gym.picking = true; return renderSheet(); }
    if (ds.gex) { openGym(Core.today()); gym.ex = ds.gex; return renderSheet(); }
  });

  // ---- Panels (gym, settings): a sheet over the page

  let sheetRender = null, sheetWide = false;
  function openSheet(fn, wide) {
    closePop(true);
    sheetRender = fn;
    sheetWide = !!wide;
    sheetEl.hidden = false;
    renderSheet();
    requestAnimationFrame(() => sheetEl.classList.add('show'));
  }
  function renderSheet() {
    if (!sheetRender) return;
    sheetEl.innerHTML = `<div class="panel${sheetWide ? ' wide' : ''}">${sheetRender()}</div>`;
    sheetEl.classList.toggle('top', sheetRender === gymView && gym.picking && !gym.ex);     // picking an exercise: up top
    if (sheetRender === gymView && gym.ex) initWheels();
  }
  function closeSheet() {
    sheetEl.classList.remove('show');
    sheetEl.hidden = true;
    sheetEl.innerHTML = '';
    sheetRender = null;
    render();
  }
  const sheetHead = title => `<div class="sh"><span>${title}</span><button class="x" data-close aria-label="Close">×</button></div>`;

  // ---- Gym: the day's exercises; pick one (recent first), last time's sets prefilled, add sets

  const kgText = k => (k == null ? 'BW' : String(k));
  const parseKg = s => { s = String(s).trim().replace(',', '.'); const n = parseFloat(s); return s === '' || isNaN(n) || n <= 0 ? null : n; };
  // "45 × 10, 10, 8 · 47.5 × 8": consecutive sets with the same weight share it, like the Telegram notes
  function fmtSets(sets) {
    const groups = [];
    for (const [k, r] of sets) {
      const g = groups[groups.length - 1];
      if (g && g.k === k) g.r.push(r ?? '?'); else groups.push({ k, r: [r ?? '?'] });
    }
    return groups.map(g => `${kgText(g.k)} × ${g.r.join(', ')}`).join(' · ');
  }

  const gym = { date: null, ex: null, picking: false, search: '', next: null, armed: -1 };
  function openGym(date) {
    Object.assign(gym, { date, ex: null, picking: false, search: '', next: null, armed: -1, editing: false });
    openSheet(gymView);
  }

  // name -> [{date, sets, note}], oldest first
  function gymHistory() {
    const data = Store.data(), out = {};
    for (const m of Object.keys(data).sort()) {
      const days = data[m].days || {};
      for (const d of Object.keys(days).sort()) {
        for (const e of (days[d].gym && days[d].gym.ex) || []) (out[e.name] = out[e.name] || []).push({ date: d, sets: e.sets, note: e.note });
      }
    }
    return out;
  }
  const previous = (name, date) => (gymHistory()[name] || []).filter(x => x.date < date).pop() || null;
  // gym.json: the exercises, with other names to find them by (also), upper body, lower body or additional
  // (category), done with your body weight (body: its kg is what you weigh, so the next set keeps today's), a line on how (how)
  const exInfo = name => (Store.gym().exercises || []).find(e => e.name === name) || null;
  const rankOf = name => (exInfo(name) || {}).rank || 99;
  const exFits = (name, q) => [name, ...((exInfo(name) || {}).also || [])].some(n => n.toLowerCase().includes(q));
  const gymDay = d => (Core.dayOf(Store.data(), d) || {}).gym || null;
  const exOf = (d, name) => ((gymDay(d) || {}).ex || []).find(e => e.name === name) || null;

  // ---- Gym progress (his pick of three drafts, 2026-11-02: "B", one exercise in depth). Every set as a dot (bigger
  // = more reps), the line = each session's heaviest set, a ring = heavier than ever before; under it the records.
  // Bodyweight exercises (no kg, or gym.json body: pull-ups) count reps instead of kg. His order and how many are
  // on the first page (the rest under "more") are in config.json "progress", so both devices show the same; each
  // exercise has its own color, by its place in that order (2026-11-02: "only a few on the first page", "each
  // exercise a different color", 3 months or all time only).
  const prog = { ex: null, period: 'all time', back: null, more: false };
  const PERIODS = [['3 months', 91], ['all time', 0]];
  const PCOLORS = ['#5DCAA5', '#7FA7D9', '#EFC26B', '#ED93B1', '#AFA9EC', '#F0997B', '#9FD36B', '#6CC4D4', '#D9A0E8', '#E8D36B', '#C4A98A', '#8FB8A8'];
  function openProgress(ex) {
    Object.assign(prog, { ex: ex || null, back: sheetRender, more: false });
    if (!sheetRender) openSheet(progressView);
    else { sheetRender = progressView; sheetWide = false; renderSheet(); }
  }
  // name -> { reps, s: [[date, heaviest kg (or most reps), its reps, sets]] }, oldest first
  function progressData() {
    const out = {};
    for (const [name, l] of Object.entries(gymHistory())) {
      const all = l.map(x => ({ date: x.date, sets: (x.sets || []).filter(t => t && (t[0] != null || t[1] != null)) })).filter(x => x.sets.length);
      const reps = !!(exInfo(name) || {}).body || all.every(x => x.sets.every(t => !(t[0] > 0)));
      const s = [];
      for (const x of all) {
        if (reps) { const r = Math.max(...x.sets.map(t => t[1] || 0)); if (r > 0) s.push([x.date, r, r, x.sets]); continue; }
        const w = x.sets.filter(t => t[0] > 0);
        if (w.length) { const top = w.reduce((a, b) => (b[0] > a[0] || (b[0] === a[0] && (b[1] || 0) > (a[1] || 0)) ? b : a)); s.push([x.date, top[0], top[1] || 0, x.sets]); }
      }
      if (s.length) out[name] = { reps, s };
    }
    return out;
  }
  // His order (config "progress"), then the rest, most done first; the first `first` of them on the first page
  function progOrder(all) {
    const p = Store.config().progress || {}, order = (p.order || []).filter(n => all[n]);
    for (const n of Object.keys(all).sort((a, b) => all[b].s.length - all[a].s.length || (a < b ? -1 : 1))) if (!order.includes(n)) order.push(n);
    return { order, first: Math.min(p.first ?? 5, order.length) };
  }
  const pcolor = (order, n) => PCOLORS[Math.max(0, order.indexOf(n)) % PCOLORS.length];
  const dm = d => `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1]}`;
  const n1 = v => String(Math.round(v * 10) / 10);
  function progressView() {
    const all = progressData(), { order, first } = progOrder(all);
    if (!all[prog.ex]) prog.ex = order[0] || null;
    const head = `<div class="row">${prog.back ? '<button class="back" data-p="back" aria-label="Back">‹</button>' : ''}` +
      '<h3 class="grow">gym progress</h3><button class="x" data-close aria-label="Close">×</button></div>';
    if (!prog.ex) return head + '<p class="muted">No sets written down yet.</p>';
    const chip = n => `<button class="chip pch${n === prog.ex ? ' on' : ''}" data-pex="${esc(n)}" style="--c:${pcolor(order, n)}"><i></i>${esc(n)}</button>`;
    const shown = order.slice(0, first), extra = shown.includes(prog.ex) ? [] : [prog.ex];
    const row = (n, i) => `<div class="prow"><button class="pname${n === prog.ex ? ' on' : ''}" data-pex="${esc(n)}" style="--c:${pcolor(order, n)}"><i></i>${esc(n)}</button>` +
      `<button class="pmv" data-pmv="${esc(n)}" data-dir="-1" aria-label="Up"${i ? '' : ' disabled'}>↑</button>` +
      `<button class="pmv" data-pmv="${esc(n)}" data-dir="1" aria-label="Down"${i < order.length - 1 ? '' : ' disabled'}>↓</button>` +
      `<button class="pmv${i < first ? ' on' : ''}" data-pst="${esc(n)}" aria-label="${i < first ? 'Off the first page' : 'On the first page'}">${i < first ? '★' : '☆'}</button></div>`;
    const E = all[prog.ex], days = PERIODS.find(p => p[0] === prog.period)[1];
    const S = days ? E.s.filter(x => x[0] > Core.addDays(Core.today(), -days)) : E.s;
    return head +
      `<div class="pex">${[...shown, ...extra].map(chip).join('')}` +
      `<button class="chip" data-pmore>${prog.more ? 'done' : `more · ${order.length - first}`}</button></div>` +
      (prog.more ? `<div class="plist"><h4>first page</h4>${order.slice(0, first).map((n, i) => row(n, i)).join('')}` +
        `<h4>more</h4>${order.slice(first).map((n, i) => row(n, i + first)).join('')}</div>` :
        `<div class="chips">${PERIODS.map(([k]) => `<button class="chip${k === prog.period ? ' on' : ''}" data-pp="${k}">${k}</button>`).join('')}</div>` +
        (S.length ? progChart(E, S, pcolor(order, prog.ex)) + progRecords(E, S) : `<p class="muted">No ${esc(prog.ex)} in the last 3 months.</p>`));
  }
  // ---- The gym charts (his pick "C" of three drafts, 2026-11-30: "the most adequate for a training tracker"): the
  // heaviest set of each session (most reps, for the ones without weight) as a gently rounded line over a fading
  // area in the exercise's color, and under it the volume, a bar a session like a trading chart's: kg × reps of
  // every set (reps, or seconds, for the ones without weight), with its 4-session average. "It's not always about
  // the highest weight in one set, but also about the volume I've lifted that day."
  const sesVol = (sets, reps) => (sets || []).reduce((n, t) => n + (!t ? 0 : reps ? (t[1] || 0) : t[0] > 0 ? t[0] * (t[1] || 0) : 0), 0);
  const fmtN = v => Math.round(v).toLocaleString('en-US');
  // holds (plank, dead hang: their how says reps = seconds) count seconds
  // a YouTube search for the exercise's form, as a small logo button beside its how-to (his ask 2026-11-30: "so I
  // can watch the form whenever I need it"); opens YouTube (the app on the phone) in its own tab
  const ytForm = (name, label) => `<a class="yt" href="https://www.youtube.com/results?search_query=${encodeURIComponent(name + ' form')}" target="_blank" rel="noopener" ` +
    `aria-label="${esc(name)} form on YouTube" title="${esc(name)} form on YouTube"><svg viewBox="0 0 28 20" width="24" height="17" aria-hidden="true">` +
    '<rect width="28" height="20" rx="5" fill="#b5352d"/><path d="M11.2 5.6v8.8l7.6-4.4z" fill="#e6e6e8"/></svg>' + (label ? `<span>${label}</span>` : '') + '</a>';
  const unitOf = name => (/reps = seconds/.test((exInfo(name) || {}).how || '') ? ' s' : ' reps');
  // a smooth line through the points that never overshoots them (monotone cubic), so the peaks stay true
  function smoothPath(p) {
    if (p.length < 3) return 'M' + p.map(q => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join(' L');
    const n = p.length, d = [], m = [];
    for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / ((p[i + 1][0] - p[i][0]) || 1));
    m[0] = d[0]; m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
      if (!d[i]) { m[i] = m[i + 1] = 0; continue; }
      const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
      if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
    }
    let s = `M${p[0][0].toFixed(1)},${p[0][1].toFixed(1)}`;
    for (let i = 0; i < n - 1; i++) {
      const h = (p[i + 1][0] - p[i][0]) / 3;
      s += ` C${(p[i][0] + h).toFixed(1)},${(p[i][1] + m[i] * h).toFixed(1)} ${(p[i + 1][0] - h).toFixed(1)},${(p[i + 1][1] - m[i + 1] * h).toFixed(1)} ${p[i + 1][0].toFixed(1)},${p[i + 1][1].toFixed(1)}`;
    }
    return s;
  }
  const niceStep = r => (r <= 12 ? 2 : r <= 30 ? 5 : r <= 80 ? 10 : r <= 200 ? 20 : 50);
  // o: { W, H, L, R, T, PH (price pane), VH (volume pane), id, c (color), xs (x of each session), ys (its value),
  //      vols, lo, hi, step, avg (color of the volume average line) } -> the svg's inside
  function areaChart(o) {
    const { W, L, R, T, PH, VH, c, xs, ys, vols, lo, hi, step } = o, VT = T + PH + 10;
    const Y = v => T + (hi - v) / (hi - lo) * PH, maxV = Math.max(1, ...vols, o.vmax || 0), VY = v => VT + VH - v / maxV * VH;
    const bw = Math.max(2, Math.min(9, (xs.length > 1 ? (xs[xs.length - 1] - xs[0]) / xs.length : 20) * 0.62));
    let g = `<defs><linearGradient id="${o.id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".38"/>` +
      `<stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient></defs>`;
    for (let v = lo; v <= hi; v += step) g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" class="pg"/><text x="${L - 6}" y="${Y(v) + 4}" class="pt" text-anchor="end">${v}</text>`;
    g += `<line x1="${L}" x2="${W - R}" y1="${VT + VH}" y2="${VT + VH}" class="pg"/><text x="${L - 6}" y="${VT + 9}" class="pt" text-anchor="end">vol</text>`;
    vols.forEach((v, i) => { if (v > 0) g += `<rect x="${(xs[i] - bw / 2).toFixed(1)}" width="${bw.toFixed(1)}" y="${VY(v).toFixed(1)}" height="${(VT + VH - VY(v)).toFixed(1)}" fill="${c}" opacity=".42"/>`; });
    if (vols.length > 1) {
      const ma = vols.map((_, i) => { const w = vols.slice(Math.max(0, i - 3), i + 1); return w.reduce((a, b) => a + b, 0) / w.length; });
      g += `<path d="${smoothPath(ma.map((v, i) => [xs[i], VY(v)]))}" fill="none" stroke="${o.avg}" stroke-width="1.3" opacity=".85"/>`;
    }
    if (xs.length) {
      const pts = xs.map((x, i) => [x, Y(ys[i])]), line = smoothPath(pts);
      g += `<path d="${line} L${xs[xs.length - 1].toFixed(1)},${T + PH} L${xs[0].toFixed(1)},${T + PH} Z" fill="url(#${o.id})"/>` +
        `<path d="${line}" fill="none" stroke="${c}" stroke-width="1.9" stroke-linejoin="round"/>`;
    }
    return { g, Y, VY, bw, VT };
  }
  function scaleOf(vs) {
    let lo = Math.min(...vs), hi = Math.max(...vs);
    const step = niceStep(hi - lo);
    lo = Math.floor(lo / step) * step; hi = Math.max(lo + step, Math.ceil(hi / step) * step);
    return { lo: Math.max(0, lo), hi, step };
  }

  function progChart(E, S, c) {
    const W = 488, H = 290, L = 40, R = 10, T = 12, PH = 180, VH = 52;
    const tm = d => Core.parse(d).getTime(), t0 = tm(S[0][0]), t1 = tm(S[S.length - 1][0]);
    const X = d => (t1 === t0 ? (L + W - R) / 2 : L + 8 + (tm(d) - t0) / (t1 - t0) * (W - L - R - 16));
    const vols = S.map(x => sesVol(x[3], E.reps)), ru = unitOf(prog.ex);
    const sc = scaleOf(S.map(x => x[1]));
    const ch = areaChart({ W, L, R, T, PH, VH, id: 'gfp', c, xs: S.map(x => X(x[0])), ys: S.map(x => x[1]), vols, ...sc, avg: c === '#EFC26B' ? '#c9cbd0' : '#EFC26B' });
    let g = ch.g;
    // under it: the months, or for a short span the Mondays
    const long = (t1 - t0) / 864e5 > 50;
    for (let d = S[0][0]; d <= S[S.length - 1][0]; d = Core.addDays(d, 1)) {
      if (long ? d.slice(8) === '01' : Core.weekday(d) === 1) g += `<text x="${X(d)}" y="${H - 4}" class="pt" text-anchor="middle">${long ? MONTHS[+d.slice(5, 7) - 1] : dm(d)}</text>`;
    }
    // each session a dot (its sets and the kg lifted on hover), a ring = better than ever before
    let best = Math.max(-1, ...E.s.filter(x => x[0] < S[0][0]).map(x => x[1]));
    S.forEach((x, i) => {
      const ring = best >= 0 && x[1] > best;
      best = Math.max(best, x[1]);
      g += `<g><title>${dm(x[0])}: ${esc(fmtSets(x[3]))} · ${fmtN(vols[i])}${E.reps ? ru : ' kg lifted'}</title>` +
        `<circle cx="${X(x[0])}" cy="${ch.Y(x[1])}" r="2.4" fill="${c}"/>` +
        (ring ? `<circle cx="${X(x[0])}" cy="${ch.Y(x[1])}" r="5.5" fill="none" stroke="${c}" stroke-width="1.2"/>` : '') +
        `<rect x="${X(x[0]) - 6}" y="${T}" width="12" height="${ch.VT + VH - T}" fill="transparent"/></g>`;
    });
    // the ticker: the last session against the one about 30 days before it, and the volume
    const z = S[S.length - 1], ago = Core.addDays(z[0], -30), before = E.s.filter(x => x[0] <= ago).pop();
    const u = E.reps ? ru : ' kg', diff = before ? z[1] - before[1] : null;
    const avg4 = vols.slice(-4).reduce((a, b) => a + b, 0) / Math.min(4, vols.length);
    const tick = `<div class="ptick"><span class="px">${E.reps ? z[1] : n1(z[1])}${u}</span>` +
      (diff == null ? '' : `<span class="ch ${diff >= 0 ? 'up' : 'down'}">${diff >= 0 ? '▲' : '▼'} ${n1(Math.abs(diff))}${before[1] ? ` (${(Math.abs(diff) / before[1] * 100).toFixed(1)}%)` : ''} in 30 days</span>`) +
      `<span class="sub">${E.reps ? (ru === ' s' ? 'longest' : 'most reps') : 'heaviest set'} · last session ${fmtN(vols[vols.length - 1])}${E.reps ? ru : ' kg lifted'}, the last 4 ${fmtN(avg4)} on average</span></div>`;
    return tick + `<svg class="pchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(prog.ex)}: the heaviest set of each session and the volume">${g}</svg>`;
  }
  function progRecords(E, S) {
    const z = S[S.length - 1], a = S[0], set = x => (E.reps ? `${x[1]} reps` : `${n1(x[1])} kg × ${x[2]}`);
    const top = S.reduce((p, x) => (x[1] > p[1] || (x[1] === p[1] && x[2] > p[2]) ? x : p));
    const rows = [[E.reps ? 'most reps' : 'heaviest', `${set(top)} · ${dm(top[0])}`], ['first', `${set(a)} · ${dm(a[0])}`], ['last', `${set(z)} · ${dm(z[0])}`]];
    if (!E.reps) {
      const e1 = x => x[1] * (1 + x[2] / 30), b1 = S.reduce((p, x) => (e1(x) > e1(p) ? x : p));
      const vol = x => x[3].reduce((n, t) => n + (t[0] > 0 ? t[0] * (t[1] || 0) : 0), 0), bv = S.reduce((p, x) => (vol(x) > vol(p) ? x : p));
      rows.push(['one rep, estimated', `${Math.round(e1(b1))} kg · ${dm(b1[0])}`], ['most lifted in a session', `${Math.round(vol(bv)).toLocaleString('en-US')} kg · ${dm(bv[0])}`]);
    }
    rows.push(['sessions', String(S.length)]);
    return `<div class="prec">${rows.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('')}</div>`;
  }
  // ↑ ↓ swap with the neighbour (across the line: in and out of the first page); ★ on / off the first page
  function progMove(name, dir) {
    const { order, first } = progOrder(progressData()), i = order.indexOf(name);
    let f = first;
    if (!dir) {
      order.splice(i, 1);
      if (i < f) order.splice(--f, 0, name); else order.splice(f++, 0, name);
    } else {
      const j = i + dir;
      if (j < 0 || j >= order.length) return;
      [order[i], order[j]] = [order[j], order[i]];
    }
    Store.change({ type: 'progress', order, first: f });
  }
  function progClick(el) {
    const ds = el.dataset, panel = sheetEl.querySelector('.panel'), top = panel ? panel.scrollTop : 0;
    if (ds.p === 'back') { sheetRender = prog.back; sheetWide = prog.back === analysisView; prog.back = null; return renderSheet(); }
    if (ds.pex) { prog.ex = ds.pex; if (prog.more && el.matches('.pname')) prog.more = false; }
    else if (ds.pp) prog.period = ds.pp;
    else if ('pmore' in ds) prog.more = !prog.more;
    else if (ds.pmv) progMove(ds.pmv, +ds.dir);
    else if (ds.pst) progMove(ds.pst, 0);
    else return;
    renderSheet();
    const p2 = sheetEl.querySelector('.panel');
    if (p2 && (ds.pmv || ds.pst)) p2.scrollTop = top;
  }

  function gymView() {
    if (gym.ex) return exerciseView();
    if (gym.picking) return pickerView();
    const g = gymDay(gym.date), ex = (g && g.ex) || [];
    return sheetHead(`gym · ${pretty(gym.date)}`) +
      ex.map(e => `<button class="exrow" data-ex="${esc(e.name)}">${esc(e.name)}<small>${esc(fmtSets(e.sets))}${e.note ? ' · ' + esc(e.note) : ''}</small></button>`).join('') +
      '<button class="btn wide primary big" data-g="pick">+ exercise</button>' +
      `<label>note<textarea id="gnote" class="unfold" rows="1">${esc(g && g.note)}</textarea></label>` +
      (!g ? '<button class="btn wide" data-g="went">Went, no details</button>' : !ex.length ? '<button class="btn wide" data-g="notgym">Not a gym day</button>' : '');
  }

  // Picking one: the sheet sits at the top of the screen, so the keyboard never covers the list; the search, then
  // the exercises as buttons, just names, the latest first, under tabs: gym.json's categories (upper body, lower
  // body; additional and joints were folded into them 2026-11-30), the last one picked kept on this device
  // (prefs.gymTab). A search looks in all of them, under their names; exercises only in the history (an old gym's
  // machines) show when the search finds them, last. Each tab in his order of what's most useful now (gym.json
  // rank; 2026-11-30 "move the most useful ones to the top"), then the latest done. A colored edge says the kind of
  // movement (gym.json move; his ask the same day: "pulling vs pushing in two different colors"), with a legend.
  // The ones to pay attention to (gym.json focus: pull-ups, lat pulldown, low row, seated leg curl; "I neglected the
  // pullups", "the hamstring is the narrowest") light up with the days since once a week has gone by without them.
  const FOCUS_DAYS = 7, SKIPPED = 2, LIFT_RANK = 8;
  const MOVES = [['push', '#F0997B'], ['pull', '#7FA7D9'], ['grip', '#C4A98A'], ['legs', '#5DCAA5'], ['hinge', '#AFA9EC', 'hips & hamstrings'], ['core', '#ED93B1']];
  const moveColor = n => { const m = MOVES.find(x => x[0] === (exInfo(n) || {}).move); return m ? m[1] : ''; };
  function pickerView() {
    return `<div class="row"><button class="back" data-g="back" aria-label="Back">‹</button>` +
      `<input id="search" aria-label="Find or add an exercise" autocomplete="off" autocapitalize="off" value="${esc(gym.search)}"></div>` +
      `<div id="picklist">${pickList()}</div>`;
  }

  function pickList() {
    const hist = gymHistory(), q = gym.search.trim().toLowerCase(), cat = Store.gym().exercises || [];
    const last = n => (hist[n] ? hist[n][hist[n].length - 1].date : '');
    const hidden = Store.config().gymHidden || [];
    const tabs = Store.gym().categories || [];
    const catOf = n => { const c = (exInfo(n) || {}).category; return tabs.includes(c) ? c : ''; };
    const today = n => (hist[n] || []).some(x => x.date === gym.date);
    // Skipped (his note 2026-12-01: "bring the required exercises higher, but make sure it won't make me train some
    // less than I should a few weeks in a row"): one of his top 8 (gym.json rank 2..8) left out of the last 2+ sessions
    // of its tab (upper / lower body days) moves up, right under his first (rank 1, pull-ups: he starts with it), still in
    // his order, with how many it missed. So none of them can slide for weeks; the ones he does every time never move,
    // and the ones ranked lower (parked on purpose: squat press, leg press) don't nag.
    const sessions = {};
    for (const [n, l] of Object.entries(hist)) {
      const c = catOf(n);
      if (c) for (const x of l) if (x.date < gym.date) (sessions[c] = sessions[c] || new Set()).add(x.date);
    }
    // One per muscle (gym.json muscle: calves, forearms, biceps; his ask 2026-12-01: "three calf exercises in a row?
    // just one or two, interchanging"): the group's slot (its best rank) goes to the one done longest ago (the one done
    // today, if any), so they take turns; the others wait after his ranked ones
    const before = n => { const l = (hist[n] || []).filter(x => x.date < gym.date).pop(); return l ? l.date : ''; };
    const shown = cat.map(e => e.name).filter(n => !hidden.includes(n));
    const group = n => { const m = (exInfo(n) || {}).muscle; return m ? shown.filter(x => (exInfo(x) || {}).muscle === m && catOf(x) === catOf(n)) : [n]; };
    const lead = n => {
      const g = group(n);
      return g.find(today) || g.slice().sort((x, y) => (before(x) < before(y) ? -1 : before(x) > before(y) ? 1 : rankOf(x) - rankOf(y)))[0];
    };
    const slot = n => { const g = group(n); if (g.length < 2) return rankOf(n); return lead(n) === n ? Math.min(...g.map(rankOf)) : 50 + rankOf(n); };
    const missed = n => {
      const g = group(n);
      if (slot(n) < 2 || slot(n) > LIFT_RANK || g.some(today)) return 0;
      const l = g.map(before).sort().pop();
      return [...(sessions[catOf(n)] || [])].filter(d => !l || d > l).length;
    };
    const skipped = n => missed(n) >= SKIPPED;
    const names = [...new Set([...cat.map(e => e.name), ...(q ? Object.keys(hist) : [])])]
      .filter(n => (!q || exFits(n, q)) && !hidden.includes(n))
      .sort((a, b) => ((slot(b) === 1) - (slot(a) === 1)) || (skipped(b) - skipped(a)) || (slot(a) - slot(b)) || (last(a) < last(b) ? 1 : last(a) > last(b) ? -1 : 0));
    // a focus exercise not done in the last week (before the gym day being filled in): lit, with how long it's been
    const due = n => {
      if (!(exInfo(n) || {}).focus || today(n) || lead(n) !== n) return '';
      const l = (hist[n] || []).filter(x => x.date < gym.date).pop();
      const days = l ? Core.diffDays(l.date, gym.date) : null;
      return days === null ? 'not yet' : days >= FOCUS_DAYS ? `${days} d` : '';
    };
    // editing (the "edit" chip): × on each, a tap takes it off the lists (the archive brings it back)
    const btn = n => {
      if (gym.editing) return `<button class="pk hide" data-ghide="${esc(n)}">${esc(n)} ×</button>`;
      const d = due(n), m = missed(n), mc = moveColor(n);
      const tag = d ? `<small>${d}</small>` : m >= SKIPPED ? `<small class="miss">${(hist[n] || []).length ? 'missed ' + m : 'new'}</small>` : '';
      return `<button class="pk${today(n) ? ' done' : ''}${mc ? ' mv' : ''}${d ? ' due' : ''}"${mc ? ` style="--mv:${mc}"` : ''} data-pick="${esc(n)}">${esc(n)}${tag}</button>`;
    };
    // the balance: each kind of movement's sets in the last 7 days, beside its color in the legend
    const week = {}, from = Core.addDays(gym.date, -6);
    for (const [n, l] of Object.entries(hist)) {
      const mv = (exInfo(n) || {}).move;
      if (mv) for (const x of l) if (x.date >= from && x.date <= gym.date) week[mv] = (week[mv] || 0) + (x.sets || []).length;
    }
    const section = (c, head) => {
      const list = names.filter(n => catOf(n) === c);
      if (!list.length) return '';
      const used = MOVES.filter(m => list.some(n => (exInfo(n) || {}).move === m[0]));
      const legend = !head && used.length ? `<div class="pkl">${used.map(m => `<span style="--mv:${m[1]}"><i></i>${m[2] || m[0]}<b>${week[m[0]] || 0}</b></span>`).join('')}<em>sets in 7 days</em></div>` : '';
      return (head ? `<div class="pkh">${esc(head)}</div>` : '') + `<div class="pks">${list.map(btn).join('')}</div>` + legend;
    };
    if (!q) {
      const tab = tabs.includes(prefs.gymTab) ? prefs.gymTab : (tabs[0] || '');
      return (tabs.length ? `<div class="chips pkt">${tabs.map(c => `<button class="chip${c === tab ? ' on' : ''}" data-gtab="${esc(c)}">${esc(c)}</button>`).join('')}` +
        `<button class="chip${gym.editing ? ' on' : ''}" data-gedit>${gym.editing ? 'done' : 'edit'}</button></div>` : '') +
        section(tab, '');
    }
    const add = !names.includes(q) ? `<button class="pk new" data-pick="${esc(q)}">+ ${esc(q)}</button>` : '';
    return tabs.map(c => section(c, c)).join('') + section('', tabs.length ? 'other' : '') +
      (add ? `<div class="pks">${add}</div>` : '');
  }

  // Next set: the same set from last time, else today's last set, else last time's last set. Done with your body
  // weight (pull-ups): the weight is today's, or the latest written down; it doesn't change between sets.
  function prefill(name, sets, prev) {
    const i = sets.length;
    let s = (prev && prev.sets[i]) || sets[sets.length - 1] || (prev && prev.sets[prev.sets.length - 1]) || [null, 10];
    if ((exInfo(name) || {}).body) s = [sets.length ? sets[sets.length - 1][0] : bodyWeight(gym.date), s[1]];
    return s;
  }
  // The latest body weight written down (as the kg of an exercise done with it) before date
  function bodyWeight(date) {
    let best = null;
    for (const [name, list] of Object.entries(gymHistory())) {
      if (!(exInfo(name) || {}).body) continue;
      for (const x of list) {
        const k = x.sets.map(s => s[0]).filter(k => k > 0).pop();
        if (x.date < date && k != null && (!best || x.date > best.date)) best = { date: x.date, k };
      }
    }
    return best ? best.k : null;
  }

  function exerciseView() {
    const e = exOf(gym.date, gym.ex), sets = (e && e.sets) || [], prev = previous(gym.ex, gym.date);
    const next = gym.next = gym.next || prefill(gym.ex, sets, prev), how = (exInfo(gym.ex) || {}).how;
    return `<div class="row"><button class="back" data-g="back" aria-label="Back">‹</button><h3 class="grow">${esc(gym.ex)}</h3>` +
      `<button class="chip" data-g="progress">progress</button><button class="x" data-close aria-label="Close">×</button></div>` +
      `<p class="muted small">${prev ? `last time, ${rel(prev.date)}: ${esc(fmtSets(prev.sets))}${prev.note ? ' · ' + esc(prev.note) : ''}` : 'first time'}</p>` +
      `<div id="exchart">${exChart()}</div>` +
      `<ol class="sets">${sets.map((s, i) => `<li><span><span class="n">${i + 1}</span>${kgText(s[0])} × ${s[1] ?? '?'}</span>` +
        `<button class="del${gym.armed === i ? ' armed' : ''}" data-del="${i}">${gym.armed === i ? 'delete?' : '✕'}</button></li>`).join('')}</ol>` +
      `<div class="wheels"><div class="wband"></div>${wheel('kg', kgList(gym.ex, next[0]), next[0], 'kg')}${wheel('reps', repsList(next[1]), next[1], unitOf(gym.ex).trim())}</div>` +
      `<button class="btn wide primary big" data-g="addset">Add set ${sets.length + 1}</button>` +
      `<div class="exyt">${ytForm(gym.ex)}</div>` +
      (sets.length ? `<label>note<textarea id="exnote" class="unfold" rows="1">${esc(e.note)}</textarea></label>` : '') +
      // the how-to, folded, at the very bottom (2026-12-01: "way too extensive" above the chart); stays as it was
      // left while this exercise is open
      (how ? `<details class="exhow"${gym.howOpen ? ' open' : ''}><summary>how to</summary><p class="small how">${esc(how)}</p></details>` : '');
  }

  // While putting the sets in (his pick G1, 2026-11-08: "see visually where the thing lands as I'm doing it"; drawn
  // as the area chart since 2026-11-30): the heaviest set of each session in the last 3 months, the best ever
  // dashed, today's sets as amber dots on the right (bigger = more reps) and the set on the wheels as a dotted ring
  // that moves with them, "new best" when it would beat the best; under it each session's volume, today's in amber
  // with the set on the wheels added as a dotted outline, so you see the day's volume grow
  function exChart() {
    const all = progressData(), E = all[gym.ex], reps = E ? E.reps : !!(exInfo(gym.ex) || {}).body;
    const past = E ? E.s.filter(x => x[0] < gym.date) : [], S = past.filter(x => x[0] > Core.addDays(gym.date, -91));
    const e = exOf(gym.date, gym.ex), sets = (e && e.sets) || [], val = t => (t ? (reps ? t[1] : t[0]) || 0 : 0);
    const todays = sets.filter(t => val(t) > 0), next = gym.next || prefill(gym.ex, sets, previous(gym.ex, gym.date));
    const ghost = val(next) > 0 ? next : null;
    if (!S.length && !todays.length && !ghost) return '';
    const best = past.length ? Math.max(...past.map(x => x[1])) : null;
    const W = 340, H = 176, L = 32, R = 10, T = 14, PH = 104, VH = 30, c = pcolor(progOrder(all).order, gym.ex), AMB = '#EFC26B';
    const sc = scaleOf([...S.map(x => x[1]), ...todays.map(val), ...(ghost ? [val(ghost)] : []), ...(best != null ? [best] : [])]);
    const n = S.length + 1, X = i => (n === 1 ? W - R - 12 : L + 8 + i * (W - L - R - 20) / (n - 1));
    const vols = S.map(x => sesVol(x[3], reps)), vToday = sesVol(sets, reps), vGhost = ghost ? sesVol([ghost], reps) : 0;
    const ch = areaChart({ W, L, R, T, PH, VH, id: 'gfe', c, xs: S.map((_, i) => X(i)), ys: S.map(x => x[1]), vols, vmax: vToday + vGhost, ...sc, avg: '#c9cbd0' });
    let g = ch.g;
    if (best != null) g += `<line x1="${L}" x2="${W - R}" y1="${ch.Y(best)}" y2="${ch.Y(best)}" stroke="${c}" stroke-dasharray="4 4" stroke-width="1" opacity=".6"/>` +
      `<text x="${L + 4}" y="${ch.Y(best) - 4}" class="pt" style="fill:${c}">best ${reps ? best : n1(best)}</text>`;
    S.forEach((x, i) => { g += `<circle cx="${X(i)}" cy="${ch.Y(x[1])}" r="2.2" fill="${c}"/>`; });
    const x1 = X(n - 1), rad = t => 2.4 + Math.min(t[1] || 0, 20) / 5, base = ch.VT + VH;
    if (vToday > 0) g += `<rect x="${(x1 - ch.bw / 2).toFixed(1)}" width="${ch.bw.toFixed(1)}" y="${ch.VY(vToday).toFixed(1)}" height="${(base - ch.VY(vToday)).toFixed(1)}" fill="${AMB}" opacity=".85"/>`;
    if (vGhost > 0) g += `<rect x="${(x1 - ch.bw / 2).toFixed(1)}" width="${ch.bw.toFixed(1)}" y="${ch.VY(vToday + vGhost).toFixed(1)}" height="${(ch.VY(vToday) - ch.VY(vToday + vGhost)).toFixed(1)}" fill="none" stroke="${AMB}" stroke-width="1" stroke-dasharray="2 2"/>`;
    for (const t of todays) g += `<circle cx="${x1}" cy="${ch.Y(val(t))}" r="${rad(t)}" fill="${AMB}" opacity=".85"/>`;
    if (ghost) {
      g += `<circle cx="${x1}" cy="${ch.Y(val(ghost))}" r="${rad(ghost)}" fill="none" stroke="${AMB}" stroke-width="1.5" stroke-dasharray="2 2"/>`;
      if (best != null && val(ghost) > best) g += `<text x="${x1 - rad(ghost) - 5}" y="${ch.Y(val(ghost)) + 4}" class="pt" text-anchor="end" style="fill:${AMB}">new best</text>`;
    }
    if (S.length) g += `<text x="${X(0)}" y="${H - 3}" class="pt">${dm(S[0][0])}</text>`;
    g += `<text x="${W - R}" y="${H - 3}" class="pt" text-anchor="end" style="fill:${AMB}">${gym.date === Core.today() ? 'today' : dm(gym.date)}` +
      `${vToday + vGhost > 0 ? ` · ${fmtN(vToday + vGhost)}${reps ? unitOf(gym.ex) : ' kg'}` : ''}</text>`;
    return `<svg class="pchart exc" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(gym.ex)}: the last 3 months and today">${g}</svg>`;
  }
  function liveChart() { const el = $('#exchart'); if (el) el.innerHTML = exChart(); }

  // ---- The kg and reps wheels (his ask 2026-11-30, in place of the − / + steppers and the typed field: "not all
  // weights go in 2.5 kg steps", "the field jumps when the keyboard pops up and down"): like the iPhone's timer,
  // flick and it snaps to a row, a light tick on each row where the phone allows (iOS 18 Safari ticks for a
  // switch toggling; Android vibrates). The kg rows: BW, then whole kg to 20, 2.5 steps above, plus every weight
  // this exercise was ever done with (odd machine stacks, 12 kg dumbbells, his body weight), up to well past the
  // heaviest. A tap on a row brings it to the middle; a tap on the middle row types a weight that isn't there.
  const ROW = 36;
  function kgList(name, cur) {
    const used = new Set();
    for (const x of gymHistory()[name] || []) for (const t of x.sets || []) if (t && t[0] > 0) used.add(t[0]);
    if (cur > 0) used.add(cur);
    const mx = Math.max(20, ...used), body = !!(exInfo(name) || {}).body;
    const top = Math.ceil((mx * 1.25 + 10) / 5) * 5, out = new Set(used);
    if (body) for (let v = Math.max(30, Math.floor(mx) - 20); v <= mx + 15; v += 0.5) out.add(v);
    else if (mx <= 30) for (let v = 0.5; v <= top; v += 0.5) out.add(v);
    else { for (let v = 1; v <= 20; v++) out.add(v); for (let v = 22.5; v <= top; v += 2.5) out.add(v); }
    return [null, ...[...out].sort((a, b) => a - b)];
  }
  function repsList(cur) {
    const out = new Set();
    for (let v = 1; v <= 30; v++) out.add(v);
    for (let v = 35; v <= 120; v += 5) out.add(v);
    [150, 180, 240, 300].forEach(v => out.add(v));
    if (cur > 0) out.add(cur);
    return [...out].sort((a, b) => a - b);
  }
  // Drawn like the iPhone's timer (2026-12-01, "even more like Apple's timer"): no boxes, one soft band across both
  // wheels with the unit beside the number, the rows above and below turning away on a drum and fading
  const wheel = (f, list, cur, unit) => {
    const i = Math.max(0, list.indexOf(cur ?? (f === 'kg' ? null : 10)));
    return `<div class="wcol"><div class="wheel" data-w="${f}" data-i="${i}">` +
      list.map((v, j) => `<div class="wi${j === i ? ' on' : ''}" data-wi="${j}" data-v="${v ?? ''}">${f === 'kg' ? kgText(v) : v}</div>`).join('') +
      `</div><span class="wunit">${unit}</span></div>`;
  };
  function initWheels() {
    for (const w of sheetEl.querySelectorAll('.wheel')) { w._i = +w.dataset.i; w.scrollTop = w._i * ROW; drum(w); }
  }
  // the drum: each row near the middle tilts by how far it is from it, and fades
  function drum(w) {
    const c = w.scrollTop / ROW, n = w.children.length;
    for (let j = Math.max(0, Math.floor(c) - 4); j < Math.min(n, Math.ceil(c) + 5); j++) {
      const d = j - c, a = Math.max(-75, Math.min(75, d * 22)), it = w.children[j];
      it.style.transform = `perspective(260px) rotateX(${(-a).toFixed(1)}deg)`;
      it.style.opacity = Math.max(0.12, 1 - Math.abs(d) * 0.3).toFixed(2);
    }
  }
  // a tick on each row: Android vibrates; an iPhone web app can't (Apple keeps the Taptic Engine to its own apps:
  // the switch-checkbox trick only ticks on a tap, never while scrolling), so a soft click sound instead, like the
  // timer's, which the ring/silent switch mutes as it mutes the timer's
  let hapEl = null, actx = null;
  function audioOn() {
    try {
      if (!actx) { const C = window.AudioContext || window.webkitAudioContext; if (C) actx = new C(); }
      if (actx && actx.state !== 'running') actx.resume();
    } catch {}
  }
  function haptic() {
    if (navigator.vibrate) navigator.vibrate(5);
    else {
      if (!hapEl) {
        hapEl = document.createElement('label');
        hapEl.setAttribute('aria-hidden', 'true');
        hapEl.style.cssText = 'position:fixed;left:-100px;top:0;width:1px;height:1px;overflow:hidden;opacity:0';
        hapEl.innerHTML = '<input type="checkbox" switch tabindex="-1">';
        hapEl.addEventListener('click', ev => ev.stopPropagation());
        document.body.appendChild(hapEl);
      }
      hapEl.click();
    }
    try {
      if (!actx || actx.state !== 'running') return;
      const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain(), hp = actx.createBiquadFilter();
      o.type = 'triangle'; o.frequency.value = 1900;
      hp.type = 'highpass'; hp.frequency.value = 900;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.09, t + 0.001);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.014);
      o.connect(hp); hp.connect(g); g.connect(actx.destination);
      o.start(t); o.stop(t + 0.02);
    } catch {}
  }
  function wheelValue(w) { const it = w.children[w._i]; return it ? it.dataset.v : ''; }
  function wheelScrolled(w) {
    drum(w);
    const i = Math.max(0, Math.min(w.children.length - 1, Math.round(w.scrollTop / ROW)));
    if (i === w._i) return;
    const old = w.children[w._i];
    if (old) old.classList.remove('on');
    w._i = i;
    w.children[i].classList.add('on');
    haptic();
    const v = wheelValue(w), n = gym.next || [null, 10];
    gym.next = w.dataset.w === 'kg' ? [parseKg(v), n[1]] : [n[0], parseInt(v, 10)];
    liveChart();
  }
  function wheelTap(it) {
    const w = it.parentElement, j = +it.dataset.wi;
    if (j !== w._i) return w.scrollTo({ top: j * ROW, behavior: 'smooth' });
    // the middle row: type a value that isn't on the wheel
    const col = w.parentElement;
    if (col.querySelector('.wtype')) return;
    col.insertAdjacentHTML('beforeend', `<input class="wtype" data-wt="${w.dataset.w}" inputmode="${w.dataset.w === 'kg' ? 'decimal' : 'numeric'}" value="${esc(it.textContent === 'BW' ? '' : it.textContent)}" aria-label="${w.dataset.w}">`);
    const inp = col.querySelector('.wtype');
    inp.focus();
    inp.select();
  }
  function wheelTyped(inp) {
    if (inp._done) return;
    inp._done = true;
    const n = gym.next || [null, 10], f = inp.dataset.wt, v = inp.value;
    if (f === 'kg') gym.next = [parseKg(v), n[1]];
    else { const r = parseInt(v, 10); if (r > 0) gym.next = [n[0], r]; }
    renderSheet();
  }

  function addSet() {
    const e = exOf(gym.date, gym.ex), nx = gym.next || prefill(gym.ex, (e && e.sets) || [], previous(gym.ex, gym.date));
    const sets = ((e && e.sets) || []).concat([[nx[0] > 0 ? nx[0] : null, nx[1] > 0 ? nx[1] : null]]);
    Store.change({ type: 'gymEx', date: gym.date, name: gym.ex, sets });
    gym.next = null;
    gym.armed = -1;
    renderSheet();
  }

  function deleteSet(i) {
    if (gym.armed !== i) {
      gym.armed = i;
      renderSheet();
      setTimeout(() => { if (gym.armed === i) { gym.armed = -1; if (sheetRender === gymView) renderSheet(); } }, 3000);
      return;
    }
    const e = exOf(gym.date, gym.ex);
    Store.change({ type: 'gymEx', date: gym.date, name: gym.ex, sets: e.sets.filter((_, j) => j !== i), note: e.note });
    gym.armed = -1;
    renderSheet();
  }

  function gymClick(el) {
    const ds = el.dataset;
    if (ds.ex) { gym.ex = ds.ex; gym.next = null; gym.armed = -1; gym.howOpen = false; return renderSheet(); }
    if (ds.gtab) { prefs.gymTab = ds.gtab; savePrefs(); $('#picklist').innerHTML = pickList(); return; }
    if ('gedit' in ds) { gym.editing = !gym.editing; $('#picklist').innerHTML = pickList(); return; }
    if (ds.ghide) { Store.change({ type: 'gymHide', name: ds.ghide, on: true }); $('#picklist').innerHTML = pickList(); return; }
    if (ds.pick) { gym.ex = ds.pick.trim().toLowerCase(); gym.picking = false; gym.search = ''; gym.next = null; gym.armed = -1; gym.howOpen = false; return renderSheet(); }
    if (ds.del) return deleteSet(+ds.del);
    switch (ds.g) {
      case 'pick': gym.picking = true; gym.search = ''; return renderSheet();
      case 'progress': return openProgress(gym.ex);
      case 'back': if (gym.ex) gym.ex = null; else gym.picking = false; gym.next = null; return renderSheet();
      case 'addset': return addSet();
      case 'went': Store.change({ type: 'gymDay', date: gym.date, on: true }); return renderSheet();
      case 'notgym': Store.change({ type: 'gymDay', date: gym.date, on: false }); return renderSheet();
    }
  }

  // ---- Routines (his pick S2, 2026-11-08, under a button on the gym card): a cheat sheet to look up in the morning
  // or the evening, nothing to tick ("rather just have them as a list I can look up"): gym.json "routines", a colored
  // tab each; a tap on an exercise shows its how-to. Opens on morning before noon, evening from 6 pm, else the last tab.
  const rt = { tab: null, open: '' };
  function openRoutines() {
    const h = new Date().getHours();
    rt.tab = h < 12 ? 'morning' : h >= 18 ? 'evening' : prefs.routine || null;
    rt.open = '';
    openSheet(routinesView);
  }
  function routinesView() {
    const list = Store.gym().routines || [], cur = list.find(r => r.name === rt.tab) || list[0];
    if (!cur) return sheetHead('routines') + '<p class="muted">None yet.</p>';
    return sheetHead('routines') +
      `<div class="chips rtt">${list.map(r => `<button class="chip${r === cur ? ' on' : ''}" data-rt="${esc(r.name)}" style="--c:${r.color}">${esc(r.name)}</button>`).join('')}</div>` +
      (cur.when ? `<p class="muted small">${esc(cur.when)}</p>` : '') +
      cur.ex.map(([name, dose]) => {
        const how = (exInfo(name) || {}).how;
        return `<button class="rtr" data-rx="${esc(name)}" style="--c:${cur.color}"><span>${esc(name)}</span><small>${esc(dose)}</small>` +
          (rt.open === name && how ? `<em>${esc(how)}</em>` : '') + '</button>' + (rt.open === name ? `<div class="rtyt">${ytForm(name)}</div>` : '');
      }).join('');
  }
  function routinesClick(el) {
    const ds = el.dataset;
    if (ds.rt) { rt.tab = ds.rt; rt.open = ''; prefs.routine = ds.rt; savePrefs(); }
    else if (ds.rx) rt.open = rt.open === ds.rx ? '' : ds.rx;
    else return;
    renderSheet();
  }

  // ---- Analysis: everything for a week, a month or a year, archived things and done to-dos included

  const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const ana = { period: 'week', at: null };
  function openAnalysis() { ana.at = Core.today(); openSheet(analysisView, true); }

  function periodOf() {
    const at = ana.at;
    if (ana.period === 'week') {
      const a = Core.monday(at), b = Core.addDays(a, 6);
      return { a, b, label: `${pretty(a)} – ${pretty(b)}` };
    }
    if (ana.period === 'month') {
      const d = Core.parse(at.slice(0, 8) + '01');
      return { a: Core.ymd(d), b: Core.ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0)), label: `${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}` };
    }
    return { a: at.slice(0, 4) + '-01-01', b: at.slice(0, 4) + '-12-31', label: at.slice(0, 4) };
  }
  function shiftPeriod(dir) {
    if (ana.period === 'week') ana.at = Core.addDays(ana.at, 7 * dir);
    else if (ana.period === 'month') { const d = Core.parse(ana.at.slice(0, 8) + '01'); d.setMonth(d.getMonth() + dir); ana.at = Core.ymd(d); }
    else ana.at = (+ana.at.slice(0, 4) + dir) + '-07-01';
  }

  // The numbers for the period (days after today don't count)
  function stats() {
    const cfg = Store.config(), data = Store.data(), now = Core.today(), per = periodOf();
    const all = [];
    for (let d = per.a; d <= per.b; d = Core.addDays(d, 1)) all.push(d);
    const days = all.filter(d => d <= now);
    const alive = item => days.some(d => Core.statusOn(item, d) === 'active');
    // before it was tracked: empty, unless ticked anyway
    const cellOf = (t, d) => (d > now ? 'future' : Core.statusOn(t, d) == null ? (Core.isDone(t, data, d) ? 'done' : 'off') : Core.cell(t, data, d, now, cfg));
    const tasks = (cfg.tasks || []).filter(alive).map(t => {
      const cells = all.map(d => cellOf(t, d));
      let due = cells.filter(c => /^(done|flag|missed|todo)$/.test(c)).length;
      if (t.kind === 'gym') due = Math.round(t.perWeek * days.filter(d => Core.statusOn(t, d) === 'active').length / 7);
      if (t.kind === 'record' || t.must === false) due = null;
      return { item: t, cells, done: days.filter(d => Core.isDone(t, data, d)).length, due, archived: Core.statusOn(t, now) !== 'active' };
    });
    const supps = (cfg.supplements || []).filter(alive).map(sp => {
      const cells = all.map(d => (d > now ? 'future' : (Core.suppOf(sp, data, d) || {}).taken ? 'done' : Core.statusOn(sp, d) === 'active' ? 'open' : 'off'));
      return { item: sp, cells, done: cells.filter(c => c === 'done').length, due: days.filter(d => Core.statusOn(sp, d) === 'active').length,
        archived: Core.statusOn(sp, now) !== 'active' };
    });
    const items = (Store.todo().items || []).filter(t => !t.goal);        // (a goal's steps: under the goals)
    const todosDone = items.filter(t => t.done && t.done.slice(0, 10) >= per.a && t.done.slice(0, 10) <= per.b);
    const todosOpen = items.filter(t => !t.done && t.on <= per.b).sort((x, y) => (x.on < y.on ? -1 : x.on > y.on ? 1 : 0));
    const out = Object.assign({}, per, { all, days, tasks, supps, todosDone, todosOpen, screen: 0, pcDays: 0, clients: {}, sleepMin: 0, nights: 0, gym: 0, steps: 0, stepDays: 0, cardio: 0, heartDays: 0, notes: [], boxNotes: [] });
    const ct = Core.cardioTask(cfg);
    for (const d of days) {
      const day = Core.dayOf(data, d) || {};
      if (day.pc) {
        out.pcDays++;
        out.screen += (day.pc.screen && day.pc.screen.min) || 0;
        for (const w of day.pc.work || []) (out.clients[w.client] = out.clients[w.client] || { min: 0, color: w.color }).min += w.min;
      }
      if (day.sleep && day.sleep.min) { out.nights++; out.sleepMin += day.sleep.min; }
      if (Core.stepsOf(day)) { out.stepDays++; out.steps += Core.stepsOf(day); }
      if (day.heart && Core.cardioMin(ct, day.heart) != null) { out.heartDays++; out.cardio += Core.cardioMin(ct, day.heart); }
      if (day.gym) out.gym++;
      for (const n of Core.dayNotes(data, d)) out.notes.push(Object.assign({ d }, n));
      for (const [kind, list] of [['tasks', cfg.tasks], ['supps', cfg.supplements]]) {
        for (const id in day[kind] || {}) {
          const e = day[kind][id], item = Core.find(list, id);
          if (e.note) out.boxNotes.push({ d, name: item ? item.name : id, text: e.note });
        }
      }
      for (const k in day.health || {}) if (day.health[k].note) out.boxNotes.push({ d, name: k, text: day.health[k].note });
    }
    return out;
  }

  function analysisView() {
    const st = stats(), cls = ana.period;
    const pad = cls === 'year' ? '<span class="as"></span>'.repeat((Core.weekday(st.a) + 6) % 7) : '';
    const strip = (cells, color) => `<div class="astrip ${cls}">${pad}${cells.map(c => `<span class="as s-${c}" style="--c:${color}"></span>`).join('')}</div>`;
    const row = r => `<div class="arow2"><div class="an"><i style="background:${colorOf(r.item)}"></i>${esc(r.item.name)}` +
      `${r.archived ? ' <span class="tag">archived</span>' : ''}</div><div class="acount">${r.done}${r.due != null ? ' / ' + r.due : ''}</div>` +
      `${strip(r.cells, colorOf(r.item))}</div>`;
    const list = (title, html) => (html ? `<h4>${title}</h4>${html}` : '');
    const clients = Object.entries(st.clients).sort((x, y) => y[1].min - x[1].min);
    const nums = [
      st.pcDays ? `<div><b>${hm(st.screen)}</b><span>screen · ${hm(st.screen / st.pcDays)} a day</span></div>` : '',
      ...clients.map(([c, v]) => `<div><b><i class="cdot" style="background:${esc(v.color)}"></i>${hm(v.min)}</b><span>${esc(c)}</span></div>`),
      st.nights ? `<div><b>${hm(st.sleepMin / st.nights)}</b><span>sleep, ${st.nights} night${st.nights > 1 ? 's' : ''}</span></div>` : '',
      st.gym ? `<div><b>${st.gym}</b><span>gym sessions</span></div>` : '',
      st.stepDays ? `<div><b>${Math.round(st.steps / st.stepDays).toLocaleString('en-US')}</b><span>steps a day</span></div>` : '',
      st.heartDays ? `<div><b>${Math.round(st.cardio / st.heartDays)} min</b><span>cardio a day</span></div>` : '',
    ].join('');
    return `<div class="sh"><span>analysis</span><button class="x" data-close aria-label="Close">×</button></div>` +
      `<div class="aperiod">${['week', 'month', 'year'].map(k => `<button class="chip${k === cls ? ' on' : ''}" data-a="${k}">${k}</button>`).join('')}` +
      `<span class="grow"></span><button class="back" data-a="prev" aria-label="Earlier">‹</button><span class="alabel">${st.label}</span>` +
      `<button class="back" data-a="next" aria-label="Later">›</button></div>` +
      (nums ? `<div class="anums">${nums}</div>` : '') +
      list('tasks', st.tasks.map(row).join('')) +
      list('supplements', st.supps.map(row).join('')) +
      list('to-dos done', st.todosDone.map(t => `<div class="aline"><span class="jt">${pretty(t.done.slice(0, 10))}</span>${esc(t.text)}</div>`).join('')) +
      list('to-dos still open', st.todosOpen.map(t => `<div class="aline"><span class="jt">${pretty(t.on)}</span>${esc(t.text)}</div>`).join('')) +
      list('journal', st.notes.map(n => `<div class="aline"><span class="jt">${pretty(n.d)}${n.t ? ' ' + n.t : ''}</span>${esc(n.text)}</div>`).join('')) +
      list('notes on boxes', st.boxNotes.map(n => `<div class="aline"><span class="jt">${pretty(n.d)}</span>${esc(n.name)}: ${esc(n.text)}</div>`).join('')) +
      '<div class="row end"><span class="muted small acopied"></span><button class="btn" data-a="gym">gym progress</button>' +
      '<button class="btn" data-a="copy">Copy for Claude</button></div>';
  }

  // The period as plain text, to paste into a chat with Claude
  function analysisText() {
    const st = stats(), lines = [`My daily tracker, ${st.label} (today is ${pretty(Core.today())}).`, ''];
    const days = r => st.all.filter((d, i) => r.cells[i] === 'done' || r.cells[i] === 'flag').map(d => pretty(d)).join(', ');
    lines.push('Tasks (done / due):');
    for (const r of st.tasks) lines.push(`- ${r.item.name}${r.archived ? ' (archived)' : ''}: ${r.done}${r.due != null ? ' / ' + r.due : ''}${r.done ? ' — ' + days(r) : ''}`);
    lines.push('', 'Supplements (days taken / days tracked):');
    for (const r of st.supps) lines.push(`- ${r.item.name} ${r.item.dose || ''}: ${r.done} / ${r.due}`);
    if (st.pcDays) {
      lines.push('', `Computer: screen ${hm(st.screen)} over ${st.pcDays} days (${hm(st.screen / st.pcDays)} a day)` +
        Object.entries(st.clients).map(([c, v]) => `; ${c} ${hm(v.min)}`).join(''));
    }
    if (st.nights) lines.push(`Sleep: ${hm(st.sleepMin / st.nights)} on average over ${st.nights} nights`);
    if (st.gym) lines.push(`Gym: ${st.gym} sessions`);
    if (st.stepDays) lines.push(`Steps: ${Math.round(st.steps / st.stepDays)} a day on average over ${st.stepDays} days (the band's count and ${Core.HOME_STEPS} at home without it)`);
    if (st.heartDays) {
      const ct = Core.cardioTask(Store.config());
      lines.push(`Cardio (heart rate ${(ct && ct.bpm) || 110}+ bpm, Apple Health): ${Math.round(st.cardio / st.heartDays)} min a day on average over ${st.heartDays} days` +
        (ct ? `, goal ${ct.min || 30} min` : ''));
    }
    if (st.todosDone.length) { lines.push('', 'To-dos done:'); for (const t of st.todosDone) lines.push(`- ${pretty(t.done.slice(0, 10))}: ${t.text}`); }
    if (st.todosOpen.length) { lines.push('', 'To-dos still open:'); for (const t of st.todosOpen) lines.push(`- since ${pretty(t.on)}: ${t.text}`); }
    if (st.notes.length) { lines.push('', 'Journal:'); for (const n of st.notes) lines.push(`- ${pretty(n.d)}${n.t ? ' ' + n.t : ''}: ${n.text}`); }
    if (st.boxNotes.length) { lines.push('', 'Notes on boxes:'); for (const n of st.boxNotes) lines.push(`- ${pretty(n.d)}, ${n.name}: ${n.text}`); }
    // the goals (2026-11-26): what each is for, the steps done in the period and still open, the practices' days. For
    // Claude's look at whether the steps really move each goal (he asks for it; nothing runs by itself)
    const cfg = Store.config(), steps = Store.todo().items || [], now = Core.today();
    const live = (cfg.goals || []).filter(g => Core.statusOn(g, now) === 'active');
    if (live.length) {
      lines.push('', 'Goals (sphere: goal, what it is for; the steps done in this period, the ones still open, the practices):');
      for (const g of live) {
        const sp = Core.find(cfg.spheres, g.sphere);
        lines.push(`- ${sp ? sp.name + ': ' : ''}${g.name}${g.aim ? ' (aim: ' + g.aim + ')' : ''}${g.review ? ', review ' + pretty(g.review) : ''}${g.why ? '. For: ' + g.why : ''}`);
        for (const t of steps.filter(t => t.goal === g.id && t.done && t.done.slice(0, 10) >= st.a && t.done.slice(0, 10) <= st.b)) lines.push(`  - done ${pretty(t.done.slice(0, 10))}: ${t.text}`);
        for (const t of steps.filter(t => t.goal === g.id && !t.done)) lines.push(`  - open since ${pretty(t.on)}: ${t.text}`);
        for (const r of st.tasks.filter(r => r.item.goal === g.id)) lines.push(`  - practice ${r.item.name}: done ${r.done} of ${st.days.length} days${r.item.how ? ' (' + r.item.how + ')' : ''}`);
      }
    }
    return lines.join('\n');
  }

  async function anaClick(el) {
    const a = el.dataset.a;
    if (a === 'gym') return openProgress(null);
    if (a === 'week' || a === 'month' || a === 'year') ana.period = a;
    else if (a === 'prev' || a === 'next') shiftPeriod(a === 'prev' ? -1 : 1);
    else if (a === 'copy') {
      const text = analysisText();
      try { await navigator.clipboard.writeText(text); } catch {
        const ta = document.createElement('textarea');
        ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      }
      const note = sheetEl.querySelector('.acopied');
      if (note) note.textContent = 'copied: paste it into Claude';
      return;
    } else return;
    renderSheet();
  }

  // ---- The archive: what's archived or paused, to bring back (2026-11-02: a button at the bottom of the page; it
  // was in the settings, "clumsy", "clutters space there")

  // (tasks, supplements and goals left the archive 2026-12-03, his "I don't like the archiving, it's messy": a removed one
  // is off every screen, its history kept; Claude brings it back on request)
  const nArchived = cfg => (cfg.gymHidden || []).length + (cfg.cardsHidden || []).length;
  function archiveView() {
    const gx = Store.config().gymHidden || [];
    const gyms = gx.length ? '<h4>gym exercises</h4>' + gx.map(n => `<div class="arow"><span>${esc(n)}</span>` +
      `<button class="btn small" data-gshow="${esc(n)}">Bring back</button></div>`).join('') : '';
    const ch = Store.config().cardsHidden || [];
    const cards = ch.length ? '<h4>page cards</h4>' + ch.map(k => `<div class="arow"><span>${esc(CARD_NAMES[k] || k)}</span>` +
      `<button class="btn small" data-cshow="${esc(k)}">Bring back</button></div>`).join('') : '';
    return sheetHead('archive') + (nArchived(Store.config()) ? gyms + cards : '<p class="muted">Nothing archived.</p>');
  }
  function archiveClick(el) {
    if (el.dataset.gshow) Store.change({ type: 'gymHide', name: el.dataset.gshow, on: false });
    else if (el.dataset.cshow) Store.change({ type: 'cardHide', card: el.dataset.cshow, on: false });
    else return;
    if (nArchived(Store.config())) renderSheet(); else closeSheet();
  }

  // ---- Settings: token, this device, colors

  function openSettings() { openSheet(settingsView); }

  function settingsView() {
    const s = Store.settings, st = Store.status();
    const last = st.last ? `Last synced ${Core.hhmm(new Date(st.last))}.` : '';
    return sheetHead('Settings') +
      (Store.LOCAL ? '<p class="muted small">Local test server: no token needed, data stays on this PC.</p>' :
        `<form id="tokform" onsubmit="return false"><input class="sr" autocomplete="username" value="daily-widget" tabindex="-1" aria-hidden="true">` +
        `<label>GitHub token<input id="token" type="password" autocomplete="current-password" value="${esc(s.token)}"></label></form>
        <p class="muted small">Fine-grained, for the daily-widget repo only, Contents: read and write. Save it in Passwords
        (user "daily-widget") and the field fills it in after a reinstall.
        <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">Create one on GitHub</a></p>`) +
      `<label>This device<input id="device" value="${esc(s.device)}"></label>` +
      `<label class="check"><input type="checkbox" id="colors"${prefs.colors ? ' checked' : ''}> A color per task (off: all green)</label>` +
      '<p class="muted small">To move a card, hold its title for half a second, then drag it. The order stays on this device.</p>' +
      `<p class="muted small">${st.error ? esc(st.error) + '. ' : ''}${last} ${Store.waiting() ? Store.waiting() + ' changes waiting.' : ''}</p>` +
      '<div class="row end"><button class="btn" data-s="sync">Sync now</button><button class="btn primary" data-s="save">Save</button></div>';
  }

  function settingsClick(el) {
    switch (el.dataset.s) {
      case 'sync': Store.sync(); return closeSheet();
      case 'save': {
        const tok = $('#token');
        Store.setSettings({ device: $('#device').value.trim() || Store.settings.device, ...(tok ? { token: tok.value.trim() } : {}) });
        return closeSheet();
      }
    }
  }

  sheetEl.addEventListener('click', ev => {
    if (ev.target === sheetEl) return closeSheet();
    const wi = ev.target.closest('.wi');
    if (wi) return wheelTap(wi);
    const el = ev.target.closest('button');
    if (!el) return;
    if ('close' in el.dataset) return closeSheet();
    if (sheetRender === gymView) gymClick(el); else if (sheetRender === analysisView) anaClick(el);
    else if (sheetRender === progressView) progClick(el); else if (sheetRender === archiveView) archiveClick(el);
    else if (sheetRender === routinesView) routinesClick(el); else settingsClick(el);
  });
  sheetEl.addEventListener('input', ev => {
    const id = ev.target.id;
    if (id === 'search') { gym.search = ev.target.value; $('#picklist').innerHTML = pickList(); }
  });
  // the wheels: scroll doesn't bubble, so catch it on the way down
  sheetEl.addEventListener('scroll', ev => { if (ev.target.classList && ev.target.classList.contains('wheel')) wheelScrolled(ev.target); }, true);
  // the click sound needs a touch before it may play (browsers' rule): the first touch on a wheel allows it
  sheetEl.addEventListener('pointerdown', ev => { if (ev.target.closest && ev.target.closest('.wheels')) audioOn(); });
  sheetEl.addEventListener('touchend', ev => { if (ev.target.closest && ev.target.closest('.wheels')) audioOn(); });
  sheetEl.addEventListener('toggle', ev => { if (ev.target.classList && ev.target.classList.contains('exhow')) gym.howOpen = ev.target.open; }, true);
  sheetEl.addEventListener('focusout', ev => { if (ev.target.dataset && ev.target.dataset.wt) wheelTyped(ev.target); });
  sheetEl.addEventListener('change', ev => {
    const id = ev.target.id;
    if (id === 'gnote') Store.change({ type: 'gymNote', date: gym.date, text: ev.target.value.trim() });
    if (id === 'exnote') { const e = exOf(gym.date, gym.ex); if (e) Store.change({ type: 'gymEx', date: gym.date, name: gym.ex, sets: e.sets, note: ev.target.value.trim() }); }
    if (id === 'colors') { prefs.colors = ev.target.checked; savePrefs(); render(); }
  });
  sheetEl.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') return closeSheet();
    if (ev.key !== 'Enter') return;
    const id = ev.target.id;
    if (id === 'search' && gym.search.trim()) { const first = $('#picklist .pk:not(.new)') || $('#picklist .pk.new'); if (first) first.click(); }
    else if (ev.target.dataset.wt) wheelTyped(ev.target);
    else if ((id === 'gnote' || id === 'exnote') && !ev.shiftKey) { ev.preventDefault(); ev.target.blur(); }
  });

  // ---- Keeping it current

  $('#gear').addEventListener('click', openSettings);
  $('#ana').addEventListener('click', openAnalysis);
  statusEl.addEventListener('click', () => (Store.ready() && Store.status().state !== 'error' ? Store.sync() : openSettings()));

  Store.onChange(what => {
    if (what === 'status') return renderStatus();
    if (!pop.hidden || typing() || quiet || (drag && drag.on)) { deferred = true; return renderStatus(); }
    render();
    if (!sheetEl.hidden) renderSheet();
  });
  document.addEventListener('focusout', () => setTimeout(() => { if (deferred && !typing() && pop.hidden) render(); }, 0));

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (!typing() && pop.hidden) render(); }, 150);
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !typing() && pop.hidden) render(); });

  render();
  Store.sync();
  if ('serviceWorker' in navigator && !Store.LOCAL) navigator.serviceWorker.register('sw.js').catch(() => {});
})();

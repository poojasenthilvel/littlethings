const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const niceDate = s => {
  if (!s) return '';
  const d = new Date(s + 'T12:00:00');
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
};

const fullDate = s => {
  if (!s) return '';
  const d = new Date(s + 'T12:00:00');
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
};

const nowTimeLabel = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const parseDetails = s => {
  if (!s) return {};
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
};

let currentView = 'home';
let calendarMonth = new Date();
let selectedCalendarDate = todayISO();
let dailyCalendarMonth = new Date();
let dailyTab = 'all';
let dailyDateFilter = '';
let projectTab = 'all';
let editing = null;
let activeDayModalDate = null;
let toastTimer = null;

let mainSeconds = 25 * 60;
let mainInterval = null;
let shadowSeconds = 0;
let shadowInterval = null;

const defaultSchedule = [
  ['3:45–4:00 AM', 'Wake up + water', '#d7e9df'],
  ['4:00–4:15 AM', 'Freshen up / skincare', '#f4e7a9'],
  ['4:15–4:40 AM', 'Exercise', '#dce8f8'],
  ['4:40–5:40 AM', 'Study focus', '#efd7e8'],
  ['5:40–6:00 AM', 'Japanese / vocabulary', '#e9dff7'],
  ['6:00–6:25 AM', 'Get ready', '#f5dfce'],
  ['6:25–6:45 AM', 'Breakfast + pack', '#d7e9df'],
  ['6:45–7:00 AM', 'Check essentials + leave', '#dce8f8'],
  ['4:30–5:00 PM', 'Reset after college', '#f5dfce'],
  ['5:00–6:00 PM', 'Assignments / learning', '#f4e7a9'],
  ['6:00–7:00 PM', 'Project time', '#dce8f8'],
  ['7:00–8:00 PM', 'Free time / series', '#efd7e8'],
  ['8:00–8:30 PM', 'Reading', '#e9dff7'],
  ['9:00–9:30 PM', 'Dinner', '#d7e9df'],
  ['10:40–11:00 PM', 'Rate the day + wind down', '#f5dfce']
];

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

function confirmDialog(message) {
  return new Promise(resolve => {
    const modal = $('#confirmModal');
    $('#confirmMessage').textContent = message;
    modal.classList.remove('hidden');

    const cleanup = result => {
      modal.classList.add('hidden');
      $('#confirmOk').onclick = null;
      $('#confirmCancel').onclick = null;
      $('#confirmClose').onclick = null;
      modal.onclick = null;
      resolve(result);
    };

    $('#confirmOk').onclick = () => cleanup(true);
    $('#confirmCancel').onclick = () => cleanup(false);
    $('#confirmClose').onclick = () => cleanup(false);
    modal.onclick = e => { if (e.target === modal) cleanup(false); };
  });
}

function showView(name) {
  currentView = name;
  $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${name}`));
  $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  renderView(name);
}

$$('.nav-item').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));

function renderClock() {
  const d = new Date();
  $('#topClock').textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  $('#topDate').textContent = d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  $('#todayPill').textContent = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
setInterval(renderClock, 1000);
renderClock();

async function ensureScheduleSeeded() {
  const seeded = await window.planner.getSetting('schedule_seeded');
  const existing = await window.planner.list('schedule');
  if (seeded !== '1' && existing.length === 0) {
    const today = todayISO();
    for (const [time, title, color] of defaultSchedule) {
      await window.planner.save({
        type: 'schedule',
        title,
        time,
        color,
        date: today,
        status: 'Not started'
      });
    }
    await window.planner.setSetting('schedule_seeded', '1');
  } else if (existing.length > 0 && seeded !== '1') {
    await window.planner.setSetting('schedule_seeded', '1');
  }
}

async function renderView(name) {
  if (name === 'home') await renderHome();
  if (name === 'daily') await renderDaily();
  if (name === 'projects') await renderProjects();
  if (name === 'calendar') await renderCalendar();
  if (name === 'lucid') await renderLucid();
  if (name === 'epic') await renderEpic();
}

function rowActions(id) {
  return `<div class="row-actions"><button type="button" class="tiny-btn" title="Edit" data-edit="${id}">✎</button><button type="button" class="tiny-btn" title="Delete" data-delete="${id}">×</button></div>`;
}

function bindRowActions() {
  $$('[data-edit]').forEach(b => {
    b.onclick = () => editEntry(Number(b.dataset.edit));
  });
  $$('[data-delete]').forEach(b => {
    b.onclick = async () => {
      const ok = await confirmDialog('Delete this entry? This cannot be undone.');
      if (!ok) return;
      await window.planner.remove(Number(b.dataset.delete));
      toast('Entry deleted');
      await renderView(currentView);
    };
  });
}

function findTodayRecordForSchedule(item, todayRecords) {
  return todayRecords.find(r => {
    const d = parseDetails(r.details);
    if (d.scheduleId && Number(d.scheduleId) === item.id) return true;
    return !d.scheduleId && r.title === item.title && r.time === item.time;
  });
}

async function toggleScheduleActivity(scheduleItem) {
  const today = todayISO();
  const records = (await window.planner.list('activity_record')).filter(r => r.date === today);
  const existing = findTodayRecordForSchedule(scheduleItem, records);

  if (existing) {
    await window.planner.remove(existing.id);
    toast(`Unmarked "${scheduleItem.title}"`);
  } else {
    await window.planner.save({
      type: 'activity_record',
      title: scheduleItem.title,
      date: today,
      time: scheduleItem.time || nowTimeLabel(),
      color: scheduleItem.color || '#d7e9df',
      status: 'Completed',
      completed: 1,
      summary: `Recorded at ${nowTimeLabel()}`,
      details: JSON.stringify({
        scheduleId: scheduleItem.id,
        source: 'schedule',
        completedAt: new Date().toISOString()
      })
    });
    toast(`Done! Recorded "${scheduleItem.title}" for ${niceDate(today)}`);
  }

  await renderHome();
}

async function renderHome() {
  await ensureScheduleSeeded();
  const [entries, all] = await Promise.all([
    window.planner.list('schedule'),
    window.planner.all()
  ]);

  const today = todayISO();
  const todayRecords = all.filter(x => x.type === 'activity_record' && x.date === today);

  let doneCount = 0;
  $('#scheduleRows').innerHTML = entries.length
    ? entries.map(item => {
        const record = findTodayRecordForSchedule(item, todayRecords);
        const isDone = Boolean(record);
        if (isDone) doneCount++;
        return `<div class="schedule-row ${isDone ? 'is-done' : ''}">
          <span class="schedule-time">${escapeHtml(item.time || '—')}</span>
          <div class="schedule-activity-wrap">
            <span class="color-dot" style="background:${escapeHtml(item.color || '#d7e9df')}"></span>
            <button type="button" class="schedule-activity-btn" data-edit="${item.id}" title="Edit activity">${escapeHtml(item.title)}</button>
          </div>
          <button type="button" class="activity-box ${isDone ? 'done' : ''}" data-toggle-activity="${item.id}" aria-pressed="${isDone}">
            ${isDone ? '✓ Done' : '☐ Mark done'}
          </button>
          ${rowActions(item.id)}
        </div>`;
      }).join('')
    : '<div class="empty-state">No activities yet. Click "＋ Add activity" to add your first routine.</div>';

  $$('[data-toggle-activity]').forEach(btn => {
    btn.onclick = async () => {
      const id = Number(btn.dataset.toggleActivity);
      const item = entries.find(e => e.id === id);
      if (item) await toggleScheduleActivity(item);
    };
  });

  $('#doneTodayCount').textContent = `${doneCount} / ${entries.length}`;
  $('#projectCount').textContent = all.filter(x => x.type === 'projects').length;
  $('#epicCount').textContent = all.filter(x => x.type === 'epic' && x.completed).length;
  $('#calendarCount').textContent = all.filter(x => x.type === 'calendar' || x.type === 'activity_record').length;
  bindRowActions();
}

async function renderDaily() {
  const rows = await window.planner.list('daily');
  $$('[data-daily-tab]').forEach(t => t.classList.toggle('selected', t.dataset.dailyTab === dailyTab));

  $('#dailyTableWrap').classList.toggle('hidden', dailyTab === 'calendar');
  $('#dailyCalendarWrap').classList.toggle('hidden', dailyTab !== 'calendar');
  $('#dailyDateFilterBar').classList.toggle('hidden', dailyTab !== 'dates');

  if (dailyTab === 'calendar') {
    renderDailyCalendar(rows);
    return;
  }

  const filtered = dailyTab === 'dates' && dailyDateFilter
    ? rows.filter(r => r.date === dailyDateFilter)
    : rows;

  $('#dailyRows').innerHTML = filtered.length
    ? filtered.map(e => `<tr>
        <td>${niceDate(e.date)}</td>
        <td>${e.mood ? `<span class="mood ${escapeHtml(e.mood)}">${escapeHtml(e.mood)}</span>` : '—'}</td>
        <td><button type="button" class="inline-title" data-edit="${e.id}">${escapeHtml(e.summary || e.title)}</button></td>
        <td>${rowActions(e.id)}</td>
      </tr>`).join('')
    : `<tr><td colspan="4" class="empty-state">${dailyTab === 'dates' && dailyDateFilter ? 'No daily entries on this date.' : 'No daily entries yet. Add a little note about today.'}</td></tr>`;

  bindRowActions();
}

function renderDailyCalendar(rows) {
  const year = dailyCalendarMonth.getFullYear();
  const month = dailyCalendarMonth.getMonth();
  $('#dailyMonthLabel').textContent = dailyCalendarMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const first = new Date(year, month, 1);
  const start = (first.getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const prevDays = new Date(year, month, 0).getDate();
  const today = todayISO();

  let html = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="weekday">${d}</div>`).join('');
  for (let i = 0; i < 42; i++) {
    let dateNum;
    let cellDate;
    let other = false;
    if (i < start) {
      dateNum = prevDays - start + i + 1;
      cellDate = new Date(year, month - 1, dateNum);
      other = true;
    } else if (i >= start + days) {
      dateNum = i - start - days + 1;
      cellDate = new Date(year, month + 1, dateNum);
      other = true;
    } else {
      dateNum = i - start + 1;
      cellDate = new Date(year, month, dateNum);
    }
    const iso = `${cellDate.getFullYear()}-${String(cellDate.getMonth() + 1).padStart(2, '0')}-${String(cellDate.getDate()).padStart(2, '0')}`;
    const dayLogs = rows.filter(r => r.date === iso);
    html += `<div class="day-cell ${other ? 'other-month' : ''} ${iso === today ? 'today' : ''}" data-daily-date="${iso}">
      <div class="day-cell-top"><span class="day-number">${dateNum}</span></div>
      ${dayLogs.map(n => `<span class="day-note" title="${escapeHtml(n.summary || n.title)}">${escapeHtml(n.mood ? `${n.mood}: ` : '')}${escapeHtml(n.title || n.summary)}</span>`).join('')}
    </div>`;
  }
  $('#dailyCalendarGrid').innerHTML = html;

  $$('[data-daily-date]').forEach(c => {
    c.onclick = () => {
      const iso = c.dataset.dailyDate;
      const existing = rows.find(r => r.date === iso);
      openModal('daily', existing || null, { date: iso });
    };
  });
}

$$('[data-daily-tab]').forEach(btn => {
  btn.onclick = () => {
    dailyTab = btn.dataset.dailyTab;
    renderDaily();
  };
});

$('#dailyFilterDate').onchange = e => {
  dailyDateFilter = e.target.value;
  renderDaily();
};

$('#dailyFilterClear').onclick = () => {
  dailyDateFilter = '';
  $('#dailyFilterDate').value = '';
  renderDaily();
};

$('#dailyPrevMonth').onclick = () => {
  dailyCalendarMonth = new Date(dailyCalendarMonth.getFullYear(), dailyCalendarMonth.getMonth() - 1, 1);
  renderDaily();
};
$('#dailyNextMonth').onclick = () => {
  dailyCalendarMonth = new Date(dailyCalendarMonth.getFullYear(), dailyCalendarMonth.getMonth() + 1, 1);
  renderDaily();
};
$('#dailyTodayBtn').onclick = () => {
  dailyCalendarMonth = new Date();
  renderDaily();
};

const projectStatusOrder = ['Not started', 'In progress', 'On hold', 'Completed'];

async function renderProjects() {
  const rows = await window.planner.list('projects');
  $$('[data-project-tab]').forEach(t => t.classList.toggle('selected', t.dataset.projectTab === projectTab));

  const filtered = projectTab === 'all' ? rows : rows.filter(r => r.status === projectTab);

  $('#projectRows').innerHTML = filtered.length
    ? filtered.map(e => `<tr>
        <td><button type="button" class="status-pill ${escapeHtml(e.status.replace(/\s+/g, '-'))}" data-cycle-status="${e.id}" title="Click to change status">${escapeHtml(e.status)}</button></td>
        <td><button type="button" class="inline-title" data-edit="${e.id}">${escapeHtml(e.title)}</button></td>
        <td>${niceDate(e.date) || '—'}</td>
        <td>${escapeHtml(e.summary)}</td>
        <td>${rowActions(e.id)}</td>
      </tr>`).join('')
    : `<tr><td colspan="5" class="empty-state">${projectTab === 'all' ? 'Your project list is waiting for its first idea.' : `No "${projectTab}" projects yet.`}</td></tr>`;

  $$('[data-cycle-status]').forEach(btn => {
    btn.onclick = async () => {
      const id = Number(btn.dataset.cycleStatus);
      const proj = rows.find(r => r.id === id);
      if (!proj) return;
      const idx = projectStatusOrder.indexOf(proj.status);
      const nextStatus = projectStatusOrder[(idx + 1) % projectStatusOrder.length];
      await window.planner.save({ ...proj, status: nextStatus });
      if (nextStatus === 'Completed') {
        await window.planner.save({
          type: 'activity_record',
          title: `Project completed: ${proj.title}`,
          date: todayISO(),
          time: nowTimeLabel(),
          color: '#d7e9df',
          status: 'Completed',
          completed: 1,
          summary: `Completed at ${nowTimeLabel()}`,
          details: JSON.stringify({ projectId: proj.id, source: 'projects' })
        });
      }
      toast(`Project status: ${nextStatus}`);
      await renderProjects();
    };
  });

  bindRowActions();
}

$$('[data-project-tab]').forEach(btn => {
  btn.onclick = () => {
    projectTab = btn.dataset.projectTab;
    renderProjects();
  };
});

async function renderCalendar() {
  const year = calendarMonth.getFullYear();
  const month = calendarMonth.getMonth();
  $('#monthLabel').textContent = calendarMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  const all = await window.planner.all();
  const notes = all.filter(x => x.type === 'calendar');
  const records = all.filter(x => x.type === 'activity_record');

  const first = new Date(year, month, 1);
  const start = (first.getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const prevDays = new Date(year, month, 0).getDate();
  const today = todayISO();

  let html = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="weekday">${d}</div>`).join('');

  for (let i = 0; i < 42; i++) {
    let dateNum;
    let cellDate;
    let other = false;
    if (i < start) {
      dateNum = prevDays - start + i + 1;
      cellDate = new Date(year, month - 1, dateNum);
      other = true;
    } else if (i >= start + days) {
      dateNum = i - start - days + 1;
      cellDate = new Date(year, month + 1, dateNum);
      other = true;
    } else {
      dateNum = i - start + 1;
      cellDate = new Date(year, month, dateNum);
    }

    const iso = `${cellDate.getFullYear()}-${String(cellDate.getMonth() + 1).padStart(2, '0')}-${String(cellDate.getDate()).padStart(2, '0')}`;
    const dayRecords = records.filter(r => r.date === iso);
    const dayNotes = notes.filter(n => n.date === iso);

    const recordPills = dayRecords
      .slice(0, 4)
      .map(r => `<span class="day-record" title="${escapeHtml(`${r.title}${r.time ? ' (' + r.time + ')' : ''} — ${r.summary || 'Completed'}`)}">✓ ${escapeHtml(r.title)}</span>`)
      .join('');
    const notePills = dayNotes
      .map(n => `<span class="day-note" title="${escapeHtml(n.summary || n.title)}">✎ ${escapeHtml(n.title)}</span>`)
      .join('');
    const extraCount = dayRecords.length > 4 ? `<span class="day-more">+${dayRecords.length - 4} more activities</span>` : '';

    html += `<div class="day-cell ${other ? 'other-month' : ''} ${iso === today ? 'today' : ''} ${iso === selectedCalendarDate ? 'selected-day' : ''}" data-date="${iso}">
      <div class="day-cell-top">
        <span class="day-number">${dateNum}</span>
        ${dayRecords.length ? `<span class="day-badge">${dayRecords.length} done</span>` : ''}
      </div>
      ${recordPills}
      ${notePills}
      ${extraCount}
    </div>`;
  }

  $('#calendarGrid').innerHTML = html;

  $$('[data-date]').forEach(c => {
    c.onclick = async () => {
      selectedCalendarDate = c.dataset.date;
      await renderCalendar();
      await openDayModal(selectedCalendarDate);
    };
  });

  renderSelectedDatePanel(selectedCalendarDate, records, notes);
}

function renderSelectedDatePanel(iso, records, notes) {
  const dayRecords = records.filter(r => r.date === iso);
  const dayNotes = notes.filter(n => n.date === iso);
  $('#selectedDateHeading').textContent = `${fullDate(iso)} (${iso})`;

  const recordsHtml = dayRecords.length
    ? dayRecords.map(r => `<div class="day-item">
        <div class="day-item-main">
          <span class="day-item-title"><span class="color-dot" style="background:${escapeHtml(r.color || '#d7e9df')}"></span>✓ ${escapeHtml(r.title)}</span>
          <span class="day-item-meta">${escapeHtml([r.time, r.summary].filter(Boolean).join(' • ') || 'Recorded')}</span>
        </div>
      </div>`).join('')
    : '<div class="empty-state">No activities recorded on this date yet.</div>';

  const notesHtml = dayNotes.length
    ? dayNotes.map(n => `<div class="day-item note-item">
        <div class="day-item-main">
          <span class="day-item-title">✎ ${escapeHtml(n.title)}</span>
          <span class="day-item-meta">${escapeHtml(n.summary || `Saved for ${niceDate(iso)}`)}</span>
        </div>
      </div>`).join('')
    : `<div class="empty-state">No note saved for ${niceDate(iso)} yet. Click the date or "Open date record & note" to write one.</div>`;

  $('#selectedDateContent').innerHTML = `
    <div class="record-column">
      <h3>Activities Recorded (${dayRecords.length})</h3>
      <div class="day-list">${recordsHtml}</div>
    </div>
    <div class="record-column">
      <h3>Date Notes (${dayNotes.length})</h3>
      <div class="day-list">${notesHtml}</div>
    </div>
  `;
}

async function openDayModal(iso) {
  activeDayModalDate = iso;
  const formatted = niceDate(iso);
  $('#dayModalIso').textContent = `DATE RECORD • ${iso}`;
  $('#dayModalTitle').textContent = fullDate(iso);
  $('#dayModalDateSpan').textContent = formatted;
  $('#dayModalNoteDateSpan').textContent = formatted;

  await ensureScheduleSeeded();
  const [all, schedule] = await Promise.all([
    window.planner.all(),
    window.planner.list('schedule')
  ]);

  const dayRecords = all.filter(x => x.type === 'activity_record' && x.date === iso);
  const dayNotes = all.filter(x => x.type === 'calendar' && x.date === iso);

  $('#dayActivitiesList').innerHTML = dayRecords.length
    ? dayRecords.map(r => `<div class="day-item">
        <div class="day-item-main">
          <span class="day-item-title"><span class="color-dot" style="background:${escapeHtml(r.color || '#d7e9df')}"></span>✓ ${escapeHtml(r.title)}</span>
          <span class="day-item-meta">${escapeHtml([r.time, r.summary, niceDate(r.date)].filter(Boolean).join(' • '))}</span>
        </div>
        <button type="button" class="tiny-btn" title="Remove activity record" data-remove-day-record="${r.id}">×</button>
      </div>`).join('')
    : `<div class="empty-state">No activities recorded on ${formatted} yet.</div>`;

  $('#dayActivitySelect').innerHTML = '<option value="">Pick an activity from schedule…</option>' +
    schedule.map(s => `<option value="${s.id}">${escapeHtml(s.time ? `${s.time} — ${s.title}` : s.title)}</option>`).join('');
  $('#dayCustomActivity').value = '';

  $('#dayNotesList').innerHTML = dayNotes.length
    ? dayNotes.map(n => `<div class="day-item note-item">
        <div class="day-item-main">
          <span class="day-item-title">✎ ${escapeHtml(n.title)}</span>
          <span class="day-item-meta">${escapeHtml(n.summary || `Note for ${formatted}`)}</span>
        </div>
        <div class="row-actions">
          <button type="button" class="tiny-btn" title="Edit note" data-edit-day-note="${n.id}">✎</button>
          <button type="button" class="tiny-btn" title="Delete note" data-delete-day-note="${n.id}">×</button>
        </div>
      </div>`).join('')
    : `<div class="empty-state">No saved note yet for ${formatted}. Add your note below!</div>`;

  resetDayNoteForm(iso);

  $$('[data-remove-day-record]').forEach(btn => {
    btn.onclick = async () => {
      await window.planner.remove(Number(btn.dataset.removeDayRecord));
      toast('Activity record removed');
      await openDayModal(iso);
      await renderCalendar();
      if (currentView === 'home') await renderHome();
    };
  });

  $$('[data-edit-day-note]').forEach(btn => {
    btn.onclick = () => {
      const note = dayNotes.find(n => n.id === Number(btn.dataset.editDayNote));
      if (!note) return;
      $('#dayNoteId').value = note.id;
      $('#dayNoteTitle').value = note.title;
      $('#dayNoteSummary').value = note.summary || '';
      $('#cancelDayNoteEditBtn').classList.remove('hidden');
      $('#saveDayNoteBtn').textContent = 'Update note';
      $('#dayNoteSummary').focus();
    };
  });

  $$('[data-delete-day-note]').forEach(btn => {
    btn.onclick = async () => {
      const ok = await confirmDialog(`Delete this note for ${formatted}?`);
      if (!ok) return;
      await window.planner.remove(Number(btn.dataset.deleteDayNote));
      toast('Note deleted');
      await openDayModal(iso);
      await renderCalendar();
    };
  });

  $('#dayModal').classList.remove('hidden');
}

function resetDayNoteForm(iso) {
  $('#dayNoteId').value = '';
  $('#dayNoteTitle').value = `Note — ${niceDate(iso)}`;
  $('#dayNoteSummary').value = '';
  $('#cancelDayNoteEditBtn').classList.add('hidden');
  $('#saveDayNoteBtn').textContent = 'Save note';
}

function closeDayModal() {
  $('#dayModal').classList.add('hidden');
  activeDayModalDate = null;
}

$('#closeDayModal').onclick = closeDayModal;
$('#closeDayModalFooter').onclick = closeDayModal;
$('#dayModal').addEventListener('click', e => {
  if (e.target === $('#dayModal')) closeDayModal();
});
$('#cancelDayNoteEditBtn').onclick = () => {
  if (activeDayModalDate) resetDayNoteForm(activeDayModalDate);
};

$('#dayActivityForm').onsubmit = async e => {
  e.preventDefault();
  if (!activeDayModalDate) return;
  const selectedId = $('#dayActivitySelect').value;
  const customTitle = $('#dayCustomActivity').value.trim();
  const schedule = await window.planner.list('schedule');
  const picked = selectedId ? schedule.find(s => s.id === Number(selectedId)) : null;

  const title = customTitle || picked?.title || '';
  if (!title) {
    toast('Choose an activity or type one first');
    return;
  }

  await window.planner.save({
    type: 'activity_record',
    title,
    date: activeDayModalDate,
    time: picked?.time || nowTimeLabel(),
    color: picked?.color || '#d7e9df',
    status: 'Completed',
    completed: 1,
    summary: `Recorded for ${niceDate(activeDayModalDate)} at ${nowTimeLabel()}`,
    details: JSON.stringify({
      scheduleId: picked ? picked.id : null,
      source: 'calendar',
      completedAt: new Date().toISOString()
    })
  });

  toast(`Recorded "${title}" on ${niceDate(activeDayModalDate)}`);
  await openDayModal(activeDayModalDate);
  await renderCalendar();
};

$('#dayNoteForm').onsubmit = async e => {
  e.preventDefault();
  if (!activeDayModalDate) return;
  const idVal = $('#dayNoteId').value;
  const rawTitle = $('#dayNoteTitle').value.trim();
  const summary = $('#dayNoteSummary').value.trim();
  const dateText = niceDate(activeDayModalDate);
  const title = rawTitle || `Note — ${dateText}`;

  await window.planner.save({
    id: idVal ? Number(idVal) : undefined,
    type: 'calendar',
    title,
    date: activeDayModalDate,
    summary: summary || `Note recorded for ${dateText}`,
    color: '#d8e8de'
  });

  toast(`Saved note for ${dateText}`);
  await openDayModal(activeDayModalDate);
  await renderCalendar();
};

$('#prevMonth').onclick = () => {
  calendarMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1);
  renderCalendar();
};
$('#nextMonth').onclick = () => {
  calendarMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1);
  renderCalendar();
};
$('#todayButton').onclick = () => {
  calendarMonth = new Date();
  selectedCalendarDate = todayISO();
  renderCalendar();
};
$('#addCalendarNoteBtn').onclick = () => openDayModal(selectedCalendarDate || todayISO());
$('#openSelectedDayBtn').onclick = () => openDayModal(selectedCalendarDate || todayISO());

async function renderLucid() {
  const rows = await window.planner.list('lucid');
  $('#lucidRows').innerHTML = rows.length
    ? rows.map(e => `<tr>
        <td>${niceDate(e.date)}</td>
        <td><button type="button" class="inline-title" data-edit="${e.id}">${escapeHtml(e.title)}</button></td>
        <td>${escapeHtml(e.summary)}</td>
        <td>${escapeHtml(e.mood || '—')}</td>
        <td>${rowActions(e.id)}</td>
      </tr>`).join('')
    : '<tr><td colspan="5" class="empty-state">No dreams recorded yet. Keep a notebook close by.</td></tr>';
  bindRowActions();
}

async function renderEpic() {
  const rows = await window.planner.list('epic');
  $('#epicRows').innerHTML = rows.length
    ? rows.map(e => `<tr class="${e.completed ? 'done-row' : ''}">
        <td><input class="epic-check" type="checkbox" data-check="${e.id}" ${e.completed ? 'checked' : ''}></td>
        <td><button type="button" class="inline-title" data-edit="${e.id}">${escapeHtml(e.title)}</button></td>
        <td>${escapeHtml(e.mood || '—')}</td>
        <td>${escapeHtml(e.summary)}</td>
        <td>${rowActions(e.id)}</td>
      </tr>`).join('')
    : '<tr><td colspan="5" class="empty-state">Your someday list starts here. Add something that excites you.</td></tr>';

  $$('[data-check]').forEach(c => {
    c.onchange = async () => {
      const id = Number(c.dataset.check);
      const e = rows.find(x => x.id === id);
      if (!e) return;
      const done = c.checked ? 1 : 0;
      await window.planner.save({ ...e, completed: done });

      const today = todayISO();
      const records = (await window.planner.list('activity_record')).filter(r => r.date === today);
      const matching = records.find(r => parseDetails(r.details).epicId === id);

      if (done && !matching) {
        await window.planner.save({
          type: 'activity_record',
          title: `Epic: ${e.title}`,
          date: today,
          time: nowTimeLabel(),
          color: '#e9dff7',
          status: 'Completed',
          completed: 1,
          summary: `Checked off at ${nowTimeLabel()}`,
          details: JSON.stringify({ epicId: id, source: 'epic', completedAt: new Date().toISOString() })
        });
        toast(`Completed "${e.title}" & recorded on today’s Calendar`);
      } else if (!done && matching) {
        await window.planner.remove(matching.id);
      }

      await renderEpic();
    };
  });

  bindRowActions();
}

function openModal(type, entry = null, defaults = {}) {
  editing = entry;
  $('#entryForm').reset();
  $('#entryId').value = entry?.id || '';
  $('#entryType').value = type;
  $('#modalTitle').textContent = entry
    ? 'Edit entry'
    : type === 'schedule' ? 'Add activity'
    : type === 'daily' ? 'New daily entry'
    : type === 'projects' ? 'New project'
    : type === 'calendar' ? 'Calendar note'
    : type === 'lucid' ? 'Record a dream'
    : 'Add epic stuff';

  $('#entryTitle').value = entry?.title || defaults.title || '';
  $('#entryDate').value = entry?.date || defaults.date || todayISO();
  $('#entryTime').value = entry?.time || defaults.time || '';
  $('#entryStatus').value = entry?.status || defaults.status || 'Not started';
  $('#entrySummary').value = entry?.summary || defaults.summary || '';
  $('#entryColor').value = entry?.color || defaults.color || '#d7e9df';

  $('#timeField').style.display = type === 'schedule' ? 'flex' : 'none';
  $('#moodField').style.display = ['daily', 'lucid', 'epic'].includes(type) ? 'flex' : 'none';
  $('#statusField').style.display = ['projects', 'schedule'].includes(type) ? 'flex' : 'none';
  $('#colorField').style.display = type === 'schedule' ? 'flex' : 'none';

  $('#moodLabel').textContent =
    type === 'lucid' ? 'Lucidity' : type === 'epic' ? 'Category' : 'Mood';

  $('#entryMood').innerHTML =
    type === 'lucid'
      ? '<option value="">Choose</option><option>Lucid</option><option>Vivid</option><option>Recurring</option><option>Nightmare</option><option>Unclear</option>'
      : type === 'epic'
      ? '<option value="">Choose category</option><option>Adventure</option><option>Personal growth</option><option>Travel</option><option>Creative</option><option>Just for fun</option><option>Other</option>'
      : '<option value="">Choose a mood</option><option>Great</option><option>Good</option><option>Okay</option><option>Bad</option><option>Awful</option><option>Grateful</option><option>Excited</option>';

  // Set mood value AFTER rebuilding select options.
  $('#entryMood').value = entry?.mood || defaults.mood || '';

  $('#deleteEntry').style.visibility = entry ? 'visible' : 'hidden';
  $('#modal').classList.remove('hidden');
  $('#entryTitle').focus();
}

function closeModal() {
  $('#modal').classList.add('hidden');
  editing = null;
}

$('#closeModal').onclick = closeModal;
$('#cancelModal').onclick = closeModal;
$('#modal').addEventListener('click', e => {
  if (e.target === $('#modal')) closeModal();
});

$('#entryForm').onsubmit = async e => {
  e.preventDefault();
  const type = $('#entryType').value;
  const item = {
    id: $('#entryId').value ? Number($('#entryId').value) : undefined,
    type,
    title: $('#entryTitle').value.trim(),
    date: $('#entryDate').value,
    time: $('#entryTime').value.trim(),
    mood: $('#entryMood').value,
    summary: $('#entrySummary').value.trim(),
    status: $('#entryStatus').value,
    color: $('#entryColor').value,
    completed: editing?.completed || 0,
    details: editing?.details || ''
  };
  if (!item.title) {
    toast('Please add a title first');
    return;
  }
  await window.planner.save(item);
  closeModal();
  toast('Saved to your planner');
  if (type === 'calendar' && item.date) {
    calendarMonth = new Date(item.date + 'T12:00:00');
    selectedCalendarDate = item.date;
  }
  await renderView(currentView);
};

$('#deleteEntry').onclick = async () => {
  if (!editing) return;
  const ok = await confirmDialog('Delete this entry? This cannot be undone.');
  if (!ok) return;
  await window.planner.remove(editing.id);
  closeModal();
  await renderView(currentView);
  toast('Entry deleted');
};

$$('[data-add]').forEach(b => {
  b.onclick = () => openModal(b.dataset.add);
});
$('#addSchedule').onclick = () => openModal('schedule');

async function editEntry(id) {
  const e = (await window.planner.all()).find(x => x.id === id);
  if (e) openModal(e.type, e);
}

function updateTimer() {
  const m = Math.floor(mainSeconds / 60);
  const s = mainSeconds % 60;
  $('#timerDisplay').textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  $('#timerLabel').textContent = mainInterval ? ($('#timerTask').value || 'Focus in progress') : 'Ready when you are';
}

$('#timerMinutes').onchange = () => {
  if (!mainInterval) {
    mainSeconds = Math.max(1, Math.min(180, Number($('#timerMinutes').value) || 25)) * 60;
    $('#timerStart').textContent = 'Start';
    updateTimer();
  }
};

$('#timerStart').onclick = () => {
  if (mainInterval) {
    clearInterval(mainInterval);
    mainInterval = null;
    $('#timerStart').textContent = 'Resume';
    updateTimer();
    return;
  }
  if (mainSeconds <= 0) {
    mainSeconds = Math.max(1, Math.min(180, Number($('#timerMinutes').value) || 25)) * 60;
  }
  $('#timerStart').textContent = 'Pause';
  mainInterval = setInterval(async () => {
    mainSeconds--;
    updateTimer();
    if (mainSeconds <= 0) {
      clearInterval(mainInterval);
      mainInterval = null;
      $('#timerStart').textContent = 'Start';
      $('#timerLabel').textContent = 'Session complete — well done!';
      const task = $('#timerTask').value.trim();
      const mins = Math.max(1, Math.min(180, Number($('#timerMinutes').value) || 25));
      await window.planner.save({
        type: 'activity_record',
        title: task ? `Focus: ${task}` : `Focus session (${mins} min)`,
        date: todayISO(),
        time: nowTimeLabel(),
        color: '#dce8f8',
        status: 'Completed',
        completed: 1,
        summary: `Completed ${mins}m focus at ${nowTimeLabel()}`,
        details: JSON.stringify({ source: 'timer', minutes: mins })
      });
      toast('Focus session complete & recorded on today’s Calendar!');
    }
  }, 1000);
  updateTimer();
};

$('#timerReset').onclick = () => {
  clearInterval(mainInterval);
  mainInterval = null;
  mainSeconds = Math.max(1, Math.min(180, Number($('#timerMinutes').value) || 25)) * 60;
  $('#timerStart').textContent = 'Start';
  updateTimer();
};
updateTimer();

function updateShadow() {
  const m = Math.floor(shadowSeconds / 60);
  const s = shadowSeconds % 60;
  $('#shadowDisplay').textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

$('#shadowStart').onclick = () => {
  if (shadowInterval) {
    clearInterval(shadowInterval);
    shadowInterval = null;
    $('#shadowStart').textContent = 'Resume';
    return;
  }
  if (!$('#shadowCountUp').checked && shadowSeconds <= 0) {
    shadowSeconds = 5 * 60;
    updateShadow();
  }
  $('#shadowStart').textContent = 'Pause';
  shadowInterval = setInterval(() => {
    if ($('#shadowCountUp').checked) {
      shadowSeconds++;
    } else {
      shadowSeconds = Math.max(0, shadowSeconds - 1);
    }
    updateShadow();
    if (!$('#shadowCountUp').checked && shadowSeconds === 0) {
      clearInterval(shadowInterval);
      shadowInterval = null;
      $('#shadowStart').textContent = 'Start';
      toast('Shadow timer complete!');
    }
  }, 1000);
};

$('#shadowReset').onclick = () => {
  clearInterval(shadowInterval);
  shadowInterval = null;
  shadowSeconds = $('#shadowCountUp').checked ? 0 : 5 * 60;
  $('#shadowStart').textContent = 'Start';
  updateShadow();
};

$('#shadowCountUp').onchange = () => {
  clearInterval(shadowInterval);
  shadowInterval = null;
  shadowSeconds = $('#shadowCountUp').checked ? 0 : 5 * 60;
  $('#shadowStart').textContent = 'Start';
  updateShadow();
};

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!$('#confirmModal').classList.contains('hidden')) {
    $('#confirmCancel').click();
  } else if (!$('#dayModal').classList.contains('hidden')) {
    closeDayModal();
  } else if (!$('#modal').classList.contains('hidden')) {
    closeModal();
  }
});

renderView('home');

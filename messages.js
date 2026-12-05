// THIS IS LAGOS — in-game Mail & Notifications (player side).
// Self-contained module: adds a MAIL and a NOTIFICATIONS button (with red unread badges),
// a two-pane reader, live delivery through Supabase Realtime, and pop-up alerts.
// It does not touch game.js. Database setup: mail-notifications-setup.sql
const POLL_MS = 90000;           // safety-net refresh if Realtime is unavailable
const TOAST_MS = 7000;

const style = document.createElement('style');
style.textContent = `
.til-msg-btn{position:relative}
.til-badge{position:absolute;top:-6px;right:-6px;min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:#e5484d;color:#fff;font:800 11px/20px "DM Sans",system-ui,sans-serif;text-align:center;box-shadow:0 2px 8px rgba(0,0,0,.35);border:1.5px solid #fff;pointer-events:none}
.til-badge[hidden]{display:none}
#tilMailShade{position:fixed;inset:0;z-index:21000;background:rgba(8,12,10,.28);display:none;align-items:center;justify-content:center;padding:2vh 2vw;font:14px/1.45 "DM Sans",system-ui,sans-serif;color:#f8fafc}
#tilMailShade.open{display:flex}
#tilMailBox{width:80vw;height:80vh;max-width:1200px;max-height:820px;min-width:min(94vw,340px);display:flex;flex-direction:column;overflow:hidden;background:linear-gradient(145deg,rgba(14,35,25,.88),rgba(14,35,25,.74));backdrop-filter:blur(26px) saturate(1.3);-webkit-backdrop-filter:blur(26px) saturate(1.3);border:1px solid rgba(255,255,255,.3);border-radius:22px;box-shadow:0 20px 60px rgba(0,0,0,.35)}
.tm-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-bottom:1px solid rgba(255,255,255,.16)}
.tm-tabs{display:flex;gap:8px;flex-wrap:wrap}
.tm-tabs button{border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.08);color:#f4fff6;border-radius:11px;padding:8px 14px;font:700 13px "DM Sans",system-ui,sans-serif;cursor:pointer;display:flex;align-items:center;gap:7px}
.tm-tabs button.on{background:#16834b;border-color:#4fd18a}
.tm-n{min-width:19px;height:19px;border-radius:10px;background:#e5484d;color:#fff;font-size:11px;line-height:19px;text-align:center;padding:0 5px}
.tm-n[hidden]{display:none}
.tm-x{width:34px;height:34px;border-radius:10px;border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.08);color:#fff;font-size:20px;cursor:pointer}
.tm-body{flex:1;min-height:0;display:grid;grid-template-columns:minmax(240px,36%) 1fr}
.tm-listwrap{display:flex;flex-direction:column;min-height:0;border-right:1px solid rgba(255,255,255,.14)}
.tm-tools{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 12px;font-size:12px;color:#b9d6c2;border-bottom:1px solid rgba(255,255,255,.1)}
.tm-tools button{border:0;background:transparent;color:#8ce1a8;font:700 12px "DM Sans",system-ui,sans-serif;cursor:pointer;padding:4px 6px}
.tm-tools button:disabled{opacity:.4;cursor:default}
.tm-list{flex:1;overflow:auto;scrollbar-width:thin}
.tm-item{display:block;width:100%;text-align:left;border:0;border-bottom:1px solid rgba(255,255,255,.08);background:transparent;color:#e7f5ea;padding:11px 14px;cursor:pointer;font:inherit}
.tm-item:hover,.tm-item.sel{background:rgba(255,255,255,.1)}
.tm-item .t{display:flex;align-items:center;gap:8px;font-size:13px}
.tm-item .t b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.tm-item.unread .t b{font-weight:800;color:#fff}
.tm-item .dot{width:9px;height:9px;border-radius:50%;background:#e5484d;flex:none}
.tm-item .d{font-size:11px;color:#9fc3ac;flex:none}
.tm-item .p{margin-top:3px;font-size:12px;color:#a9c7b3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tm-read{overflow:auto;padding:18px 22px;scrollbar-width:thin;min-height:0}
.tm-read h3{margin:0 0 4px;font-size:20px;line-height:1.25;color:#fff}
.tm-read .m{font-size:12px;color:#9fc3ac;margin-bottom:14px}
.tm-read .b{white-space:pre-wrap;overflow-wrap:anywhere;font-size:15px;line-height:1.6;color:#f1fbf3}
.tm-read .a{margin-top:20px}
.tm-read .a button{border:1px solid rgba(255,255,255,.28);background:rgba(189,85,85,.35);color:#fff;border-radius:10px;padding:8px 14px;font:700 12px "DM Sans",system-ui,sans-serif;cursor:pointer}
.tm-empty{padding:34px 18px;text-align:center;color:#9fc3ac;font-size:13px}
#tilMailToasts{position:fixed;top:74px;left:50%;transform:translateX(-50%);z-index:21500;display:flex;flex-direction:column;gap:8px;width:min(380px,calc(100vw - 20px));pointer-events:none}
.tm-toast{pointer-events:auto;cursor:pointer;display:flex;gap:11px;align-items:flex-start;padding:11px 14px;border-radius:14px;background:rgba(14,35,25,.92);border:1px solid rgba(140,225,168,.55);color:#f4fff6;box-shadow:0 10px 30px rgba(0,0,0,.35);font:13px/1.4 "DM Sans",system-ui,sans-serif;animation:tmIn .25s ease-out}
.tm-toast .i{font-size:20px;line-height:1}
.tm-toast b{display:block;font-size:13px}
.tm-toast span{display:block;color:#c8e3d0;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
@keyframes tmIn{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}
@media(max-width:700px){#tilMailBox{width:96vw;height:90vh}.tm-body{grid-template-columns:1fr;grid-template-rows:42% 1fr}.tm-listwrap{border-right:0;border-bottom:1px solid rgba(255,255,255,.14)}.tm-read{padding:14px}}
`;
document.head.appendChild(style);

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmt = v => { try { return new Date(v).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch (_) { return ''; } };
const firstLine = t => String(t || '').trim().split(/\r?\n/)[0];

let sb = null, uid = null, channel = null, pollTimer = null, setupWarned = false;
const S = { items: { mail: [], notification: [] }, counts: { mail: 0, notification: 0 }, tab: 'mail', sel: null, known: new Set(), primed: false, open: false };

// ------------------------------------------------------------------ UI skeleton
const btnMail = document.createElement('button');
btnMail.className = 'control til-msg-btn'; btnMail.id = 'tilMailBtn'; btnMail.setAttribute('aria-label', 'Open mail');
btnMail.innerHTML = '<span>✉</span><small>MAIL</small><b class="til-badge" hidden>0</b>';
const btnNote = document.createElement('button');
btnNote.className = 'control til-msg-btn'; btnNote.id = 'tilNotifBtn'; btnNote.setAttribute('aria-label', 'Open notifications');
btnNote.innerHTML = '<span>🔔</span><small>ALERTS</small><b class="til-badge" hidden>0</b>';
btnMail.style.display = btnNote.style.display = 'none';
const controls = document.querySelector('.right-controls');
(controls || document.body).append(btnMail, btnNote);

const shade = document.createElement('div');
shade.id = 'tilMailShade';
shade.innerHTML = `<div id="tilMailBox" role="dialog" aria-modal="true" aria-label="Mail and notifications">
  <div class="tm-head">
    <div class="tm-tabs">
      <button type="button" data-tab="mail">✉ Mail <b class="tm-n" hidden>0</b></button>
      <button type="button" data-tab="notification">🔔 Notifications <b class="tm-n" hidden>0</b></button>
    </div>
    <button type="button" class="tm-x" aria-label="Close">×</button>
  </div>
  <div class="tm-body">
    <div class="tm-listwrap"><div class="tm-tools"><span class="tm-count"></span><button type="button" class="tm-markall">Mark all read</button></div><div class="tm-list"></div></div>
    <div class="tm-read"></div>
  </div>
</div>`;
document.body.appendChild(shade);
const toasts = document.createElement('div');
toasts.id = 'tilMailToasts';
document.body.appendChild(toasts);

const $list = shade.querySelector('.tm-list'), $read = shade.querySelector('.tm-read'),
      $count = shade.querySelector('.tm-count'), $markAll = shade.querySelector('.tm-markall');

function badge(btn, n) {
  const b = btn.querySelector('.til-badge');
  b.hidden = n <= 0; b.textContent = n > 99 ? '99+' : String(n);
  btn.title = n > 0 ? `${n} unread` : '';
}
function updateBadges() {
  badge(btnMail, S.counts.mail); badge(btnNote, S.counts.notification);
  shade.querySelectorAll('.tm-tabs button').forEach(b => {
    const n = S.counts[b.dataset.tab] || 0, el = b.querySelector('.tm-n');
    el.hidden = n <= 0; el.textContent = n > 99 ? '99+' : String(n);
    b.classList.toggle('on', b.dataset.tab === S.tab);
  });
}

function renderList() {
  const items = S.items[S.tab];
  const unread = S.counts[S.tab] || 0;
  $count.textContent = items.length ? `${items.length} message${items.length === 1 ? '' : 's'}${unread ? ` · ${unread} unread` : ''}` : '';
  $markAll.disabled = unread === 0;
  if (!items.length) {
    $list.innerHTML = `<div class="tm-empty">${S.tab === 'mail' ? 'Your mailbox is empty.' : 'No notifications yet.'}</div>`;
    return;
  }
  $list.innerHTML = items.map(m => {
    const title = S.tab === 'mail' ? (m.subject || '(no subject)') : firstLine(m.body);
    const prev = S.tab === 'mail' ? firstLine(m.body) : '';
    return `<button type="button" class="tm-item${m.read_at ? '' : ' unread'}${m.recipient_id === S.sel ? ' sel' : ''}" data-id="${esc(m.recipient_id)}">
      <div class="t">${m.read_at ? '' : '<i class="dot"></i>'}<b>${esc(title)}</b><span class="d">${esc(fmt(m.created_at))}</span></div>
      ${prev ? `<div class="p">${esc(prev)}</div>` : ''}</button>`;
  }).join('');
}

function renderReader() {
  const m = S.items[S.tab].find(x => x.recipient_id === S.sel);
  if (!m) {
    $read.innerHTML = `<div class="tm-empty">${S.items[S.tab].length ? 'Select a message to read it.' : ''}</div>`;
    return;
  }
  $read.innerHTML = `<h3>${esc(S.tab === 'mail' ? (m.subject || '(no subject)') : 'Notification')}</h3>
    <div class="m">${S.tab === 'mail' ? 'From: This Is Lagos · ' : ''}${esc(fmt(m.created_at))}</div>
    <div class="b">${esc(m.body)}</div>
    <div class="a"><button type="button" class="tm-del">Delete</button></div>`;
}

function renderAll() { updateBadges(); renderList(); renderReader(); }

// ------------------------------------------------------------------ data
async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args);
  if (error) {
    if (!setupWarned && /could not find the function|PGRST202|does not exist/i.test(error.message || error.code || '')) {
      setupWarned = true;
      console.warn('This Is Lagos mail: database setup not installed yet (run mail-notifications-setup.sql).');
    }
    throw error;
  }
  return data;
}

let refreshing = false, again = false;
async function refresh() {
  if (!uid || !sb) return;
  if (refreshing) { again = true; return; }
  refreshing = true;
  const me = uid;
  try {
    const [c, mail, note] = await Promise.all([
      rpc('til_my_message_counts'),
      rpc('til_my_messages', { p_kind: 'mail', p_limit: 100 }),
      rpc('til_my_messages', { p_kind: 'notification', p_limit: 100 })
    ]);
    if (me !== uid) return;
    S.counts = { mail: Number(c?.mail || 0), notification: Number(c?.notification || 0) };
    S.items = { mail: mail || [], notification: note || [] };
    const all = [...S.items.mail, ...S.items.notification];
    if (S.primed) {
      const fresh = all.filter(m => !m.read_at && !S.known.has(m.recipient_id)).sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
      fresh.slice(-3).forEach(showToast);
    } else {
      S.primed = true;
      const t = S.counts.mail + S.counts.notification;
      if (t > 0) showToast({ kind: 'summary', body: `You have ${S.counts.mail} unread mail and ${S.counts.notification} unread notification${S.counts.notification === 1 ? '' : 's'}.`, tab: S.counts.mail ? 'mail' : 'notification' });
    }
    all.forEach(m => S.known.add(m.recipient_id));
    if (S.sel && !S.items[S.tab].some(m => m.recipient_id === S.sel)) S.sel = null;
    renderAll();
  } catch (_) { /* setup missing or offline: keep quiet, badges stay hidden */ }
  finally {
    refreshing = false;
    if (again) { again = false; refresh(); }
  }
}

async function markRead(ids) {
  ids = ids.filter(Boolean);
  if (!ids.length) return;
  const now = new Date().toISOString();
  for (const k of ['mail', 'notification']) {
    S.items[k].forEach(m => { if (ids.includes(m.recipient_id) && !m.read_at) { m.read_at = now; S.counts[k] = Math.max(0, S.counts[k] - 1); } });
  }
  renderAll();
  try { await rpc('til_my_mark_messages_read', { p_ids: ids, p_kind: null }); } catch (_) { refresh(); }
}

async function markAllRead() {
  const k = S.tab, ids = S.items[k].filter(m => !m.read_at).map(m => m.recipient_id);
  if (!ids.length) return;
  const now = new Date().toISOString();
  S.items[k].forEach(m => { m.read_at = m.read_at || now; });
  S.counts[k] = 0;
  renderAll();
  try { await rpc('til_my_mark_messages_read', { p_ids: null, p_kind: k }); } catch (_) { refresh(); }
}

async function deleteSelected() {
  const id = S.sel; if (!id) return;
  const k = S.tab, m = S.items[k].find(x => x.recipient_id === id);
  if (m && !m.read_at) S.counts[k] = Math.max(0, S.counts[k] - 1);
  S.items[k] = S.items[k].filter(x => x.recipient_id !== id);
  S.sel = null;
  renderAll();
  try { await rpc('til_my_delete_messages', { p_ids: [id] }); } catch (_) { refresh(); }
}

// ------------------------------------------------------------------ toasts
function showToast(m) {
  const isMail = m.kind === 'mail', isSum = m.kind === 'summary';
  const el = document.createElement('div');
  el.className = 'tm-toast';
  el.innerHTML = `<div class="i">${isMail ? '✉' : '🔔'}</div><div><b>${esc(isSum ? 'Inbox' : isMail ? 'New mail' : 'New notification')}</b><span>${esc(isMail ? (m.subject || '(no subject)') : firstLine(m.body))}</span></div>`;
  const go = () => { el.remove(); openPanel(isSum ? m.tab : (isMail ? 'mail' : 'notification'), m.recipient_id); };
  el.addEventListener('click', go);
  toasts.appendChild(el);
  setTimeout(() => el.remove(), TOAST_MS);
  while (toasts.children.length > 3) toasts.firstChild.remove();
}

// ------------------------------------------------------------------ panel
function openPanel(tab, selectId) {
  if (!uid) return;
  S.tab = tab === 'notification' ? 'notification' : 'mail';
  S.sel = selectId && S.items[S.tab].some(m => m.recipient_id === selectId) ? selectId : null;
  S.open = true;
  shade.classList.add('open');
  renderAll();
  if (S.sel) markRead([S.sel]);
  refresh();
}
function closePanel() { S.open = false; shade.classList.remove('open'); }
window.tilOpenMail = openPanel;

btnMail.addEventListener('click', () => openPanel('mail'));
btnNote.addEventListener('click', () => openPanel('notification'));
shade.addEventListener('click', e => { if (e.target === shade) closePanel(); });
shade.querySelector('.tm-x').addEventListener('click', closePanel);
shade.querySelectorAll('.tm-tabs button').forEach(b => b.addEventListener('click', () => { S.tab = b.dataset.tab; S.sel = null; renderAll(); }));
$markAll.addEventListener('click', markAllRead);
$list.addEventListener('click', e => {
  const it = e.target.closest('.tm-item'); if (!it) return;
  S.sel = it.dataset.id; renderAll(); markRead([S.sel]);
});
$read.addEventListener('click', e => { if (e.target.closest('.tm-del')) deleteSelected(); });
window.addEventListener('keydown', e => { if (e.key === 'Escape' && S.open) { closePanel(); e.stopPropagation(); } }, true);

// ------------------------------------------------------------------ session + live delivery
function stop() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  if (channel && sb) { try { sb.removeChannel(channel); } catch (_) {} }
  channel = null; uid = null;
  S.items = { mail: [], notification: [] }; S.counts = { mail: 0, notification: 0 };
  S.sel = null; S.known = new Set(); S.primed = false;
  toasts.innerHTML = '';
  closePanel();
  btnMail.style.display = btnNote.style.display = 'none';
  updateBadges();
}

function start(user) {
  stop();
  uid = user.id;
  btnMail.style.display = btnNote.style.display = '';
  refresh();
  try {
    channel = sb.channel('til-inbox-' + uid)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'til_message_recipients', filter: 'user_id=eq.' + uid }, () => refresh())
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'til_message_recipients', filter: 'user_id=eq.' + uid }, () => { if (!S.open) refresh(); })
      .subscribe();
  } catch (e) { console.warn('This Is Lagos mail realtime:', e?.message || e); }
  pollTimer = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, POLL_MS);
}

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && uid) refresh(); });

(async function boot() {
  for (let i = 0; i < 100 && !window.tilSupabase; i++) await sleep(100);
  sb = window.tilSupabase;
  if (!sb) { console.warn('This Is Lagos mail: Supabase client not found.'); return; }
  const { data } = await sb.auth.getSession();
  if (data?.session?.user) start(data.session.user);
  sb.auth.onAuthStateChange((_event, session) => {
    const u = session?.user || null;
    if ((u?.id || null) === uid) return;
    setTimeout(() => { if (u) start(u); else stop(); }, 0);  // never await Supabase inside this callback
  });
})();

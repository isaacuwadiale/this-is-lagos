// THIS IS LAGOS - the phone: a wide-screen phone with two apps, Message (player to player) and LagTaxi.
// Messages are stored in Supabase (lagtaxi-setup.sql). All text typed by players is shown with textContent, never as HTML.
const sb = () => window.tilSupabase;
const CSS = `
#tilPhoneBtn{position:relative}#tilPhoneBtn i{position:absolute;top:3px;right:5px;min-width:16px;height:16px;border-radius:8px;background:#e5484d;color:#fff;font:800 10px/16px system-ui;font-style:normal;display:none}
#tilPhone{position:fixed;inset:0;z-index:12000;display:none;align-items:center;justify-content:center;background:rgba(3,14,9,.45);font:13px/1.35 "DM Sans",system-ui,sans-serif}
#tilPhone.on{display:flex}
#tilPhone .case{width:min(820px,96vw);height:min(420px,88vh);height:min(420px,88dvh);box-sizing:border-box;padding:10px 34px;background:#0c0e12;border:2px solid #3a414d;border-radius:38px;box-shadow:0 24px 60px rgba(0,0,0,.55);position:relative}
#tilPhone .case:before{content:"";position:absolute;left:12px;top:50%;width:10px;height:54px;margin-top:-27px;border-radius:6px;background:#1d222b}
#tilPhone .screen{height:100%;border-radius:22px;overflow:hidden;display:flex;flex-direction:column;background:linear-gradient(150deg,#0f3b29,#16202e);color:#eef7f1}
#tilPhone header{display:flex;align-items:center;gap:8px;padding:7px 12px;background:rgba(0,0,0,.28);flex:none}
#tilPhone header b{flex:1;font-size:14px}#tilPhone header span{font-size:11px;opacity:.8}
#tilPhone button{font:700 12px "DM Sans",system-ui,sans-serif;border:0;border-radius:10px;padding:8px 12px;background:rgba(255,255,255,.14);color:#fff;cursor:pointer}
#tilPhone button.go{background:#ffd000;color:#2b2100}#tilPhone button[disabled]{opacity:.45;cursor:default}
#tilPhone input,#tilPhone textarea{width:100%;box-sizing:border-box;border:1px solid rgba(255,255,255,.2);border-radius:10px;background:rgba(255,255,255,.95);color:#10241a;padding:8px 10px;font:500 16px "DM Sans",system-ui,sans-serif}
#tilPhone textarea{resize:none}
#tilPhone .body{flex:1;min-height:0;display:flex}
#tilPhone .home{flex:1;display:flex;align-items:center;justify-content:center;gap:48px}
#tilPhone .app{background:none;display:flex;flex-direction:column;align-items:center;gap:8px;font-size:13px}
#tilPhone .app em{width:76px;height:76px;border-radius:20px;display:flex;align-items:center;justify-content:center;font-style:normal;font-size:38px;background:#2f8f5b}
#tilPhone .app.taxi em{background:#ffd000}
#tilPhone .col{flex:1;min-width:0;min-height:0;overflow:auto;padding:10px 12px;display:flex;flex-direction:column;gap:7px}
#tilPhone .col+.col{border-left:1px solid rgba(255,255,255,.12)}
#tilPhone label{font-size:10px;font-weight:800;letter-spacing:1px;opacity:.75}
#tilPhone .msg{text-align:left;font-weight:500;background:rgba(255,255,255,.08);flex:none}#tilPhone .msg.unread{background:#2f8f5b}
#tilPhone .msg b{display:block}#tilPhone .msg small{opacity:.75}#tilPhone .msg div{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#tilPhone .msg.open div{white-space:pre-wrap;overflow-wrap:anywhere}
#tilPhone .res{text-align:left;background:rgba(255,255,255,.1);flex:none}#tilPhone .res small{display:block;opacity:.7;font-weight:500}
#tilPhone .note{font-size:12px;opacity:.85}#tilPhone .err{color:#ffb4b4;font-weight:700}#tilPhone .ok{color:#9dffc6;font-weight:700}
#tilPhone .big{font-size:22px;font-weight:800}
#tilPhone canvas{width:100%;flex:1;min-height:120px;border-radius:12px;background:#e9efe6}
@media(max-width:700px) and (orientation:portrait){#tilPhone .case{width:96vw;height:min(640px,86dvh);padding:30px 8px}#tilPhone .case:before{display:none}#tilPhone .body.split{flex-direction:column;overflow:auto}#tilPhone .body.split .col{flex:none;overflow:visible}#tilPhone .col+.col{border-left:0;border-top:1px solid rgba(255,255,255,.12)}#tilPhone canvas{flex:none;height:220px}}`;

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const btn = (text, cls, fn) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };

export function createPhone(ctx) {
  const taxi = ctx.taxi;
  document.head.appendChild(el('style', null, CSS));
  const opener = el('button', 'control'); opener.id = 'tilPhoneBtn'; opener.type = 'button'; opener.setAttribute('aria-label', 'Phone');
  opener.append(el('span', null, '📱'), el('small', null, 'PHONE'), el('i'));
  const column = document.querySelector('.right-controls');
  const before = document.querySelector('#cameraBtn');
  if (column) column.insertBefore(opener, before && before.parentNode === column ? before : null); else document.body.appendChild(opener);

  const root = el('div'); root.id = 'tilPhone';
  const shell = el('div', 'case'), screen = el('div', 'screen'), head = el('header'), title = el('b'), info = el('span'), body = el('div', 'body');
  const backBtn = btn('‹ Home', null, () => show('home')), closeBtn = btn('✕ Close', null, () => toggle(false));
  head.append(backBtn, title, info, closeBtn); screen.append(head, body); shell.appendChild(screen); root.appendChild(shell); document.body.appendChild(root);
  // typing in the phone must never walk or drive the character
  for (const type of ['keydown', 'keyup', 'keypress']) root.addEventListener(type, e => { if (type === 'keydown' && e.key === 'Escape') toggle(false); e.stopPropagation(); });
  for (const type of ['pointerdown', 'wheel']) root.addEventListener(type, e => e.stopPropagation());
  root.addEventListener('pointerdown', e => { if (e.target === root) toggle(false); });

  let app = 'home', open = false, messages = [], myId = '', uid = null, lastSeen = 0, msgError = '', channel = null, tick = null;
  const badge = () => { const n = messages.filter(m => m.incoming && !m.read_at).length, i = opener.querySelector('i'); i.textContent = n > 9 ? '9+' : n; i.style.display = n ? 'block' : 'none'; };
  function toggle(on) {
    open = on; root.classList.toggle('on', on);
    if (on) { document.activeElement?.blur?.(); sync(); show(app === 'home' && taxi.status().state !== 'none' ? 'taxi' : app); tick = tick || setInterval(everySecond, 1000); }
    else { clearInterval(tick); tick = null; root.querySelector(':focus')?.blur(); }
  }
  opener.addEventListener('click', () => toggle(!open));
  function show(name) {
    app = name; body.textContent = ''; body.className = 'body'; backBtn.style.display = name === 'home' ? 'none' : '';
    title.textContent = name === 'msg' ? 'Messages' : name === 'taxi' ? 'LagTaxi' : 'This Is Lagos phone';
    info.textContent = '';
    if (name === 'msg') buildMessages(); else if (name === 'taxi') buildTaxi(); else buildHome();
  }
  function buildHome() {
    const home = el('div', 'home');
    const a = btn('', 'app', () => show('msg')), b = btn('', 'app taxi', () => show('taxi'));
    const unread = messages.filter(m => m.incoming && !m.read_at).length;
    a.append(el('em', null, '✉️'), el('span', null, unread ? `Message (${unread} new)` : 'Message'));
    b.append(el('em', null, '🚕'), el('span', null, 'LagTaxi'));
    home.append(a, b); body.appendChild(home);
  }

  // ---------------------------------------------------------------- Message
  let listEl = null, toEl = null, textEl = null, sendEl = null, sendNote = null, openId = null, listKey = '';
  const draft = { to: '', text: '' };
  async function loadMessages() {
    if (!uid || !sb()) return;
    const { data, error } = await sb().rpc('til_phone_messages_list', { p_limit: 100 });
    if (error) { msgError = /could not find|does not exist/i.test(error.message) ? 'Messages are not switched on yet (database setup not installed).' : 'Could not load messages. Check your connection.'; }
    else {
      msgError = ''; messages = data || [];
      const newest = Math.max(0, ...messages.filter(m => m.incoming && !m.read_at).map(m => Date.parse(m.created_at)));
      if (newest > lastSeen) { lastSeen = newest; const m = messages.find(q => q.incoming && !q.read_at); if (!open && m) notify(`📱 New message from ${m.other_name || m.other_player_id}`); }
    }
    badge(); if (open && app === 'msg') renderList();
  }
  function notify(text) { const t = document.querySelector('#toast'); if (!t) return; t.textContent = text; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3500); }
  function buildMessages() {
    body.classList.add('split'); listKey = '';
    const left = el('div', 'col'), right = el('div', 'col');
    toEl = el('input'); toEl.placeholder = "Recipient's User ID"; toEl.value = draft.to; toEl.autocapitalize = 'characters'; toEl.spellcheck = false;
    textEl = el('textarea'); textEl.rows = 4; textEl.maxLength = 1000; textEl.placeholder = 'Write your message'; textEl.value = draft.text;
    toEl.addEventListener('input', () => { draft.to = toEl.value; }); textEl.addEventListener('input', () => { draft.text = textEl.value; });
    sendNote = el('div', 'note');
    sendEl = btn('Send', 'go', send);
    right.append(el('label', null, 'TO (USER ID)'), toEl, el('label', null, 'MESSAGE'), textEl, sendEl, sendNote, el('div', 'note', myId ? 'Your User ID: ' + myId : ''));
    listEl = left; body.append(left, right);
    info.textContent = myId ? 'Your ID: ' + myId : '';
    renderList(); loadMessages();
  }
  function renderList() {
    if (!listEl || !listEl.isConnected) return;
    const key = msgError + openId + messages.map(m => m.id + (m.read_at ? 'r' : '')).join();
    if (key === listKey) return; listKey = key;                                    // unchanged: keep the scroll position
    const top = listEl.scrollTop; listEl.textContent = '';
    listEl.appendChild(el('label', null, 'INBOX AND SENT'));
    if (msgError) listEl.appendChild(el('div', 'err', msgError));
    else if (!uid) listEl.appendChild(el('div', 'note', 'Sign in to send and receive messages.'));
    else if (!messages.length) listEl.appendChild(el('div', 'note', 'No messages yet.'));
    for (const m of messages) {
      const who = (m.other_name || 'Player') + ' · ' + (m.other_player_id || '');
      const item = btn('', 'msg' + (m.incoming && !m.read_at ? ' unread' : '') + (m.id === openId ? ' open' : ''), () => openMessage(m));
      item.append(el('b', null, (m.incoming ? 'From ' : 'To ') + who), el('small', null, new Date(m.created_at).toLocaleString()), el('div', null, m.body));
      listEl.appendChild(item);
      if (m.id === openId) listEl.appendChild(btn('↩ Reply', 'go', () => { toEl.value = draft.to = m.other_player_id || ''; textEl.focus(); }));
    }
    listEl.scrollTop = top;
  }
  function openMessage(m) {
    openId = openId === m.id ? null : m.id;
    if (m.incoming && !m.read_at) { m.read_at = new Date().toISOString(); sb().rpc('til_phone_mark_read', { p_ids: [m.id] }).then(() => {}); badge(); }
    renderList();
  }
  async function send() {
    const to = toEl.value.trim(), text = textEl.value.trim();
    const say = (cls, t) => { sendNote.className = cls; sendNote.textContent = t; };
    if (!uid) return say('err', 'Sign in first.');
    if (!to) return say('err', "Enter the recipient's User ID.");
    if (!text) return say('err', 'Write a message first.');
    sendEl.disabled = true; say('note', 'Sending…');
    const { error } = await sb().rpc('til_phone_send_message', { p_recipient_player_id: to, p_body: text });
    sendEl.disabled = false;
    // the database function explains a refusal in its error text (P0001 = raised on purpose)
    if (error) return say('err', 'Not sent. ' + (error.code === 'P0001' ? error.message : /could not find|does not exist/i.test(error.message) ? 'Database setup not installed.' : 'Check your connection.'));
    textEl.value = draft.text = ''; say('ok', 'Sent ✓'); loadMessages();
  }

  // ---------------------------------------------------------------- LagTaxi
  const trip = { dest: null, preview: null, query: '', note: '', paying: false };
  let tLeft = null, tMap = null, tMode = '', tLive = null, baseMap = null;
  function buildTaxi() {
    body.classList.add('split'); tMode = '';
    tLeft = el('div', 'col'); const right = el('div', 'col');
    tMap = el('canvas'); right.appendChild(tMap); body.append(tLeft, right);
    info.textContent = 'Flat fare ₦' + taxi.FARE_NGN;
    renderTaxi();
    taxi.refresh();
  }
  function renderTaxi() {
    const st = taxi.status(), mode = st.state === 'none' ? 'book' : st.state;
    if (mode !== tMode) {
      const was = tMode; tMode = mode; tLeft.textContent = ''; baseMap = null; tLive = null;
      if (mode === 'book') { if (was && was !== 'book') { trip.dest = trip.preview = null; trip.query = ''; trip.note = ''; } buildBooking(); }
      else buildStatus(st);
    }
    if (tLive) tLive(st);
    drawMap(st);
  }
  function buildBooking() {
    const from = el('div', null, uid ? ctx.hereName() : 'Sign in to use LagTaxi.');
    const to = el('input'); to.placeholder = 'Search an address, street or place'; to.value = trip.query; to.spellcheck = false;
    const results = el('div'); results.style.cssText = 'display:flex;flex-direction:column;gap:5px';
    const fare = el('div'), pay = btn('PAY ₦' + taxi.FARE_NGN, 'go', payNow), note = el('div', 'err', trip.note);
    const refresh = () => {
      fare.textContent = '';
      if (trip.dest) {
        fare.append(el('div', 'ok', '📍 ' + trip.dest.name), el('div', 'big', 'Fare ₦' + taxi.FARE_NGN));
        if (trip.dest.note) fare.appendChild(el('div', 'note', trip.dest.note));
        fare.appendChild(el('div', 'note', trip.preview ? `${(trip.preview.meters / 1000).toFixed(1)} km · about ${taxi.mmss(trip.preview.seconds)} by taxi. Click PAY to book.` : 'No road route to this place. Choose another.'));
      }
      pay.disabled = !uid || !trip.dest || !trip.preview || trip.paying;
      pay.style.display = trip.dest ? '' : 'none';
    };
    const search = () => {
      results.textContent = '';
      for (const it of ctx.search(to.value)) {
        const b = btn(it.name, 'res', () => {
          if (it.type === 'hint') { to.value = trip.query = it.name; search(); return; }
          const d = ctx.choose(it);
          if (!d) return;
          trip.dest = d; trip.preview = taxi.preview(d); trip.note = note.textContent = ''; to.value = trip.query = d.name; results.textContent = ''; to.blur(); baseMap = null; refresh(); drawMap(taxi.status());
        });
        b.appendChild(el('small', null, it.sub)); results.appendChild(b);
      }
      if (!results.children.length && to.value.trim()) results.appendChild(el('div', 'note', 'No places found. Try a street, district or an address such as "1 Allen Avenue".'));
    };
    to.addEventListener('input', () => { trip.query = to.value; trip.dest = trip.preview = null; baseMap = null; refresh(); search(); });
    async function payNow() {
      if (trip.paying || !trip.dest) return;
      trip.paying = true; pay.disabled = true; note.className = 'note'; note.textContent = 'Finding the nearest taxi…';
      await new Promise(r => setTimeout(r, 30));                                  // let the text appear before the routes are worked out
      const res = await taxi.book(trip.dest, ctx.hereName());
      trip.paying = false;
      if (!res.ok) { trip.note = res.message; note.className = 'err'; note.textContent = res.message; refresh(); }
      else renderTaxi();
    }
    tLeft.append(el('label', null, 'FROM (YOUR LOCATION)'), from, el('label', null, 'TO'), to, results, fare, pay, note);
    let area = ctx.hereName();
    tLive = () => { const n = uid ? ctx.hereName() : ''; if (n && n !== area) { area = n; from.textContent = n; } };
    if (taxi.setupMissing()) note.textContent = 'LagTaxi is not switched on yet (database setup not installed).';
    refresh();
  }
  function buildStatus(st) {
    const head_ = el('div', 'big'), sub = el('div'), dest = el('div', 'note'), cancel = btn('Cancel and refund', null, async () => {
      cancel.disabled = true; const r = await taxi.cancel(); if (!r?.ok) cancel.disabled = false; renderTaxi();
    });
    tLeft.append(el('label', null, 'YOUR ' + st.taxi.toUpperCase()), head_, sub, dest, cancel);
    tLive = s => {
      const t = taxi.mmss(s.eta);
      head_.textContent = s.state === 'dispatched' ? 'Arriving in ' + t : s.state === 'arrived' ? 'Your taxi is here' : s.state === 'boarding' ? 'Boarding…' : s.state === 'occupied' ? 'Destination in ' + t : 'You have arrived';
      sub.textContent = s.state === 'dispatched' ? 'The nearest taxi is driving to you. Stay near the road.' : s.state === 'arrived' ? 'Walk to the taxi and press E (or the E button).' : s.state === 'occupied' ? 'Sit back and enjoy the ride.' : s.state === 'completing' ? 'Press E to get out.' : '';
      dest.textContent = 'To: ' + s.dest;
      cancel.style.display = s.state === 'dispatched' || s.state === 'arrived' ? '' : 'none';
    };
  }
  // ---- mini map: the city's real roads, your position, the destination, the route and the taxi
  function drawMap(st) {
    if (!tMap || !tMap.isConnected) return;
    const W = tMap.clientWidth, H = tMap.clientHeight;
    if (W < 20 || H < 20) return;
    const me = ctx.playerXZ(), dest = trip.dest && st.state === 'none' ? [trip.dest.x, trip.dest.z] : null, car = st.state !== 'none' ? taxi.taxiXZ() : null;
    const route = st.state === 'none' ? trip.preview?.pts : st.route;
    const focus = [me, ...(dest ? [dest] : []), ...(st.state === 'none' ? route || [] : []), ...(car ? [car] : [])];
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of focus) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const k = Math.min(W / Math.max(700, (x1 - x0) * 1.25), H / Math.max(500, (z1 - z0) * 1.25)), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const X = x => (x - cx) * k + W / 2, Y = z => (z - cz) * k + H / 2, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (tMap.width !== Math.round(W * dpr) || tMap.height !== Math.round(H * dpr)) { tMap.width = Math.round(W * dpr); tMap.height = Math.round(H * dpr); baseMap = null; }
    const key = [Math.round(cx / 40), Math.round(cz / 40), k.toFixed(3)].join();
    if (!baseMap || baseMap.key !== key) {                                          // the roads are redrawn only when the view moves
      const cv = baseMap?.cv || document.createElement('canvas'); cv.width = tMap.width; cv.height = tMap.height;
      const g = cv.getContext('2d'), r = ctx.roads(); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#e9efe6'; g.fillRect(0, 0, W, H);
      g.strokeStyle = '#a9b4ad'; g.lineWidth = Math.max(0.7, Math.min(5, 36 * k)); g.lineCap = 'round'; g.beginPath();
      for (let a = 0; a < r.arcFrom.length; a++) {
        const u = r.arcFrom[a], v = r.arcTo[a]; if (u > v) continue;
        const ax = X(r.nx[u]), ay = Y(r.nz[u]), bx = X(r.nx[v]), by = Y(r.nz[v]);
        if (Math.max(ax, bx) < 0 || Math.min(ax, bx) > W || Math.max(ay, by) < 0 || Math.min(ay, by) > H) continue;
        g.moveTo(ax, ay); g.lineTo(bx, by);
      }
      g.stroke();
      baseMap = { cv, key };
    }
    const g = tMap.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(baseMap.cv, 0, 0); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (route) { g.strokeStyle = '#1565d8'; g.lineWidth = 4; g.lineJoin = 'round'; g.beginPath(); route.forEach(([x, z], i) => i ? g.lineTo(X(x), Y(z)) : g.moveTo(X(x), Y(z))); g.stroke(); }
    const dot = ([x, z], fill, label) => { g.fillStyle = fill; g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(X(x), Y(z), 7, 0, 7); g.fill(); g.stroke(); g.font = '800 11px system-ui'; g.lineWidth = 3; g.strokeText(label, X(x) + 10, Y(z) + 4); g.fillStyle = '#10241a'; g.fillText(label, X(x) + 10, Y(z) + 4); };
    dot(me, '#128344', st.state === 'occupied' || st.state === 'completing' ? 'You' : 'FROM');
    if (dest) dot(dest, '#d93025', 'TO');
    if (car && st.state !== 'occupied' && st.state !== 'completing') dot(car, '#ffb300', 'Taxi');
  }
  function everySecond() { if (open && app === 'taxi') renderTaxi(); }

  // ---------------------------------------------------------------- sign in / out, new messages
  async function sync() {
    const id = ctx.getUserId();
    if (id === uid) return;
    uid = id; messages = []; myId = ''; lastSeen = 0; openId = null; listKey = ''; draft.to = draft.text = ''; badge();
    trip.dest = trip.preview = null; trip.query = trip.note = '';
    if (channel) { sb().removeChannel(channel); channel = null; }
    if (!uid || !sb()) return;
    loadMessages();
    const { data } = await sb().from('profiles').select('player_id').eq('user_id', uid).maybeSingle();
    myId = data?.player_id || '';
    channel = sb().channel('til-phone-' + uid).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'til_phone_messages', filter: 'recipient_id=eq.' + uid }, () => loadMessages()).subscribe();
    if (open) show(app);
  }
  window.addEventListener('til-player-data-loaded', sync);
  setInterval(() => { sync(); if (uid && !document.hidden) loadMessages(); }, 15000);   // backup in case live delivery is not enabled
  setTimeout(sync, 1500);
}

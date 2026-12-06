import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './supabase-config.js';

// eventsPerSecond: the shared multiplayer world sends up to 20 position updates a second (the library default would cap it at 10).
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, { realtime: { params: { eventsPerSecond: 40 } } });
window.tilSupabase = supabase; // Shared client for later game features; publishable key only.

const style = document.createElement('style');
style.textContent = `
#tilAccountShade{position:fixed;inset:0;z-index:20000;background:rgba(8,12,10,.10);display:none;align-items:center;justify-content:center;padding:2vh 2vw;font:14px/1.45 \"DM Sans\",system-ui,sans-serif;color:#f8fafc}
#tilAccountShade.open{display:flex}
#tilAccountBox{position:relative;width:80vw;height:80vh;max-width:1500px;max-height:1000px;min-width:min(94vw,360px);overflow:auto;background:linear-gradient(145deg,rgba(255,255,255,.26),rgba(255,255,255,.10));backdrop-filter:blur(26px) saturate(1.35);-webkit-backdrop-filter:blur(26px) saturate(1.35);border:1px solid rgba(255,255,255,.38);border-radius:26px;padding:clamp(16px,2vw,30px);box-shadow:0 20px 60px rgba(0,0,0,.22),inset 0 1px 0 rgba(255,255,255,.35);scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.55) transparent}
#tilAccountBox h2{text-shadow:0 1px 3px rgba(0,0,0,.35)}
#tilAccountBox::-webkit-scrollbar{width:10px}#tilAccountBox::-webkit-scrollbar-thumb{background:rgba(255,255,255,.5);border-radius:10px;border:2px solid transparent;background-clip:padding-box}#tilAccountBox::-webkit-scrollbar-track{background:transparent}
#tilAccountBox h2{margin:0 48px 5px 0;font-size:clamp(22px,2vw,30px)}
#tilAccountBox p{color:#fff;margin:7px 0 16px;text-shadow:0 1px 2px rgba(0,0,0,.3)}
#tilAccountBox label{display:block;color:#f1f5f9;font-size:12px;font-weight:700;margin:12px 0 5px;text-shadow:0 1px 2px rgba(0,0,0,.3)}
#tilAccountBox input,#tilAccountBox select{box-sizing:border-box;width:100%;border:1px solid rgba(255,255,255,.32);border-radius:12px;background:rgba(30,34,24,.34);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);color:#fff;padding:12px;font:inherit;outline:none}
#tilAccountBox input::placeholder{color:rgba(255,255,255,.62)}
#tilAccountBox input:focus,#tilAccountBox select:focus{border-color:#3fd58a;box-shadow:0 0 0 2px rgba(63,213,138,.25)}
#tilAccountBox .tilAccButtons{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}
#tilAccountBox button{border:0;border-radius:11px;padding:11px 16px;font:700 13px \"DM Sans\",system-ui;cursor:pointer;background:#1a8a4e;color:white;box-shadow:0 2px 8px rgba(0,0,0,.16);transition:background .15s,transform .1s}
#tilAccountBox button:hover{background:#1fa05b}#tilAccountBox button:active{transform:scale(.97)}
#tilAccountBox button.secondary{background:rgba(255,255,255,.18);border:1px solid rgba(255,255,255,.34);color:#fff;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}
#tilAccountBox button.secondary:hover{background:rgba(255,255,255,.28)}
#tilAccountBox button.close{position:absolute;right:17px;top:15px;width:38px;height:38px;padding:0;display:grid;place-items:center;background:rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.28);border-radius:12px;color:#fff;font-size:24px;line-height:1;box-shadow:none}
#tilAccountBox button.close:hover{background:rgba(0,0,0,.42)}
#tilAccountMsg{margin-top:12px;min-height:20px;color:#ffe9a0;text-shadow:0 1px 2px rgba(0,0,0,.4);overflow-wrap:anywhere}
#tilAccountId{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;border-radius:16px;background:rgba(40,46,32,.34);backdrop-filter:blur(14px) saturate(1.2);-webkit-backdrop-filter:blur(14px) saturate(1.2);border:1px solid rgba(120,240,175,.45);color:#8ff0bd;font-size:clamp(16px,1.8vw,23px);font-weight:900;letter-spacing:.07em;overflow-wrap:anywhere;box-shadow:0 4px 14px rgba(0,0,0,.12),inset 0 1px 0 rgba(255,255,255,.18)}
#tilPlayerIdentity{display:flex;flex-direction:column;gap:5px;min-width:0}
#tilPlayerName{display:block;color:#f5fff9;font-size:clamp(16px,1.45vw,20px);font-weight:850;letter-spacing:0;line-height:1.2;overflow-wrap:anywhere}
#tilPlayerIdValue{display:block;color:#65e6a3;font-size:clamp(15px,1.65vw,22px);font-weight:900;letter-spacing:.07em;overflow-wrap:anywhere}

#tilAccountId button{flex:none;padding:9px 13px}
.tilAccCards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));grid-auto-rows:max-content;align-items:start;align-content:start;gap:10px;margin-top:12px}
.tilAccCard{align-self:start;height:max-content;background:rgba(52,52,38,.34)!important;border:1px solid rgba(255,255,255,.26);border-radius:18px;overflow:hidden;min-width:0;box-shadow:0 6px 18px rgba(0,0,0,.14),inset 0 1px 0 rgba(255,255,255,.20);backdrop-filter:blur(14px) saturate(1.25);-webkit-backdrop-filter:blur(14px) saturate(1.25);transition:background .15s,border-color .15s}
.tilAccCard:hover{background:rgba(62,62,46,.42)!important;border-color:rgba(255,255,255,.38)}
.tilAccCardHead{width:100%;display:flex;align-items:center;gap:13px;text-align:left;padding:11px 12px;background:transparent!important;color:#fff;border:0!important;border-radius:0;font:inherit;cursor:pointer;min-height:56px;box-shadow:none!important}
.tilAccIcon{width:30px;height:30px;display:grid;place-items:center;flex:none;border-radius:10px;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.2);font-size:17px}
.tilAccCardTitle{font-size:clamp(12px,1vw,15px);font-weight:900;display:block}
.tilAccSummary{display:block;font-size:11px;font-weight:600;margin-top:4px;opacity:.95;overflow-wrap:anywhere}
.tilAccChevron{margin-left:auto;font-size:17px;opacity:.9}
.tilAccCardBody{padding:0 12px 12px;border-top:1px solid rgba(255,255,255,.22);background:rgba(20,22,14,.22);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}
.tilAccDetail{padding:10px 0;border-bottom:1px solid rgba(255,255,255,.16);font-size:13px;overflow-wrap:anywhere}
.tilAccDetail:last-child{border-bottom:0}
.tilAccMuted{opacity:.82;font-size:12px}
.tilAccTableWrap{overflow-x:auto;margin-top:8px}
.tilAccTable{width:100%;border-collapse:collapse;font-size:12px;min-width:440px}
.tilAccTable th,.tilAccTable td{text-align:left;padding:9px 7px;border-bottom:1px solid rgba(255,255,255,.18)}
.tilAccPill{display:inline-block;padding:3px 9px;border-radius:30px;background:rgba(26,138,78,.75);border:1px solid rgba(255,255,255,.25);font-size:11px;font-weight:800}
.tilAccMessage{padding:11px 0;border-bottom:1px solid rgba(255,255,255,.14)}
.tilAccMessage:last-child{border-bottom:0}
@media(max-width:700px){#tilAccountShade{padding:8px}#tilAccountBox{width:96vw;height:90vh;max-height:90vh;padding:15px;border-radius:20px}.tilAccCards{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.tilAccCardHead{min-height:52px;padding:8px}.tilAccIcon{width:26px;height:26px}.tilAccCardBody{padding:0 9px 9px}.tilAccCardTitle{font-size:12px}.tilAccSummary{font-size:10px}}
@media(min-width:701px) and (max-width:1050px){#tilAccountBox{width:90vw}.tilAccCards{grid-template-columns:repeat(3,minmax(0,1fr));gap:9px}}
`;
document.head.appendChild(style);

// Glass override: appended LAST and marked !important so no other stylesheet on the page can turn the panel solid green again.
const glassStyle = document.createElement('style');
glassStyle.id = 'tilAccountGlass';
glassStyle.textContent = `
html body #tilAccountShade{background:rgba(8,12,10,.06)!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}
html body #tilAccountShade #tilAccountBox{background:linear-gradient(145deg,rgba(255,255,255,.24),rgba(255,255,255,.08))!important;backdrop-filter:blur(26px) saturate(1.35)!important;-webkit-backdrop-filter:blur(26px) saturate(1.35)!important;border:1px solid rgba(255,255,255,.40)!important;border-radius:26px!important;box-shadow:0 20px 60px rgba(0,0,0,.22),inset 0 1px 0 rgba(255,255,255,.38)!important;color:#fff!important}
html body #tilAccountShade #tilAccountBox::before,html body #tilAccountShade #tilAccountBox::after{background:transparent!important}
html body #tilAccountShade #tilAccountBox h2,html body #tilAccountShade #tilAccountBox p{color:#fff!important;text-shadow:0 1px 3px rgba(0,0,0,.4)}
html body #tilAccountShade #tilAccountBox #tilAccountId{background:rgba(40,46,32,.30)!important;backdrop-filter:blur(14px) saturate(1.2)!important;-webkit-backdrop-filter:blur(14px) saturate(1.2)!important;border:1px solid rgba(140,245,190,.50)!important;box-shadow:0 4px 14px rgba(0,0,0,.12),inset 0 1px 0 rgba(255,255,255,.2)!important}
html body #tilAccountShade #tilAccountBox .tilAccCard,html body #tilAccountShade #tilAccountBox article{background:rgba(52,52,38,.30)!important;background-image:none!important;border:1px solid rgba(255,255,255,.28)!important;border-radius:18px!important;backdrop-filter:blur(14px) saturate(1.25)!important;-webkit-backdrop-filter:blur(14px) saturate(1.25)!important;box-shadow:0 6px 18px rgba(0,0,0,.14),inset 0 1px 0 rgba(255,255,255,.22)!important}
html body #tilAccountShade #tilAccountBox .tilAccCard:hover{background:rgba(64,64,48,.40)!important}
html body #tilAccountShade #tilAccountBox .tilAccCardHead{background:transparent!important;background-image:none!important;border:0!important;box-shadow:none!important;color:#fff!important}
html body #tilAccountShade #tilAccountBox .tilAccCardBody{background:rgba(20,22,14,.20)!important;border-top:1px solid rgba(255,255,255,.22)!important;backdrop-filter:blur(8px)!important;-webkit-backdrop-filter:blur(8px)!important}
html body #tilAccountShade #tilAccountBox .tilAccIcon{background:rgba(255,255,255,.16)!important;border:1px solid rgba(255,255,255,.22)!important}
html body #tilAccountShade #tilAccountBox button:not(.tilAccCardHead):not(.secondary):not(.close){background:#1a8a4e!important;color:#fff!important;border:0!important}
html body #tilAccountShade #tilAccountBox button.secondary{background:rgba(255,255,255,.18)!important;border:1px solid rgba(255,255,255,.34)!important;color:#fff!important;backdrop-filter:blur(8px)!important;-webkit-backdrop-filter:blur(8px)!important}
html body #tilAccountShade #tilAccountBox button.close{background:rgba(0,0,0,.28)!important;border:1px solid rgba(255,255,255,.30)!important;color:#fff!important}
html body #tilAccountShade #tilAccountBox input,html body #tilAccountShade #tilAccountBox select{background:rgba(30,34,24,.32)!important;border:1px solid rgba(255,255,255,.32)!important;color:#fff!important}
`;
document.head.appendChild(glassStyle);

const shade = document.createElement('div');
shade.id = 'tilAccountShade';
shade.innerHTML = `
  <section id="tilAccountBox" role="dialog" aria-modal="true" aria-labelledby="tilAccountTitle">
    <button class="close" id="tilAccountClose" aria-label="Close">×</button>
    <h2 id="tilAccountTitle">This Is Lagos Account</h2>
    <p id="tilAccountIntro">Create an account to save your player profile online.</p>
    <div id="tilAccountContent"></div>
    <div id="tilAccountMsg" role="status" aria-live="polite"></div>
  </section>`;
document.body.appendChild(shade);

const content = shade.querySelector('#tilAccountContent');
const message = shade.querySelector('#tilAccountMsg');
const intro = shade.querySelector('#tilAccountIntro');
const title = shade.querySelector('#tilAccountTitle');
let currentUser = null;
let currentProfile = null;
let mode = 'login';
let currentCharacter = null;
let gameReady = false;
let pendingCharacterRestore = null;
let characterSaveTimer = null;
let characterSaveInProgress = false;
let lastSavedCharacter = null;   // what the last successful save contained: nothing is written again until the player has actually moved
let characterLoaded = false;   // true only after the saved character row has really been read from the server

// Authenticated player's Supabase records. Tables are loaded individually so one
// optional table/policy issue does not prevent the rest of the game data loading.
const emptyPlayerData = () => ({
  apartments: [], vehicles: [], ownedVehicles: [], inventory: [], finances: null, wallet: null,
  walletTransactions: [], messages: [], offers: [], progress: null, missions: [], achievements: [], unlockedLocations: [],
  jobs: [], statistics: [], loadedAt: null
});
window.tilPlayerData = emptyPlayerData();

async function loadPlayerData() {
  if (!currentUser) return window.tilPlayerData;
  const uid = currentUser.id;
  const specs = [
    ['apartments', 'player_apartments', 'many'],
    ['vehicles', 'player_vehicles', 'many'],
    ['ownedVehicles', 'til_owned_vehicles', 'many'],
    ['inventory', 'player_inventory', 'many'],
    ['finances', 'player_finances', 'one'],
    ['wallet', 'wallet_accounts', 'one'],
    ['walletTransactions', 'wallet_transactions', 'many'],
    ['messages', 'til_player_messages', 'many'],
    ['offers', 'til_player_offers', 'many'],
    ['progress', 'player_progress', 'one'],
    ['missions', 'player_missions', 'many'],
    ['achievements', 'player_achievements', 'many'],
    ['unlockedLocations', 'player_unlocked_locations', 'many'],
    ['jobs', 'player_jobs', 'many'],
    ['statistics', 'player_statistics', 'many']
  ];
  const next = emptyPlayerData();
  const results = await Promise.all(specs.map(async ([key, table, shape]) => {
    try {
      let q = supabase.from(table).select('*').eq('user_id', uid);
      if (shape === 'one') q = q.maybeSingle();
      const { data, error } = await q;
      if (error) throw error;
      next[key] = shape === 'one' ? (data || null) : (data || []);
    } catch (e) {
      console.warn(`This Is Lagos: could not load ${table}:`, e.message);
      next[`${key}LoadError`] = e.message;
    }
  }));
  next.loadedAt = new Date().toISOString();
  window.tilPlayerData = next;
  window.dispatchEvent(new CustomEvent('til-player-data-loaded', { detail: next }));
  return next;
}
window.tilRefreshPlayerData = loadPlayerData;
window.tilGetUserId = () => currentUser?.id || null;

// Supabase Realtime presence: authenticated players appear online while this
// game session is connected. Realtime clears presence when a connection ends.
let tilOnlinePresenceChannel = null;
async function startTilOnlinePresence(user) {
  if (!user?.id) return;
  if (tilOnlinePresenceChannel) {
    try { await supabase.removeChannel(tilOnlinePresenceChannel); } catch (_) {}
    tilOnlinePresenceChannel = null;
  }
  const channel = supabase.channel('til-online-presence', { config: { presence: { key: user.id } } });
  tilOnlinePresenceChannel = channel;
  channel.subscribe(async status => {
    if (status === 'SUBSCRIBED' && currentUser?.id === user.id) {
      try { await channel.track({ user_id: user.id, online_at: new Date().toISOString() }); }
      catch (error) { console.warn('This Is Lagos online presence:', error.message); }
    }
  });
}
async function stopTilOnlinePresence() {
  if (!tilOnlinePresenceChannel) return;
  const channel = tilOnlinePresenceChannel;
  tilOnlinePresenceChannel = null;
  try { await supabase.removeChannel(channel); } catch (_) {}
}

async function loadPlayerCharacter() {
  if (!currentUser) return null;
  const { data, error } = await supabase.from('player_characters')
    .select('appearance, position, is_customized, updated_at')
    .eq('user_id', currentUser.id).maybeSingle();
  if (error) throw error;
  currentCharacter = data;
  characterLoaded = true;
  if (data && gameReady && typeof window.tilApplyGameState === 'function') {
    window.tilApplyGameState({ appearance: data.appearance || {}, position: data.position || {} });
    pendingCharacterRestore = null;
  } else if (data) {
    pendingCharacterRestore = data;
  }
  return data;
}

async function saveCurrentGameState() {
  // Never save before the saved character has been loaded and set up: saving earlier overwrote the real row with
  // default values and is_customized=false, which made the game ask for character setup again on every login.
  if (!currentUser || !gameReady || !characterLoaded || currentCharacter?.is_customized !== true || typeof window.tilGetGameState !== 'function' || characterSaveInProgress) return;
  const state = window.tilGetGameState();
  if (!state) return;
  {
    const p = state.position || {}, last = lastSavedCharacter, appKey = JSON.stringify(state.appearance || {});
    if (last && last.appKey === appKey && Math.hypot((p.x || 0) - last.x, (p.z || 0) - last.z) < 0.5 && Math.abs((p.rotationY || 0) - last.r) < 0.2) return;   // nothing changed: no database write
  }
  characterSaveInProgress = true;
  try {
    const row = {
      user_id: currentUser.id,
      appearance: state.appearance || {},
      position: state.position || {},
      is_customized: true,
      updated_at: new Date().toISOString(),
      last_saved_at: new Date().toISOString()
    };
    const { data, error } = await supabase.from('player_characters')
      .upsert(row, { onConflict: 'user_id' })
      .select('appearance, position, is_customized, updated_at')
      .single();
    if (error) throw error;
    currentCharacter = data;
    lastSavedCharacter = { x: state.position?.x || 0, z: state.position?.z || 0, r: state.position?.rotationY || 0, appKey: JSON.stringify(state.appearance || {}) };
  } catch (e) {
    console.warn('This Is Lagos character save failed:', e.message);
  } finally {
    characterSaveInProgress = false;
  }
}

function startCharacterAutosave() {
  if (characterSaveTimer) clearInterval(characterSaveTimer);
  lastSavedCharacter = null;
  characterSaveTimer = setInterval(saveCurrentGameState, 2000);   // every 2 s while the player is moving (a save that would change nothing is skipped), one request at a time
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveCurrentGameState(); });
window.addEventListener('pagehide', () => saveCurrentGameState());

window.addEventListener('til-game-ready', () => {
  gameReady = true;
  if (currentUser && pendingCharacterRestore && typeof window.tilApplyGameState === 'function') {
    window.tilApplyGameState({
      appearance: pendingCharacterRestore.appearance || {},
      position: pendingCharacterRestore.position || {}
    });
    pendingCharacterRestore = null;
  }
  if (currentUser) {
    startCharacterAutosave();
  }
});
if (typeof window.tilGetGameState === 'function') gameReady = true;
window.addEventListener('pagehide', () => { void saveCurrentGameState(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') void saveCurrentGameState();
});

function setMessage(text, error = false) {
  message.textContent = text || '';
  message.style.color = error ? '#ff9b9b' : '#f5d86a';
}
function show() {
  shade.classList.add('open');
  setMessage('');
  render();
}
function hide() { shade.classList.remove('open'); }
shade.querySelector('#tilAccountClose').addEventListener('click', hide);
shade.addEventListener('click', e => { if (e.target === shade) hide(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });

function renderAuth() {
  title.textContent = mode === 'signup' ? 'Create your account' : 'Sign in';
  intro.textContent = mode === 'signup'
    ? 'Register with an email and password. Your Player ID will be created automatically.'
    : 'Sign in to load your saved player profile.';
  content.innerHTML = `
    ${mode === 'signup' ? '<label for="tilAccName">Player name</label><input id="tilAccName" maxlength="24" autocomplete="nickname" placeholder="Your in-game name">' : ''}
    <label for="tilAccEmail">Email address</label><input id="tilAccEmail" type="email" autocomplete="email" placeholder="you@example.com" required>
    <label for="tilAccPassword">Password</label><input id="tilAccPassword" type="password" autocomplete="${mode === 'signup' ? 'new-password' : 'current-password'}" minlength="8" placeholder="At least 8 characters" required>
    <div class="tilAccButtons">
      <button id="tilAccSubmit">${mode === 'signup' ? 'Create account' : 'Sign in'}</button>
      <button class="secondary" id="tilAccSwitch">${mode === 'signup' ? 'I already have an account' : 'Create account'}</button>
    </div>`;
  content.querySelector('#tilAccSubmit').addEventListener('click', submitAuth);
  content.querySelector('#tilAccSwitch').addEventListener('click', () => {
    mode = mode === 'signup' ? 'login' : 'signup';
    setMessage('');
    renderAuth();
  });
}
function renderProfile() {
  title.textContent = 'Your Lagos account';
  intro.textContent = 'Your personal control centre for life in Lagos.';
  const displayName = currentProfile?.display_name || currentUser?.user_metadata?.display_name || 'New Lagosian';
  const pd = window.tilPlayerData || emptyPlayerData();
  const cash = Number(pd.finances?.cash_balance_kobo || 0) / 100;
  const bank = Number(pd.finances?.bank_balance_kobo || 0) / 100;
  const deposited = Number(pd.wallet?.deposited_available_kobo || 0) / 100;
  const earned = Number(pd.wallet?.earned_available_kobo || 0) / 100;
  const money = n => '₦' + Number(n || 0).toLocaleString('en-NG', { maximumFractionDigits: 2 });
  const date = value => value ? new Date(value).toLocaleString('en-NG', { dateStyle:'medium', timeStyle:'short' }) : '—';
  const vehicles = [...(pd.ownedVehicles || []), ...(pd.vehicles || [])];
  const unread = (pd.messages || []).filter(m => !m.read_at && m.is_read !== true).length;
  const tx = [...(pd.walletTransactions || [])].sort((a,b)=>new Date(b.created_at||0)-new Date(a.created_at||0)).slice(0,8);
  const card = (key,icon,name,summary,bg,accent,body,badge='') => `<article class="tilAccCard" style="background:${bg}"><button class="tilAccCardHead" type="button" data-til-expand="${key}" aria-expanded="false"><span class="tilAccIcon" style="color:${accent}">${icon}</span><span style="min-width:0;flex:1"><span class="tilAccCardTitle">${name}${badge}</span><span class="tilAccSummary" style="color:${accent}">${summary}</span></span><span class="tilAccChevron" aria-hidden="true">⌄</span></button><div class="tilAccCardBody" data-til-body="${key}" hidden>${body}</div></article>`;
  const details = rows => rows.map(([k,v])=>`<div class="tilAccDetail"><span class="tilAccMuted">${k}</span><br><b>${v}</b></div>`).join('');
  const vehicleBody = vehicles.length ? vehicles.map(v=>`<div class="tilAccDetail"><b>${escapeHtml(v.vehicle_name || v.name || 'Vehicle')}</b><br><span class="tilAccMuted">${escapeHtml(v.vehicle_type || 'Vehicle')} · ${escapeHtml(v.status || v.ownership_status || 'Owned')}</span>${v.unit_id ? `<br>Car ID: <b>${escapeHtml(v.unit_id)}</b>${v.color ? ` <span style="display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-1px;border:1px solid rgba(255,255,255,.5);background:${escapeHtml(v.color)}"></span>` : ''}` : ''}${v.purchase_price_ngn != null ? `<br>Purchase price: <b>${money(v.purchase_price_ngn)}</b>`:''}${v.purchased_at ? `<br><span class="tilAccMuted">Purchased ${date(v.purchased_at)}</span>`:''}${v.start_pin ? `<br>Start PIN: <b>${escapeHtml(v.start_pin)}</b>`:''}${v.park_label ? `<br>Parked at: <b>${escapeHtml(v.park_label)}</b>` : ''}</div>`).join('') : '<div class="tilAccDetail">No vehicles owned yet. Visit a Grand Garage showroom to purchase a vehicle.</div>';
  const fieldCss = 'width:100%;box-sizing:border-box;margin:4px 0;padding:9px;border-radius:8px;border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.15);color:inherit;font:inherit';
  const btnCss = 'margin-top:6px;cursor:pointer;border:1px solid rgba(255,255,255,.4);background:rgba(255,255,255,.22);color:inherit;border-radius:10px;padding:9px 14px;font:700 12px inherit';
  const vehicleTools = vehicles.some(v => v.unit_id) ? `<div id="tilVehMsg" class="tilAccDetail" style="display:none;font-weight:700"></div>
    <div class="tilAccDetail"><b>Change start PIN</b><div class="tilAccMuted">Enter the Car ID, the current start PIN and the new 5-digit PIN you want.</div>
      <form id="tilPinForm" autocomplete="off"><input style="${fieldCss}" name="car" placeholder="Car ID (CAR-000123)" maxlength="16" required><input style="${fieldCss}" name="current" placeholder="Current start PIN" inputmode="numeric" maxlength="5" required><input style="${fieldCss}" name="next" placeholder="New start PIN (5 digits)" inputmode="numeric" maxlength="5" required><button type="submit" style="${btnCss}">Change PIN</button></form></div>` : '';
  const inventoryBody = (pd.inventory || []).length ? pd.inventory.map(v=>`<div class="tilAccDetail"><b>${escapeHtml(v.item_name || v.name || v.title || 'Inventory item')}</b><br><span class="tilAccMuted">${escapeHtml(v.category || v.item_type || 'Item')} · Quantity: ${Number(v.quantity ?? 1)}</span></div>`).join('') : '<div class="tilAccDetail">Your inventory is currently empty.</div>';
  const txBody = tx.length ? `<div class="tilAccTableWrap"><table class="tilAccTable"><thead><tr><th>Transaction</th><th>Amount</th><th>Date</th></tr></thead><tbody>${tx.map(t=>`<tr><td>${escapeHtml(t.description || t.transaction_type || t.type || 'Wallet activity')}<br><span class="tilAccMuted">${escapeHtml(t.status || 'Recorded')}</span></td><td>${money(Number(t.amount_kobo ?? t.amount ?? 0)/ (t.amount_kobo != null ? 100 : 1))}</td><td>${date(t.created_at)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="tilAccDetail">No wallet transactions are available yet.</div>';
  const messageBody = (pd.messages || []).length ? pd.messages.slice(0,30).map(m=>`<div class="tilAccMessage"><b>${escapeHtml(m.subject || m.title || 'Message')}</b>${!m.read_at && m.is_read !== true ? ' <span class="tilAccPill">NEW</span>':''}<div class="tilAccMuted">${escapeHtml(m.body || m.message || '')}</div><div class="tilAccMuted">${date(m.created_at)}</div>${m.start_code ? `<div class="tilAccDetail">Vehicle starting code: <b>${escapeHtml(m.start_code)}</b></div>`:''}</div>`).join('') : '<div class="tilAccDetail">Your mailbox is empty. Purchase confirmations and important game messages will appear here.</div>';
  const offersBody = (pd.offers || []).length ? pd.offers.map(o=>`<div class="tilAccDetail"><b>${escapeHtml(o.title || o.name || 'Lagos offer')}</b><br>${escapeHtml(o.description || '')}<br><span class="tilAccMuted">${escapeHtml(o.status || 'Available')}</span></div>`).join('') : '<div class="tilAccDetail">There are no current offers. New activities and promotions will appear here.</div>';
  const level = Number(pd.progress?.player_level || 1);
  content.innerHTML = `
    <div id="tilAccountId"><span id="tilPlayerIdentity"><span id="tilPlayerName">${escapeHtml(displayName || 'Player')}</span><small style="display:block;font-size:10px;letter-spacing:.12em;color:#8ce9b8">PLAYER USER ID</small><span id="tilPlayerIdValue">${escapeHtml(currentProfile?.player_id || 'Creating Player ID…')}</span></span><button type="button" id="tilCopyPlayerId" title="Copy Player ID" aria-label="Copy Player ID">▢ Copy</button></div>
    <div class="tilAccCards">
      ${card('status','🎮','Game Status',`Active · Level ${level}`, 'linear-gradient(135deg,rgba(35,112,190,.30),rgba(45,145,220,.30))','#a8d7ff',details([['Player name',escapeHtml(displayName)],['Current location',escapeHtml(pd.progress?.current_location || 'Lagos')],['Apartments',pd.apartments.length],['Game cash',money(cash)],['Game bank',money(bank)],['Missions completed',pd.missions.length],['Achievements',pd.achievements.length]]))}
      ${card('wallet','💳','Wallet Balance',money(deposited+earned), 'linear-gradient(135deg,rgba(20,166,100,.30),rgba(25,205,130,.30))','#a5f3c6',`<div class="tilAccDetail"><span class="tilAccMuted">Available wallet balance</span><br><b style="font-size:22px">${money(deposited+earned)}</b></div>${details([['Deposited balance',money(deposited)],['Earned balance',money(earned)]])}
    <div class="tilAccDetail">
      <b>Redeem a voucher</b>
      <div class="tilAccMuted" style="margin:5px 0 9px">Enter a voucher code purchased for This Is Lagos to recharge your wallet.</div>
      <form id="tilVoucherRedeemForm" style="display:flex;gap:8px;flex-wrap:wrap">
        <input id="tilVoucherCode" type="text" autocomplete="off" autocapitalize="characters" maxlength="100" placeholder="Enter voucher code" required style="flex:1;min-width:160px">
        <button type="submit" id="tilVoucherRedeemButton">Redeem</button>
      </form>
      <div id="tilVoucherRedeemMsg" role="status" aria-live="polite" class="tilAccMuted" style="margin-top:7px"></div>
    </div>${txBody}`)}
      ${card('vehicles','🚘','My Vehicles',`${vehicles.length} vehicles owned`, 'linear-gradient(135deg,rgba(205,137,28,.30),rgba(245,174,45,.30))','#ffe09b',vehicleBody + '<div id="tilTradeMount"></div>' + vehicleTools)}
      ${card('inventory','🎒','Inventory',`${pd.inventory.length} items owned`, 'linear-gradient(135deg,rgba(143,83,220,.30),rgba(177,111,245,.30))','#e1c7ff',inventoryBody)}
      ${card('mailbox','✉️','Mailbox',`${unread} unread message${unread===1?'':'s'}`, 'linear-gradient(135deg,rgba(20,153,170,.30),rgba(35,195,205,.30))','#a8f3f5',messageBody,unread ? ` <span class="tilAccPill" style="background:#e53e52;color:white;vertical-align:middle">${unread}</span>` : '')}
      ${card('offers','🎁','Offers & Activities',`${pd.offers.length} available`, 'linear-gradient(135deg,rgba(205,70,120,.30),rgba(240,95,150,.30))','#ffc3d5',offersBody)}
      ${card('profile','👤','My Profile','Account and character settings', 'linear-gradient(135deg,rgba(105,125,150,.30),rgba(140,160,185,.30))','#e1e9f2',details([['Player name',escapeHtml(displayName)],['Email',escapeHtml(currentUser?.email || '—')],['Gender',escapeHtml((currentCharacter?.appearance?.gender || 'Not set').replace(/^./, c => c.toUpperCase()))],['Account created',date(currentProfile?.created_at)]]))}
    </div>
    <div class="tilAccButtons"><button class="secondary" id="tilAccRefresh">Refresh account</button><button class="secondary" id="tilAccLogout">Sign out</button></div>`;
  const vehMsg = (t, ok) => { const m = content.querySelector('#tilVehMsg'); if (!m) return; m.style.display = 'block'; m.style.color = ok ? '#a8f0c0' : '#ffc9c9'; m.textContent = t; m.scrollIntoView({ block: 'nearest' }); };
  const afterVehicleChange = async text => { try { await window.tilRefreshPlayerData?.(); } catch (_) {} renderProfile(); content.querySelector('[data-til-expand="vehicles"]')?.click(); vehMsg(text, true); };
  content.querySelector('#tilPinForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, car = f.car.value.trim().toUpperCase(), cur = f.current.value.trim(), nxt = f.next.value.trim();
    if (!/^[0-9]{5}$/.test(nxt)) { vehMsg('The new PIN must be exactly 5 digits.', false); return; }
    const btn = f.querySelector('button'); btn.disabled = true;
    try {
      const { data, error } = await window.tilSupabase.rpc('til_change_vehicle_pin', { p_car_id: car, p_current_pin: cur, p_new_pin: nxt });
      if (error) throw error;
      if (!data?.success) { vehMsg(data?.error || 'The PIN could not be changed.', false); return; }
      await afterVehicleChange(`The start PIN of ${data.car_id} was changed.`);
    } catch (err) { vehMsg(/could not find the function/i.test(err.message || '') ? 'Changing the PIN is not installed yet (run vehicle-units-resale-setup.sql in Supabase).' : (err.message || 'The PIN could not be changed.'), false); }
    finally { btn.disabled = false; }
  });
  try { window.tilMountVehicleTrade?.(content); } catch (_) {}   // sell a car / vehicle invoices (vehicle-trade.js)
  try { window.tilMountMailbox?.(content); } catch (_) {} // combined Mailbox card (messages.js)
  content.querySelector('#tilCopyPlayerId').addEventListener('click', async () => {
    const id = currentProfile?.player_id || '';
    if (!id) return setMessage('Player ID is not available yet.', true);
    try { await navigator.clipboard.writeText(id); content.querySelector('#tilCopyPlayerId').textContent='✓ Copied'; setTimeout(()=>{const b=content.querySelector('#tilCopyPlayerId');if(b)b.textContent='▢ Copy'},1400); }
    catch (_) { setMessage('Could not copy automatically. Select the Player ID and copy it manually.', true); }
  });
  content.querySelectorAll('[data-til-expand]').forEach(button => button.addEventListener('click', () => {
    const body = content.querySelector(`[data-til-body="${button.dataset.tilExpand}"]`);
    const opening = body.hidden; body.hidden = !opening; button.setAttribute('aria-expanded', String(opening));
    button.querySelector('.tilAccChevron').textContent = opening ? '⌃' : '⌄';
  }));
  const voucherForm = content.querySelector('#tilVoucherRedeemForm');
  voucherForm?.addEventListener('submit', async event => {
    event.preventDefault();
    const input = content.querySelector('#tilVoucherCode');
    const button = content.querySelector('#tilVoucherRedeemButton');
    const status = content.querySelector('#tilVoucherRedeemMsg');
    const code = input.value.trim().replace(/\\s+/g, '').toUpperCase();
    if (!code) return;
    button.disabled = true;
    status.textContent = 'Validating voucher…';
    status.style.color = '#f5d86a';
    try {
      // The secure database RPC validates and redeems the code atomically.
      const { data, error } = await supabase.rpc('redeem_wallet_voucher', { p_voucher_code: code });
      if (error) throw error;
      const result = Array.isArray(data) ? data[0] : data;
      if (result?.success === false) throw new Error(result.message || 'Voucher could not be redeemed.');
      await loadPlayerData();
      status.textContent = result?.message || 'Voucher redeemed successfully. Your wallet has been refreshed.';
      status.style.color = '#8ce9b8';
      input.value = '';
      renderProfile();
      const walletCard = content.querySelector('[data-til-expand="wallet"]');
      const walletBody = content.querySelector('[data-til-body="wallet"]');
      if (walletBody) { walletBody.hidden = false; walletCard?.setAttribute('aria-expanded','true'); }
    } catch (error) {
      status.textContent = error.message || 'Voucher redemption failed.';
      status.style.color = '#ff9b9b';
    } finally {
      const currentButton = content.querySelector('#tilVoucherRedeemButton');
      if (currentButton) currentButton.disabled = false;
    }
  });
  content.querySelector('#tilAccRefresh').addEventListener('click', async () => { const b=content.querySelector('#tilAccRefresh');b.disabled=true;try{await loadPlayerData();renderProfile();setMessage('Account refreshed.')}catch(e){setMessage(e.message,true)} });
  content.querySelector('#tilAccLogout').addEventListener('click', async () => {
    await saveCurrentGameState();
    const { error } = await supabase.auth.signOut();
    if (error) return setMessage(error.message, true);
    currentUser = null; currentProfile = null; currentCharacter = null; characterLoaded = false; pendingCharacterRestore = null; window.tilPlayerData = emptyPlayerData(); window.dispatchEvent(new CustomEvent('til-player-data-loaded', { detail: window.tilPlayerData })); if (characterSaveTimer) clearInterval(characterSaveTimer); mode = 'login'; showWelcome(); hide();
    updateGameName('New Lagosian');
  });
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function render() {
  if (currentUser && characterLoaded && currentCharacter?.is_customized !== true) renderFirstTimeSetup();
  else if (currentUser) renderProfile();
  else renderAuth();
}
async function submitAuth() {
  setMessage('');
  const email = content.querySelector('#tilAccEmail')?.value.trim();
  const password = content.querySelector('#tilAccPassword')?.value || '';
  const name = content.querySelector('#tilAccName')?.value.trim() || 'New Lagosian';
  if (!email || !password) return setMessage('Enter your email and password.', true);
  if (password.length < 8) return setMessage('Use a password with at least 8 characters.', true);
  const submit = content.querySelector('#tilAccSubmit');
  submit.disabled = true;
  try {
    if (mode === 'signup') {
const { data, error } = await supabase.auth.signUp({
  email,
  password,
  options: {
    data: { display_name: name },
    emailRedirectTo: 'https://isaacuwadiale.github.io/this-is-lagos/'
  }
});
      if (error) throw error;
      if (!data.session) {
        setMessage('Account created. Check your email to confirm it, then sign in.');
      } else {
        currentUser = data.user;
        await finishLoginFlow();
        if (!currentCharacter || currentCharacter.is_customized !== true) setMessage('Account created. Complete your character setup to enter Lagos.');
      }
    } else {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      currentUser = data.user;
      await finishLoginFlow();
    }
  } catch (e) {
    setMessage(isBannedAuthError(e) ? TIL_SUSPENDED_TEXT : (e?.message || 'Could not complete account request.'), true);
  } finally {
    if (submit) submit.disabled = false;
  }
}
async function loadProfile() {
  if (!currentUser) return;
  const { data, error } = await supabase.from('profiles')
    .select('player_id, display_name, created_at')
    .eq('user_id', currentUser.id).maybeSingle();
  if (error) throw error;
  currentProfile = data;
  if (data?.display_name) updateGameName(data.display_name);
}
async function saveProfile() {
  setMessage('');
  const name = content.querySelector('#tilAccDisplayName')?.value.trim();
  if (!name) return setMessage('Enter a player name.', true);
  if (name.length > 24) return setMessage('Player name must be 24 characters or fewer.', true);
  const { data, error } = await supabase.from('profiles')
    .update({ display_name: name })
    .eq('user_id', currentUser.id)
    .select('player_id, display_name, created_at')
    .single();
  if (error) return setMessage(error.message, true);
  currentProfile = data;
  updateGameName(name);
  setMessage('Profile saved.');
}
function updateGameName(name) {
  const safeName = name || 'New Lagosian';
  const nameEl = document.querySelector('.player-name');
  if (nameEl) nameEl.textContent = safeName;
  try {
    const saved = JSON.parse(localStorage.getItem('til-character') || '{}');
    saved.name = safeName;
    localStorage.setItem('til-character', JSON.stringify(saved));
  } catch (_) {}
  if (typeof window.tilGetGameState === 'function' && typeof window.tilApplyGameState === 'function') {
    const state = window.tilGetGameState();
    window.tilApplyGameState({ ...state, appearance: { ...(state.appearance || {}), name: safeName } });
  }
}
document.querySelector('#profileBtn')?.addEventListener('click', show);

const welcome = document.querySelector('#tilWelcome');
function showWelcome() { if (welcome) welcome.style.display = 'flex'; }
function enterGame() { if (welcome) welcome.style.display = 'none'; hide(); }
window.tilOpenAccount = (requestedMode = 'login') => {
  if (currentUser) {   // already signed in (session restored): continue into the game instead of showing only "Sign out"
    resumeSession();
    return;
  }
  mode = requestedMode === 'signup' ? 'signup' : 'login'; show();
};
document.querySelector('#tilWelcomeLogin')?.addEventListener('click', () => window.tilOpenAccount('login'));
document.querySelector('#tilWelcomeSignup')?.addEventListener('click', () => window.tilOpenAccount('signup'));

function renderFirstTimeSetup() {
  shade.classList.add('open');
  title.textContent = 'Create your Lagos character';
  intro.textContent = 'Set up your player profile and appearance before entering the city.';
  const a = currentCharacter?.appearance || {};
  const displayName = currentProfile?.display_name || currentUser?.user_metadata?.display_name || a.name || 'New Lagosian';
  content.innerHTML = `
    <label for="tilSetupName">Player name</label><input id="tilSetupName" maxlength="24" value="${escapeHtml(displayName)}" autocomplete="nickname">
    <label for="tilSetupGender">Gender</label>
    <select id="tilSetupGender">
      <option value="male" ${(a.gender || 'male') === 'male' ? 'selected' : ''}>Male</option>
      <option value="female" ${a.gender === 'female' ? 'selected' : ''}>Female</option>
    </select>
    <label for="tilSetupSkin">Skin tone</label><input id="tilSetupSkin" type="color" value="${/^#[0-9a-f]{6}$/i.test(a.skin || '') ? a.skin : '#70452f'}">
    <label for="tilSetupHair">Hair colour</label><input id="tilSetupHair" type="color" value="${/^#[0-9a-f]{6}$/i.test(a.hair || '') ? a.hair : '#171513'}">
    <label for="tilSetupTop">Top colour</label><input id="tilSetupTop" type="color" value="${/^#[0-9a-f]{6}$/i.test(a.top || '') ? a.top : '#16834a'}">
    <label for="tilSetupBottom">Trouser colour</label><input id="tilSetupBottom" type="color" value="${/^#[0-9a-f]{6}$/i.test(a.bottom || '') ? a.bottom : '#263d35'}">
    <label for="tilSetupShoes">Shoe colour</label><input id="tilSetupShoes" type="color" value="${/^#[0-9a-f]{6}$/i.test(a.shoes || '') ? a.shoes : '#f3f3e9'}">
    <div class="tilAccButtons"><button id="tilSetupSave">Save character & enter Lagos</button></div>`;
  content.querySelector('#tilSetupSave').addEventListener('click', saveFirstTimeSetup);
}
async function saveFirstTimeSetup() {
  const name = content.querySelector('#tilSetupName')?.value.trim();
  if (!name) return setMessage('Enter your player name.', true);
  const appearance = {
    gender: content.querySelector('#tilSetupGender').value,
    skin: content.querySelector('#tilSetupSkin').value,
    hair: content.querySelector('#tilSetupHair').value,
    style: currentCharacter?.appearance?.style || 'Low cut',
    top: content.querySelector('#tilSetupTop').value,
    bottom: content.querySelector('#tilSetupBottom').value,
    shoes: content.querySelector('#tilSetupShoes').value,
    name
  };
  const saveButton = content.querySelector('#tilSetupSave');
  saveButton.disabled = true;
  try {
    if (currentProfile) {
      const { data, error } = await supabase.from('profiles').update({ display_name: name }).eq('user_id', currentUser.id).select('player_id, display_name, created_at').maybeSingle();
      if (error) throw error;
      if (data) currentProfile = data;
    }
    const state = typeof window.tilGetGameState === 'function' ? window.tilGetGameState() : { position: { x: 0, y: 0, z: 5, rotationY: 0 } };
    const row = { user_id: currentUser.id, appearance, position: state.position || { x: 0, y: 0, z: 5, rotationY: 0 }, is_customized: true, updated_at: new Date().toISOString(), last_saved_at: new Date().toISOString() };
    const { data, error } = await supabase.from('player_characters').upsert(row, { onConflict: 'user_id' }).select('appearance, position, is_customized, updated_at').single();
    if (error) throw error;
    currentCharacter = data;
    pendingCharacterRestore = null;
    if (typeof window.tilApplyGameState === 'function') window.tilApplyGameState({ appearance: data.appearance, position: data.position });
    updateGameName(name);
    if (gameReady) startCharacterAutosave();
    enterGame();
  } catch (e) {
    setMessage(e?.message || 'Could not save your character.', true);
    saveButton.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Account access control (Admin Portal > Account Management)
// A suspended or deleted account must never enter the game. The server enforces
// this too (auth ban + RLS + guarded RPCs); this is the client side of it.
// ---------------------------------------------------------------------------
const TIL_SUSPENDED_TEXT = 'This account has been suspended. Please contact game support if you believe this is a mistake.';
let accessWatchTimer = null;

function isMissingFunctionError(error) {
  return !!error && (error.code === 'PGRST202' || error.code === '42883' || /could not find the function|does not exist/i.test(error.message || ''));
}
function isBannedAuthError(error) {
  return !!error && (error.code === 'user_banned' || /banned|suspended/i.test(error.message || ''));
}
// Returns { ok: true } or { ok: false, kind: 'suspended' | 'removed' }.
// Throws on network trouble so the caller's retry logic can run instead of
// wrongly locking out a healthy account.
async function checkAccountAccess() {
  const { data: userData, error: userError } = await supabase.auth.getUser(); // validated by the server, unlike getSession()
  if (userError || !userData?.user) {
    const status = Number(userError?.status || 0);
    if (isBannedAuthError(userError)) return { ok: false, kind: 'suspended' };
    if (status >= 400 && status < 500) return { ok: false, kind: 'removed' };   // account deleted / session revoked
    if (userError) throw userError;
    return { ok: false, kind: 'removed' };
  }
  const { data, error } = await supabase.rpc('til_my_account_status');
  if (error) {
    if (isMissingFunctionError(error)) return { ok: true };   // Account Management migration not installed yet
    throw error;
  }
  return data?.status === 'suspended' ? { ok: false, kind: 'suspended' } : { ok: true };
}
async function denyAccess(kind) {
  stopAccessWatch();
  await stopTilOnlinePresence();
  try { await supabase.auth.signOut({ scope: 'local' }); } catch (_) {}
  currentUser = null; currentProfile = null; currentCharacter = null; characterLoaded = false; pendingCharacterRestore = null;
  if (characterSaveTimer) { clearInterval(characterSaveTimer); characterSaveTimer = null; }
  window.tilPlayerData = emptyPlayerData();
  window.dispatchEvent(new CustomEvent('til-player-data-loaded', { detail: window.tilPlayerData }));
  updateGameName('New Lagosian');
  showWelcome();
  shade.classList.add('open');
  title.textContent = kind === 'suspended' ? 'Account suspended' : 'Account unavailable';
  intro.textContent = kind === 'suspended' ? TIL_SUSPENDED_TEXT : 'This account no longer exists or its session has ended. Please sign in again, or create a new account.';
  content.innerHTML = '<div class="tilAccButtons"><button id="tilDeniedOk">OK</button></div>';
  content.querySelector('#tilDeniedOk').addEventListener('click', () => { mode = 'login'; render(); setMessage(''); });
  setMessage('');
}
function stopAccessWatch() {
  if (accessWatchTimer) { clearInterval(accessWatchTimer); accessWatchTimer = null; }
}
// While a player is in the game, re-check regularly so a suspension takes effect
// within about 30 seconds (and immediately when the tab becomes visible again).
function startAccessWatch() {
  stopAccessWatch();
  const tick = async () => {
    if (!currentUser) return;
    try {
      const access = await checkAccountAccess();
      if (!access.ok) await denyAccess(access.kind);
    } catch (_) { /* offline or temporary error: do not lock out a healthy account */ }
  };
  accessWatchTimer = setInterval(tick, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void tick(); });
}
async function finishLoginFlow() {
  const access = await checkAccountAccess();
  if (!access.ok) { await denyAccess(access.kind); return; }
  await loadProfile();
  await loadPlayerCharacter();
  await loadPlayerData();
  void startTilOnlinePresence(currentUser);
  if (!currentCharacter || currentCharacter.is_customized !== true) {
    renderFirstTimeSetup();
    setMessage('Complete your character setup to enter Lagos.');
    return;
  }
  if (gameReady && pendingCharacterRestore && typeof window.tilApplyGameState === 'function') {
    window.tilApplyGameState({ appearance: pendingCharacterRestore.appearance || {}, position: pendingCharacterRestore.position || {} });
    pendingCharacterRestore = null;
  }
  if (gameReady) startCharacterAutosave();
  enterGame();
  startAccessWatch();
}


// Resume a restored session: retry once on a network hiccup, and if it still fails show a clear retry message
// (never leave the player on the welcome screen with only a "Sign out" button).
async function resumeSession() {
  for (let attempt = 0; attempt < 2; attempt++) {
    try { await finishLoginFlow(); return true; }
    catch (e) {
      console.warn('TIL account restore:', e.message);
      await new Promise(r => setTimeout(r, 800));
    }
  }
  showWelcome();
  shade.classList.add('open');
  title.textContent = 'Could not load your account';
  intro.textContent = 'Check your connection, then try again. Your saved character is safe.';
  content.innerHTML = '<div class="tilAccButtons"><button id="tilRetry">Try again</button><button class="secondary" id="tilRetryOut">Sign out</button></div>';
  content.querySelector('#tilRetry').addEventListener('click', () => { hide(); resumeSession(); });
  content.querySelector('#tilRetryOut').addEventListener('click', async () => { await supabase.auth.signOut(); hide(); });
  return false;
}

// Restore signed-in session and profile on page load.
const { data: initialAuth } = await supabase.auth.getSession();
if (initialAuth?.session?.user) {
  currentUser = initialAuth.session.user;
  await resumeSession();
} else {
  showWelcome();
}
supabase.auth.onAuthStateChange((event, session) => {
  if (event === 'SIGNED_OUT' || !session?.user) {
    stopAccessWatch();
    void stopTilOnlinePresence();
    currentUser = null;
    currentProfile = null;
    currentCharacter = null;
    characterLoaded = false;
    pendingCharacterRestore = null;
    window.tilPlayerData = emptyPlayerData();
    window.dispatchEvent(new CustomEvent('til-player-data-loaded', { detail: window.tilPlayerData }));
    if (characterSaveTimer) clearInterval(characterSaveTimer);
    showWelcome();
  }
});

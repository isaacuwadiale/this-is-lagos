import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './supabase-config.js';

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
window.tilSupabase = supabase; // Shared client for later game features; publishable key only.

const style = document.createElement('style');
style.textContent = `
#tilAccountShade{position:fixed;inset:0;z-index:20000;background:rgba(3,8,18,.72);backdrop-filter:blur(8px);display:none;align-items:center;justify-content:center;padding:16px;font:14px/1.45 "DM Sans",system-ui,sans-serif;color:#f8fafc}
#tilAccountShade.open{display:flex}
#tilAccountBox{width:min(440px,100%);max-height:90vh;overflow:auto;background:#101827;border:1px solid rgba(255,255,255,.15);border-radius:18px;padding:22px;box-shadow:0 24px 80px rgba(0,0,0,.5)}
#tilAccountBox h2{margin:0 40px 8px 0;font-size:23px}
#tilAccountBox p{color:#b8c2d3;margin:8px 0 16px}
#tilAccountBox label{display:block;color:#dbe4f0;font-size:12px;font-weight:700;margin:12px 0 5px}
#tilAccountBox input{box-sizing:border-box;width:100%;border:1px solid #344256;border-radius:10px;background:#0a111d;color:#fff;padding:12px;font:inherit;outline:none}
#tilAccountBox input:focus{border-color:#8799ff}
#tilAccountBox .tilAccButtons{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}
#tilAccountBox button{border:0;border-radius:10px;padding:11px 14px;font:700 13px "DM Sans",system-ui;cursor:pointer;background:#0916d5;color:white}
#tilAccountBox button.secondary{background:#263449;color:#e5edf8}
#tilAccountBox button.close{float:right;padding:5px 10px;background:transparent;color:#cbd5e1;font-size:24px}
#tilAccountMsg{margin-top:12px;min-height:20px;color:#f5d86a;overflow-wrap:anywhere}
#tilAccountId{padding:10px;border-radius:9px;background:#07101b;border:1px solid #263449;word-break:break-all;font-weight:800;letter-spacing:.06em}
`;
document.head.appendChild(style);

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

// Authenticated player's Supabase records. Tables are loaded individually so one
// optional table/policy issue does not prevent the rest of the game data loading.
const emptyPlayerData = () => ({
  apartments: [], vehicles: [], inventory: [], finances: null, wallet: null,
  progress: null, missions: [], achievements: [], unlockedLocations: [],
  jobs: [], statistics: [], loadedAt: null
});
window.tilPlayerData = emptyPlayerData();

async function loadPlayerData() {
  if (!currentUser) return window.tilPlayerData;
  const uid = currentUser.id;
  const specs = [
    ['apartments', 'player_apartments', 'many'],
    ['vehicles', 'player_vehicles', 'many'],
    ['inventory', 'player_inventory', 'many'],
    ['finances', 'player_finances', 'one'],
    ['wallet', 'wallet_accounts', 'one'],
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

async function loadPlayerCharacter() {
  if (!currentUser) return null;
  const { data, error } = await supabase.from('player_characters')
    .select('appearance, position, is_customized, updated_at')
    .eq('user_id', currentUser.id).maybeSingle();
  if (error) throw error;
  currentCharacter = data;
  if (data && gameReady && typeof window.tilApplyGameState === 'function') {
    window.tilApplyGameState({ appearance: data.appearance || {}, position: data.position || {} });
    pendingCharacterRestore = null;
  } else if (data) {
    pendingCharacterRestore = data;
  }
  return data;
}

async function saveCurrentGameState() {
  if (!currentUser || !gameReady || typeof window.tilGetGameState !== 'function' || characterSaveInProgress) return;
  const state = window.tilGetGameState();
  if (!state) return;
  characterSaveInProgress = true;
  try {
    const row = {
      user_id: currentUser.id,
      appearance: state.appearance || {},
      position: state.position || {},
      is_customized: currentCharacter?.is_customized ?? false,
      updated_at: new Date().toISOString(),
      last_saved_at: new Date().toISOString()
    };
    const { data, error } = await supabase.from('player_characters')
      .upsert(row, { onConflict: 'user_id' })
      .select('appearance, position, is_customized, updated_at')
      .single();
    if (error) throw error;
    currentCharacter = data;
  } catch (e) {
    console.warn('This Is Lagos character save failed:', e.message);
  } finally {
    characterSaveInProgress = false;
  }
}

function startCharacterAutosave() {
  if (characterSaveTimer) clearInterval(characterSaveTimer);
  characterSaveTimer = setInterval(saveCurrentGameState, 20000);
}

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
    if (!currentCharacter) saveCurrentGameState();
  }
});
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
  intro.textContent = 'Your account and Player ID are saved online.';
  const displayName = currentProfile?.display_name || currentUser?.user_metadata?.display_name || 'New Lagosian';
  const pd = window.tilPlayerData || emptyPlayerData();
  const cash = Number(pd.finances?.cash_balance_kobo || 0) / 100;
  const bank = Number(pd.finances?.bank_balance_kobo || 0) / 100;
  const deposited = Number(pd.wallet?.deposited_available_kobo || 0) / 100;
  const earned = Number(pd.wallet?.earned_available_kobo || 0) / 100;
  const money = n => '₦' + n.toLocaleString('en-NG', { maximumFractionDigits: 2 });
  content.innerHTML = `
    <label>Player ID</label><div id="tilAccountId">${escapeHtml(currentProfile?.player_id || 'Creating Player ID…')}</div>
    <label>Saved game data</label>
    <div style="padding:11px;border:1px solid #263449;border-radius:10px;background:#0a111d;color:#dbe4f0;font-size:12px;line-height:1.8">
      Apartments: <b>${pd.apartments.length}</b> · Vehicles: <b>${pd.vehicles.length}</b> · Inventory items: <b>${pd.inventory.length}</b><br>
      Game cash: <b>${money(cash)}</b> · Game bank: <b>${money(bank)}</b><br>
      Real-money wallet: <b>${money(deposited + earned)}</b><br>
      Level: <b>${Number(pd.progress?.player_level || 1)}</b> · Missions: <b>${pd.missions.length}</b> · Achievements: <b>${pd.achievements.length}</b>
    </div>
    <label for="tilAccDisplayName">Player name</label><input id="tilAccDisplayName" maxlength="24" value="${escapeHtml(displayName)}" autocomplete="nickname">
    <div class="tilAccButtons"><button id="tilAccSave">Save profile</button><button class="secondary" id="tilAccLogout">Sign out</button></div>`;
  content.querySelector('#tilAccSave').addEventListener('click', saveProfile);
  content.querySelector('#tilAccLogout').addEventListener('click', async () => {
    await saveCurrentGameState();
    const { error } = await supabase.auth.signOut();
    if (error) return setMessage(error.message, true);
    currentUser = null; currentProfile = null; currentCharacter = null; pendingCharacterRestore = null; window.tilPlayerData = emptyPlayerData(); window.dispatchEvent(new CustomEvent('til-player-data-loaded', { detail: window.tilPlayerData })); if (characterSaveTimer) clearInterval(characterSaveTimer); mode = 'login'; renderAuth();
    setMessage('Signed out.');
    updateGameName('New Lagosian');
  });
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function render() {
  if (currentUser) renderProfile();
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
        await loadProfile();
        await loadPlayerCharacter();
        await loadPlayerData();
        if (gameReady) { startCharacterAutosave(); if (!currentCharacter) void saveCurrentGameState(); }
        renderProfile();
        setMessage('Account created successfully.');
      }
    } else {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      currentUser = data.user;
      await loadProfile();
      await loadPlayerCharacter();
      await loadPlayerData();
      if (gameReady) { startCharacterAutosave(); if (!currentCharacter) void saveCurrentGameState(); }
      renderProfile();
      setMessage('Welcome back.');
setTimeout(() => hide(), 1200);
    }
  } catch (e) {
    setMessage(e?.message || 'Could not complete account request.', true);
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

// Restore signed-in session and profile on page load.
const { data: initialAuth } = await supabase.auth.getSession();
if (initialAuth?.session?.user) {
  currentUser = initialAuth.session.user;
  try { await loadProfile(); await loadPlayerCharacter(); await loadPlayerData(); if (gameReady) { startCharacterAutosave(); if (!currentCharacter) void saveCurrentGameState(); } } catch (e) { console.warn('TIL account restore:', e.message); }
}
supabase.auth.onAuthStateChange((event, session) => {
  currentUser = session?.user || null;
  if (!currentUser) {
    currentProfile = null;
    currentCharacter = null;
    pendingCharacterRestore = null;
    window.tilPlayerData = emptyPlayerData();
    window.dispatchEvent(new CustomEvent('til-player-data-loaded', { detail: window.tilPlayerData }));
    if (characterSaveTimer) clearInterval(characterSaveTimer);
  } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
    // The explicit sign-in flow also loads these records; this catches restored sessions.
    queueMicrotask(async () => {
      if (!currentUser) return;
      try {
        await loadProfile();
        await loadPlayerCharacter();
        await loadPlayerData();
        if (gameReady) startCharacterAutosave();
      } catch (e) { console.warn('TIL session restore:', e.message); }
    });
  }
});

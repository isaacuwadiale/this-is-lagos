// THIS IS LAGOS - right-hand icon layout.
// The player panel (name, Account / Profile, Map view) now opens from the PLAYER icon instead of
// sitting on screen all the time. Only one side panel is open at a time. game.js is not modified.
const panel = document.querySelector('.left-panel');
const btn = document.getElementById('playerPanelBtn');
const feed = document.getElementById('activityPanel');
const feedBtn = document.getElementById('activityBtn');

function setOpen(open) {
  if (!panel || !btn) return;
  panel.classList.toggle('panel-open', open);
  btn.setAttribute('aria-expanded', String(open));
  if (open) feed?.classList.remove('panel-open');
}

btn?.addEventListener('click', () => setOpen(!panel.classList.contains('panel-open')));
// Opening the Activity Feed closes the player panel (they share the same spot).
feedBtn?.addEventListener('click', () => setTimeout(() => { if (feed?.classList.contains('panel-open')) setOpen(false); }, 0));
// Choosing Account / Profile or Map view closes the panel so it never covers what opens next.
panel?.addEventListener('click', e => { if (e.target.closest('button')) setTimeout(() => setOpen(false), 0); });
window.addEventListener('keydown', e => { if (e.key === 'Escape' && panel?.classList.contains('panel-open')) setOpen(false); });

// Zoom control (the small 🔍 that expands into + / slider / - / reset) joins the right-hand icon
// column, last in order, instead of floating alone at the bottom. Moving the element keeps game.js's
// open/close behaviour; when opened it grows to the left of the column.
const zoom = document.querySelector('.zoom-panel');
const column = document.querySelector('.right-controls');
if (zoom && column) {
  const slot = document.createElement('div');
  slot.id = 'zoomSlot';
  column.appendChild(slot);
  slot.appendChild(zoom);
}

// Long-press on the on-screen walk pad must never open the browser's Copy / context menu.
['.mobile-pad', '.right-controls', '.zoom-panel'].forEach(sel => {
  document.querySelector(sel)?.addEventListener('contextmenu', e => e.preventDefault());
});

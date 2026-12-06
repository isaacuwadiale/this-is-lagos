// THIS IS LAGOS - selling cars between players (player side).
// Lives inside Account / Profile > My Vehicles (account.js calls window.tilMountVehicleTrade each time it draws the page):
//   * "Sell a car": buyer's Player ID + Car ID + start PIN + agreed amount -> an invoice is sent to the buyer as a mail.
//   * "Vehicle invoices": the buyer sees the invoice next to his balance, taps OK (only if his balance is enough), then
//     confirms a second time. Only then does the server do the whole deal in one step (money, car, new PIN, both mails).
// Database: vehicle-sales-setup.sql
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ngn = n => '₦' + Number(n || 0).toLocaleString('en-NG');
const balance = () => { const w = window.tilPlayerData?.wallet; return (Number(w?.deposited_available_kobo || 0) + Number(w?.earned_available_kobo || 0)) / 100; };   // the wallet that vouchers fill
const fieldCss = 'width:100%;box-sizing:border-box;margin:4px 0;padding:9px;border-radius:8px;border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.15);color:inherit;font:inherit';
const btnCss = 'margin-top:6px;margin-right:6px;cursor:pointer;border:1px solid rgba(255,255,255,.4);background:rgba(255,255,255,.22);color:inherit;border-radius:10px;padding:9px 14px;font:700 12px inherit';
const hintFor = e => /could not find the function|schema cache/i.test(e?.message || '') ? 'Selling cars is not installed yet (run vehicle-sales-setup.sql in Supabase).' : (e?.message || 'Something went wrong.');

let host = null, invoices = [], confirming = null, busy = false, notice = null;   // notice = { text, ok }

function render() {
  if (!host || !host.isConnected) return;
  const bal = balance();
  const incoming = invoices.filter(i => i.direction === 'incoming'), outgoing = invoices.filter(i => i.direction === 'outgoing');
  const swatch = c => c ? `<span style="display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-1px;border:1px solid rgba(255,255,255,.5);background:${esc(c)}"></span> ` : '';
  const inc = incoming.map(i => {
    const price = Number(i.amount_ngn), enough = bal >= price, ask = confirming === i.sale_id;
    return `<div class="tilAccDetail"><b>${swatch(i.color)}${esc(i.vehicle_name)}</b> · Car ID ${esc(i.car_id)}<br>
      <span class="tilAccMuted">From player ${esc(i.other_player_id || '—')}${i.other_name ? ' · ' + esc(i.other_name) : ''}</span><br>
      ${i.park_label ? `Parked at: <b>${esc(i.park_label)}</b> (the car stays there; you collect it in person)<br>` : ''}Agreed amount: <b>${ngn(price)}</b><br>Your balance: <b>${ngn(bal)}</b> → after buying: <b>${enough ? ngn(bal - price) : 'not enough'}</b>
      ${enough ? '' : `<br><span style="color:#ffc9c9;font-weight:700">Your balance is ${ngn(price - bal)} short. Add funds with a voucher first.</span>`}
      ${ask
        ? `<div style="margin-top:8px;padding:9px;border-radius:10px;background:rgba(0,0,0,.25)"><b>Please confirm.</b> ${ngn(price)} will be deducted from your balance and ${esc(i.car_id)} will be registered to you. This cannot be undone.<br>
           <button type="button" data-tr="accept" data-id="${esc(i.sale_id)}" style="${btnCss};background:rgba(20,163,90,.7)" ${busy ? 'disabled' : ''}>${busy ? 'Processing…' : 'Yes, buy it'}</button><button type="button" data-tr="back" style="${btnCss}" ${busy ? 'disabled' : ''}>Back</button></div>`
        : `<br><button type="button" data-tr="ok" data-id="${esc(i.sale_id)}" style="${btnCss}${enough ? ';background:rgba(20,163,90,.6)' : ';opacity:.45;cursor:default'}" ${enough ? '' : 'disabled'}>OK, I agree</button><button type="button" data-tr="decline" data-id="${esc(i.sale_id)}" style="${btnCss}">Decline</button>`}
    </div>`;
  }).join('');
  const out = outgoing.map(i => `<div class="tilAccDetail"><b>${swatch(i.color)}${esc(i.vehicle_name)}</b> · Car ID ${esc(i.car_id)}<br>
      <span class="tilAccMuted">Waiting for player ${esc(i.other_player_id || '—')} to accept ${ngn(i.amount_ngn)}</span><br>
      <button type="button" data-tr="cancel" data-id="${esc(i.sale_id)}" style="${btnCss}">Cancel invoice</button></div>`).join('');
  host.innerHTML = `${notice ? `<div class="tilAccDetail" style="font-weight:700;color:${notice.ok ? '#a8f0c0' : '#ffc9c9'}">${esc(notice.text)}</div>` : ''}
    <div class="tilAccDetail"><b>Vehicle invoices</b>${incoming.length ? ` <span class="tilAccPill" style="background:#e53e52;color:#fff">${incoming.length}</span>` : ''}
      <div class="tilAccMuted">Invoices from players who want to sell you a car. Check the amount against your balance, then tap OK and confirm.</div></div>
    ${inc || '<div class="tilAccDetail tilAccMuted">No invoices waiting for you.</div>'}
    ${out ? `<div class="tilAccDetail"><b>Invoices you sent</b></div>${out}` : ''}
    <div class="tilAccDetail"><b>Sell a car</b><div class="tilAccMuted">Enter the buyer's Player ID, your Car ID, the car's start PIN and the agreed amount. The buyer receives an invoice by mail and must approve it. You get a confirmation mail when the sale is done.</div>
      <form id="tilSellForm" autocomplete="off"><input style="${fieldCss}" name="buyer" placeholder="Buyer's Player ID (TIL…)" maxlength="24" required><input style="${fieldCss}" name="car" placeholder="Car ID (CAR-000123)" maxlength="16" required><input style="${fieldCss}" name="pin" placeholder="Start PIN (5 digits)" inputmode="numeric" maxlength="5" required><input style="${fieldCss}" name="amount" type="number" min="1" max="10000000000" step="1" placeholder="Agreed amount (₦)" required><button type="submit" style="${btnCss}">Send invoice</button></form></div>`;
}

async function rpc(name, args) {
  const { data, error } = await window.tilSupabase.rpc(name, args);
  if (error) throw error;
  return data;
}
async function load() {
  try { invoices = (await rpc('til_my_vehicle_invoices')) || []; } catch (e) { invoices = []; if (!/could not find the function|schema cache/i.test(e?.message || '')) console.warn('Vehicle invoices:', e?.message || e); }
  render();
}
async function afterChange(text, ok = true) {
  notice = { text, ok }; confirming = null;
  try { await window.tilRefreshPlayerData?.(); } catch (_) {}   // balance, the car list and the game world update from this
  await load();
}

document.addEventListener('submit', async e => {
  const f = e.target;
  if (!host || f.id !== 'tilSellForm' || !host.contains(f)) return;
  e.preventDefault();
  const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
  try {
    const amount = Math.floor(Number(f.amount.value));
    const d = await rpc('til_create_vehicle_sale', { p_buyer_player_id: f.buyer.value.trim().toUpperCase(), p_car_id: f.car.value.trim().toUpperCase(), p_pin: f.pin.value.trim(), p_amount_ngn: amount });
    if (!d?.success) { notice = { text: d?.error || 'The invoice could not be sent.', ok: false }; render(); return; }
    notice = { text: `Invoice of ${ngn(d.amount_ngn)} for ${d.car_id} sent to player ${d.to_player_id}. The car stays yours until they accept and confirm.`, ok: true };
    await load();
  } catch (err) { notice = { text: hintFor(err), ok: false }; render(); }
  finally { btn.disabled = false; }
});

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-tr]');
  if (!b || !host || !host.contains(b) || busy) return;
  const id = b.dataset.id, kind = b.dataset.tr;
  if (kind === 'ok') { confirming = id; notice = null; render(); return; }          // first approval: OK
  if (kind === 'back') { confirming = null; render(); return; }
  busy = true; render();
  try {
    if (kind === 'accept') {                                                          // second approval: confirm
      const d = await rpc('til_accept_vehicle_sale', { p_sale_id: id });
      if (!d?.success) { busy = false; notice = { text: d?.error || 'The purchase could not be completed.', ok: false }; confirming = null; await load(); return; }
      busy = false; await afterChange(`Done! ${d.vehicle_name} (${d.car_id}) is now yours. ${ngn(d.amount_ngn)} was deducted. Your new start PIN was sent to your mail.`);
    } else if (kind === 'decline') {
      const d = await rpc('til_decline_vehicle_sale', { p_sale_id: id });
      busy = false; await afterChange(d?.success ? 'Invoice declined.' : (d?.error || 'Could not decline.'), !!d?.success);
    } else if (kind === 'cancel') {
      const d = await rpc('til_cancel_vehicle_sale', { p_sale_id: id });
      busy = false; await afterChange(d?.success ? 'Invoice cancelled.' : (d?.error || 'Could not cancel.'), !!d?.success);
    }
  } catch (err) { busy = false; notice = { text: hintFor(err), ok: false }; render(); }
  busy = false;
});

window.tilMountVehicleTrade = root => {
  const el = root?.querySelector('#tilTradeMount');
  if (!el) return;
  host = el; render(); load();
};
// a new invoice / confirmation mail makes the game refresh the account data: refresh the invoice list too
window.addEventListener('til-player-data-loaded', () => { if (host && host.isConnected) load(); });

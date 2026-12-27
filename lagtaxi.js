// This Is Lagos — Phone, player-to-player messages and LagTaxi fleet.
// Taxi movement is road-graph routed by one elected live-world simulator and broadcast to nearby clients.
const $ = (s, r=document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = n => '₦' + Number(n || 0).toLocaleString('en-NG');
const bridge = window.tilLagTaxiBridge;
const sb = window.tilSupabase;

const css = document.createElement('style');
css.textContent = `
#tilPhoneButton{position:fixed;right:24px;bottom:26px;z-index:12000;width:66px;height:66px;border:2px solid #fff;border-radius:20px;background:linear-gradient(145deg,#172b3b,#080e17);color:#fff;box-shadow:0 8px 26px #0005;display:grid;place-items:center;cursor:pointer;font:800 25px system-ui}
#tilPhoneButton small{font:800 8px system-ui;letter-spacing:1px;color:#f2cc16;margin-top:-5px}
#tilPhoneShade{position:fixed;inset:0;z-index:26000;background:rgba(3,8,13,.58);backdrop-filter:blur(8px);display:none;align-items:center;justify-content:center;padding:2vh 2vw;font:14px/1.4 system-ui,sans-serif;color:#f8fafc}
#tilPhoneShade.open{display:flex}
#tilPhone{position:relative;width:min(1080px,96vw);height:min(690px,92vh);min-height:440px;border:10px solid #101820;border-radius:34px;background:linear-gradient(145deg,#192b38,#0b131b);box-shadow:0 24px 90px #0009,inset 0 0 0 1px #ffffff38;overflow:hidden;display:flex;flex-direction:column}
#tilPhone:before{content:'';position:absolute;top:7px;left:50%;transform:translateX(-50%);width:74px;height:7px;border-radius:9px;background:#020609;z-index:3}
.tp-status{height:27px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:5px 22px 0;font-size:10px;color:#d9e8ef;background:#101b25}
.tp-head{height:54px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 17px;border-bottom:1px solid #ffffff18;background:#14222d}
.tp-head b{font-size:15px;letter-spacing:.3px}.tp-head button{border:0;border-radius:10px;background:#ffffff16;color:#fff;padding:7px 12px;font-weight:800;cursor:pointer}
.tp-content{flex:1;min-height:0;overflow:auto;padding:20px;background:radial-gradient(ellipse at 20% 0%,#25475a 0,#152b39 44%,#101a24 100%)}
.tp-home{height:100%;display:grid;grid-template-columns:repeat(2,minmax(170px,220px));align-content:center;justify-content:center;gap:26px}
.tp-app{border:1px solid #ffffff30;border-radius:25px;padding:20px 12px;background:#ffffff12;color:#fff;display:flex;flex-direction:column;align-items:center;gap:10px;cursor:pointer;min-height:155px;box-shadow:0 10px 24px #0002}
.tp-app .ico{width:72px;height:72px;border-radius:22px;display:grid;place-items:center;font-size:34px;background:linear-gradient(145deg,#3b86bd,#18517a)}.tp-app.taxi .ico{background:linear-gradient(145deg,#f5d735,#bd8d08);color:#17212a}.tp-app b{font-size:14px}.tp-app small{font-size:10px;color:#c3d5df}
.tp-card{max-width:760px;margin:0 auto;border:1px solid #ffffff20;border-radius:18px;background:#ffffff0b;padding:16px}
.tp-field{display:block;margin:10px 0 5px;color:#bfd0da;font-size:11px;font-weight:800;letter-spacing:.6px}.tp-input,.tp-area{width:100%;box-sizing:border-box;border:1px solid #ffffff30;border-radius:11px;background:#07131dcc;color:#fff;padding:12px;font:14px system-ui;outline:none}.tp-input:focus,.tp-area:focus{border-color:#e9c92e;box-shadow:0 0 0 2px #e9c92e26}.tp-area{min-height:100px;resize:vertical}
.tp-primary{border:0;border-radius:11px;background:#eacb2e;color:#15202a;padding:12px 17px;font-weight:900;cursor:pointer}.tp-secondary{border:1px solid #ffffff35;border-radius:11px;background:#ffffff10;color:#fff;padding:10px 14px;font-weight:800;cursor:pointer}.tp-row{display:flex;gap:9px;align-items:center;flex-wrap:wrap}.tp-muted{font-size:11px;color:#b1c5d0}.tp-status{margin:12px 0;padding:10px 12px;border-radius:11px;background:#07131d88;color:#d9e8ef;font-size:12px}.tp-inbox{max-height:230px;overflow:auto;margin:12px 0;border:1px solid #ffffff18;border-radius:12px}.tp-msg{display:block;width:100%;text-align:left;padding:10px 12px;border:0;border-bottom:1px solid #ffffff13;background:transparent;color:#fff;cursor:pointer}.tp-msg b{display:block;font-size:12px}.tp-msg small{display:block;color:#a8becb;font-size:10px;margin-top:3px}.tp-map{display:block;width:100%;height:160px;background:#0b1a23;border:1px solid #ffffff20;border-radius:12px;margin:12px 0}.tp-fare{font-size:24px;font-weight:900;color:#f4d43c}.tp-app-screen{display:none}.tp-app-screen.active{display:block}
#tilTaxiPrompt{position:fixed;left:50%;bottom:82px;transform:translateX(-50%);z-index:12500;padding:10px 16px;border:1px solid #f5d943;border-radius:12px;background:#101b25ed;color:#fff;font:800 12px system-ui;display:none;box-shadow:0 6px 24px #0006;pointer-events:none}
#tilTaxiPrompt b{color:#f5d943}
@media(max-width:700px){#tilPhoneButton{right:12px;bottom:18px;width:56px;height:56px;border-radius:17px}#tilPhone{width:98vw;height:91vh;min-height:380px;border-width:7px;border-radius:25px}#tilPhone .tp-content{padding:12px}.tp-home{grid-template-columns:repeat(2,minmax(120px,160px));gap:12px}.tp-app{min-height:128px;padding:13px 8px}.tp-app .ico{width:58px;height:58px;font-size:28px}.tp-card{padding:12px}}
`;
document.head.appendChild(css);

const phoneButton = document.createElement('button');
phoneButton.id='tilPhoneButton'; phoneButton.type='button'; phoneButton.innerHTML='<span>▣</span><small>PHONE</small>'; phoneButton.setAttribute('aria-label','Open phone');
document.body.appendChild(phoneButton);
const shade = document.createElement('div'); shade.id='tilPhoneShade';
shade.innerHTML=`<div id="tilPhone" role="dialog" aria-modal="true" aria-label="Player phone">
 <div class="tp-status"><span>THIS IS LAGOS · MOBILE</span><span id="tpClock">● 100%</span></div>
 <div class="tp-head"><b id="tpTitle">PHONE</b><div class="tp-row"><button type="button" id="tpHome">HOME</button><button type="button" id="tpClose">×</button></div></div>
 <div class="tp-content">
  <section id="tpHomeScreen" class="tp-app-screen active"><div class="tp-home">
   <button class="tp-app" id="tpOpenMessages"><span class="ico">💬</span><b>Message</b><small>Player inbox</small></button>
   <button class="tp-app taxi" id="tpOpenTaxi"><span class="ico">🚕</span><b>LagTaxi</b><small>Book a city taxi</small></button>
  </div></section>
  <section id="tpMessageScreen" class="tp-app-screen"><div class="tp-card">
   <h2 style="margin:0 0 4px">Messages</h2><p class="tp-muted">Send a private message to another This Is Lagos player using their Player ID.</p>
   <div class="tp-inbox" id="tpInbox"><div class="tp-status">Loading inbox…</div></div>
   <label class="tp-field">RECIPIENT USER ID</label><input id="tpRecipient" class="tp-input" placeholder="Enter recipient Player ID" maxlength="80">
   <label class="tp-field">MESSAGE</label><textarea id="tpMessage" class="tp-area" maxlength="4000" placeholder="Write your message…"></textarea>
   <div class="tp-row" style="justify-content:space-between;margin-top:10px"><span class="tp-muted" id="tpMessageStatus">Messages are delivered to the recipient's inbox.</span><button class="tp-primary" id="tpSendMessage">SEND MESSAGE</button></div>
  </div></section>
  <section id="tpTaxiScreen" class="tp-app-screen"><div class="tp-card">
   <h2 style="margin:0 0 4px">LagTaxi</h2><p class="tp-muted">Your pickup location is detected from your current position in the city.</p>
   <label class="tp-field">FROM · YOUR CURRENT LOCATION</label><input id="tpFrom" class="tp-input" readonly value="Detecting your location…">
   <label class="tp-field">TO · DESTINATION ADDRESS</label><input id="tpDestination" class="tp-input" placeholder="Search a street, district or address…" autocomplete="off">
   <div class="tp-row" style="justify-content:flex-end;margin-top:8px"><button class="tp-secondary" id="tpFindDestination">FIND DESTINATION</button></div>
   <div id="tpRoutePreview" hidden><canvas class="tp-map" id="tpMiniMap" width="900" height="300"></canvas><div class="tp-row" style="justify-content:space-between;align-items:end"><div><div class="tp-muted">FLAT JOURNEY FARE</div><div class="tp-fare">₦50</div></div><button class="tp-primary" id="tpPayTaxi">PAY ₦50</button></div></div>
   <div class="tp-status" id="tpTaxiStatus">Enter a destination to preview your journey.</div>
  </div></section>
 </div>
 </div>`;
document.body.appendChild(shade);
const prompt = document.createElement('div'); prompt.id='tilTaxiPrompt'; document.body.appendChild(prompt);
let activeScreen='home', resolvedDestination=null, currentBooking=null, activePassengerTaxi=null, inboxRows=[];
const showScreen = name => {
  activeScreen=name;
  for(const id of ['Home','Message','Taxi']) $('#tp'+id+'Screen').classList.toggle('active',name===id.toLowerCase());
  $('#tpTitle').textContent = name==='home'?'PHONE':name==='message'?'MESSAGE':'LAGTAXI';
  if(name==='message') loadInbox();
  if(name==='taxi') refreshFrom();
};
const openPhone = () => { shade.classList.add('open'); showScreen('home'); };
phoneButton.addEventListener('click',openPhone);
$('#tpClose').addEventListener('click',()=>shade.classList.remove('open'));
$('#tpHome').addEventListener('click',()=>showScreen('home'));
shade.addEventListener('click',e=>{if(e.target===shade)shade.classList.remove('open');});
$('#tpOpenMessages').addEventListener('click',()=>showScreen('message'));
$('#tpOpenTaxi').addEventListener('click',()=>showScreen('taxi'));
const setMessageStatus = (s, bad=false) => { $('#tpMessageStatus').textContent=s; $('#tpMessageStatus').style.color=bad?'#ffb1a7':'#b1c5d0'; };

async function loadInbox(){
  if(!sb || !window.tilGetUserId?.()){ $('#tpInbox').innerHTML='<div class="tp-status">Sign in to use player messages.</div>'; return; }
  const uid=window.tilGetUserId();
  const {data,error}=await sb.from('til_phone_messages').select('id,sender_user_id,recipient_user_id,sender_player_id,recipient_player_id,body,created_at,read_at').or(`sender_user_id.eq.${uid},recipient_user_id.eq.${uid}`).order('created_at',{ascending:false}).limit(80);
  if(error){$('#tpInbox').innerHTML='<div class="tp-status">Message service needs its database setup. Ask the administrator to run lagtaxi-setup.sql.</div>';return;}
  inboxRows=data||[];
  if(!inboxRows.length){$('#tpInbox').innerHTML='<div class="tp-status">Your inbox is empty. Start a conversation above.</div>';return;}
  $('#tpInbox').innerHTML=inboxRows.map(m=>`<button class="tp-msg" data-message="${esc(m.id)}"><b>${m.sender_user_id===uid?'To '+esc(m.recipient_player_id):'From '+esc(m.sender_player_id)} · ${esc(m.body.slice(0,68))}</b><small>${new Date(m.created_at).toLocaleString()}</small></button>`).join('');
  $('#tpInbox').querySelectorAll('[data-message]').forEach(b=>b.addEventListener('click',()=>{const m=inboxRows.find(x=>x.id===b.dataset.message);if(!m)return;$('#tpRecipient').value=m.sender_user_id===uid?(m.recipient_player_id||''):(m.sender_player_id||'');$('#tpMessage').value='';if(m.recipient_user_id===uid)sb.from('til_phone_messages').update({read_at:new Date().toISOString()}).eq('id',m.id).then(()=>{});setMessageStatus('Recipient ID filled in. Write your reply.');}));
}
$('#tpSendMessage').addEventListener('click',async()=>{
  const recipient=$('#tpRecipient').value.trim(), body=$('#tpMessage').value.trim();
  if(!window.tilGetUserId?.()){setMessageStatus('Please sign in first.',true);return;}
  if(!recipient||!body){setMessageStatus('Enter a recipient Player ID and a message.',true);return;}
  const btn=$('#tpSendMessage');btn.disabled=true;btn.textContent='SENDING…';
  try{const {error}=await sb.rpc('til_phone_send_message',{p_recipient_player_id:recipient,p_body:body});if(error)throw error;$('#tpMessage').value='';setMessageStatus('Message delivered to the recipient inbox.');await loadInbox();}
  catch(e){setMessageStatus(e.message||'Message could not be sent. Check the Player ID and database setup.',true);}
  finally{btn.disabled=false;btn.textContent='SEND MESSAGE';}
});

function refreshFrom(){const p=bridge?.getPlayer?.();if(!p)return;$('#tpFrom').value=`${bridge.getAddressAt?.(p.x,p.z)||'Current game location'} · ${Math.round(p.x)}, ${Math.round(p.z)}`;}
function drawRouteMap(from,to,route){
  const c=$('#tpMiniMap'),ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);ctx.fillStyle='#102a35';ctx.fillRect(0,0,c.width,c.height);
  ctx.strokeStyle='#274b56';ctx.lineWidth=7;for(let i=0;i<8;i++){ctx.beginPath();ctx.moveTo(i*140,0);ctx.lineTo(i*140,300);ctx.stroke();ctx.beginPath();ctx.moveTo(0,i*55);ctx.lineTo(900,i*55);ctx.stroke();}
  const pts=route?.pts||[[from.x,from.z],[to.x,to.z]],xs=pts.map(p=>p[0]),zs=pts.map(p=>p[1]),minX=Math.min(...xs),maxX=Math.max(...xs),minZ=Math.min(...zs),maxZ=Math.max(...zs),pad=65;
  const xy=p=>[pad+(p[0]-minX)/(maxX-minX||1)*(900-pad*2),pad+(p[1]-minZ)/(maxZ-minZ||1)*(300-pad*2)];
  ctx.strokeStyle='#f4d43c';ctx.lineWidth=8;ctx.lineJoin='round';ctx.lineCap='round';ctx.beginPath();pts.forEach((p,i)=>{const [x,y]=xy(p);i?ctx.lineTo(x,y):ctx.moveTo(x,y);});ctx.stroke();
  for(const [p,col] of [[from,'#48dc9a'],[to,'#ff746d']]){const [x,y]=xy(p);ctx.fillStyle=col;ctx.beginPath();ctx.arc(x,y,13,0,Math.PI*2);ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=3;ctx.stroke();}
}
$('#tpFindDestination').addEventListener('click',()=>{
  const query=$('#tpDestination').value.trim();if(!query){$('#tpTaxiStatus').textContent='Enter a destination address.';return;}
  const to=bridge?.resolveAddress?.(query);if(!to){resolvedDestination=null;$('#tpRoutePreview').hidden=true;$('#tpTaxiStatus').textContent='Address not found. Try the same address search terms used on the city map.';return;}
  const p=bridge.getPlayer(),from={x:p.x,z:p.z},route=bridge.route(from,to);
  if(!route){resolvedDestination=null;$('#tpRoutePreview').hidden=true;$('#tpTaxiStatus').textContent='No connected road route was found to this destination.';return;}
  resolvedDestination={...to,route};$('#tpRoutePreview').hidden=false;drawRouteMap(from,to,route);
  $('#tpTaxiStatus').textContent=`Destination found: ${to.name}. Road distance ${(route.len/1000).toFixed(1)} km. Flat fare ₦50.`;
});
$('#tpPayTaxi').addEventListener('click',async()=>{
  if(!resolvedDestination||!window.tilGetUserId?.()){ $('#tpTaxiStatus').textContent='Sign in and select a valid destination first.';return; }
  const p=bridge.getPlayer(),btn=$('#tpPayTaxi');btn.disabled=true;btn.textContent='PROCESSING…';
  try{
    const {data,error}=await sb.rpc('til_lagtaxi_book',{p_to_label:resolvedDestination.name,p_to_x:resolvedDestination.x,p_to_z:resolvedDestination.z,p_from_x:p.x,p_from_z:p.z});if(error)throw error;
    currentBooking=Array.isArray(data)?data[0]:data;
    if(!currentBooking?.booking_id)throw new Error('Booking was paid but the booking reference was not returned. Contact support before paying again.');
    const request={booking_id:currentBooking.booking_id,rider_uid:window.tilGetUserId(),from:{x:p.x,z:p.z},to:{x:resolvedDestination.x,z:resolvedDestination.z,name:resolvedDestination.name},created_at:Date.now()};
    taxiChannel?.send({type:'broadcast',event:'booking_request',payload:request});
    $('#tpTaxiStatus').textContent='Payment successful. Finding the nearest available taxi…';btn.textContent='BOOKED';
  }catch(e){$('#tpTaxiStatus').textContent=e.message||'Taxi booking failed.';btn.disabled=false;btn.textContent='PAY ₦50';}
});

// ---- Shared live taxi fleet. One connected player is elected simulator; everyone
// else receives the same taxi positions and renders only vehicles near their player.
let taxiChannel=null, isTaxiHost=false, fleet=[], lastSnapshot=0, simAccumulator=0, snapshotAccumulator=0, fleetReady=false;
const localTaxiMeshes=new Map(), latestStates=new Map();
const ZONE_COLS=5,ZONE_ROWS=7,ZONE_W=31440/ZONE_COLS,ZONE_H=31440/ZONE_ROWS,NEAR_RENDER=950;
const zoneBounds=z=>({x0:-15720+(z%ZONE_COLS)*ZONE_W,z0:-15720+Math.floor(z/ZONE_COLS)*ZONE_H,x1:-15720+(z%ZONE_COLS+1)*ZONE_W,z1:-15720+(Math.floor(z/ZONE_COLS)+1)*ZONE_H});
const rand=(a,b)=>a+Math.random()*(b-a);
function randomRoadInZone(zone){const b=zoneBounds(zone);for(let n=0;n<28;n++){const q=bridge.snapRoad(rand(b.x0+100,b.x1-100),rand(b.z0+100,b.z1-100));if(q)return q;}return bridge.snapRoad((b.x0+b.x1)/2,(b.z0+b.z1)/2)||{x:(b.x0+b.x1)/2,z:(b.z0+b.z1)/2};}
function randomPatrolTarget(t){const p=randomRoadInZone(t.zone);if(Math.hypot(p.x-t.x,p.z-t.z)<80)return randomRoadInZone(t.zone);return p;}
function lanePath(pts){
  if(!pts||pts.length<2)return pts;
  return pts.map((p,i)=>{const a=pts[Math.max(0,i-1)],b=pts[Math.min(pts.length-1,i+1)],dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz)||1;return [p[0]+dz/len*10,p[1]-dx/len*10];});
}
function pathFor(a,b){const r=bridge.route({x:a.x,z:a.z}, {x:b.x,z:b.z,name:b.name||'road'});return r?.pts?.length>1?lanePath(r.pts):null;}
function restoreFleet(){
  const saved=[...latestStates.values()];if(saved.length!==140)return false;
  fleet=saved.map(t=>({...t,path:null,pi:0,target:null,patrolWait:0}));fleetReady=true;
  for(const t of fleet){
    if(t.status==='pickup'&&t.pickup)setRoute(t,t.pickup,'pickup');
    else if(t.status==='passenger'&&t.destination)setRoute(t,t.destination,'passenger');
    else if(t.status==='returning'){const home=randomRoadInZone(t.zone);setRoute(t,home,'returning');}
    else if(t.status==='available'){const dest=randomPatrolTarget(t);setRoute(t,dest,'available');}
  }
  broadcastFleet();return true;
}
function initFleet(){
  fleet=[];
  for(let zone=0;zone<35;zone++)for(let n=0;n<4;n++){const p=randomRoadInZone(zone);fleet.push({id:`LT-${String(zone+1).padStart(2,'0')}-${n+1}`,zone,x:p.x,z:p.z,yaw:0,status:'available',path:null,pi:0,target:null,booking:null,riderUid:null,head:false,signal:0,turnOffAt:0,patrolWait:rand(0,12)});}
  fleetReady=true;broadcastFleet();
}
function broadcastFleet(){if(!isTaxiHost||!taxiChannel||!fleetReady)return;const now=Date.now();taxiChannel.send({type:'broadcast',event:'fleet_snapshot',payload:{at:now,taxis:fleet.map(t=>({id:t.id,zone:t.zone,x:t.x,z:t.z,yaw:t.yaw,status:t.status,booking:t.booking,riderUid:t.riderUid,head:t.head,signal:t.signal,destination:t.destination,pickup:t.pickup}))}});}
function setRoute(t,target,status){const pts=pathFor(t,target);if(!pts){t.path=null;t.target=null;return false;}t.path=pts;t.pi=1;t.target=target;t.status=status;return true;}
function routeLength(pts){let d=0;for(let i=1;i<pts.length;i++)d+=Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]);return d;}
function dispatchBooking(req){
  if(!isTaxiHost||!fleetReady)return;
  const candidates=fleet.filter(t=>t.status==='available').map(t=>({t,d:Math.hypot(t.x-req.from.x,t.z-req.from.z)})).sort((a,b)=>a.d-b.d).slice(0,10);
  let best=null;
  for(const c of candidates){const pts=pathFor(c.t,req.from);if(!pts)continue;const len=routeLength(pts);if(!best||len<best.len)best={t:c.t,pts,len};}
  if(!best){bridge.toast('No available LagTaxi could find a connected road route.');return;}
  const t=best.t;t.path=best.pts;t.pi=1;t.target=req.from;t.status='pickup';t.booking=req.booking_id;t.riderUid=req.rider_uid;t.destination=req.to;t.pickup=req.from;
  broadcastFleet();
}
function moveFleet(dt){
  for(const t of fleet){
    if(!t.path||t.pi>=t.path.length){
      if(t.status==='pickup'){t.status='arrived';t.path=null;broadcastFleet();continue;}
      if(t.status==='passenger'){t.status='dropoff';t.path=null;broadcastFleet();continue;}
      if(t.status==='returning'){t.status='available';t.booking=null;t.riderUid=null;t.destination=null;t.pickup=null;t.path=null;t.patrolWait=1;broadcastFleet();continue;}
      if(t.status==='available'){if(t.patrolWait>0){t.patrolWait-=dt;continue;}const dest=randomPatrolTarget(t);if(!setRoute(t,dest,'available'))t.patrolWait=3;}
      continue;
    }
    const target=t.path[t.pi],dx=target[0]-t.x,dz=target[1]-t.z,dist=Math.hypot(dx,dz);
    if(dist<2.5){t.x=target[0];t.z=target[1];t.pi++;continue;}
    const desired=Math.atan2(dx,dz),prev=t.yaw;t.yaw=desired;
    const speed=t.status==='available'?40:80;const step=Math.min(dist,(speed/1.125)*dt);
    t.x+=Math.sin(t.yaw)*step;t.z+=Math.cos(t.yaw)*step;
    // Signal before a meaningful route turn; lamps blink, and headlights follow Lagos night time.
    let nextYaw=desired;if(t.pi+1<t.path.length){const q=t.path[t.pi+1];nextYaw=Math.atan2(q[0]-target[0],q[1]-target[1]);}
    const turn=((nextYaw-desired+Math.PI*3)%(Math.PI*2))-Math.PI;
    t.signal=Math.abs(turn)>0.20?(turn>0?2:1):0;
    t.head=bridge.isNight();
  }
}
function ensureTaxiMesh(state){
  if(!bridge?.scene||!bridge.makeTaxiVisual)return null;
  let rec=localTaxiMeshes.get(state.id);if(!rec){const root=bridge.makeTaxiVisual();root.position.set(state.x,0.2,state.z);bridge.scene.add(root);rec={root,last:Date.now()};localTaxiMeshes.set(state.id,rec);}return rec;
}
function renderFleet(dt){
  const p=bridge.getPlayer(),keep=new Set();
  for(const t of latestStates.values()){
    const d=Math.hypot(t.x-p.x,t.z-p.z);if(d>NEAR_RENDER)continue;keep.add(t.id);const rec=ensureTaxiMesh(t);if(!rec)continue;
    rec.root.position.lerp(new bridge.THREE.Vector3(t.x,0.2,t.z),Math.min(1,dt*9));rec.root.rotation.y=t.yaw;
    const blink=(Math.floor(Date.now()/360)%2)===0;
    rec.root.userData.setLights?.({head:!!t.head,sigL:blink&&t.signal===1,sigR:blink&&t.signal===2,brake:t.status==='arrived'||t.status==='dropoff'});const wh=rec.root.userData.wheels;if(wh){const kmh=t.status==='available'?40:80,roll=((kmh/1.125)/3.2)/wh.radius*dt;for(const w of wh.spin)w.rotation.x+=roll;}
  }
  for(const [id,rec] of localTaxiMeshes){if(!keep.has(id)){bridge.scene.remove(rec.root);localTaxiMeshes.delete(id);}}
  const own=window.tilGetUserId?.();
  const assigned=[...latestStates.values()].find(t=>t.riderUid===own&&t.booking===currentBooking?.booking_id);
  if(assigned){
    if(assigned.status==='pickup'){$('#tpTaxiStatus').textContent='Your taxi is on its way. Estimated arrival: '+Math.max(1,Math.ceil(Math.hypot(assigned.x-p.x,assigned.z-p.z)/((80/1.125)*60)))+' min.';}
    if(assigned.status==='arrived'){$('#tpTaxiStatus').textContent='Your LagTaxi has arrived. Go to the vehicle and press E to board.';showPrompt('Your LagTaxi has arrived · press E to board');}
    if(assigned.status==='passenger'){$('#tpTaxiStatus').textContent='You are on your way. Your taxi is driving to '+(resolvedDestination?.name||'your destination')+'.';hidePrompt();const rec=localTaxiMeshes.get(assigned.id);if(rec)bridge.syncPassengerPose(rec.root);}
    if(assigned.status==='dropoff'){$('#tpTaxiStatus').textContent='You have arrived. Press E to exit the taxi.';showPrompt('Destination reached · press E to exit');}
    if(assigned.status==='returning'||assigned.status==='available'){$('#tpTaxiStatus').textContent='Journey completed. Your taxi is returning to its home zone.';hidePrompt();}
  }
}
function showPrompt(text){prompt.innerHTML=esc(text)+' · <b>E</b>';prompt.style.display='block';}
function hidePrompt(){prompt.style.display='none';}
function interactTaxi(){
  const p=bridge.getPlayer(),uid=window.tilGetUserId?.();
  const mine=[...latestStates.values()].find(t=>t.riderUid===uid&&t.booking===currentBooking?.booking_id);
  if(mine?.status==='arrived'&&Math.hypot(mine.x-p.x,mine.z-p.z)<90){
    const rec=localTaxiMeshes.get(mine.id);if(!rec)return;
    activePassengerTaxi=mine.id;bridge.setPassengerPose(rec.root,true);taxiChannel?.send({type:'broadcast',event:'taxi_boarded',payload:{booking_id:mine.booking,rider_uid:uid}});hidePrompt();return true;
  }
  if(mine?.status==='dropoff'&&activePassengerTaxi){const rec=localTaxiMeshes.get(activePassengerTaxi);if(rec)bridge.setPassengerPose(rec.root,false);taxiChannel?.send({type:'broadcast',event:'taxi_passenger_exited',payload:{booking_id:mine.booking,rider_uid:uid}});activePassengerTaxi=null;hidePrompt();currentBooking=null;return true;}
  return false;
}
document.addEventListener('keydown',e=>{if(shade.classList.contains('open')&&['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright',' '].includes((e.key||'').toLowerCase())){e.preventDefault();e.stopImmediatePropagation();return;}if((e.key||'').toLowerCase()==='e'&&!e.repeat&&interactTaxi()){e.preventDefault();e.stopImmediatePropagation();}},true);

let phoneMessageChannel=null;
async function setupPhoneMessageRealtime(){
  if(!sb||!window.tilGetUserId?.())return;
  if(phoneMessageChannel){try{await sb.removeChannel(phoneMessageChannel);}catch(_){}}
  const uid=window.tilGetUserId();
  phoneMessageChannel=sb.channel('til-phone-inbox-'+uid).on('postgres_changes',{event:'INSERT',schema:'public',table:'til_phone_messages',filter:'recipient_user_id=eq.'+uid},()=>{if(activeScreen==='message')loadInbox();}).subscribe();
}
window.addEventListener('til-player-data-loaded',()=>{if(window.tilGetUserId?.())setupPhoneMessageRealtime();else if(phoneMessageChannel){sb.removeChannel(phoneMessageChannel);phoneMessageChannel=null;}});
if(window.tilGetUserId?.())setupPhoneMessageRealtime();

async function setupTaxiRealtime(){
  if(!sb||!window.tilGetUserId?.())return;
  if(taxiChannel){try{await sb.removeChannel(taxiChannel);}catch(_){}}
  const uid=window.tilGetUserId();
  taxiChannel=sb.channel('til-lagtaxi-world',{config:{presence:{key:uid},broadcast:{self:true}}})
    .on('presence',{event:'sync'},()=>{
      const ids=Object.keys(taxiChannel.presenceState()).sort();const host=ids[0]===uid;
      if(host&&!isTaxiHost){isTaxiHost=true;if(!fleetReady&&!restoreFleet())initFleet();}
      else if(!host)isTaxiHost=false;
    })
    .on('broadcast',{event:'fleet_snapshot'},({payload})=>{
      if(!payload?.taxis)return;lastSnapshot=Date.now();latestStates.clear();for(const t of payload.taxis)latestStates.set(t.id,t);
      if(isTaxiHost&&fleetReady){/* host keeps its authoritative objects */}
    })
    .on('broadcast',{event:'booking_request'},({payload})=>{if(isTaxiHost)dispatchBooking(payload);})
    .on('broadcast',{event:'taxi_boarded'},({payload})=>{
      if(!isTaxiHost)return;const t=fleet.find(x=>x.booking===payload.booking_id&&x.riderUid===payload.rider_uid);if(!t||t.status!=='arrived')return;
      t.status='passenger';const target=t.destination;if(!setRoute(t,target,'passenger')){t.status='dropoff';t.path=null;}broadcastFleet();
    })
    .on('broadcast',{event:'taxi_passenger_exited'},({payload})=>{
      if(!isTaxiHost)return;const t=fleet.find(x=>x.booking===payload.booking_id&&x.riderUid===payload.rider_uid);if(!t||t.status!=='dropoff')return;
      const home=randomRoadInZone(t.zone);t.status='returning';t.booking=null;t.riderUid=null;t.destination=null;t.pickup=null;if(!setRoute(t,home,'returning')){t.status='available';t.path=null;}broadcastFleet();
    })
    .subscribe(async status=>{if(status==='SUBSCRIBED'){await taxiChannel.track({uid,joined_at:Date.now()});}});
}
window.addEventListener('til-player-data-loaded',()=>{if(window.tilGetUserId?.())setupTaxiRealtime();else{isTaxiHost=false;fleetReady=false;fleet=[];latestStates.clear();for(const r of localTaxiMeshes.values())bridge.scene.remove(r.root);localTaxiMeshes.clear();if(taxiChannel){sb.removeChannel(taxiChannel);taxiChannel=null;}}});
if(window.tilGetUserId?.())setupTaxiRealtime();
window.tilLagTaxiTick=(dt)=>{
  if(!bridge||!sb)return;
  if(isTaxiHost&&fleetReady){simAccumulator+=dt;snapshotAccumulator+=dt;while(simAccumulator>=0.1){moveFleet(0.1);simAccumulator-=0.1;}if(snapshotAccumulator>=0.5){broadcastFleet();snapshotAccumulator=0;}for(const t of fleet)latestStates.set(t.id,t);}
  renderFleet(dt);
};

// Keep the app clock visual alive without depending on external time APIs.
setInterval(()=>{const e=$('#tpClock');if(e)e.textContent=new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})+' · 100%';},15000);

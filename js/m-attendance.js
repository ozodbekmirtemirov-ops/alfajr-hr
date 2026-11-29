/* ALFAJR · HR DEPARTMENT — Attendance module (GPS + Face ID / WebAuthn + history + admin office settings) */
(function(){'use strict';
const HR=window.HR;
const T=(k,ru)=>HR.t('att_'+k,ru);
const esc=s=>HR.esc(s);
const TZOFF='+05:00'; // Asia/Tashkent, no DST

HR.i18n.add({en:{att_title:'Attendance',att_in_btn:'I have arrived at work',att_out_btn:'I am leaving work',att_office:'Office Location',att_history:'Attendance history'},
  uz:{att_title:'Davomat',att_in_btn:'Ishga keldim',att_out_btn:'Ishdan ketyapman',att_office:'Ofis joylashuvi',att_history:'Davomat tarixi'}});

/* ---------- helpers ---------- */
const STATUS={present:['Вовремя','ok'],late:['Опоздание','warn'],absent:['Отсутствие','bad'],excused:['Уважительная','info'],day_off:['Выходной',''],missing:['Не отмечен','bad']};
const stBadge=s=>{const x=STATUS[s]||[s||'—',''];return HR.ui.badge(T('st_'+s,x[0]),x[1])};
const WD=[[1,'Пн'],[2,'Вт'],[3,'Ср'],[4,'Чт'],[5,'Пт'],[6,'Сб'],[7,'Вс']];
const fmtDist=m=>m==null||isNaN(m)?'—':(m<1000?Math.round(m)+' м':(m/1000).toFixed(m<10000?2:1)+' км');
const hhmm=ts=>ts?new Date(ts).toLocaleTimeString('en-GB',{timeZone:'Asia/Tashkent',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}):'';
const toTs=(date,time)=>time?new Date(`${date}T${time.length===5?time+':00':time}${TZOFF}`).toISOString():null;
const tmin=t=>{if(!t)return null;const[h,m]=String(t).split(':').map(Number);return h*60+(m||0)};
const err=e=>HR.ui.toast((e&&e.message)||String(e),'bad');
function hav(a1,o1,a2,o2){const R=6371000,r=Math.PI/180,dA=(a2-a1)*r,dO=(o2-o1)*r;
  const h=Math.sin(dA/2)**2+Math.cos(a1*r)*Math.cos(a2*r)*Math.sin(dO/2)**2;return 2*R*Math.asin(Math.sqrt(h))}
function schedOf(p,o){const s=(p&&p.schedule)||{};return{start:(s.start||(o&&o.start_time)||'09:00').slice(0,5),end:(s.end||(o&&o.end_time)||'18:00').slice(0,5),
  days:Array.isArray(s.days)&&s.days.length?s.days.map(Number):((o&&o.work_days)||[1,2,3,4,5,6]).map(Number)}}
async function loadSettings(){const{data,error}=await HR.db.from('hr_settings').select('value').eq('key','attendance').maybeSingle();
  if(error){console.warn(error);return{bio_required:true}}const v=(data&&data.value)||{};return Object.assign({bio_required:true},v)}
async function saveSettings(patch){const cur=await loadSettings();const value=Object.assign({},cur,patch);
  const{error}=await HR.db.from('hr_settings').upsert({key:'attendance',value,updated_at:new Date().toISOString()});if(error)throw error;
  HR.audit('settings.attendance','hr_settings','attendance',patch);return value}
async function pickOffice(officeId){const[offices,st]=await Promise.all([HR.offices(),loadSettings()]);
  const o=offices.find(x=>x.id===officeId)||offices.find(x=>x.id===(HR.me&&HR.me.office_id))||offices.find(x=>x.id===st.default_office_id)||offices[0]||null;return{office:o,settings:st,offices}}
function trigMsg(e){const m=(e&&e.message)||String(e);
  if(e&&e.code==='23505'||/duplicate key/i.test(m))return T('err_dup','Приход за сегодня уже отмечен.');
  if(/not allowed/i.test(m))return T('err_na','Действие не разрешено. Аккаунт неактивен или запись чужая.');
  if(/Вне радиуса/.test(m))return m+'. '+T('err_closer','Подойдите ближе к офису и повторите.');
  return m}
function geo(){return new Promise((res,rej)=>{if(!navigator.geolocation)return rej(new Error(T('geo_none','Геолокация не поддерживается этим браузером.')));
  navigator.geolocation.getCurrentPosition(p=>res({lat:p.coords.latitude,lng:p.coords.longitude,accuracy:Math.round(p.coords.accuracy||0)}),
   e=>rej(new Error(e.code===1?T('geo_denied','Доступ к геолокации запрещён. Разрешите доступ к местоположению в настройках браузера.'):e.code===3?T('geo_timeout','Не удалось получить координаты за 15 секунд. Выйдите ближе к окну и повторите.'):T('geo_unavail','Местоположение недоступно. Включите GPS и повторите.'))),
   {enableHighAccuracy:true,timeout:15000,maximumAge:0})})}

/* ---------- radar schematic (SVG) ---------- */
function radar(o,pos,size){size=size||240;const c=size/2,maxPx=c-14;
  if(!o)return '';
  let ux=0,uy=0,dist=null,scale;
  if(pos){const dx=(pos.lng-o.lng)*Math.cos(o.lat*Math.PI/180)*111320,dy=(pos.lat-o.lat)*110540;dist=hav(o.lat,o.lng,pos.lat,pos.lng);
    scale=maxPx/Math.max(o.radius*1.5,dist*1.15,10);ux=dx*scale;uy=-dy*scale}else scale=maxPx/(o.radius*1.5);
  const rPx=Math.max(5,o.radius*scale),inside=dist!=null&&dist<=o.radius,acc=pos?Math.min(maxPx,Math.max(3,pos.accuracy*scale)):0;
  const col=dist==null?'var(--b)':inside?'var(--ok)':'var(--bad)';
  return `<svg viewBox="0 0 ${size} ${size}" width="100%" style="max-width:${size}px;display:block;margin:0 auto" role="img" aria-label="${esc(T('schema','Схема офиса'))}">
  <circle cx="${c}" cy="${c}" r="${maxPx+8}" style="fill:var(--s2);stroke:var(--line)"/>
  ${[0.33,0.66,1].map(k=>`<circle cx="${c}" cy="${c}" r="${(maxPx*k).toFixed(1)}" style="fill:none;stroke:var(--line2)" stroke-dasharray="3 4"/>`).join('')}
  <line x1="${c}" y1="${c-maxPx-6}" x2="${c}" y2="${c+maxPx+6}" style="stroke:var(--line)"/><line x1="${c-maxPx-6}" y1="${c}" x2="${c+maxPx+6}" y2="${c}" style="stroke:var(--line)"/>
  <text x="${c}" y="${c-maxPx+2}" text-anchor="middle" font-size="9" style="fill:var(--t3)">N</text>
  <circle cx="${c}" cy="${c}" r="${rPx.toFixed(1)}" style="fill:color-mix(in srgb,${dist==null?'var(--b)':'var(--ok)'} 14%,transparent);stroke:${dist==null?'var(--b)':'var(--ok)'}" stroke-width="1.5"/>
  <rect x="${c-6}" y="${c-6}" width="12" height="12" rx="3" style="fill:var(--b)"/>
  ${pos?`<circle cx="${(c+ux).toFixed(1)}" cy="${(c+uy).toFixed(1)}" r="${acc.toFixed(1)}" style="fill:color-mix(in srgb,${col} 12%,transparent);stroke:${col}" stroke-opacity=".4"/>
  <line x1="${c}" y1="${c}" x2="${(c+ux).toFixed(1)}" y2="${(c+uy).toFixed(1)}" style="stroke:${col}" stroke-dasharray="4 3" stroke-width="1.2"/>
  <circle cx="${(c+ux).toFixed(1)}" cy="${(c+uy).toFixed(1)}" r="7" style="fill:${col};stroke:#fff" stroke-width="2.5"><animate attributeName="r" values="6;8;6" dur="1.6s" repeatCount="indefinite"/></circle>`:''}
  </svg>
  <div class="row small muted" style="justify-content:center;gap:16px;margin-top:6px;flex-wrap:wrap">
   <span><i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:var(--b);vertical-align:-1px"></i> ${esc(o.name)}</span>
   <span>${T('radius','Радиус')}: ${o.radius} м</span>
   ${pos?`<span><i style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${col};vertical-align:-1px"></i> ${T('you','Вы')}: ${fmtDist(dist)}</span><span>${T('acc','Точность')}: ±${pos.accuracy} м</span>`:''}
  </div>`}

/* ---------- WebAuthn (Face ID / Touch ID / fingerprint) ---------- */
const b64u=buf=>{const b=new Uint8Array(buf);let s='';for(let i=0;i<b.length;i++)s+=String.fromCharCode(b[i]);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
const fromB64u=s=>{s=String(s).replace(/-/g,'+').replace(/_/g,'/');while(s.length%4)s+='=';return Uint8Array.from(atob(s),c=>c.charCodeAt(0))};
const rnd=n=>crypto.getRandomValues(new Uint8Array(n));
const uidBytes=u=>{const h=String(u||'').replace(/-/g,'');return /^[0-9a-f]{32}$/i.test(h)?Uint8Array.from(h.match(/../g).map(x=>parseInt(x,16))):new TextEncoder().encode(String(u))};
const shortUA=()=>{const u=navigator.userAgent;const dev=/iPhone/.test(u)?'iPhone':/iPad/.test(u)?'iPad':/Android/.test(u)?'Android':/Mac/.test(u)?'Mac':/Windows/.test(u)?'Windows':/Linux/.test(u)?'Linux':'Device';
  const br=/Edg\//.test(u)?'Edge':/CriOS|Chrome\//.test(u)?'Chrome':/FxiOS|Firefox\//.test(u)?'Firefox':/Safari\//.test(u)?'Safari':'';return (dev+' '+br).trim()};
const myCreds=()=>((HR.me&&Array.isArray(HR.me.webauthn))?HR.me.webauthn:[]).filter(c=>c&&c.id&&(!c.rp||c.rp===location.hostname));
function bioErr(e){const n=e&&e.name;
  if(n==='NotAllowedError')return T('bio_cancel','Проверка отменена или время истекло. Если Face ID подключён на другом устройстве — подключите это устройство.');
  if(n==='InvalidStateError')return T('bio_exists','Это устройство уже подключено.');
  if(n==='SecurityError')return T('bio_sec','Домен сайта не поддерживает биометрическую проверку (нужен HTTPS).');
  if(n==='NotSupportedError')return T('bio_ns','Устройство не поддерживает биометрическую проверку.');
  return (e&&e.message)||String(e)}
HR.bio={
  async supported(){try{return !!(window.isSecureContext&&window.PublicKeyCredential&&navigator.credentials&&PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable&&await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())}catch(e){return false}},
  credentials:myCreds,
  async register(){
    const ex=myCreds();
    const cred=await navigator.credentials.create({publicKey:{challenge:rnd(32),rp:{name:'Alfajr HR',id:location.hostname},
      user:{id:uidBytes(HR.uid),name:(HR.me&&(HR.me.phone||HR.me.email))||HR.uid,displayName:HR.name(HR.me)},
      pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],timeout:60000,attestation:'none',
      excludeCredentials:ex.map(c=>({type:'public-key',id:fromB64u(c.id)})),
      authenticatorSelection:{authenticatorAttachment:'platform',userVerification:'required',residentKey:'preferred'}}});
    if(!cred)throw new Error(T('bio_fail','Не удалось создать ключ'));
    const entry={id:b64u(cred.rawId),created:new Date().toISOString(),device:shortUA(),rp:location.hostname};
    const all=((HR.me&&Array.isArray(HR.me.webauthn))?HR.me.webauthn:[]).concat([entry]);
    const{error}=await HR.db.from('hr_profiles').update({webauthn:all}).eq('id',HR.uid);if(error)throw error;
    HR.me.webauthn=all;HR.audit('bio.register','hr_profiles',HR.uid,{device:entry.device});return entry},
  async verify(){
    const cs=myCreds();if(!cs.length){const e=new Error(T('bio_noreg','Face ID не подключён'));e.name='NoCredential';throw e}
    const a=await navigator.credentials.get({publicKey:{challenge:rnd(32),rpId:location.hostname,timeout:60000,userVerification:'required',
      allowCredentials:cs.map(c=>({type:'public-key',id:fromB64u(c.id),transports:['internal','hybrid']}))}});
    if(!a)throw new Error(T('bio_fail2','Проверка не пройдена'));
    let uv=true;try{const ad=new Uint8Array(a.response.authenticatorData);uv=!!(ad[32]&4)}catch(e){}
    if(!uv){const e=new Error(T('bio_nouv','Устройство не подтвердило биометрию пользователя'));throw e}
    return{ok:true,id:b64u(a.rawId)}},
  async remove(id){const all=((HR.me&&HR.me.webauthn)||[]).filter(c=>c.id!==id);
    const{error}=await HR.db.from('hr_profiles').update({webauthn:all}).eq('id',HR.uid);if(error)throw error;HR.me.webauthn=all;HR.audit('bio.remove','hr_profiles',HR.uid,{})}
};

/* ---------- own today record ---------- */
async function myToday(){const{data,error}=await HR.db.from('hr_attendance').select('*').eq('employee_id',HR.uid).eq('date',HR.today()).maybeSingle();if(error)throw error;return data}

/* ---------- check-in / check-out flow (sheet) ---------- */
const STEP_LBL={checking:['Location checking',''],outside:['Outside office radius','bad'],within:['Within office radius','ok'],identity:['Identity verification','info'],confirmed:['Attendance confirmed','ok'],late:['Late arrival','warn'],failed:['Verification failed','bad'],saving:['Saving','info']};
function flow(mode,rec,onDone){
  const sh=HR.ui.sheet('<div data-attflow></div>');const root=sh.el.querySelector('[data-attflow]')||sh.el;
  const S={mode,rec,office:null,settings:{},pos:null,dist:null,bioSup:false,step:0,changed:false};
  const steps=mode==='in'?[T('step_loc','Местоположение'),T('step_id','Личность'),T('step_rec','Запись')]:[T('step_loc','Местоположение'),T('step_rec','Запись')];
  const head=st=>{const x=STEP_LBL[st]||[st,''];return `<div class="small" style="letter-spacing:.2em;font-weight:700;color:var(--gold)">ATTENDANCE</div>
    <h2 style="margin:2px 0 10px">${mode==='in'?esc(T('in_btn','Я пришёл на работу')):esc(T('out_btn','Я ухожу с работы'))}</h2>
    <div class="row wrap" style="gap:6px;margin-bottom:12px">${steps.map((l,i)=>`<span class="badge ${i<S.step?'ok':i===S.step?'brand':''}">${i<S.step?HR.icon('check',12):(i+1)+'.'} ${esc(l)}</span>`).join('')}</div>
    <div class="row" style="margin-bottom:12px">${HR.ui.badge(x[0],x[1])}</div>`};
  const draw=(st,body,acts)=>{root.innerHTML=head(st)+body+(acts?`<div class="acts" style="flex-wrap:wrap">${acts}</div>`:'');
    root.querySelectorAll('[data-a]').forEach(b=>b.onclick=()=>act(b.dataset.a,b))};
  const close=()=>{sh.close();if(S.changed){if(onDone)onDone();HR.refresh()}};
  const posBlock=()=>`<div class="card" style="padding:12px;margin-bottom:12px">${radar(S.office,S.pos)}
    <div class="grid g3 mt" style="gap:8px;grid-template-columns:repeat(3,1fr)">
     <div class="tc"><div class="small muted">${T('dist','Расстояние')}</div><b>${fmtDist(S.dist)}</b></div>
     <div class="tc"><div class="small muted">${T('radius','Радиус')}</div><b>${S.office.radius} м</b></div>
     <div class="tc"><div class="small muted">${T('acc','Точность')}</div><b>±${S.pos.accuracy} м</b></div></div></div>`;
  const fail=(msg,retry,extra)=>draw('failed',`<p style="margin:0 0 6px">${esc(msg)}</p>`,(extra||'')+`<button class="btn" data-a="close">${T('close','Закрыть')}</button>${retry?`<button class="btn primary" data-a="${retry}">${HR.icon('refresh',16)} ${T('retry','Повторить')}</button>`:''}`);

  async function locate(){S.step=0;
    draw('checking',`<p class="muted" style="margin:0">${T('locating','Определяем ваше местоположение. Разрешите доступ к геолокации, если браузер спросит.')}</p>${HR.ui.skeleton(3)}`);
    try{if(!S.office){const r=await pickOffice(S.rec&&S.rec.office_id);S.office=r.office;S.settings=r.settings;S.bioSup=await HR.bio.supported()}}catch(e){return fail(e.message,'locate')}
    if(!S.office)return fail(T('no_office','Офис не назначен. Обратитесь к администратору.'),null);
    try{S.pos=await geo()}catch(e){return fail(e.message,'locate')}
    S.dist=hav(S.office.lat,S.office.lng,S.pos.lat,S.pos.lng);
    const lowAcc=S.pos.accuracy>S.office.radius;
    if(S.dist>S.office.radius){
      draw('outside',posBlock()+`<p style="margin:0 0 6px"><b>${T('outside_t','Вы вне радиуса офиса.')}</b> ${esc(T('outside_d','Отметка возможна только в радиусе'))} ${S.office.radius} м ${esc(T('from','от'))} «${esc(S.office.name)}».</p>${lowAcc?`<p class="small muted" style="margin:0">${T('lowacc','Низкая точность GPS. Включите точную геолокацию, выйдите ближе к окну и повторите.')}</p>`:''}`,
        `<button class="btn" data-a="close">${T('close','Закрыть')}</button><button class="btn primary" data-a="locate">${HR.icon('refresh',16)} ${T('recheck','Проверить снова')}</button>`);
      return}
    draw('within',posBlock()+`<p style="margin:0">${T('within_d','Вы находитесь в радиусе офиса')} «${esc(S.office.name)}». ${T('confirm_q','Подтвердите местоположение.')}</p>${lowAcc?`<p class="small muted">${T('lowacc2','Точность GPS ниже радиуса офиса — сервер всё равно проверит координаты.')}</p>`:''}`,
      `<button class="btn" data-a="close">${T('cancel','Отмена')}</button><button class="btn primary" data-a="${mode==='in'?'identity':'saveOut'}">${HR.icon('check',16)} ${T('confirm_loc','Подтвердить местоположение')}</button>`)}

  function identity(note){S.step=1;
    const creds=myCreds(),req=S.settings.bio_required!==false,fallback=!S.bioSup||!req;
    const honest=`<p class="small muted" style="margin:10px 0 0">${HR.icon('shield',14)} ${T('honest','Проверка Face ID / Touch ID / отпечатка выполняется на вашем устройстве. Биометрические данные не передаются и не хранятся в приложении. Сервер пока не проверяет криптографическую подпись — фиксируется факт успешной проверки на устройстве.')}</p>`;
    const nt=note?`<p style="margin:0 0 8px;color:var(--bad)">${esc(note)}</p>`:'';
    if(!S.bioSup){
      draw('identity',nt+`<p style="margin:0">${T('bio_unsup','Биометрическая проверка недоступна на этом устройстве или в этом браузере. Отметка будет сохранена только по GPS (без Face ID).')}</p>`+honest,
        `<button class="btn" data-a="close">${T('cancel','Отмена')}</button><button class="btn primary" data-a="saveGps">${T('save_gps','Отметиться по GPS')}</button>`);return}
    if(!creds.length){
      draw('identity',nt+`<p style="margin:0">${T('bio_first','Face ID ещё не подключён на этом устройстве. Подключите его один раз — дальше проверка займёт секунду.')}</p>`+honest,
        `<button class="btn" data-a="close">${T('cancel','Отмена')}</button>${fallback?`<button class="btn" data-a="saveGps">${T('no_bio','Без Face ID')}</button>`:''}<button class="btn primary" data-a="register">${HR.icon('shield',16)} ${T('bio_connect','Подключить Face ID')}</button>`);return}
    draw('identity',nt+`<p style="margin:0">${T('bio_go','Подтвердите личность с помощью Face ID / Touch ID / отпечатка пальца.')}</p>`+honest,
      `<button class="btn" data-a="close">${T('cancel','Отмена')}</button>${fallback?`<button class="btn" data-a="saveGps">${T('no_bio','Без Face ID')}</button>`:''}<button class="btn sm ghost" data-a="register">${T('bio_this','Подключить это устройство')}</button><button class="btn primary" data-a="verify">${HR.icon('shield',16)} ${T('bio_verify','Подтвердить Face ID')}</button>`)}

  function bioFailed(e){const allow=!S.bioSup||S.settings.bio_required===false;
    fail(bioErr(e),'verify',`${allow?`<button class="btn" data-a="saveGps">${T('no_bio','Без Face ID')}</button>`:''}<button class="btn" data-a="register">${T('bio_this','Подключить это устройство')}</button>`)}

  async function saveIn(bio){S.step=mode==='in'?2:1;draw('saving',`<p class="muted" style="margin:0">${T('saving','Сохраняем отметку…')}</p>${HR.ui.skeleton(2)}`);
    const{data,error}=await HR.db.from('hr_attendance').insert({employee_id:HR.uid,office_id:S.office.id,lat:S.pos.lat,lng:S.pos.lng,accuracy:S.pos.accuracy,bio_verified:!!bio,method:bio?'gps+bio':'gps'}).select().single();
    if(error)return fail(trigMsg(error),'locate');
    S.changed=true;S.step=3;const r=data,late=(r.late_min||0)>0,nm=HR.name(HR.me);
    HR.audit('attendance.check_in','hr_attendance',r.id,{distance_m:r.distance_m,bio:!!bio,late_min:r.late_min});
    if(late)HR.notifyAdmins('late',T('n_late','Сотрудник опоздал'),`${nm}: ${T('n_late_b','опоздание')} ${HR.fmt.min(r.late_min)}, ${T('n_in','приход')} ${HR.fmt.time(r.check_in)}`,'#/attendance');
    else HR.notifyAdmins('attendance',T('n_in_t','Сотрудник пришёл'),`${nm}: ${T('n_in','приход')} ${HR.fmt.time(r.check_in)}, ${fmtDist(r.distance_m)} ${T('n_from','от офиса')}`,'#/attendance');
    const li=(ok,t)=>`<div class="it"><span style="color:var(${ok?'--ok':'--t3'})">${HR.icon(ok?'check':'x',18)}</span><div class="m"><b>${esc(t)}</b></div></div>`;
    draw(late?'late':'confirmed',`<div class="tc" style="padding:6px 0 4px"><div style="width:64px;height:64px;border-radius:50%;margin:0 auto 10px;display:grid;place-items:center;background:var(${late?'--warnS':'--okS'});color:var(${late?'--warn':'--ok'})">${HR.icon('check',32)}</div>
      <h2 style="margin:0">You're officially at work!</h2>
      <div style="font-size:15px;margin-top:6px">${T('in_time','Время прихода')}: <b>${HR.fmt.time(r.check_in)}</b></div>
      ${late?`<div class="mt">${HR.ui.badge('Late arrival · '+HR.fmt.min(r.late_min),'warn')}</div>`:''}</div>
      <div class="list mt">${li(true,'Location verified · '+fmtDist(r.distance_m))}${li(!!bio,bio?'Identity verified':T('id_skip','Identity: без Face ID (только GPS)'))}${li(true,'Attendance successfully recorded.')}</div>`,
      `<button class="btn primary block" data-a="close">${T('done','Готово')}</button>`)}

  async function saveOut(){S.step=1;draw('saving',`<p class="muted" style="margin:0">${T('saving_out','Сохраняем уход…')}</p>${HR.ui.skeleton(2)}`);
    const{data,error}=await HR.db.from('hr_attendance').update({lat:S.pos.lat,lng:S.pos.lng,accuracy:S.pos.accuracy}).eq('id',S.rec.id).select().single();
    if(error)return fail(trigMsg(error),'locate');
    S.changed=true;S.step=2;HR.audit('attendance.check_out','hr_attendance',data.id,{worked_min:data.worked_min,distance_m:data.distance_m});
    draw('confirmed',`<div class="tc" style="padding:6px 0 4px"><div style="width:64px;height:64px;border-radius:50%;margin:0 auto 10px;display:grid;place-items:center;background:var(--okS);color:var(--ok)">${HR.icon('check',32)}</div>
      <h2 style="margin:0">${T('bye','Хорошего вечера!')}</h2><div class="muted">${T('out_saved','Уход отмечен')}</div></div>
      <div class="grid g3 mt" style="grid-template-columns:repeat(3,1fr);gap:8px">
       <div class="tc"><div class="small muted">${T('in','Приход')}</div><b>${HR.fmt.time(data.check_in)}</b></div>
       <div class="tc"><div class="small muted">${T('out','Уход')}</div><b>${HR.fmt.time(data.check_out)}</b></div>
       <div class="tc"><div class="small muted">${T('worked','Отработано')}</div><b>${HR.fmt.min(data.worked_min)}</b></div></div>
      <div class="row mt" style="justify-content:center">${stBadge(data.status)}</div>`,
      `<button class="btn primary block" data-a="close">${T('done','Готово')}</button>`)}

  async function act(a,btn){
    if(a==='close')return close();
    if(a==='locate')return locate();
    if(a==='identity')return identity();
    if(a==='saveOut')return saveOut();
    if(a==='saveGps')return saveIn(false);
    if(a==='verify'){btn.disabled=true;try{await HR.bio.verify();return saveIn(true)}catch(e){return bioFailed(e)}}
    if(a==='register'){btn.disabled=true;try{await HR.bio.register();HR.ui.toast(T('bio_ok','Face ID подключён'),'ok');return saveIn(true)}catch(e){return identity(bioErr(e))}}
  }
  locate();
}

/* ---------- Attendance card (embedded in employee dashboard) ---------- */
HR.attendanceCard=async function(el){
  if(!el)return;el.innerHTML=HR.ui.card(HR.ui.skeleton(3),{title:T('title','Attendance')});
  let rec,office;try{[rec,{office}]=await Promise.all([myToday(),pickOffice()])}catch(e){el.innerHTML=HR.ui.card(HR.ui.empty(T('err_load','Не удалось загрузить'),esc(e.message)),{title:'Attendance'});return}
  const sc=schedOf(HR.me,office),nl=HR.nowLocal(),workday=sc.days.includes(nl.weekday);
  let body='',btn='';
  const cell=(l,v)=>`<div><div class="small muted">${esc(l)}</div><b style="font-size:20px">${v}</b></div>`;
  if(!rec){
    body=`<div class="row wrap">${HR.ui.badge(T('not_in','Не отмечен'),workday&&nl.minutes>tmin(sc.start)?'warn':'')}<span class="small muted">${workday?T('start_at','Начало работы')+': '+sc.start:T('dayoff','Сегодня выходной по графику')}</span></div>
     <div class="small muted mt">${office?HR.icon('map',14)+' '+esc(office.name)+' · '+T('radius','радиус')+' '+office.radius+' м':esc(T('no_office','Офис не назначен. Обратитесь к администратору.'))}</div>`;
    btn=`<button class="btn hero block mt" data-att="in">${HR.icon('map',20)} ${esc(T('in_btn','Я пришёл на работу'))}</button>`;
  }else if(!rec.check_in){
    body=`<div class="row wrap">${stBadge(rec.status)}${rec.note?`<span class="small muted">${esc(rec.note)}</span>`:''}</div><p class="small muted">${T('admin_rec','Запись за сегодня установлена администратором.')}</p>`;
  }else if(!rec.check_out){
    body=`<div class="row wrap">${HR.ui.badge(T('at_work','На работе'),'ok')}${rec.late_min>0?HR.ui.badge('Late arrival · '+HR.fmt.min(rec.late_min),'warn'):''}${rec.bio_verified?HR.ui.badge('Face ID','info'):HR.ui.badge('GPS','')}</div>
     <div class="grid mt" style="grid-template-columns:repeat(3,1fr);gap:10px">${cell(T('in','Приход'),HR.fmt.time(rec.check_in))}${cell(T('end_at','Конец'),sc.end)}<div><div class="small muted">${T('worked','Отработано')}</div><b style="font-size:20px" data-live="${esc(rec.check_in)}">${HR.fmt.min((Date.now()-new Date(rec.check_in))/60000)}</b></div></div>`;
    btn=`<button class="btn block mt" style="min-height:52px" data-att="out">${HR.icon('logout',18)} ${esc(T('out_btn','Я ухожу с работы'))}</button>`;
  }else{
    body=`<div class="row wrap">${HR.ui.badge(T('day_done','День завершён'),'ok')}${stBadge(rec.status)}</div>
     <div class="grid mt" style="grid-template-columns:repeat(3,1fr);gap:10px">${cell(T('in','Приход'),HR.fmt.time(rec.check_in))}${cell(T('out','Уход'),HR.fmt.time(rec.check_out))}${cell(T('worked','Отработано'),HR.fmt.min(rec.worked_min))}</div>`;
  }
  el.innerHTML=HR.ui.card(`<div class="small" style="letter-spacing:.2em;font-weight:700;color:var(--gold)">ATTENDANCE</div>
    <div class="row" style="margin:2px 0 12px"><b style="font-size:20px">${T('today','Сегодня')}, ${HR.fmt.date(HR.today())}</b><span class="right small muted">${nl.time}</span></div>${body}${btn}`,{cls:'att-card'});
  const b=el.querySelector('[data-att]');if(b)b.onclick=()=>flow(b.dataset.att,rec,()=>HR.attendanceCard(el));
  const live=el.querySelector('[data-live]');if(live){const iv=setInterval(()=>{if(!live.isConnected)return clearInterval(iv);live.textContent=HR.fmt.min((Date.now()-new Date(live.dataset.live))/60000)},30000)}
};

/* ---------- absences ---------- */
function absences(records,from,to,prof,office){const sc=schedOf(prof,office),y=HR.addDays(HR.today(),-1);
  let s=from;if(prof&&prof.start_date&&prof.start_date>s)s=prof.start_date;const e=to<y?to:y;const have=new Set(records.map(r=>r.date)),miss=[];
  let n=0;while(s<=e&&n++<800){if(sc.days.includes(HR.weekday(s))&&!have.has(s))miss.push(s);s=HR.addDays(s,1)}
  return{missing:miss,count:miss.length+records.filter(r=>r.status==='absent').length}}

const bioBadge=r=>r.method==='manual'?HR.ui.badge(T('manual','Вручную'),'info'):r.bio_verified?HR.ui.badge('Face ID','ok'):r.check_in?HR.ui.badge('GPS',''):'—';
const recStatus=r=>r.check_in&&!r.check_out&&r.date===HR.today()?`${stBadge(r.status)} ${HR.ui.badge(T('at_work','На работе'),'ok')}`:stBadge(r.status);

/* ---------- employee page ---------- */
async function employeePage(el){
  el.innerHTML=HR.ui.title({eyebrow:'ATTENDANCE',title:T('title','Посещаемость'),sub:T('sub_emp','GPS + Face ID отметка прихода и ухода')})+
   `<div data-card></div><div class="grid g4 mt" data-stats>${HR.ui.skeleton(2)}</div>
    <div class="card mt"><h3>${HR.icon('calendar',18)} ${T('history','История посещаемости')}</h3><div class="tbar" data-per>${HR.ui.period()}</div><div data-sum class="small muted" style="margin-bottom:8px"></div><div data-tbl>${HR.ui.skeleton(4)}</div></div>
    <div class="card mt" data-dev></div>`;
  HR.attendanceCard(el.querySelector('[data-card]'));
  const {office}=await pickOffice();
  // month stats
  const mr=HR.monthRange(HR.ym());
  const{data:mrecs,error:me}=await HR.db.from('hr_attendance').select('*').eq('employee_id',HR.uid).gte('date',mr.from).lte('date',mr.to);
  if(me)return err(me);
  const tr=mrecs.find(r=>r.date===HR.today()),ab=absences(mrecs,mr.from,mr.to,HR.me,office);
  const lateN=mrecs.filter(r=>r.late_min>0).length,lateSum=mrecs.reduce((a,r)=>a+(r.late_min||0),0),worked=mrecs.reduce((a,r)=>a+(r.worked_min||0),0);
  el.querySelector('[data-stats]').innerHTML=[
    HR.ui.stat(T('s_in','Приход сегодня'),tr&&tr.check_in?HR.fmt.time(tr.check_in):'—',tr&&tr.late_min>0?T('late','Опоздание')+' '+HR.fmt.min(tr.late_min):(tr&&tr.check_in?T('ontime','Вовремя'):''),tr&&tr.late_min>0?'warn':'ok'),
    HR.ui.stat(T('s_out','Уход сегодня'),tr&&tr.check_out?HR.fmt.time(tr.check_out):'—',tr&&tr.worked_min?HR.fmt.min(tr.worked_min):'', 'info'),
    HR.ui.stat(T('s_late','Опоздания за месяц'),String(lateN),lateSum?HR.fmt.min(lateSum):T('none','нет'),lateN?'warn':'ok'),
    HR.ui.stat(T('s_abs','Пропуски за месяц'),String(ab.count),T('s_hours','Отработано')+' '+HR.fmt.min(worked),ab.count?'bad':'ok')].map(h=>`<div style="display:grid">${h}</div>`).join('');
  // history
  const load=async(from,to)=>{const t=el.querySelector('[data-tbl]');t.innerHTML=HR.ui.skeleton(4);
    const{data,error}=await HR.db.from('hr_attendance').select('*').eq('employee_id',HR.uid).gte('date',from).lte('date',to).order('date',{ascending:false});
    if(error)return err(error);
    const a=absences(data,from,to,HR.me,office);
    const rows=data.concat(a.missing.map(d=>({date:d,status:'missing',virtual:true}))).sort((x,y)=>x.date<y.date?1:-1);
    const wk=data.reduce((s,r)=>s+(r.worked_min||0),0),ln=data.filter(r=>r.late_min>0).length;
    el.querySelector('[data-sum]').textContent=`${HR.fmt.date(from)} — ${HR.fmt.date(to)} · ${T('days','дней с отметкой')}: ${data.filter(r=>r.check_in).length} · ${T('s_late2','опозданий')}: ${ln} · ${T('s_abs2','пропусков')}: ${a.count} · ${T('s_hours2','отработано')}: ${HR.fmt.min(wk)}`;
    HR.ui.table(t,{rows,exportName:'attendance',empty:T('empty','Нет записей за период'),columns:[
      {key:'date',label:T('c_date','Дата'),render:r=>`${HR.fmt.date(r.date)} <span class="muted small">${WD[HR.weekday(r.date)-1][1]}</span>`,sort:r=>r.date},
      {key:'check_in',label:T('in','Приход'),render:r=>HR.fmt.time(r.check_in),sort:r=>r.check_in||''},
      {key:'check_out',label:T('out','Уход'),render:r=>HR.fmt.time(r.check_out),sort:r=>r.check_out||''},
      {key:'late_min',label:T('late','Опоздание'),render:r=>r.late_min>0?`<span style="color:var(--warn)">${HR.fmt.min(r.late_min)}</span>`:'—',sort:r=>r.late_min||0},
      {key:'worked_min',label:T('worked','Отработано'),render:r=>r.worked_min?HR.fmt.min(r.worked_min):'—',sort:r=>r.worked_min||0},
      {key:'status',label:T('c_status','Статус'),render:recStatus},
      {key:'distance_m',label:T('dist','Расстояние'),render:r=>r.distance_m!=null?fmtDist(r.distance_m):'—',sort:r=>r.distance_m||0},
      {key:'bio',label:T('c_id','Проверка'),render:bioBadge}]})};
  let cur=HR.ui.periodRange?HR.ui.periodRange('30d'):mr;HR.ui.bindPeriod(el.querySelector('[data-per]'),p=>{cur=p;load(p.from,p.to)});load(cur.from,cur.to);
  // Face ID devices
  const dev=el.querySelector('[data-dev]');
  const drawDev=async()=>{const sup=await HR.bio.supported(),cs=myCreds();
    dev.innerHTML=`<h3>${HR.icon('shield',18)} Face ID / Touch ID <span class="r">${sup?HR.ui.badge(T('bio_av','Доступно'),'ok'):HR.ui.badge(T('bio_na','Недоступно'),'')}</span></h3>
     <p class="small muted" style="margin:0 0 8px">${T('bio_info','Ключ создаётся в защищённом модуле устройства. Изображение лица и отпечатки не покидают устройство и не хранятся в приложении.')}</p>
     <div class="list">${cs.length?cs.map(c=>`<div class="it"><div class="av">${HR.icon('phone',18)}</div><div class="m"><b>${esc(c.device||'Device')}</b><span>${T('added','Подключено')} ${HR.fmt.dt(c.created)}</span></div><button class="btn sm danger" data-rm="${esc(c.id)}">${HR.icon('trash',14)}</button></div>`).join(''):`<div class="muted small">${T('bio_none','Устройства не подключены')}</div>`}</div>
     ${sup?`<button class="btn mt" data-reg>${HR.icon('plus',16)} ${T('bio_this','Подключить это устройство')}</button>`:''}`;
    const r=dev.querySelector('[data-reg]');if(r)r.onclick=async()=>{r.disabled=true;try{await HR.bio.register();HR.ui.toast(T('bio_ok','Face ID подключён'),'ok')}catch(e){HR.ui.toast(bioErr(e),'bad')}drawDev()};
    dev.querySelectorAll('[data-rm]').forEach(b=>b.onclick=async()=>{if(!await HR.ui.confirm(T('bio_rm_q','Отключить это устройство?'),{okText:T('rm','Отключить'),danger:true}))return;try{await HR.bio.remove(b.dataset.rm);drawDev()}catch(e){err(e)}})};
  drawDev();
}

/* ---------- admin page ---------- */
async function adminPage(el,ctx){
  el.innerHTML=HR.ui.title({eyebrow:'ATTENDANCE',title:T('title','Посещаемость'),sub:T('sub_adm','Контроль прихода и ухода сотрудников'),
    actions:`<button class="btn" data-a="office">${HR.icon('map',16)} ${T('office','Office Location')}</button><button class="btn" data-a="reload">${HR.icon('refresh',16)}</button><button class="btn primary" data-a="add">${HR.icon('plus',16)} ${T('add','Добавить запись')}</button>`})+
   `<div data-board>${HR.ui.skeleton(3)}</div>
    <div class="card mt"><h3>${HR.icon('list',18)} ${T('records','Записи посещаемости')}</h3>
     <div class="tbar">${HR.ui.seg('attr',[{v:'today',l:T('f_today','Сегодня')},{v:'week',l:T('f_week','Неделя')},{v:'month',l:T('f_month','Месяц')},{v:'custom',l:T('f_custom','Период')}],'today')}
      <select class="inp" data-f="emp"><option value="">${T('all_emp','Все сотрудники')}</option></select><select class="inp" data-f="dep"><option value="">${T('all_dep','Все отделы')}</option></select>
      <label class="row small" style="gap:6px"><input type="checkbox" data-f="miss" checked> ${T('show_miss','Показывать пропуски')}</label></div>
     <div class="tbar hide" data-per>${HR.ui.period()}</div><div data-sum class="small muted" style="margin-bottom:8px"></div><div data-tbl>${HR.ui.skeleton(5)}</div></div>`;
  const q=s=>el.querySelector(s);
  q('[data-a=office]').onclick=()=>HR.go('#/attendance/office');q('[data-a=reload]').onclick=()=>HR.refresh();
  let dir,depts,offices;try{[dir,depts,offices]=await Promise.all([HR.dir(),HR.depts(),HR.offices()])}catch(e){return err(e)}
  const staff=dir.filter(p=>p.role!=='camera'),active=staff.filter(p=>p.status==='active'),byId=Object.fromEntries(staff.map(p=>[p.id,p])),depName=Object.fromEntries(depts.map(d=>[d.id,d.name]));
  const st=await loadSettings();const offOf=p=>offices.find(o=>o.id===(p&&p.office_id))||offices.find(o=>o.id===st.default_office_id)||offices[0]||null;
  q('[data-f=emp]').insertAdjacentHTML('beforeend',staff.map(p=>`<option value="${p.id}">${esc(HR.name(p))}</option>`).join(''));
  q('[data-f=dep]').insertAdjacentHTML('beforeend',depts.map(d=>`<option value="${d.id}">${esc(d.name)}</option>`).join(''));
  q('[data-a=add]').onclick=()=>editRec(null,{staff:active,byId,offOf});
  if(!offices.length)q('[data-board]').insertAdjacentHTML('beforebegin',HR.ui.card(`<div class="row wrap">${HR.icon('alert',18)}<b>${T('no_off_adm','Офис ещё не настроен — сотрудники не смогут отметиться.')}</b><button class="btn sm primary right" onclick="HR.go('#/attendance/office')">${T('setup','Настроить')}</button></div>`));
  // today board
  const today=HR.today(),wdT=HR.weekday(today);
  const{data:trecs,error:te}=await HR.db.from('hr_attendance').select('*').eq('date',today);if(te)return err(te);
  const tmap=Object.fromEntries(trecs.map(r=>[r.employee_id,r]));
  const sched=active.filter(p=>schedOf(p,offOf(p)).days.includes(wdT));
  const present=trecs.filter(r=>r.check_in&&r.status==='present'),late=trecs.filter(r=>r.status==='late'),absent=trecs.filter(r=>r.status==='absent'),
    notIn=sched.filter(p=>!tmap[p.id]),nowMin=HR.nowLocal().minutes;
  const person=(p,extra)=>`<div class="it" data-emp="${p.id}" style="cursor:pointer">${HR.ui.av(p)}<div class="m"><b>${esc(HR.name(p))}</b><span>${esc(p.position||'')}${p.department_id&&depName[p.department_id]?' · '+esc(depName[p.department_id]):''}</span></div>${extra||''}</div>`;
  q('[data-board]').innerHTML=`<div class="grid g4">${[HR.ui.stat(T('b_present','Пришли вовремя'),String(present.length),T('of','из')+' '+sched.length+' '+T('sched','по графику'),'ok'),
    HR.ui.stat(T('b_late','Опоздали'),String(late.length),late.length?HR.fmt.min(late.reduce((a,r)=>a+(r.late_min||0),0))+' '+T('total','всего'):T('none','нет'),late.length?'warn':'ok'),
    HR.ui.stat(T('b_absent','Отсутствуют'),String(absent.length+trecs.filter(r=>r.status==='excused').length),T('excused','уважит.')+': '+trecs.filter(r=>r.status==='excused').length,absent.length?'bad':'info'),
    HR.ui.stat(T('b_notin','Не отметились'),String(notIn.length),T('sched_today','по графику сегодня'),notIn.length?'bad':'ok')].map(h=>`<div style="display:grid">${h}</div>`).join('')}</div>
   <div class="grid g2 mt"><div style="display:grid">${HR.ui.card(`<div class="list">${trecs.filter(r=>r.check_in).sort((a,b)=>a.check_in<b.check_in?-1:1).map(r=>byId[r.employee_id]?person(byId[r.employee_id],`<div class="tc small"><b>${HR.fmt.time(r.check_in)}</b>${r.check_out?' — '+HR.fmt.time(r.check_out):''}<div>${r.late_min>0?HR.ui.badge(HR.fmt.min(r.late_min),'warn'):HR.ui.badge(T('ontime','Вовремя'),'ok')}</div></div>`):'').join('')||`<div class="muted small">${T('nobody','Пока никто не отметился')}</div>`}</div>`,{title:T('in_office','Отметились сегодня'),right:HR.ui.badge(String(trecs.filter(r=>r.check_in).length),'brand')})}</div>
    <div style="display:grid">${HR.ui.card(`<div class="list">${notIn.map(p=>{const s=schedOf(p,offOf(p));return person(p,`<div class="tc small"><span class="muted">${T('start_at','Начало')} ${s.start}</span><div>${nowMin>tmin(s.start)?HR.ui.badge(T('not_in','Не отмечен'),'bad'):HR.ui.badge(T('waiting','Ожидается'),'')}</div></div>`)}).join('')||`<div class="muted small">${T('all_in','Все сотрудники по графику отметились')}</div>`}</div>`,{title:T('b_notin','Не отметились'),right:HR.ui.badge(String(notIn.length),notIn.length?'bad':'ok')})}</div></div>`;
  q('[data-board]').querySelectorAll('[data-emp]').forEach(x=>x.onclick=()=>{q('[data-f=emp]').value=x.dataset.emp;load();q('[data-tbl]').scrollIntoView({behavior:'smooth',block:'start'})});
  // table
  let range={from:today,to:today};
  const nl=HR.nowLocal();
  function setRange(k){if(k==='today')range={from:today,to:today};else if(k==='week')range={from:HR.addDays(today,1-nl.weekday),to:today};else if(k==='month')range=HR.monthRange(HR.ym());
    q('[data-per]').classList.toggle('hide',k!=='custom');if(k!=='custom')load()}
  HR.ui.bindSeg(el,'attr',v=>setRange(v));HR.ui.bindPeriod(q('[data-per]'),p=>{range={from:p.from,to:p.to};load()});
  ['emp','dep','miss'].forEach(k=>q(`[data-f=${k}]`).onchange=()=>load());
  async function load(){const t=q('[data-tbl]');t.innerHTML=HR.ui.skeleton(5);
    const emp=q('[data-f=emp]').value,dep=q('[data-f=dep]').value,showMiss=q('[data-f=miss]').checked;
    let qq=HR.db.from('hr_attendance').select('*').gte('date',range.from).lte('date',range.to).order('date',{ascending:false}).limit(5000);if(emp)qq=qq.eq('employee_id',emp);
    const{data,error}=await qq;if(error)return err(error);
    const inScope=p=>p&&(!emp||p.id===emp)&&(!dep||p.department_id===dep);
    let rows=data.filter(r=>inScope(byId[r.employee_id]));
    if(showMiss){const people=active.filter(inScope);people.forEach(p=>{const own=rows.filter(r=>r.employee_id===p.id);
      absences(own,range.from,range.to,p,offOf(p)).missing.forEach(d=>rows.push({employee_id:p.id,date:d,status:'missing',virtual:true}))});
      rows.sort((a,b)=>a.date<b.date?1:a.date>b.date?-1:HR.name(byId[a.employee_id]).localeCompare(HR.name(byId[b.employee_id])))}
    const real=rows.filter(r=>!r.virtual);
    q('[data-sum]').textContent=`${HR.fmt.date(range.from)} — ${HR.fmt.date(range.to)} · ${T('recs','записей')}: ${real.length} · ${T('s_late2','опозданий')}: ${real.filter(r=>r.late_min>0).length} · ${T('s_abs2','пропусков')}: ${rows.filter(r=>r.virtual||r.status==='absent').length} · ${T('s_hours2','отработано')}: ${HR.fmt.min(real.reduce((a,r)=>a+(r.worked_min||0),0))}`;
    HR.ui.table(t,{rows,search:r=>HR.name(byId[r.employee_id])+' '+(r.note||''),empty:T('empty','Нет записей за период'),
      onRow:r=>editRec(r,{staff:active,byId,offOf}),columns:[
      {key:'date',label:T('c_date','Дата'),render:r=>`${HR.fmt.date(r.date)} <span class="muted small">${WD[HR.weekday(r.date)-1][1]}</span>`,sort:r=>r.date},
      {key:'employee',label:T('c_emp','Сотрудник'),render:r=>{const p=byId[r.employee_id];return `<div class="row" style="gap:8px">${HR.ui.av(p,28)}<div><b>${esc(HR.name(p))}</b><div class="small muted">${esc(p&&depName[p.department_id]||'')}</div></div></div>`},sort:r=>HR.name(byId[r.employee_id])},
      {key:'check_in',label:T('in','Приход'),render:r=>HR.fmt.time(r.check_in),sort:r=>r.check_in||''},
      {key:'check_out',label:T('out','Уход'),render:r=>HR.fmt.time(r.check_out),sort:r=>r.check_out||''},
      {key:'late_min',label:T('late','Опоздание'),render:r=>r.late_min>0?`<span style="color:var(--warn)">${HR.fmt.min(r.late_min)}</span>`:'—',sort:r=>r.late_min||0},
      {key:'worked_min',label:T('worked','Отработано'),render:r=>r.worked_min?HR.fmt.min(r.worked_min):'—',sort:r=>r.worked_min||0},
      {key:'status',label:T('c_status','Статус'),render:r=>recStatus(r)+(r.note?`<div class="small muted">${esc(r.note)}</div>`:''),sort:r=>r.status},
      {key:'distance_m',label:T('dist','Расстояние'),render:r=>r.distance_m!=null?fmtDist(r.distance_m):'—',sort:r=>r.distance_m==null?-1:r.distance_m},
      {key:'bio',label:T('c_id','Проверка'),render:bioBadge,sort:r=>r.bio_verified?1:0}]});
    // explicit CSV export (all columns, plain values)
    if(!t.querySelector('[data-csv]')){t.insertAdjacentHTML('afterbegin',`<div class="row" style="justify-content:flex-end;margin-bottom:6px"><button class="btn sm" data-csv>${HR.icon('download',14)} CSV</button></div>`);
      t.querySelector('[data-csv]').onclick=()=>HR.ui.exportCSV(`attendance_${range.from}_${range.to}.csv`,[[T('c_date','Дата'),T('c_emp','Сотрудник'),T('c_dep','Отдел'),T('in','Приход'),T('out','Уход'),T('late','Опоздание (мин)'),T('worked','Отработано (мин)'),T('c_status','Статус'),T('dist','Расстояние (м)'),T('c_method','Метод'),'Face ID',T('c_note','Комментарий')]]
        .concat(rows.map(r=>{const p=byId[r.employee_id];return[r.date,HR.name(p),p&&depName[p.department_id]||'',hhmm(r.check_in),hhmm(r.check_out),r.late_min||0,r.worked_min||0,(STATUS[r.status]||[r.status])[0],r.distance_m==null?'':r.distance_m,r.method||'',r.bio_verified?'да':'нет',r.note||'']})))}
  }
  load();
}

/* manual correction by admin */
async function editRec(r,{staff,byId,offOf}){
  const isNew=!r||r.virtual,emp=r&&byId[r.employee_id],o=emp?offOf(emp):null;
  if(r&&!r.virtual){const p=byId[r.employee_id];
    const s=HR.ui.sheet(`<h2>${esc(HR.name(p))}</h2><div class="small muted" style="margin-bottom:10px">${HR.fmt.date(r.date)}</div>
     <div class="list">
      <div class="it"><div class="m"><b>${T('c_status','Статус')}</b></div>${recStatus(r)}</div>
      <div class="it"><div class="m"><b>${T('in','Приход')} / ${T('out','Уход')}</b></div>${HR.fmt.time(r.check_in)} — ${HR.fmt.time(r.check_out)}</div>
      <div class="it"><div class="m"><b>${T('late','Опоздание')}</b></div>${r.late_min>0?HR.fmt.min(r.late_min):'—'}</div>
      <div class="it"><div class="m"><b>${T('worked','Отработано')}</b></div>${r.worked_min?HR.fmt.min(r.worked_min):'—'}</div>
      <div class="it"><div class="m"><b>${T('dist','Расстояние')}</b><span>${r.lat!=null?`${(+r.lat).toFixed(6)}, ${(+r.lng).toFixed(6)} · ±${Math.round(r.accuracy||0)} м`:''}</span></div>${r.distance_m!=null?fmtDist(r.distance_m):'—'}</div>
      <div class="it"><div class="m"><b>${T('c_id','Проверка')}</b></div>${bioBadge(r)}</div>
      ${r.note?`<div class="it"><div class="m"><b>${T('c_note','Комментарий')}</b><span>${esc(r.note)}</span></div></div>`:''}</div>
     <div class="acts"><button class="btn danger" data-a="del">${HR.icon('trash',16)} ${T('del','Удалить')}</button><button class="btn" data-a="x">${T('close','Закрыть')}</button><button class="btn primary" data-a="edit">${HR.icon('edit',16)} ${T('edit','Изменить')}</button></div>`);
    sh(s,'x').onclick=()=>s.close();
    sh(s,'del').onclick=async()=>{if(!await HR.ui.confirm(T('del_q','Удалить запись посещаемости?'),{okText:T('del','Удалить'),danger:true}))return;
      const{error}=await HR.db.from('hr_attendance').delete().eq('id',r.id);if(error)return err(error);
      HR.audit('attendance.delete','hr_attendance',r.id,{before:r});HR.ui.toast(T('deleted','Запись удалена'),'ok');s.close();HR.refresh()};
    sh(s,'edit').onclick=()=>{s.close();form(r)};return}
  form(r);
  function sh(s,a){return s.el.querySelector(`[data-a=${a}]`)}
  async function form(r){
    const v=await HR.ui.form({title:isNew?T('add','Добавить запись'):T('correct','Корректировка посещаемости'),submit:T('save','Сохранить'),fields:[
      ...(isNew&&!r?[{name:'employee_id',label:T('c_emp','Сотрудник'),type:'select',required:true,options:staff.map(p=>({v:p.id,l:HR.name(p)}))}]:[]),
      {name:'date',label:T('c_date','Дата'),type:'date',required:true,value:(r&&r.date)||HR.today()},
      {name:'status',label:T('c_status','Статус'),type:'select',value:r&&!r.virtual?r.status:(r&&r.virtual?'excused':'auto'),options:[{v:'auto',l:T('st_auto','Авто (по времени прихода)')},{v:'present',l:'Вовремя'},{v:'late',l:'Опоздание'},{v:'absent',l:'Отсутствие'},{v:'excused',l:'Уважительная причина'},{v:'day_off',l:'Выходной'}]},
      {name:'check_in',label:T('in','Приход'),type:'time',value:r?hhmm(r.check_in):''},
      {name:'check_out',label:T('out','Уход'),type:'time',value:r?hhmm(r.check_out):''},
      {name:'late_min',label:T('late_m','Опоздание, мин'),type:'number',value:r&&!r.virtual&&r.late_min!=null?r.late_min:'',hint:T('late_hint','Оставьте пустым — рассчитается по графику')},
      {name:'note',label:T('c_note','Комментарий / причина'),type:'textarea',value:(r&&r.note)||'',required:true}]});
    if(!v)return;
    const eid=v.employee_id||r.employee_id,p=byId[eid],off=offOf(p),sc=schedOf(p,off),d=v.date;
    if(v.check_in&&v.check_out&&v.check_out<v.check_in)return HR.ui.toast(T('err_time','Уход не может быть раньше прихода'),'bad');
    const ci=toTs(d,v.check_in),co=toTs(d,v.check_out);
    let late=(v.late_min===''||v.late_min==null||isNaN(+v.late_min))?null:Math.max(0,Math.round(+v.late_min));
    if(late==null)late=ci?Math.max(0,tmin(v.check_in)-tmin(sc.start)-((off&&off.late_grace_min)||0)):0;
    let status=v.status;if(status==='auto')status=ci?(late>0?'late':'present'):'absent';
    if(status!=='late'&&status!=='present')late=0;
    const payload={employee_id:eid,date:d,check_in:ci,check_out:co,late_min:late,worked_min:ci&&co?Math.max(0,Math.round((new Date(co)-new Date(ci))/60000)):0,status,note:v.note||null};
    let res;
    if(r&&!r.virtual)res=await HR.db.from('hr_attendance').update(payload).eq('id',r.id).select().single();
    else res=await HR.db.from('hr_attendance').insert(Object.assign(payload,{method:'manual',office_id:off?off.id:null})).select().single();
    if(res.error)return HR.ui.toast(res.error.code==='23505'?T('err_dup2','Запись за этот день уже есть — откройте её в таблице.'):res.error.message,'bad');
    HR.audit(r&&!r.virtual?'attendance.correct':'attendance.manual_create','hr_attendance',res.data.id,{before:r&&!r.virtual?r:null,after:payload});
    HR.notify(eid,'attendance',T('n_corr','Посещаемость скорректирована'),`${HR.fmt.date(d)}: ${(STATUS[status]||[status])[0]}${ci?', '+v.check_in+(co?'–'+v.check_out:''):''}. ${v.note||''}`,'#/attendance');
    HR.ui.toast(T('saved','Сохранено'),'ok');HR.refresh()}
}

/* ---------- admin: office locations ---------- */
async function officePage(el){
  HR.invalidate('offices');
  let offices,st;try{[offices,st]=await Promise.all([HR.offices(),loadSettings()])}catch(e){return err(e)}
  const dir=await HR.dir().catch(()=>[]);const cnt=id=>dir.filter(p=>p.office_id===id).length,noOff=dir.filter(p=>!p.office_id).length;
  el.innerHTML=HR.ui.title({eyebrow:'ATTENDANCE',title:T('office','Office Location'),sub:T('office_sub','Координаты офиса, GPS-радиус и рабочее время'),
    actions:`<button class="btn" data-a="back">${HR.icon('clock',16)} ${T('title','Посещаемость')}</button><button class="btn primary" data-a="add">${HR.icon('plus',16)} ${T('off_add','Добавить офис')}</button>`})+
   HR.ui.card(`<div class="row wrap"><div class="m" style="flex:1;min-width:220px"><b>${T('bio_req','Требовать Face ID')}</b><div class="small muted">${T('bio_req_d','Если включено — отметка без биометрии запрещена на устройствах, где она доступна. На устройствах без поддержки Face ID/Touch ID отметка выполняется только по GPS (с пометкой).')}</div></div>
     ${HR.ui.seg('bioreq',[{v:'on',l:T('on','Вкл')},{v:'off',l:T('off','Выкл')}],st.bio_required!==false?'on':'off')}</div>`,{title:T('ver','Проверка личности')})+
   `<div class="grid g2 mt" data-list></div>`;
  el.querySelector('[data-a=back]').onclick=()=>HR.go('#/attendance');el.querySelector('[data-a=add]').onclick=()=>officeForm(null);
  HR.ui.bindSeg(el,'bioreq',async v=>{try{st=await saveSettings({bio_required:v==='on'});HR.ui.toast(v==='on'?T('bio_req_on','Face ID обязателен'):T('bio_req_off','Face ID не обязателен'),'ok')}catch(e){err(e)}});
  const L=el.querySelector('[data-list]');
  if(!offices.length){L.innerHTML=HR.ui.card(HR.ui.empty(T('off_empty','Офис не добавлен'),T('off_empty_d','Добавьте офис с координатами, чтобы сотрудники могли отмечаться.'),`<button class="btn primary" data-a="add2">${HR.icon('plus',16)} ${T('off_add','Добавить офис')}</button>`));
    L.querySelector('[data-a=add2]').onclick=()=>officeForm(null);return}
  const defId=st.default_office_id||offices[0].id;
  L.innerHTML=offices.map(o=>'<div style="display:grid">'+HR.ui.card(`${radar(o,null,200)}
    <div class="list mt">
     <div class="it"><div class="m"><b>${T('addr','Адрес')}</b><span>${esc(o.address||'—')}</span></div></div>
     <div class="it"><div class="m"><b>${T('coords','Координаты')}</b><span>${(+o.lat).toFixed(6)}, ${(+o.lng).toFixed(6)}</span></div><a class="btn sm" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${o.lat},${o.lng}">${HR.icon('map',14)}</a></div>
     <div class="it"><div class="m"><b>${T('hours','Рабочее время')}</b><span>${String(o.start_time).slice(0,5)}–${String(o.end_time).slice(0,5)} · ${(o.work_days||[]).map(d=>WD[d-1]?WD[d-1][1]:d).join(', ')}${o.late_grace_min?' · '+T('grace','допуск')+' '+o.late_grace_min+' мин':''}</span></div></div>
     <div class="it"><div class="m"><b>${T('assigned','Назначено сотрудникам')}</b><span>${cnt(o.id)}${o.id===defId&&noOff?' + '+noOff+' '+T('by_def','по умолчанию'):''}</span></div></div></div>
    <div class="row wrap mt">${o.id===defId?HR.ui.badge(T('def','Основной'),'brand'):`<button class="btn sm" data-def="${o.id}">${T('make_def','Сделать основным')}</button>`}
     <button class="btn sm" data-all="${o.id}">${HR.icon('users',14)} ${T('assign_all','Назначить всем')}</button>
     <span class="right"></span><button class="btn sm" data-ed="${o.id}">${HR.icon('edit',14)}</button><button class="btn sm danger" data-del="${o.id}">${HR.icon('trash',14)}</button></div>`,
    {title:o.name,right:HR.ui.badge(o.radius+' м','info')})+'</div>').join('');
  const find=id=>offices.find(o=>o.id===id);
  L.querySelectorAll('[data-ed]').forEach(b=>b.onclick=()=>officeForm(find(b.dataset.ed)));
  L.querySelectorAll('[data-def]').forEach(b=>b.onclick=async()=>{try{await saveSettings({default_office_id:b.dataset.def});HR.ui.toast(T('saved','Сохранено'),'ok');HR.refresh()}catch(e){err(e)}});
  L.querySelectorAll('[data-all]').forEach(b=>b.onclick=async()=>{const o=find(b.dataset.all);
    if(!await HR.ui.confirm(`${T('assign_q','Назначить офис')} «${o.name}» ${T('assign_q2','всем сотрудникам?')}`,{okText:T('assign','Назначить')}))return;
    const{error}=await HR.db.from('hr_profiles').update({office_id:o.id}).neq('role','camera');if(error)return err(error);
    await saveSettings({default_office_id:o.id}).catch(()=>{});
    HR.audit('office.assign_all','hr_office_locations',o.id,{});HR.invalidate('dir');if(HR.me)HR.me.office_id=o.id;HR.ui.toast(T('assigned_ok','Офис назначен всем сотрудникам'),'ok');HR.refresh()});
  L.querySelectorAll('[data-del]').forEach(b=>b.onclick=async()=>{const o=find(b.dataset.del);
    if(!await HR.ui.confirm(`${T('del_off','Удалить офис')} «${o.name}»? ${T('del_off2','Записи посещаемости сохранятся, у сотрудников офис будет снят.')}`,{okText:T('del','Удалить'),danger:true}))return;
    const{error}=await HR.db.from('hr_office_locations').delete().eq('id',o.id);if(error)return err(error);
    if(st.default_office_id===o.id)await saveSettings({default_office_id:null}).catch(()=>{});
    HR.audit('office.delete','hr_office_locations',o.id,{before:o});HR.invalidate('offices');HR.invalidate('dir');HR.ui.toast(T('deleted','Удалено'),'ok');HR.refresh()});
}

function officeForm(o){
  const v=o||{name:'',address:'',lat:'',lng:'',radius:30,work_days:[1,2,3,4,5,6],start_time:'09:00',end_time:'18:00',late_grace_min:0};
  const f=(n,l,inner)=>`<label class="field"><span>${esc(l)}</span>${inner}</label>`;
  const s=HR.ui.sheet(`<h2>${o?T('off_edit','Редактировать офис'):T('off_add','Добавить офис')}</h2>
   ${f('name',T('off_name','Название офиса'),`<input class="inp" name="name" required value="${esc(v.name)}" placeholder="Alfajr — главный офис">`)}
   ${f('address',T('addr','Адрес'),`<input class="inp" name="address" value="${esc(v.address||'')}">`)}
   <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">${f('lat',T('lat','Широта'),`<input class="inp" name="lat" inputmode="decimal" value="${esc(v.lat)}" placeholder="41.311081">`)}${f('lng',T('lng','Долгота'),`<input class="inp" name="lng" inputmode="decimal" value="${esc(v.lng)}" placeholder="69.240562">`)}</div>
   <div class="row wrap" style="margin:-4px 0 12px"><button class="btn sm" data-a="me">${HR.icon('map',14)} ${T('my_pos','Моя позиция')}</button><span class="small muted" data-geo></span></div>
   <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">${f('radius',T('radius_m','GPS-радиус, м'),`<input class="inp" type="number" min="5" max="5000" name="radius" value="${esc(v.radius)}">`)}${f('grace',T('grace_m','Допуск опоздания, мин'),`<input class="inp" type="number" min="0" max="240" name="late_grace_min" value="${esc(v.late_grace_min||0)}">`)}</div>
   <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">${f('st',T('st_time','Начало работы'),`<input class="inp" type="time" name="start_time" value="${esc(String(v.start_time).slice(0,5))}">`)}${f('en',T('en_time','Окончание работы'),`<input class="inp" type="time" name="end_time" value="${esc(String(v.end_time).slice(0,5))}">`)}</div>
   <div class="field"><span>${T('wdays','Рабочие дни')}</span><div class="row wrap" style="gap:6px">${WD.map(([n,l])=>`<label class="badge ${(v.work_days||[]).map(Number).includes(n)?'brand':''}" style="cursor:pointer;padding:7px 12px"><input type="checkbox" name="wd" value="${n}" ${(v.work_days||[]).map(Number).includes(n)?'checked':''} style="display:none">${l}</label>`).join('')}</div></div>
   <div class="small muted" style="margin-bottom:8px">${T('sched_note','Индивидуальный график сотрудника (в профиле) имеет приоритет над временем офиса.')}</div>
   <div data-prev></div>
   <div class="acts"><button class="btn" data-a="x">${T('cancel','Отмена')}</button><button class="btn primary" data-a="save">${T('save','Сохранить')}</button></div>`);
  const E=s.el,g=n=>E.querySelector(`[name=${n}]`);let me=null;
  const prev=()=>{const lat=parseFloat(String(g('lat').value).replace(',','.')),lng=parseFloat(String(g('lng').value).replace(',','.')),r=parseInt(g('radius').value)||30;
    E.querySelector('[data-prev]').innerHTML=isFinite(lat)&&isFinite(lng)?`<div class="card" style="padding:12px;margin-bottom:8px">${radar({name:g('name').value||T('office_w','Офис'),lat,lng,radius:r},me,200)}</div>`:''};
  ['lat','lng','radius','name'].forEach(n=>g(n).addEventListener('input',prev));prev();
  E.querySelectorAll('[name=wd]').forEach(c=>c.onchange=()=>c.parentElement.classList.toggle('brand',c.checked));
  E.querySelector('[data-a=x]').onclick=()=>s.close();
  E.querySelector('[data-a=me]').onclick=async e=>{const b=e.currentTarget,info=E.querySelector('[data-geo]');b.disabled=true;info.textContent=T('locating2','Определяем…');
    try{me=await geo();g('lat').value=me.lat.toFixed(7);g('lng').value=me.lng.toFixed(7);info.textContent=`±${me.accuracy} м`+(me.accuracy>30?' · '+T('lowacc3','низкая точность, уточните координаты вручную'):'');prev()}catch(x){info.textContent='';HR.ui.toast(x.message,'bad')}b.disabled=false};
  E.querySelector('[data-a=save]').onclick=async e=>{
    const lat=parseFloat(String(g('lat').value).replace(',','.')),lng=parseFloat(String(g('lng').value).replace(',','.'));
    const days=[...E.querySelectorAll('[name=wd]:checked')].map(c=>+c.value);
    const row={name:g('name').value.trim(),address:g('address').value.trim()||null,lat,lng,radius:Math.max(5,parseInt(g('radius').value)||30),
      work_days:days,start_time:g('start_time').value||'09:00',end_time:g('end_time').value||'18:00',late_grace_min:Math.max(0,parseInt(g('late_grace_min').value)||0)};
    if(!row.name)return HR.ui.toast(T('e_name','Укажите название офиса'),'bad');
    if(!isFinite(lat)||lat<-90||lat>90||!isFinite(lng)||lng<-180||lng>180)return HR.ui.toast(T('e_coords','Укажите корректные широту и долготу'),'bad');
    if(!days.length)return HR.ui.toast(T('e_days','Выберите рабочие дни'),'bad');
    e.currentTarget.disabled=true;
    const res=o?await HR.db.from('hr_office_locations').update(row).eq('id',o.id).select().single():await HR.db.from('hr_office_locations').insert(row).select().single();
    if(res.error){e.currentTarget.disabled=false;return err(res.error)}
    HR.audit(o?'office.update':'office.create','hr_office_locations',res.data.id,{before:o||null,after:row});
    if(!o){const cur=await loadSettings();if(!cur.default_office_id)await saveSettings({default_office_id:res.data.id}).catch(()=>{})}
    HR.invalidate('offices');HR.ui.toast(T('saved','Сохранено'),'ok');s.close();HR.refresh()};
}

/* ---------- register page ---------- */
HR.register({id:'attendance',roles:['admin','employee'],render:async(el,ctx)=>{
  if(ctx.isAdmin){if(ctx.params[0]==='office')return officePage(el);return adminPage(el,ctx)}
  return employeePage(el)}});
})();

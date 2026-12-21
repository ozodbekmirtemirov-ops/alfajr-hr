(function(){'use strict';
const C=window.HR_CONFIG,TZ=C.TZ;
const HR=window.HR={pages:{},me:null,uid:null,isAdmin:false,_cache:{},lang:'ru'};
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
HR.esc=esc;
/* ---------- i18n ---------- */
const DICT={en:{},uz:{}};
HR.i18n={add(d){for(const l in d)Object.assign(DICT[l]=DICT[l]||{},d[l])}};
HR.t=(k,ru)=>HR.lang!=='ru'&&DICT[HR.lang]&&DICT[HR.lang][k]||ru||k;
HR.setLang=async l=>{HR.lang=l;try{localStorage.setItem('hr_lang',l)}catch(e){}if(HR.uid)await HR.db.from('hr_profiles').update({lang:l}).eq('id',HR.uid);renderShell();route()};
HR.setTheme=t=>{document.documentElement.dataset.theme=t==='dark'?'dark':'';try{localStorage.setItem('hr_theme',t)}catch(e){}};
HR.i18n.add({en:{nav_overview:'Overview',nav_employees:'Employees',nav_attendance:'Attendance',nav_regulations:'Regulations',nav_kpi:'KPI Performance',nav_penalties:'Penalty Management',nav_salary:'Salary & Rewards',nav_cameras:'Office AI Monitoring',nav_notifications:'Notifications',nav_reports:'Reports',nav_settings:'Settings',nav_dashboard:'My Dashboard',nav_my_regulations:'My Regulations',nav_my_kpi:'My KPI',nav_my_salary:'My Salary',nav_my_reports:'My Reports',nav_profile:'Profile',login_title:'Sign in',phone:'Phone number',password:'Password',signin:'Sign in',logout:'Log out',more:'More'},
uz:{nav_overview:'Umumiy',nav_employees:'Xodimlar',nav_attendance:'Davomat',nav_regulations:'Reglamentlar',nav_kpi:'KPI',nav_penalties:'Jarimalar',nav_salary:'Maosh va mukofot',nav_cameras:'Kameralar AI',nav_notifications:'Bildirishnomalar',nav_reports:'Hisobotlar',nav_settings:'Sozlamalar',nav_dashboard:'Mening panelim',nav_my_regulations:'Reglamentim',nav_my_kpi:'Mening KPI',nav_my_salary:'Maoshim',nav_my_reports:'Hisobotlarim',nav_profile:'Profil',login_title:'Kirish',phone:'Telefon raqami',password:'Parol',signin:'Kirish',logout:'Chiqish',more:'Yana'}});
/* ---------- icons ---------- */
const IC={home:'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',users:'M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 20v-1a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',clock:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',list:'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',target:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',alert:'M12 3l10 18H2zM12 10v5M12 18h.01',wallet:'M3 7h18v13H3zM3 7l3-4h12l3 4M16 14h2',camera:'M3 8h4l2-3h6l2 3h4v12H3zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8',bell:'M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',file:'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5',gear:'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4',user:'M20 21v-1a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v1M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',check:'M5 12l5 5L20 7',x:'M6 6l12 12M18 6L6 18',plus:'M12 5v14M5 12h14',search:'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5',download:'M12 3v12M7 10l5 5 5-5M4 21h16',map:'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4',shield:'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',trend:'M3 17l6-6 4 4 8-8M15 7h6v6',calendar:'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4',eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6',edit:'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',trash:'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14',chevron:'M9 6l6 6-6 6',logout:'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',sparkle:'M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z',phone:'M7 2h10v20H7zM11 18h2',refresh:'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',grid:'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7'};
HR.icon=(n,s=20)=>`<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${IC[n]||IC.grid}"/></svg>`;
/* ---------- dates & formatting ---------- */
const parts=d=>Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',weekday:'short'}).formatToParts(d).map(x=>[x.type,x.value]));
HR.nowLocal=()=>{const p=parts(new Date());return{date:`${p.year}-${p.month}-${p.day}`,time:`${p.hour}:${p.minute}`,minutes:+p.hour*60+ +p.minute,weekday:['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].indexOf(p.weekday)+1}};
HR.today=()=>HR.nowLocal().date;HR.ym=()=>HR.today().slice(0,7);
const D=s=>new Date(s+'T00:00:00Z'),S=d=>d.toISOString().slice(0,10);
HR.addDays=(s,n)=>{const d=D(s);d.setUTCDate(d.getUTCDate()+n);return S(d)};
HR.daysBetween=(a,b)=>Math.round((D(b)-D(a))/864e5);
HR.weekday=s=>{const w=D(s).getUTCDay();return w===0?7:w};
HR.monthRange=ym=>{const[y,m]=ym.split('-').map(Number);return{from:`${ym}-01`,to:S(new Date(Date.UTC(y,m,0)))}};
HR.weeksOfMonth=ym=>{const{from,to}=HR.monthRange(ym),out=[];let s=from,n=1;while(s<=to){let e=HR.addDays(s,7-HR.weekday(s));if(e>to)e=to;out.push({n:n++,from:s,to:e});s=HR.addDays(e,1)}return out};
const loc=()=>HR.lang==='en'?'en-GB':HR.lang==='uz'?'uz-UZ':'ru-RU';
HR.fmt={money:n=>'$'+(Math.round((+n||0)*100)/100).toLocaleString('en-US',{minimumFractionDigits:0,maximumFractionDigits:2}),
 date:d=>d?new Date(String(d).length===10?d+'T12:00:00Z':d).toLocaleDateString(loc(),{timeZone:TZ,day:'numeric',month:'short',year:'numeric'}):'—',
 time:t=>t?new Date(t).toLocaleTimeString('ru-RU',{timeZone:TZ,hour:'2-digit',minute:'2-digit'}):'—',
 dt:t=>t?HR.fmt.date(t)+', '+HR.fmt.time(t):'—',
 min:m=>{m=Math.round(+m||0);const h=Math.floor(m/60),r=m%60;return h?`${h} ч${r?' '+r+' мин':''}`:`${r} мин`},
 pct:p=>(p==null||isNaN(p))?'—':Math.round(p)+'%',num:n=>(+n||0).toLocaleString('ru-RU')};
HR.name=p=>p?`${p.first_name||''} ${p.last_name||''}`.trim()||p.phone||'—':'—';
/* ---------- data helpers ---------- */
HR.invalidate=k=>{delete HR._cache[k]};
const cached=(k,f)=>HR._cache[k]||(HR._cache[k]=f().catch(e=>{delete HR._cache[k];throw e}));
HR.dir=()=>cached('dir',async()=>{const q=HR.isAdmin?HR.db.from('hr_profiles').select('*').neq('role','camera'):HR.db.from('hr_directory').select('*');const{data,error}=await q.order('first_name');if(error)throw error;return data});
HR.depts=()=>cached('depts',async()=>{const{data,error}=await HR.db.from('hr_departments').select('*').order('name');if(error)throw error;return data});
HR.offices=()=>cached('offices',async()=>{const{data,error}=await HR.db.from('hr_office_locations').select('*').order('created_at');if(error)throw error;return data});
HR.notify=async(uid,category,title,body,link)=>{if(!HR.isAdmin)return HR.notifyAdmins(category,title,body,link);const{error}=await HR.db.from('hr_notifications').insert({user_id:uid,category,title,body,link});if(error)console.warn(error)};
HR.notifyAdmins=async(category,title,body,link)=>{const{error}=await HR.db.rpc('hr_notify_admins',{cat:category,ttl:title,bdy:body||'',lnk:link||''});if(error)console.warn(error)};
HR.audit=async(action,entity,entityId,details)=>{try{await HR.db.from('hr_audit_logs').insert({actor_id:HR.uid,action,entity,entity_id:entityId==null?null:String(entityId),details:details||{}})}catch(e){}};
HR.ai=async(task,payload)=>{try{const{data,error}=await HR.db.functions.invoke('hr-ai',{body:{task,payload}});if(error)return{ok:false,reason:'not_configured',error:error.message};return data&&data.ok?data:{ok:false,reason:(data&&data.reason)||'error'}}catch(e){return{ok:false,reason:'not_configured'}}};
const emailOf=phone=>{let d=String(phone).replace(/\D/g,'');if(d.length===12&&d.startsWith('998'))d=d.slice(3);return d+'@'+C.EMAIL_DOMAIN};
HR.emailOf=emailOf;
HR.createUser=async({phone,password})=>{const tmp=supabase.createClient(C.SUPABASE_URL,C.SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:'hr_tmp'}});
 const{data,error}=await tmp.auth.signUp({email:emailOf(phone),password});if(error)throw new Error(error.message.includes('registered')?'Этот номер уже зарегистрирован':error.message);
 if(!data.user||!data.user.id)throw new Error('Пользователь не создан');if(data.user.identities&&data.user.identities.length===0)throw new Error('Этот номер уже зарегистрирован');return data.user.id};
/* ---------- navigation model ---------- */
const NAV={admin:[['overview','home','nav_overview','Overview'],['employees','users','nav_employees','Сотрудники'],['attendance','clock','nav_attendance','Посещаемость'],['regulations','list','nav_regulations','Регламенты'],['kpi','target','nav_kpi','KPI Performance'],['penalties','alert','nav_penalties','Штрафы'],['salary','wallet','nav_salary','Зарплата и бонусы'],['cameras','camera','nav_cameras','Камеры AI'],['notifications','bell','nav_notifications','Уведомления'],['reports','file','nav_reports','Отчёты'],['settings','gear','nav_settings','Настройки']],
 employee:[['dashboard','home','nav_dashboard','Мой дашборд'],['attendance','clock','nav_attendance','Посещаемость'],['regulations','list','nav_my_regulations','Мой регламент'],['kpi','target','nav_my_kpi','Мой KPI'],['salary','wallet','nav_my_salary','Моя зарплата'],['notifications','bell','nav_notifications','Уведомления'],['reports','file','nav_my_reports','Мои отчёты'],['profile','user','nav_profile','Профиль']]};
const DEPTS=[['hr','HR','users','HR Department','Employee Performance & Management'],['sales','Продажи','trend','Отдел продаж','Sales'],['marketing','Маркетинг','sparkle','Отдел маркетинга','Marketing'],['finance','Финансы','wallet','Финансовый отдел','Finance'],['logistics','Склад','grid','Склад и логистика','Warehouse & Logistics']];
HR.depts5=DEPTS;
HR.register=p=>{HR.pages[p.id]=p};
HR.go=h=>{if(location.hash===h)route();else location.hash=h};
HR.refresh=()=>route();
let unread=0;
function curDept(){const id=(location.hash.slice(2).split('/')[0]);if(id.startsWith('s-'))return'sales';if(id.startsWith('mk-'))return'marketing';return id==='dept'?(location.hash.slice(2).split('/')[1]||'hr'):'hr'}
function navItems(dep){if((dep||'hr')==='sales')return HR.salesNav?HR.salesNav():[];if(dep==='marketing')return HR.mkNav?HR.mkNav():[];return NAV[HR.isAdmin?'admin':'employee']}
HR.curDept=curDept;
const secItems=(dep,seg0)=>navItems(dep).map(i=>`<a href="#/${i[0]}" class="${seg0===i[0]?'on':''}" data-id="${i[0]}">${HR.icon(i[1],17)}<span>${esc(HR.t(i[2],i[3]))}</span>${i[0]==='notifications'&&unread?`<span class="cnt">${unread}</span>`:''}</a>`).join('');
function renderShell(){const n=navItems('hr'),seg0=(location.hash.slice(2).split('/')[0])||n[0][0],dep=curDept();
 $('#root').innerHTML=`<div class="app"><header class="top"><div class="brand" id="brandBtn"><div class="logo-sm"></div><div><small>ALFAJR PREMIUM BRAND</small><b id="depTitle">${esc((DEPTS.find(d=>d[0]===dep)||DEPTS[0])[3])}</b></div></div><div class="sp"></div>
 <button class="icon-btn" id="bellBtn" title="Уведомления">${HR.icon('bell')}${unread?`<span class="dot">${unread>99?'99+':unread}</span>`:''}</button>
 <button class="icon-btn" id="meBtn" title="Профиль"><span class="av" style="width:30px;height:30px;font-size:12px">${esc((HR.me.first_name||'?')[0])}</span></button></header>
 <nav class="secnav ${dep==='hr'||dep==='sales'||dep==='marketing'?'':'hide'}" id="secnav" data-dep="${dep}">${secItems(dep==='sales'||dep==='marketing'?dep:'hr',seg0)}</nav>
 <main class="main"><div id="page"></div></main></div>
 <nav class="tabs depbar">${DEPTS.map(d=>`<a href="${d[0]==='hr'?'#/'+n[0][0]:d[0]==='sales'?'#/s-dashboard':d[0]==='marketing'?'#/mk-dashboard':'#/dept/'+d[0]}" data-dep="${d[0]}" class="${dep===d[0]?'on':''}">${HR.icon(d[2])}<span>${esc(d[1])}</span></a>`).join('')}</nav>`;
 $('#bellBtn').onclick=()=>HR.go('#/notifications');
 $('#meBtn').onclick=()=>{const s=HR.ui.sheet(`<div class="row" style="margin-bottom:14px">${HR.ui.av(HR.me,48)}<div><b>${esc(HR.name(HR.me))}</b><div class="small muted">${HR.isAdmin?'Администратор':esc(HR.me.position||'Сотрудник')}</div></div></div><div class="list"><a class="it" href="#/${HR.isAdmin?'settings':'profile'}"><div class="m"><b>${HR.isAdmin?'Настройки':'Профиль'}</b></div>${HR.icon('chevron',16)}</a>${HR.isAdmin?`<a class="it" href="#/profile"><div class="m"><b>Мой профиль</b></div>${HR.icon('chevron',16)}</a>`:''}</div><button class="btn block mt" id="chkUp">${HR.icon('refresh',16)} Проверить обновления</button><div class="small muted tc" style="margin-top:6px">Версия ${esc(window.HR_VERSION||'—')}</div><button class="btn block mt" id="lo2">${HR.icon('logout',16)} ${HR.t('logout','Выйти')}</button>`);s.el.querySelectorAll('a').forEach(a=>a.addEventListener('click',()=>s.close()));s.el.querySelector('#lo2').onclick=()=>{s.close();HR.logout()};s.el.querySelector('#chkUp').onclick=()=>{s.close();HR.checkUpdate(true)}};
 $('#brandBtn').onclick=()=>HR.go('#/'+n[0][0]);}
HR.register({id:'dept',roles:['admin','employee'],render:async(el,ctx)=>{const d=DEPTS.find(x=>x[0]===ctx.params[0])||DEPTS[1];
 el.innerHTML=HR.ui.title({eyebrow:d[4].toUpperCase(),title:d[3],sub:'Отдел Alfajr Premium Brand'})+HR.ui.card(`<div class="empty" style="padding:56px 16px"><div class="logo-xl" style="margin:0 auto 18px;width:72px;height:72px"></div><b>${d[0]==='logistics'?'Учёт и остатки':'Отдел в разработке'}</b><div>${d[0]==='logistics'?'Остатки по 5 точкам, отчёты и сверка с продажами.':'Разделы отдела «'+esc(d[1])+'» появятся здесь.'}</div>${d[0]==='logistics'?'<a class="btn primary mt" href="inventory/">Открыть учёт и остатки</a>':''}</div>`)}});
function setActive(id){const dep=curDept();document.querySelectorAll('.secnav a').forEach(a=>a.classList.toggle('on',a.dataset.id===id));document.querySelectorAll('.depbar a').forEach(a=>a.classList.toggle('on',a.dataset.dep===dep));const sn=$('#secnav');if(sn){if(sn.dataset.dep!==dep&&(dep==='hr'||dep==='sales'||dep==='marketing')){sn.dataset.dep=dep;sn.innerHTML=secItems(dep,id)}sn.classList.toggle('hide',dep!=='hr'&&dep!=='sales'&&dep!=='marketing');const on=sn.querySelector('a.on');if(on)on.scrollIntoView({inline:'center',block:'nearest'})}const dt=$('#depTitle');if(dt)dt.textContent=(DEPTS.find(d=>d[0]===dep)||DEPTS[0])[3]}
async function route(){if(!HR.me)return;const tok=HR._rt=(HR._rt||0)+1;const h=location.hash.replace(/^#\/?/,''),[path,qs]=h.split('?'),segs=path.split('/').filter(Boolean),n=navItems('hr');
 let id=segs[0]||n[0][0];const page=HR.pages[id];const el=$('#page');if(!el)return;setActive(id);
 const allowed=page&&(page.roles||['admin','employee']).includes(HR.isAdmin?'admin':'employee');
 if(!page||!allowed){el.innerHTML=HR.ui.title({eyebrow:curDept()==='sales'?'SALES DEPARTMENT':'HR DEPARTMENT',title:page?'Нет доступа':'Раздел готовится'})+HR.ui.card(HR.ui.empty(page?'Нет доступа':'Скоро здесь появится этот раздел','')); return}
 el.innerHTML=HR.ui.skeleton(6);window.scrollTo(0,0);
 const ctx={params:segs.slice(1),query:Object.fromEntries(new URLSearchParams(qs||'')),me:HR.me,isAdmin:HR.isAdmin};
 try{await page.render(el,ctx)}catch(e){if(tok!==HR._rt)return;console.error(e);el.innerHTML=HR.ui.card(HR.ui.empty('Ошибка загрузки',esc(e.message||e),'<button class="btn" onclick="HR.refresh()">Повторить</button>'))}}
window.addEventListener('hashchange',route);
/* ---------- auth ---------- */
function loginView(msg){$('#root').innerHTML=`<div class="login"><div class="login-card"><div class="logo-xl" style="margin:0 auto"></div><h1>ALFAJR</h1><div class="tag">HR DEPARTMENT · EMPLOYEE PERFORMANCE & MANAGEMENT</div>
 <form class="card" id="lf" style="text-align:left;padding:22px"><label class="field"><span>${HR.t('phone','Номер телефона')}</span><input class="inp" id="lp" inputmode="tel" autocomplete="username" placeholder="954409090" required></label>
 <label class="field"><span>${HR.t('password','Пароль')}</span><input class="inp" id="lw" type="password" autocomplete="current-password" required></label>
 <div id="le" class="small" style="color:var(--bad);min-height:18px;margin-bottom:8px">${esc(msg||'')}</div><button class="btn primary block" id="lb" style="min-height:48px">${HR.t('signin','Войти')}</button></form>
 <p class="small muted" style="margin-top:16px">Закрытая система. Доступ выдаёт администратор.</p></div></div>`;
 $('#lf').onsubmit=async e=>{e.preventDefault();const b=$('#lb');b.disabled=true;b.textContent='…';
  const{error}=await HR.db.auth.signInWithPassword({email:emailOf($('#lp').value),password:$('#lw').value});
  if(error){b.disabled=false;b.textContent=HR.t('signin','Войти');$('#le').textContent=/invalid/i.test(error.message)?'Неверный номер или пароль':error.message;return}
  await afterLogin()}}
async function afterLogin(){const{data:{user}}=await HR.db.auth.getUser();if(!user){loginView();return}
 const{data:p,error}=await HR.db.from('hr_profiles').select('*').eq('id',user.id).maybeSingle();
 if(error||!p){await HR.db.auth.signOut();loginView(error?error.message:'Аккаунт не найден в системе. Обратитесь к администратору.');return}
 if(p.status!=='active'){await HR.db.auth.signOut();loginView('Аккаунт отключён администратором.');return}
 if(p.role==='camera'){await HR.db.auth.signOut();loginView('Это технический аккаунт камер.');return}
 HR.me=p;HR.uid=p.id;HR.isAdmin=p.role==='admin';HR._cache={};if(p.lang)HR.lang=p.lang;
 if(HR.salesInit)await HR.salesInit();if(HR.mkInit)await HR.mkInit();
 await loadUnread();renderShell();if(!location.hash||location.hash==='#/')location.hash='#/'+navItems()[0][0];else route();subscribe()}
HR.logout=async()=>{await HR.db.auth.signOut();HR.me=null;HR.uid=null;location.hash='';loginView()};
async function loadUnread(){const{count}=await HR.db.from('hr_notifications').select('id',{count:'exact',head:true}).eq('user_id',HR.uid).is('read_at',null);unread=count||0}
HR.updateUnread=async()=>{await loadUnread();const d=document.querySelector('#bellBtn .dot');const b=$('#bellBtn');if(b)b.innerHTML=HR.icon('bell')+(unread?`<span class="dot">${unread>99?'99+':unread}</span>`:'');document.querySelectorAll('.secnav a[data-id=notifications]').forEach(a=>{const c=a.querySelector('.cnt');if(c)c.remove();if(unread)a.insertAdjacentHTML('beforeend',`<span class="cnt">${unread}</span>`)})};
let ch;function subscribe(){if(ch)HR.db.removeChannel(ch);ch=HR.db.channel('hr-me').on('postgres_changes',{event:'INSERT',schema:'public',table:'hr_notifications',filter:'user_id=eq.'+HR.uid},p=>{HR.ui.toast(p.new.title);HR.updateUnread()}).subscribe()}

/* ---------- updates ---------- */
HR.checkUpdate=async(manual)=>{try{const v=await (await fetch('version.json?t='+Date.now(),{cache:'no-store'})).json();
 if(v.version&&window.HR_VERSION&&v.version!==window.HR_VERSION){showUpdate(v);return true}
 if(manual)HR.ui.toast('У вас последняя версия '+(window.HR_VERSION||''),'ok');return false}catch(e){if(manual)HR.ui.toast('Нет связи с сервером','bad');return false}};
HR.applyUpdate=async()=>{try{if(window.caches){for(const k of await caches.keys())await caches.delete(k)}}catch(e){}location.reload()};
function showUpdate(v){if(document.getElementById('updBar'))return;const d=document.createElement('div');d.id='updBar';d.className='updbar';
 d.innerHTML=`<div style="flex:1;min-width:0"><b>Доступно обновление ${esc(v.version)}</b><div class="small" style="opacity:.8">${esc(v.notes||'Новые функции и исправления')}</div></div><button class="btn sm" id="updGo">Обновить</button>`;
 document.body.appendChild(d);d.querySelector('#updGo').onclick=HR.applyUpdate}
setInterval(()=>HR.checkUpdate(),5*60*1000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)HR.checkUpdate()});
/* ---------- start ---------- */
HR.start=async()=>{try{HR.lang=localStorage.getItem('hr_lang')||'ru';HR.setTheme(localStorage.getItem('hr_theme')||'light')}catch(e){}
 HR.db=supabase.createClient(C.SUPABASE_URL,C.SUPABASE_ANON_KEY,{auth:{persistSession:true,autoRefreshToken:true,storageKey:'hr_auth'}});
 const{data:{session}}=await HR.db.auth.getSession();
 if(session)await afterLogin();else loginView();
 const b=$('#boot');b.classList.add('hide');setTimeout(()=>b.remove(),400);
 setTimeout(()=>HR.checkUpdate(),3000);HR.db.auth.onAuthStateChange((ev)=>{if(ev==='SIGNED_OUT'&&HR.me){HR.me=null;loginView()}})};
})();

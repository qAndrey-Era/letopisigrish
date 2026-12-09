/* Cloud archive: local-first, revision checked, originals in private storage. */
'use strict';
const Cloud = (()=>{
  const CFG='era-cloud-config-v1', OWNER='era-cloud-owner-v1', META='era-cloud-meta-v1:';
  const SDK='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
  const bucket='era-originals';
  let client=null, config=null, account=null, base=null, owner=null, busy=false, starting=false, timer=null, sdkPromise=null;
  let conflict=false;
  const get=(k)=>{try{return JSON.parse(localStorage.getItem(k))}catch{return null}};
  const put=(k,v)=>localStorage.setItem(k,JSON.stringify(v));
  const note=(msg,kind='')=>{ $('cloudStatus').textContent=msg; $('cloudStatus').dataset.kind=kind; };
  const errorText=e=>String(e?.message||e?.error_description||e||'Неизвестная ошибка');
  const checked=r=>{if(r.error)throw r.error;return r.data};
  const metaKey=()=>META+config.url+':'+account.id;
  const accountKey=()=>config.url+':'+account.id;
  function ui(){
    $('cloudLogin').hidden=!!account;
    $('cloudAccount').hidden=!account;
    $('cloudEmailView').textContent=account?.email||'';
    $('cloudSync').disabled=busy||!account;
    $('cloudLogout').disabled=busy||starting;
    $('cloudSettingsSave').disabled=busy||starting||!!account;
    $('cloudLoginBtn').disabled=busy||starting||!config;
    $('cloudConflict').hidden=!conflict||!account;
    $('cloudUseLocal').disabled=busy;
    $('cloudUseRemote').disabled=busy;
  }
  function normalize(url,key){
    const u=new URL(url.trim());
    if(u.protocol!=='https:'||!/^([a-z0-9]+)\.supabase\.co$/.test(u.hostname)||u.port||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('Введите Project URL вида https://xxxx.supabase.co.');
    key=key.trim();
    if(!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)){
      try{const p=key.split('.')[1];const decoded=JSON.parse(atob(p.replace(/-/g,'+').replace(/_/g,'/')));if(decoded.role!=='anon')throw Error();}catch{throw Error('Нужен только publishable key (или legacy anon key). Не используйте service_role или secret key.');}
    }
    return {url:u.origin,key};
  }
  async function loadSDK(){
    if(globalThis.supabase?.createClient)return;
    if(!sdkPromise)sdkPromise=new Promise((resolve,reject)=>{
      const s=document.createElement('script');s.src=SDK;s.async=true;s.crossOrigin='anonymous';
      s.onload=()=>globalThis.supabase?.createClient?resolve():reject(Error('Библиотека Supabase недоступна.'));
      s.onerror=()=>{s.remove();reject(Error('Не удалось загрузить библиотеку Supabase. Проверьте интернет.'));};document.head.append(s);
    }).catch(e=>{sdkPromise=null;throw e});
    await sdkPromise;
  }
  function selectAccount(user){
    if(account?.id===user?.id)return;
    account=user||null;conflict=false;base=null;
    if(account){owner=get(OWNER);if(owner===accountKey())base=get(metaKey());}
    ui();
  }
  async function connect(){
    if(!config||starting)return;
    if(!isSecureContext||location.protocol==='file:'){note('Облако доступно на HTTPS-сайте или localhost. Локальный режим работает.','warn');return;}
    starting=true;ui();
    try{
      if(!client){await loadSDK();client=supabase.createClient(config.url,config.key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});}
      const {session}=checked(await client.auth.getSession());
      selectAccount(session?.user||null);
      if(account){note('Подключено. Проверяем облако…');schedule(50);}else note('Настройки сохранены. Войдите в личный аккаунт.');
    }catch(e){note('Облако недоступно: '+errorText(e),'warn');}
    finally{starting=false;ui();}
  }
  async function digest(text){const bytes=new TextEncoder().encode(text);return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');}
  const hashCache=new Map();
  async function manifest(list){
    const originals=new Map(); const entries=[];
    for(const p of list){let image_hash='',mime='';
      if(p.image){mime=p.image.match(/^data:([^;]+);/)[1];image_hash=hashCache.get(p.image)||await digest(p.image);originals.set(image_hash,p.image);}
      entries.push({id:p.id,name:p.name,rating:p.rating,completed:!!p.completed,image_hash,mime});
    }
    // Не держим ссылки на удалённые изображения.
    hashCache.clear();for(const [h,src] of originals)hashCache.set(src,h);
    entries.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    return {entries,originals,sig:await digest(JSON.stringify(entries))};
  }
  async function remote(){
    const row=checked(await client.from('era_archives').select('revision,entries').eq('owner_id',account.id).maybeSingle());
    if(!row)return {rev:0,entries:[],sig:await digest('[]')};
    if(!Number.isSafeInteger(row.revision)||row.revision<1||!Array.isArray(row.entries))throw Error('Некорректная версия в облаке.');
    const entries=row.entries.map(p=>{
      if(!p||typeof p.id!=='string'||!p.id||typeof p.completed!=='boolean'||typeof p.image_hash!=='string'||typeof p.mime!=='string'||(p.image_hash&&!/^[a-f0-9]{64}$/.test(p.image_hash))||(p.image_hash&&!/^image\/(jpeg|png|webp|gif|avif|bmp)$/.test(p.mime))||(!p.image_hash&&p.mime))throw Error('Некорректная запись в облаке.');
      clean([{...p,image:''}]);return {id:p.id,name:p.name,rating:p.rating,completed:p.completed,image_hash:p.image_hash,mime:p.mime};
    }).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    if(new Set(entries.map(p=>p.id)).size!==entries.length)throw Error('Повторяющиеся записи в облаке.');
    return {rev:row.revision,entries,sig:await digest(JSON.stringify(entries))};
  }
  function path(h){return account.id+'/'+h;}
  function toDataURL(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});}
  function toBlob(src){const [head,body]=src.split(',');const raw=atob(body),arr=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)arr[i]=raw.charCodeAt(i);return new Blob([arr],{type:head.match(/^data:([^;]+);/)[1]});}
  function remember(rev,sig){
    const next={rev,sig};put(metaKey(),next);put(OWNER,accountKey());owner=accountKey();base=next;
  }
  async function push(local,r){
    const existing=new Set(r.entries.map(e=>e.image_hash));
    let i=0;const uploads=[...local.originals].filter(([h])=>!existing.has(h));
    for(const [h,src] of uploads){
      note(`Сохранение оригиналов: ${++i} / ${uploads.length}…`);
      const blob=toBlob(src);if(blob.size>52428800)throw Error('Изображение больше 50 МБ. Уменьшите размер файла или измените тариф/настройки.');
      checked(await client.storage.from(bucket).upload(path(h),blob,{contentType:blob.type,upsert:true}));
    }
    const rev=checked(await client.rpc('era_archive_commit',{expected_revision:r.rev,next_entries:local.entries}));
    if(rev===null){conflict=true;note('Облако изменилось на другом устройстве. Выберите версию.','warn');return;}
    if(!Number.isSafeInteger(rev)||rev<1)throw Error('Не получен номер сохранённой версии.');
    remember(rev,local.sig);conflict=false;note('Летопись синхронизирована · '+new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}),'ok');
  }
  async function pull(local,r,snapshot){
    const images=new Map(local.originals);const out=[];let i=0;
    for(const p of r.entries){let src='';
      if(p.image_hash){src=images.get(p.image_hash);if(!src){
        note(`Загрузка оригиналов… ${++i}`);
        const blob=checked(await client.storage.from(bucket).download(path(p.image_hash)));
        src=await toDataURL(new Blob([blob],{type:p.mime}));
        if(await digest(src)!==p.image_hash)throw Error('Контрольная сумма изображения не совпадает. Локальные данные не заменены.');
        images.set(p.image_hash,src);
      }}
      out.push({id:p.id,name:p.name,rating:p.rating,completed:p.completed,image:src});
    }
    if(products!==snapshot||saving||editing!==null||draft()){note('Есть изменения в форме. Завершите редактирование; синхронизация повторится.','warn');return;}
    if(!await persist(clean(out),false))throw Error('Не удалось сохранить полученную копию в браузере.');
    remember(r.rev,r.sig);conflict=false;note('Летопись синхронизирована · '+new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}),'ok');
  }
  function draft(){return editing!==null||imageLoading||$('name').value.trim()!==''||$('rating').value!==''||$('completed').checked||!!pendingImage;}
  async function sync(choice=''){
    if(!account||!client||busy||saving||!ready)return;
    if(!navigator.onLine){note('Без интернета · изменения остаются в браузере.','warn');return;}
    if(draft()){if(choice)note('Сначала завершите редактирование записи.','warn');return;}
    busy=true;ui();const snapshot=products;
    try{
      const {session}=checked(await client.auth.getSession());
      if(!session||session.user.id!==account.id){selectAccount(null);note('Войдите снова. Локальная копия сохранена.','warn');return;}
      const local=await manifest(snapshot),r=await remote();
      if(products!==snapshot||saving||draft())return;
      // Равные версии безопасно принять даже после сбоя записи локальной метаинформации.
      if(local.sig===r.sig){remember(r.rev,local.sig);conflict=false;note('Летопись синхронизирована · '+new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}),'ok');return;}
      if(choice==='local'){await push(local,r);return;}
      if(choice==='remote'){await pull(local,r,snapshot);return;}
      if(!base){
        if(!snapshot.length&&owner===null){await pull(local,r,snapshot);return;}
        conflict=true;note(r.rev===0?'Первое подключение: выберите, отправлять ли локальный список в облако.':'Локальная и облачная летописи различаются. Выберите версию.','warn');return;
      }
      const localChanged=local.sig!==base.sig, remoteChanged=r.rev!==base.rev;
      if(localChanged&&remoteChanged){conflict=true;note('Изменения внесены на разных устройствах. Выберите версию; автоматической перезаписи нет.','warn');return;}
      if(localChanged){await push(local,r);return;}
      if(remoteChanged){await pull(local,r,snapshot);return;}
      conflict=true;note('Версии различаются. Выберите локальную или облачную копию.','warn');
    }catch(e){note('Синхронизация не завершена: '+errorText(e)+'. Локальная копия доступна.','warn');}
    finally{busy=false;ui();if(products!==snapshot&&!conflict)schedule(1500);}
  }
  function schedule(ms=900){clearTimeout(timer);timer=setTimeout(()=>{if(account)sync();else if(config&&navigator.onLine)connect();},ms);}
  function changed(){if(account){note('Изменения сохранены в браузере · ожидают синхронизации.');schedule();}}
  function initCloud(){
    owner=get(OWNER);config=get(CFG);
    if(config){try{config=normalize(config.url,config.key);$('cloudUrl').value=config.url;$('cloudKey').value=config.key;}catch{config=null;}}
    $('cloudSettings').open=!config;
    $('cloudSettingsForm').onsubmit=async e=>{e.preventDefault();if(account||busy)return;try{const next=normalize($('cloudUrl').value,$('cloudKey').value);put(CFG,next);if(config&&(next.url!==config.url||next.key!==config.key)){location.reload();return;}config=next;$('cloudSettings').open=false;await connect();}catch(err){note(errorText(err),'warn');}finally{ui();}};
    $('cloudLoginForm').onsubmit=async e=>{e.preventDefault();if(!config||starting||busy)return;await connect();if(!client||account)return;starting=true;ui();try{const data=checked(await client.auth.signInWithPassword({email:$('cloudEmail').value.trim(),password:$('cloudPassword').value}));selectAccount(data.user);$('cloudPassword').value='';note('Вход выполнен. Проверяем версии…');schedule(50);}catch(err){note('Не удалось войти: '+errorText(err),'warn');}finally{starting=false;ui();}};
    $('cloudLogout').onclick=async()=>{if(busy||!account)return;if(!confirm('Выйти из облака? Локальная копия останется в этом браузере.'))return;starting=true;ui();try{checked(await client.auth.signOut({scope:'local'}));selectAccount(null);note('Вы вышли. Локальная копия сохранена.');}catch(e){note('Не удалось выйти: '+errorText(e),'warn');}finally{starting=false;ui();}};
    $('cloudSync').onclick=()=>sync();
    $('cloudUseLocal').onclick=()=>{if(confirm('Отправить текущую локальную летопись в облако? Облачная версия будет заменена целиком. Сначала рекомендуется экспортировать обе копии.'))sync('local');};
    $('cloudUseRemote').onclick=()=>{if(confirm('Заменить локальную летопись облачной? Перед этим рекомендуется экспортировать локальную копию.'))sync('remote');};
    window.addEventListener('online',()=>schedule(100));window.addEventListener('offline',()=>{if(account)note('Без интернета · локальный режим.','warn');});
    window.addEventListener('focus',()=>{if(account)schedule(150);});
    setInterval(()=>{if(account&&!document.hidden)sync();},30000);
    ui();if(config)connect();else note('Локальный режим. Настройте облако один раз на этом устройстве.');
    if('serviceWorker' in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('./sw.js').catch(()=>{});
  }
  async function catalog(body){
    if(!client||!config||!account)throw Error('Для поиска войдите в облачную летопись.');
    const {session}=checked(await client.auth.getSession());
    if(!session||session.user.id!==account.id)throw Error('Войдите в летопись повторно.');
    const r=await fetch(config.url+'/functions/v1/rawg-search',{method:'POST',headers:{apikey:config.key,Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
    if(!r.ok){let msg='Ошибка каталога ('+r.status+').';try{const data=await r.json();msg=data.error||data.message||msg;}catch{}throw Error(msg);}
    return body.action==='image'?await r.blob():await r.json();
  }
  return {init:initCloud,changed,catalog};
})();

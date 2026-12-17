/* Advent calendar capability: only calendar progress, never a DHP login. */
(() => {
  'use strict';
  const URL = 'https://wagutiaxsgjbtwhiiofn.supabase.co/rest/v1/advent_calendar_sessions';
  const API_KEY = 'sb_publishable_2Q9V6nKEqD2S4mk08BwwaA_QrQYSD4k';
  const FLAVORS = ['pollo','cerdo','res','pato','salmon','pavo'];
  const fresh = () => ({ratings:{},opened:[],rankTreats:[],rankFlavors:[]});
  const ids = (items, allowed) => Array.from(new Set((Array.isArray(items)?items:[]).filter(x=>allowed.includes(x))));
  const treatIds = Array.from({length:12},(_,i)=>i+1);
  function normal(s) {
    s = s && typeof s === 'object' ? s : {};
    const ratings = {};
    for(const n of treatIds) {
      const v = s.ratings?.[n];
      if(Number.isInteger(v) && v>=1 && v<=5) ratings[n]=v;
    }
    return {
      ratings,
      opened:ids([...(Array.isArray(s.opened)?s.opened:[]),...Object.keys(ratings).map(Number)],treatIds),
      rankTreats:ids(s.rankTreats,treatIds),
      rankFlavors:ids(s.rankFlavors,FLAVORS)
    };
  }
  function apply(base, ops) {
    const s=normal(base);
    for(const op of ops) {
      if(op.kind==='open' && treatIds.includes(op.n) && !s.opened.includes(op.n)) s.opened.push(op.n);
      if(op.kind==='rate' && treatIds.includes(op.n) && Number.isInteger(op.value) && op.value>=1 && op.value<=5) {
        s.ratings[op.n]=op.value;
        if(!s.opened.includes(op.n)) s.opened.push(op.n);
      }
      if(op.kind==='rankTreats') s.rankTreats=ids(op.order,treatIds);
      if(op.kind==='rankFlavors') s.rankFlavors=ids(op.order,FLAVORS);
    }
    return normal(s);
  }
  const storage={
    get(k){try{return localStorage.getItem(k)}catch{return null}},
    set(k,v){try{localStorage.setItem(k,v);return true}catch{return false}}
  };
  const rawToken=new URLSearchParams(location.hash.slice(1)).get('k');
  const validToken=k=>typeof k==='string'&&/^[0-9a-f]{64}$/.test(k);
  const remembered=storage.get('marzo-advent-2026:capability');
  const token=validToken(rawToken)?rawToken:validToken(remembered)?remembered:null;
  if(validToken(rawToken)) storage.set('marzo-advent-2026:capability',rawToken);
  const KEY='marzo-advent-2026:cache:'+(token||'local');
  let confirmed=fresh(),pending=[],state=fresh(),status=token?'Conectando con el calendario…':'Abre el enlace original para sincronizar.',busy=false,retryTimer=null,retryDelay=1500;
  try{
    const previous=JSON.parse(storage.get(KEY)||'null');
    if(previous){confirmed=normal(previous.confirmed);pending=Array.isArray(previous.pending)?previous.pending.filter(o=>o&&typeof o==='object').slice(0,500):[]}
  }catch{}
  const listeners=new Set();
  let durable=true;
  function persist(){durable=storage.set(KEY,JSON.stringify({confirmed,pending}));}
  function emit(){
    state=apply(confirmed,pending);
    for(const fn of listeners){try{fn(state,status)}catch(e){console.error('Calendar render:',e)}}
  }
  function setStatus(s){status=s;emit()}
  function scheduleRetry() {
    if(retryTimer||!token||!navigator.onLine||document.visibilityState==='hidden')return;
    retryTimer=setTimeout(()=>{retryTimer=null;sync()},retryDelay);
    retryDelay=Math.min(30000,retryDelay*2);
  }
  async function api(method,query,body) {
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),10000);
    const headers={apikey:API_KEY,'x-client-info':'marzo-calendar:'+token,Accept:'application/json'};
    if(body!==undefined){headers['Content-Type']='application/json';headers.Prefer='return=minimal'}
    try {
      const resp=await fetch(URL+query,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',referrerPolicy:'no-referrer',signal:controller.signal});
      if(!resp.ok){const err=new Error('Respuesta de guardado: '+resp.status);err.retryable=resp.status>=500||resp.status===408||resp.status===429;throw err}
      if(resp.status===204)return null;
      return await resp.json();
    } finally {clearTimeout(timer)}
  }
  async function sync(){
    if(!token||busy)return;
    busy=true;
    if(retryTimer){clearTimeout(retryTimer);retryTimer=null}
    setStatus(pending.length?'Guardando progreso…':'Conectando con el calendario…');
    try{
      for(let count=0;count<6;count++){
        const rows=await api('GET','?select=state,revision&limit=2');
        if(!Array.isArray(rows)||rows.length!==1) throw new Error('Enlace no reconocido.');
        const remote=rows[0];
        confirmed=normal(remote.state);
        persist();
        emit();
        if(!pending.length){retryDelay=1500;setStatus('✓ Progreso guardado en la nube');return}
        const batch=pending.slice();
        const desired=apply(confirmed,batch);
        await api('PATCH','?revision=eq.'+Number(remote.revision),{state:desired});
        const after=await api('GET','?select=state,revision&limit=2');
        if(!Array.isArray(after)||after.length!==1||JSON.stringify(normal(after[0].state))!==JSON.stringify(desired))continue; // verify a committed write, retry against latest revision
        confirmed=normal(after[0].state);
        pending.splice(0,batch.length);
        persist();emit();
        if(!pending.length){retryDelay=1500;setStatus('✓ Progreso guardado en la nube');return}
      }
      setStatus('Cambios pendientes de sincronizar.');scheduleRetry();
    }catch(err){
      console.warn('Sincronización del calendario:',err.message);
      setStatus(durable?'Guardado en este dispositivo · sincronización pendiente':'No se pudo guardar; conserva esta página abierta.');
      if(err.retryable!==false)scheduleRetry();
    }finally{busy=false}
  }
  function change(op){
    if(op.kind==='open'&&state.opened.includes(op.n))return;
    pending.push(op);
    // All user updates survive a close/reload, and are reconciled with cloud state before submission.
    persist();
    setStatus(token?'Guardando progreso…':durable?'Guardado en este dispositivo · abre el enlace original para sincronizar.':'No se pudo guardar en este dispositivo.');
    if(token)sync();
  }
  state=apply(confirmed,pending);
  window.MarzoCalendarStore={
    get:()=>state,change,subscribe(fn){listeners.add(fn);fn(state,status);return()=>listeners.delete(fn)},sync
  };
  addEventListener('online',()=>sync());
  addEventListener('pageshow',()=>sync());
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')sync()});
})();

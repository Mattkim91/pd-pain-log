/* 공유 저장소 (로그인 없음)
   - 저장하는 곳: Cloud Firestore REST. 문서는 rooms/{방}/d/{문서} 한 곳에만 둠
   - 링크: #p.프로젝트ID.열쇠(환자용), #t.프로젝트ID.열쇠(치료사용). # 뒤는 서버로 보내지지 않음
   - 열쇠(32바이트)에서 방 이름, 암호 열쇠, 이름표 열쇠를 만듦(HKDF). 저장소에는 방 이름과 암호문만 감. 날짜와 칸 이름도 이름표(HMAC)로 바꿈
   - 한 칸(잎)마다 따로 암호로 바꿔 저장하므로, 두 사람이 같은 날 다른 칸을 적어도 서로 지우지 않음
   - 문서 모양: {f:{k…: 암호문}, u: 서버 시각}. 암호문 안은 [경로, 값, 순서]. kdoc은 문서 이름
   앱은 전처럼 window.claude.use('db'|'user'|'downloads')로 씀 */
const PDC=(()=>{'use strict';
const KEY='pd-pain-key',DBN='pd-pain-cache',LINK=/^([pt])\.([a-z][a-z0-9-]{4,28}[a-z0-9])\.([A-Za-z0-9_-]{43})$/;
const LOCAL=/^(.+\.)?localhost$|^127\.0\.0\.1$/.test(location.hostname);
const BASE=LOCAL&&!/[?&]fs=live\b/.test(location.search)?location.origin:'https://firestore.googleapis.com'; /* 시험(localhost)에서는 가상 저장소만 씀 */
const te=new TextEncoder,td=new TextDecoder,isObj=o=>!!o&&typeof o==='object'&&!Array.isArray(o);
const bin=u=>{let s='';for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode(...u.subarray(i,i+8192));return s};
const b64=u=>btoa(bin(u)),unb=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const url64=u=>b64(u).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''),unurl=s=>unb(s.replace(/-/g,'+').replace(/_/g,'/'));
const hex=(u,n=u.length)=>[...u.subarray(0,n)].map(x=>x.toString(16).padStart(2,'0')).join('');
const err=(code,msg)=>Object.assign(new Error(msg||code),{code});

/* ---------- 링크 ---------- */
const parseKey=s=>{const m=String(s||'').trim().replace(/^.*#/,'').match(LINK);return m?{role:m[1],pid:m[2],secret:m[3]}:null};
const keyStr=k=>[k.role,k.pid,k.secret].join('.');
const loadKey=()=>{try{return parseKey(localStorage.getItem(KEY))}catch(e){return null}};
const saveKey=k=>{localStorage.setItem(KEY,keyStr(k));if(localStorage.getItem(KEY)!==keyStr(k))throw err('storage')};
const newSecret=()=>url64(crypto.getRandomValues(new Uint8Array(32)));
const linkOf=(k,role)=>location.origin+location.pathname.replace(/index\.html$/,'')+'#'+keyStr({...k,role});

/* ---------- 방: 암호와 통신 ---------- */
async function openRoom(pid,secret){
 const ikm=await crypto.subtle.importKey('raw',unurl(secret),'HKDF',false,['deriveBits','deriveKey']);
 const d=i=>({name:'HKDF',hash:'SHA-256',salt:te.encode('pd-pain-log/v1'),info:te.encode(i)});
 const rid=hex(new Uint8Array(await crypto.subtle.deriveBits(d('room'),ikm,256)));
 const enc=await crypto.subtle.deriveKey(d('enc'),ikm,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 const mac=await crypto.subtle.deriveKey(d('name'),ikm,{name:'HMAC',hash:'SHA-256',length:256},false,['sign']);
 const tag=async(p,s,n)=>p+hex(new Uint8Array(await crypto.subtle.sign('HMAC',mac,te.encode(s))),n);
 const docId=p=>tag('d',p,16),leafKey=(p,path)=>tag('k',p+'\n'+JSON.stringify(path),12);
 const seal=async(aad,v)=>{const s=te.encode(JSON.stringify(v)),b=new Uint8Array(Math.ceil(s.length/64)*64).fill(32);b.set(s); /* 길이로 내용을 짐작하지 못하게 64칸씩 채움 */
  const iv=crypto.getRandomValues(new Uint8Array(12)),c=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:te.encode(aad)},enc,b)),o=new Uint8Array(12+c.length);o.set(iv);o.set(c,12);return b64(o)};
 const open=async(aad,s)=>{const o=unb(s);return JSON.parse(td.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:o.subarray(0,12),additionalData:te.encode(aad)},enc,o.subarray(12))))};
 const root=`projects/${pid}/databases/(default)/documents`;
 async function call(path,body){
  const ac=new AbortController,tm=setTimeout(()=>ac.abort(),25000);let r,j;
  try{r=await fetch(`${BASE}/v1/${path}`,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify(body),signal:ac.signal,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});j=await r.json().catch(()=>null)}
  catch(e){throw err('unavailable')}finally{clearTimeout(tm)}
  if(r.ok&&j)return j;
  const e=(Array.isArray(j)?j[0]:j)?.error||{};
  throw err(r.status===403||r.status===401?'link':r.status===404?'no_project':r.status===429?'quota_exceeded':r.status===400?'bad_request':'unavailable',e.message)}
 return{pid,secret,rid,root,docId,leafKey,seal,open,call}}

/* ---------- 잎 <-> 기록 ---------- */
const flat=(v,p=[],o=[])=>{if(isObj(v)&&Object.keys(v).length)for(const k in v)flat(v[k],[...p,k],o);else if(v!==undefined)o.push([p,v]);return o};
const under=(a,b)=>a.length<b.length&&a.every((x,i)=>x===b[i]); /* b가 a 아래에 있는가 */
/* 앱의 merge와 같은 규칙: 적은 순서대로 놓고, 묶음(객체)은 합치고 나머지는 바꿈 */
function build(leaves){const o={};
 for(const[p,v]of Object.values(leaves).sort((a,b)=>a[2]-b[2]||a[0].length-b[0].length)){let t=o;
  for(let i=0;i<p.length-1;i++){if(!isObj(t[p[i]]))t[p[i]]={};t=t[p[i]]}
  const l=p[p.length-1];if(l===undefined)continue;if(isObj(v)&&isObj(t[l]))continue;t[l]=v}
 return o}
const tkey=t=>{const m=String(t||'').match(/^(.*?)(?:\.(\d+))?Z$/);return m?m[1]+'.'+(m[2]||'').padEnd(9,'0'):''};

/* ---------- 기기에 두는 사본: 다음에 열 때 바뀐 것만 받음 ---------- */
const idb=()=>new Promise((ok,no)=>{const r=indexedDB.open(DBN,1);r.onupgradeneeded=()=>{r.result.createObjectStore('d');r.result.createObjectStore('m')};r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);r.onblocked=()=>no(err('blocked'))});
const done=t=>new Promise((ok,no)=>{t.oncomplete=()=>ok();t.onerror=t.onabort=()=>no(t.error)});
const all=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});

function store(room){
 const docs=new Map; /* 문서 이름 -> {leaves,t,part} */
 let since='',fullAt=0,live=false,net=null,cache=null,timer=0,running=null,stopped=false,onnet=null;const subs=new Set;
 const setNet=c=>{if(c!==net){net=c;onnet?.(c)}}; /* ''=연결됨, 그 밖에는 안 되는 까닭 */
 async function loadCache(){try{cache=await idb();const t=cache.transaction(['d','m']),m=await all(t.objectStore('m').get('meta'));
   if(m?.rid!==room.rid){const w=cache.transaction(['d','m'],'readwrite');w.objectStore('d').clear();w.objectStore('m').clear();await done(w);return}
   const r=cache.transaction('d').objectStore('d'),[ks,vs]=await Promise.all([all(r.getAllKeys()),all(r.getAll())]);ks.forEach((k,i)=>docs.set(k,vs[i]));since=m.since||'';fullAt=m.fullAt||0}
  catch(e){docs.clear();since='';fullAt=0;cache=null}}
 async function saveCache(names,meta){if(!cache)return;try{const w=cache.transaction(['d','m'],'readwrite');for(const n of names)w.objectStore('d').put(docs.get(n),n);if(meta)w.objectStore('m').put({rid:room.rid,since,fullAt},'meta');await done(w)}catch(e){}}
 const snap=(p,x)=>({id:p.split('/').pop(),exists:!!x,metadata:{fromCache:!live},data:()=>x?build(x.leaves):undefined});
 const emit=s=>{try{s.cb(s.col?{metadata:{fromCache:!live},docs:[...docs].filter(([p])=>p.startsWith(s.col+'/')).map(([p,x])=>snap(p,x))}:snap(s.doc,docs.get(s.doc)))}catch(e){console.error(e)}};
 async function decode(name,fields){const id=name.split('/').pop(),f=fields?.f?.mapValue?.fields||{},leaves={};let p=null,bad=0;
  await Promise.all(Object.entries(f).map(async([k,v])=>{try{const x=await room.open(room.rid+'|'+id+'|'+k,v.bytesValue);if(k==='kdoc')p=x;else leaves[k]=x}catch(e){bad++}}));
  return p&&{p,leaves,bad}}
 /* 바뀐 문서만 받음. 서버 시각이 조금 어긋나도 빠지지 않게 2분을 겹쳐 받고, 일주일에 한 번은 모두 받음 */
 async function pull(){
  const full=!since||Date.now()-fullAt>7*864e5,from=full?null:new Date(Date.parse(since)-12e4).toISOString();
  const u={fieldPath:'u'},order=[{field:u,direction:'ASCENDING'},{field:{fieldPath:'__name__'},direction:'ASCENDING'}],LIM=200;
  let cur=null,ch=new Set,top=since;
  for(;;){
   const q={from:[{collectionId:'d'}],orderBy:order,limit:LIM};if(from)q.where={fieldFilter:{field:u,op:'GREATER_THAN_OR_EQUAL',value:{timestampValue:from}}};if(cur)q.startAt={values:cur,before:false};
   const rows=(await room.call(`${room.root}/rooms/${room.rid}:runQuery`,{structuredQuery:q})).filter(r=>r.document).map(r=>r.document);
   for(const d of rows){
    const uv=d.fields?.u?.timestampValue||'';if(tkey(uv)>tkey(top))top=uv;
    const x=await decode(d.name,d.fields);if(!x)continue;const o=docs.get(x.p),t=tkey(d.updateTime);
    if(o&&t===tkey(o.t)&&!o.part)continue;
    if(o&&t<tkey(o.t)){ /* 방금 내가 보낸 것보다 먼저 떠난 답: 내가 보낸 칸은 그대로 두고 나머지만 채움. 다음에 받을 때 바로잡힘 */
     if(o.part){const m={...x.leaves};for(const k in o.leaves)if(!m[k]||o.leaves[k][2]>=m[k][2])m[k]=o.leaves[k];for(const k of o.gone||[])if(!o.leaves[k])delete m[k];docs.set(x.p,{...o,leaves:m});ch.add(x.p)}
     continue}
    docs.set(x.p,{leaves:x.leaves,t:d.updateTime});ch.add(x.p)}
   if(rows.length<LIM)break;const l=rows[rows.length-1];cur=[l.fields.u,{referenceValue:l.name}]}
  const first=!live;live=true;since=top;if(full)fullAt=Date.now();
  await saveCache(ch,true);
  for(const s of subs)if(first||[...ch].some(p=>s.col?p.startsWith(s.col+'/'):p===s.doc))emit(s)}
 const sync=()=>running||(running=pull().then(()=>setNet(''),e=>{setNet(e.code||'unavailable');throw e}).finally(()=>{running=null}));
 let slow=0;
 function loop(){clearTimeout(timer);if(stopped||document.hidden)return;sync().then(()=>{slow=0},()=>{slow=Math.min(5,slow+1)}).finally(()=>{clearTimeout(timer);if(!stopped)timer=setTimeout(loop,15000*(1+slow))})}
 /* 있는 칸에 합쳐 적음. whole이면 이 문서의 다른 칸은 없앰 */
 async function writeOf(p,body,whole){
  const id=await room.docId(p),o=docs.get(p),old=o?.leaves||{};let n=Date.now();for(const k in old)if(old[k][2]>=n)n=old[k][2]+1;
  const put={},fields={},mask=[];for(const[path,v]of flat(body)){if(!path.length)continue;put[await room.leafKey(p,path)]=[path,v,n]}
  await Promise.all(Object.keys(put).map(async k=>{fields[k]={bytesValue:await room.seal(room.rid+'|'+id+'|'+k,put[k])};mask.push('f.'+k)}));
  fields.kdoc={bytesValue:await room.seal(room.rid+'|'+id+'|kdoc',p)};mask.push('f.kdoc');
  const gone=[];for(const k in old)if(!put[k]&&(whole||Object.values(put).some(([path,v])=>under(path,old[k][0])&&!(isObj(v))||under(old[k][0],path)))){gone.push(k);mask.push('f.'+k)}
  return{p,put,gone,w:{update:{name:`${room.root}/rooms/${room.rid}/d/${id}`,fields:{f:{mapValue:{fields}}}},updateMask:{fieldPaths:mask},updateTransforms:[{fieldPath:'u',setToServerValue:'REQUEST_TIME'}]}}}
 async function commit(list){
  const ws=[];for(const[p,b,w]of list)ws.push(await writeOf(p,b,w));
  const r=await room.call(`${room.root}:commit`,{writes:ws.map(x=>x.w)});
  ws.forEach((x,i)=>{const o=docs.get(x.p),leaves={...(o?.leaves||{})};for(const k of x.gone)delete leaves[k];Object.assign(leaves,x.put);docs.set(x.p,{leaves,t:r.writeResults?.[i]?.updateTime||r.commitTime,part:1,gone:x.gone})});
  saveCache(ws.map(x=>x.p),false);
  for(const s of subs)if(!s.col&&ws.some(x=>x.p===s.doc))emit(s)}
 const chain=new Map,turn=(p,f)=>{const r=(chain.get(p)||Promise.resolve()).then(f,f);chain.set(p,r.catch(()=>{}));return r}; /* 한 문서에는 한 번에 하나씩 */
 const doc=p=>({id:p.split('/').pop(),
  get:async()=>{await sync();return snap(p,docs.get(p))},
  update:b=>turn(p,()=>commit([[p,b]])),set:b=>turn(p,()=>commit([[p,b,true]])),
  onSnapshot:cb=>{const s={doc:p,cb};subs.add(s);if(live||docs.has(p))emit(s);return()=>subs.delete(s)}});
 const collection=c=>({doc:id=>doc(c+'/'+id),onSnapshot:cb=>{const s={col:c,cb};subs.add(s);if(live||docs.size)emit(s);return()=>subs.delete(s)}});
 const wake=()=>{if(!document.hidden)loop()};
 return{doc,collection,sync,commit,loadCache,build,docs,get live(){return live},get net(){return net},
  start(f){onnet=f;document.addEventListener('visibilitychange',wake);addEventListener('online',wake);addEventListener('focus',wake);loop()},
  stop(){stopped=true;clearTimeout(timer);document.removeEventListener('visibilitychange',wake);removeEventListener('online',wake);removeEventListener('focus',wake)}}}

/* ---------- Firebase 규칙 ---------- */
/* old: 링크를 바꿀 때만 줌. 옮기는 2시간 동안 전 기록을 읽기만 되게 두어 빠지는 기록이 없게 함 */
const rules=(rid,old,until)=>`rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /rooms/{room}/d/{doc} {
      allow read: if room == '${rid}'${old?`
        || (room == '${old}' && request.time < timestamp.value(${until}))`:''};
      allow create, update: if room == '${rid}'
        && request.resource.data.keys().hasOnly(['f', 'u'])
        && request.resource.data.f is map
        && request.resource.data.u == request.time;
    }
  }
}
`;
/* 읽기와 쓰기가 모두 되는지, 다른 방은 막히는지 확인 */
async function check(pid,secret){
 const r=await openRoom(pid,secret),s=store(r);await s.sync();await s.commit([['meta/check',{at:Date.now()}]]);
 const o=await openRoom(pid,newSecret());let open=false;try{await store(o).sync();open=true}catch(e){if(e.code!=='link')throw e}
 return{open}}

/* ---------- 앱에 붙이기 ---------- */
let cur=null;
async function connect(k,onnet){
 const r=await openRoom(k.pid,k.secret),s=store(r);await s.loadCache();cur={k,r,s};
 const me=k.role==='t'?'th':'pt';
 const NS={db:{doc:s.doc,collection:s.collection},
  user:{id:async()=>me,isOwner:async()=>me==='th',profiles:async()=>({pt:{name:'환자'},th:{name:'치료사'}})},
  downloads:{save:async({filename,data})=>{const b=data instanceof Blob?data:new Blob([data],{type:/\.csv$/.test(filename)?'text/csv':'application/json'}),a=document.createElement('a'),u=URL.createObjectURL(b);a.href=u;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),6e4)}}};
 window.claude={use:async n=>NS[n]||null};s.start(onnet);return cur}
/* 새 열쇠로 옮기기: 지금 기록을 새 방에 다시 암호로 바꿔 적음 */
async function moveTo(secret,tell){
 const a=cur,r=await openRoom(a.k.pid,secret),n=store(r),old=async()=>{try{await a.s.sync()}catch(e){throw e.code==='link'?err('old_blocked'):e}};
 await n.sync();await old(); /* 옮기기 직전의 기록까지 받지 못하면 옮기지 않음 */
 const sent=new Map,left=()=>[...a.s.docs].filter(([p,x])=>!p.startsWith('meta/')&&sent.get(p)!==x);
 for(let turn=0;turn<5;turn++){const L=left();if(!L.length)break;
  for(let i=0;i<L.length;i+=20){const B=L.slice(i,i+20);await n.commit(B.map(([p,x])=>[p,a.s.build(x.leaves),true]));for(const[p,x]of B)sent.set(p,x);tell?.(sent.size,sent.size+left().length)}
  await old()} /* 옮기는 사이에 들어온 기록이 있으면 한 번 더 */
 if(left().length)throw err('busy');
 saveKey({...a.k,secret});return sent.size}
return{LOCAL,parseKey,keyStr,loadKey,saveKey,newSecret,linkOf,openRoom,rules,check,connect,moveTo,get cur(){return cur},_:{store,build,flat,tkey}}
})();

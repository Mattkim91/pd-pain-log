/* 시험용 가상 저장소 + 앱 파일 서버. Firestore REST의 :commit, :runQuery와 규칙(허용한 방만, u는 서버 시각, 칸은 f/u만)을 흉내 냄 */
/* 쓰는 법: node tools/fsmock.js <이 폴더> 5181 → http://localhost:5181/ */
const http=require('http'),fs=require('fs'),path=require('path'),ROOT=process.argv[2],PORT=+process.argv[3]||5181;
const T={'.html':'text/html; charset=utf-8','.js':'text/javascript','.png':'image/png','.webmanifest':'application/manifest+json'};
let fdown=false,docs=new Map,allow=new Set,ro=new Set,openAll=false,noDb=false,down=false,quota=false,delay=0,log=[],last=0,skew=0;
const now=()=>{let t=Date.now()*1000+Math.floor(Math.random()*1000);if(t<=last)t=last+1;last=t;return t};
const iso=us=>{const f=String(us%1e6).padStart(6,'0').replace(/0+$/,'');return new Date(Math.floor(us/1000)).toISOString().slice(0,19)+(f?'.'+f:'')+'Z'};
const E=(c,s,m)=>({c,b:{error:{code:c,message:m||s,status:s}}});
const roomOf=n=>n.match(/\/documents\/rooms\/([^/]+)/)?.[1];
const ts=v=>{const m=v.match(/^(.*?)(?:\.(\d+))?Z$/);return m[1]+'.'+(m[2]||'').padEnd(9,'0')};
function commit(j){const t=now(),res=[],next=new Map;
 for(const w of j.writes){if(Object.keys(w).some(k=>!['update','updateMask','updateTransforms'].includes(k)))return E(400,'INVALID_ARGUMENT','unknown write key');
  const n=w.update.name;if(!/^projects\/[^/]+\/databases\/\(default\)\/documents\/rooms\/[0-9a-f]{64}\/d\/d[0-9a-f]{32}$/.test(n))return E(400,'INVALID_ARGUMENT','bad name '+n);
  const old=next.get(n)||docs.get(n),d=structuredClone(old||{name:n,fields:{},createTime:iso(t)});
  const f=w.update.fields?.f?.mapValue?.fields||{};d.fields.f=d.fields.f||{mapValue:{fields:{}}};
  const mask=w.updateMask.fieldPaths;if(new Set(mask).size!==mask.length)return E(400,'INVALID_ARGUMENT','dup mask');
  for(const p of mask){const m=p.match(/^f\.([A-Za-z_][A-Za-z0-9_]*)$/);if(!m)return E(400,'INVALID_ARGUMENT','bad path '+p);if(f[m[1]]){if(typeof f[m[1]].bytesValue!=='string'||Buffer.from(f[m[1]].bytesValue,'base64').toString('base64')!==f[m[1]].bytesValue)return E(400,'INVALID_ARGUMENT','bad bytes');d.fields.f.mapValue.fields[m[1]]=f[m[1]]}else delete d.fields.f.mapValue.fields[m[1]]}
  for(const k in f)if(!mask.includes('f.'+k))return E(400,'INVALID_ARGUMENT','field not in mask '+k);
  for(const x of w.updateTransforms||[]){if(x.setToServerValue!=='REQUEST_TIME')return E(400,'INVALID_ARGUMENT');d.fields[x.fieldPath]={timestampValue:iso(Math.floor(t/1000)*1000)}}
  if(!openAll&&!(allow.has(roomOf(n))&&Object.keys(d.fields).every(k=>k==='f'||k==='u')&&(w.updateTransforms||[]).some(x=>x.fieldPath==='u')))return E(403,'PERMISSION_DENIED','Missing or insufficient permissions.');
  d.updateTime=iso(t);if(JSON.stringify(d).length>1048576)return E(400,'INVALID_ARGUMENT','too big');next.set(n,d);res.push({updateTime:d.updateTime})}
 for(const[n,d]of next)docs.set(n,d);return{c:200,b:{writeResults:res,commitTime:iso(t)}}}
function query(parent,j){const q=j.structuredQuery,r=roomOf('/documents/'+parent.split('/documents/')[1]);if(!openAll&&!allow.has(r)&&!ro.has(r))return E(403,'PERMISSION_DENIED','Missing or insufficient permissions.');
 let L=[...docs.values()].filter(d=>d.name.startsWith(parent+'/'+q.from[0].collectionId+'/')&&d.fields.u);
 if(q.where){const f=q.where.fieldFilter;if(f.op!=='GREATER_THAN_OR_EQUAL')return E(400,'INVALID_ARGUMENT');L=L.filter(d=>ts(d.fields.u.timestampValue)>=ts(f.value.timestampValue))}
 const cmp=(a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:a[1]<b[1]?-1:a[1]>b[1]?1:0,K=d=>[ts(d.fields.u.timestampValue),d.name];L.sort((a,b)=>cmp(K(a),K(b)));
 if(q.startAt){const v=q.startAt.values,c=[ts(v[0].timestampValue),v[1].referenceValue];L=L.filter(d=>q.startAt.before?cmp(K(d),c)>=0:cmp(K(d),c)>0)}
 L=L.slice(0,q.limit||1e9);return{c:200,b:L.length?L.map(document=>({document,readTime:iso(now())})):[{readTime:iso(now())}],n:Math.max(1,L.length)}}
http.createServer((q,r)=>{const u=new URL(q.url,'http://x');let b='';q.on('data',c=>b+=c);q.on('end',async()=>{
 const send=(c,o)=>{r.writeHead(c,{'Content-Type':'application/json','Cache-Control':'no-store'});r.end(JSON.stringify(o))};
 if(u.pathname==='/_t'){const o=b?JSON.parse(b):{};if('allow'in o)allow=new Set(o.allow);if('ro'in o)ro=new Set(o.ro);if('open'in o)openAll=o.open;if('noDb'in o)noDb=o.noDb;if('fdown'in o)fdown=o.fdown;if('down'in o)down=o.down;if('quota'in o)quota=o.quota;if('delay'in o)delay=o.delay;if(o.clear){docs.clear();log=[]}if(o.clearLog)log=[];if(o.age)for(const d of docs.values()){d.fields.u.timestampValue=new Date(Date.parse(d.fields.u.timestampValue)-o.age).toISOString()}
  return send(200,{docs:docs.size,bytes:JSON.stringify([...docs.values()]).length,allow:[...allow],log,raw:o.raw?[...docs.values()]:undefined})}
 if(u.pathname.startsWith('/v1/')){if(delay)await new Promise(x=>setTimeout(x,delay));if(down){q.socket.destroy();return}
  if(quota)return send(429,{error:{code:429,status:'RESOURCE_EXHAUSTED',message:'Quota exceeded.'}});if(noDb)return send(404,{error:{code:404,status:'NOT_FOUND',message:'The database (default) does not exist'}});
  const p=decodeURIComponent(u.pathname.slice(4));let j;try{j=JSON.parse(b)}catch(e){return send(400,{error:{code:400}})}
  const x=p.endsWith('/documents:commit')?commit(j):p.endsWith(':runQuery')?query(p.slice(0,-9),j):E(404,'NOT_FOUND');
  log.push({op:p.split(':').pop(),c:x.c,n:x.n||j.writes?.length,in:b.length,out:JSON.stringify(x.b).length});return send(x.c,p.endsWith(':runQuery')&&x.c!==200?[x.b]:x.b)}
 const f=path.join(ROOT,u.pathname==='/'?'index.html':decodeURIComponent(u.pathname));if(!f.startsWith(path.resolve(ROOT))||!fs.existsSync(f)){r.writeHead(404);return r.end()}
 if(fdown){q.socket.destroy();return}let D=fs.readFileSync(f);const ua=u.searchParams.get('ua');if(ua&&f.endsWith('.html'))D=Buffer.from(D.toString('utf8').replace('<title>','<script>Object.defineProperty(navigator,"userAgent",{get:()=>"Mozilla/5.0 (Linux; Android 14; wv) '+ua+'"})</'+'script><title>'));r.writeHead(200,{'Content-Type':T[path.extname(f)]||'text/plain','Cache-Control':'no-store'});r.end(D)})}).listen(PORT,()=>console.log('mock',PORT));

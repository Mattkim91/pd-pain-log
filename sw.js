/* 인터넷이 끊겨도 앱 화면이 열리게 함. 기록은 여기서 다루지 않음(기록은 cloud.js와 기기 저장소).
   같은 주소(github.io)를 쓰는 다른 앱의 보관함은 건드리지 않음: 이름이 pd-pain- 으로 시작하는 것만 지움 */
const VER='2.2.0',V='pd-pain-app-'+VER,FONT='pd-pain-font-1'; /* 버전을 올릴 때 index.html의 VERSION, ?v=와 함께 바꿈 (tools/check.js가 확인) */
const SHELL=['./','cloud.js?v='+VER,'qrcode.js?v='+VER,'manifest.webmanifest','icon-192.png','icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL.map(u=>new Request(u,{cache:'reload'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('pd-pain-')&&k!==V&&k!==FONT).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
/* 새 파일을 먼저 찾고, 4초 안에 못 받으면 보관한 것을 씀 */
async function fresh(req,key){const c=await caches.open(V),old=await c.match(key);
 const net=fetch(req,{cache:'no-cache'}).then(r=>{if(r.ok)c.put(key,r.clone());return r});
 if(!old)return net;
 return Promise.race([net.then(r=>r.ok?r:old),new Promise(ok=>setTimeout(()=>ok(old),4000))]).catch(()=>old)}
self.addEventListener('fetch',e=>{const r=e.request,u=new URL(r.url);if(r.method!=='GET')return;
 if(u.origin===location.origin){const here=new URL('./',location).pathname;if(!u.pathname.startsWith(here))return;
  const f=(u.pathname.slice(here.length)||'./')+u.search;if(r.mode==='navigate'){e.respondWith(fresh(new Request('./'),'./'));return}
  if(SHELL.includes(f))e.respondWith(fresh(r,f));return}
 if(u.host==='cdn.jsdelivr.net'&&u.pathname.startsWith('/npm/pretendard@'))e.respondWith(caches.open(FONT).then(async c=>{const o=await c.match(r);if(o)return o;const n=await fetch(r);if(n.ok)c.put(r,n.clone());return n}))});

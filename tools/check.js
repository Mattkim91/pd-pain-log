/* 올리기 전 확인: node tools/check.js */
const fs=require('fs'),vm=require('vm'),path=require('path'),R=path.join(__dirname,'..'),rd=f=>fs.readFileSync(path.join(R,f),'utf8');let bad=0;const no=m=>{bad++;console.log('안 됨:',m)};
const h=rd('index.html'),v=h.match(/const VERSION='([\d.]+)'/)[1];
if(!h.includes(`const CHANGES=[\n ['${v}'`))no('CHANGES 맨 위가 '+v+' 이 아님');
for(const f of ['cloud.js','qrcode.js'])if(!h.includes(`src="${f}?v=${v}"`))no(f+'의 ?v= 가 다름');
if(!rd('sw.js').includes(`VER='${v}'`))no('sw.js 버전이 다름');
for(const m of h.matchAll(/<script>([\s\S]*?)<\/script>/g))try{new vm.Script(m[1])}catch(e){no('index.html 문법 '+e.message)}
for(const f of ['cloud.js','qrcode.js','sw.js'])try{new vm.Script(rd(f))}catch(e){no(f+' 문법 '+e.message)}
/* 열쇠나 프로젝트 주소가 코드에 들어가지 않았는지 */
for(const f of ['index.html','cloud.js','sw.js','README.md','manifest.webmanifest'])if(fs.existsSync(path.join(R,f))&&/#[pt]\.[a-z][a-z0-9-]{4,28}[a-z0-9]\.[A-Za-z0-9_-]{43}|AIza[0-9A-Za-z_-]{30}|room == '[0-9a-f]{64}'/.test(rd(f)))no(f+'에 진짜 링크나 열쇠가 들어 있음');
console.log(bad?`${bad}가지를 고쳐야 합니다.`:'모두 맞음 v'+v);process.exit(bad?1:0);

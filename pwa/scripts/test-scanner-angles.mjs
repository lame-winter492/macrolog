// End-to-end camera/photo regression. Run from pwa/ with Vite dev in Pages
// mode or standalone (starts loopback Vite) and a Chromium executable in CHROME_PATH (or the Windows default).
// node scripts/test-scanner-angles.mjs http://127.0.0.1:5173/macrolog/
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const server = process.argv[2] ? null : await (await import('vite')).createServer({logLevel:'error',mode:'pages',server:{host:'127.0.0.1',port:0,strictPort:false}});
if (server) await server.listen();
const home = process.argv[2] || server.resolvedUrls.local[0];
assert.ok(['localhost','127.0.0.1'].includes(new URL(home).hostname), 'Local synthetic fixture only');
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'macrolog-optics-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new','--disable-background-networking','--disable-gpu','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
let socket;
try {
  let port;
  for(let n=0;n<60&&!port;n++){await sleep(100);port=await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8').then(s=>s.split('\n')[0]).catch(()=>null);}
  assert.ok(port,'Headless Chromium must start');
  const [tab]=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json());
  socket=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok,no)=>{socket.onopen=ok;socket.onerror=no});
  const replies=new Map();let id=0;
  socket.onmessage=({data})=>{const b=JSON.parse(data),p=replies.get(b.id);if(p){replies.delete(b.id);b.error?p.no(b.error):p.ok(b.result)}};
  const command=(method,params)=>new Promise((ok,no)=>{replies.set(++id,{ok,no});socket.send(JSON.stringify({id,method,params}))});
  await command('Emulation.setDeviceMetricsOverride',{width:393,height:852,deviceScaleFactor:1,mobile:true});
  await command('Page.navigate',{url:home});
  await sleep(600);
  const expression = '(' + (async function() {
    const {startCamera,readPhoto}=await import(new URL('src/views/scan-camera.ts', location.href).href);
    const code='8076809513746';
    const L=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
    const parity='LGLGGL'; // leading digit 8
    const invert=s=>s.replace(/[01]/g,c=>c==='0'?'1':'0');
    const bits='101'+[...code.slice(1,7)].map((c,i)=>parity[i]==='L'?L[+c]:invert([...L[+c]].reverse().join(''))).join('')+'01010'+[...code.slice(7)].map(c=>invert(L[+c])).join('')+'101';
    const canvas=document.createElement('canvas');canvas.width=720;canvas.height=960;
    const c=canvas.getContext('2d');
    function draw(degrees) {
      c.fillStyle='#849391';c.fillRect(0,0,720,960);
      if(degrees===null)return;
      c.save();c.translate(367,468);c.rotate(degrees*Math.PI/180);
      c.fillStyle='#eee';c.fillRect(-180,-24,360,48);
      c.fillStyle='#222';[...bits].forEach((v,i)=>{if(v==='1')c.fillRect(-142.5+i*3,-16,3,32)});c.restore();
    }
    const video=document.createElement('video');video.playsInline=true;video.muted=true;
    video.style.cssText='position:fixed;left:0;top:0;width:393px;height:524px;object-fit:cover';
    const guide=document.createElement('div');guide.style.cssText='position:fixed;left:44px;top:160px;width:305px;height:204px';
    document.body.append(video,guide);
    let tracks=[];navigator.mediaDevices.getUserMedia=async()=>{const s=canvas.captureStream(24);tracks.push(...s.getTracks());return s;};
    const out=[];
    for(const angle of [null, 0,90,180,270,30,45,68,135,222,310]) {
      draw(angle); const refresh=setInterval(()=>draw(angle),40);
      let stop; let timeout;
      const t=performance.now();let hit;
      try {
        hit=await new Promise((resolve,reject)=>{
          timeout=setTimeout(()=>resolve(null),angle===null?1400:3500);
          stop=startCamera(video,guide,{facing:'environment'},{ready(){},devices(){},error:reject,result:resolve});
        });
      } finally {stop?.();clearTimeout(timeout);clearInterval(refresh);}
      if(angle===null?hit!==null:hit?.code!==code)throw Error('Live angle '+angle+' returned '+JSON.stringify(hit));
      if(tracks.some(t=>t.readyState!=='ended'))throw Error('camera leaked');
      const ms=Math.round(performance.now()-t);
      if(angle!==null){
        const blob=await new Promise(resolve=>canvas.toBlob(resolve));
        const photo=await readPhoto(new File([blob],'angle.png',{type:'image/png'}),new AbortController().signal);
        if(photo.code!==code)throw Error('Photo angle '+angle+' got '+photo.code);
      }
      out.push({angle,ms});
    }
    // A native permission prompt is still open while the scanner closes and
    // reopens. The browser request must be made once, with exactly one owner.
    draw(null);
    const refresh = setInterval(()=>draw(null),40);
    let release, requests=0;
    navigator.mediaDevices.getUserMedia = () => {
      requests++;
      return new Promise(resolve=>{release=()=>{
        const s=canvas.captureStream(24);tracks.push(...s.getTracks());resolve(s);
      }});
    };
    let ready; const active=new Promise(resolve=>ready=resolve);
    const hooks={ready,devices(){},error(e){throw e},result(){throw Error('blank result')}};
    const first=startCamera(video,guide,{facing:'environment'},hooks);
    first();
    const second=startCamera(video,guide,{facing:'environment'},hooks);
    release();
    try {
      await Promise.race([active,new Promise((_,no)=>setTimeout(()=>no(Error('restart did not acquire camera')),3000))]);
      if(requests!==1)throw Error('duplicate camera request');
    } finally {second();clearInterval(refresh);}
    const abandoned=startCamera(video,guide,{facing:'environment'},hooks);
    abandoned();release();
    await new Promise(resolve=>setTimeout(resolve,50));
    if(requests!==2||tracks.some(t=>t.readyState!=='ended'))throw Error('unowned track/permission request');
    return out;
  }).toString()+')()';
  const test=await command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(test.exceptionDetails)throw Error(test.exceptionDetails.exception?.description??test.exceptionDetails.text);
  console.log('PASS camera + photo (393 x 852), blank rejected and tracks released:',test.result.value);
} finally {
  socket?.close();chrome.kill();await server?.close();
  if (chrome.exitCode===null && chrome.signalCode===null) await Promise.race([new Promise(r=>chrome.once('exit',r)),sleep(2500)]);
  await fs.rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100}).catch(()=>{});
}

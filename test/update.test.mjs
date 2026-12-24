import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseM3u,getMbnCandidate,selectCandidates,resolveMbn,renderM3u,inspectManifest,checkManifest} from '../scripts/lib.mjs';

const NOW=Date.UTC(2026,11,24,12);
const fixture=(minutes,bitrate=1000,signature='test-placeholder')=>{
 const policy={Statement:[{Resource:'http*://hls-live.mbn.co.kr/*',Condition:{DateLessThan:{'AWS:EpochTime':(NOW+minutes*60_000)/1000}}}]};
 const encoded=Buffer.from(JSON.stringify(policy)).toString('base64').replace(/\+/g,'-').replace(/\//g,'~').replace(/=/g,'_');
 return {id:'MBN.kr',name:'MBN',url:`https://hls-live.mbn.co.kr/mbn-on-air/${bitrate}k/playlist.m3u8?Policy=${encoded}&Signature=${signature}&Key-Pair-Id=test-placeholder`};
};
test('parses M3U and preserves referrer option including comma in label',()=>{
 const r=parseM3u('#EXTM3U\r\n#EXTINF:-1 tvg-id="a" tvg-name="A, B" group-title="news",A, B\r\n#EXTVLCOPT:http-referrer=https://example.test\r\nhttps://example.test/live.m3u8\r\n');
 assert.equal(r[0].name,'A, B');assert.equal(r[0].options.length,1);
});
test('reads custom signed policy expiry and bitrate',()=>{
 const c=getMbnCandidate(fixture(120));assert.equal(c.expiresAt,NOW+120*60_000);assert.equal(c.bitrate,1000);
});
test('rejects expired, near-expiry, malformed and foreign-host candidates',()=>{
 const r=selectCandidates([fixture(-1),fixture(20),fixture(100),{url:'https://bad.example/mbn-on-air/600k/playlist.m3u8'}, {url:fixture(200).url.replace('hls-live.mbn.co.kr','bad.example')}],NOW,90);
 assert.equal(r.length,1);
});
test('prefers latest valid upstream and retains both qualities',async()=>{
 const r=await resolveMbn({incoming:[fixture(200,1000,'older'),fixture(300,1000,'newer'),fixture(290,600)],now:NOW,probe:async()=>({ok:true})});
 assert.equal(r.entries.length,2);assert.match(r.entries[0].url,/Signature=newer/);
});
test('falls back to still-valid previous MBN when upstream fails',async()=>{
 const r=await resolveMbn({incoming:[fixture(200,1000,'offline')],previous:[fixture(180,1000,'good')],now:NOW,probe:async c=>({ok:c.url.includes('Signature=good')})});
 assert.equal(r.entries.length,1);assert.equal(r.status[0].origin,'previous');
});
test('expired or unverifiable previous entries are removed, not fabricated',async()=>{
 const r=await resolveMbn({incoming:[],previous:[fixture(-1),fixture(100,600)],now:NOW,probe:async()=>({ok:false})});
 assert.equal(r.entries.length,0);assert.ok(r.status.every(x=>x.state==='omitted'));
});
test('render preserves groups, deduplicates exact URL and options',()=>{
 const e={id:'x',name:'台',group:'新闻',url:'https://example.test/a.m3u8',options:['#EXTVLCOPT:http-referrer=https://example.test']};
 const body=renderM3u([e,e]);assert.equal(parseM3u(body).length,1);assert.ok(body.includes(e.options[0]));
});
const master='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=700000\nlow.m3u8\n';
const live='#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nsegment.ts\n';
test('checks master and live child without requesting segments',async()=>{
 const visited=[];
 const mock=async url=>{visited.push(url.pathname);return new Response(url.pathname.endsWith('low.m3u8')?live:master,{headers:{'content-type':'application/vnd.apple.mpegurl'}});};
 const r=await checkManifest('https://hls-live.mbn.co.kr/playlist.m3u8',{fetchImpl:mock,allowedHost:'hls-live.mbn.co.kr'});
 assert.equal(r.ok,true);assert.deepEqual(visited,['/playlist.m3u8','/low.m3u8']);
});
test('rejects HTML, non-live ended lists, and foreign host on MBN child',async()=>{
 assert.equal(inspectManifest('<html>oops</html>','https://example.test').type,'invalid');
 assert.equal(inspectManifest(live+'#EXT-X-ENDLIST\n','https://example.test').type,'invalid');
 const r=await checkManifest('https://hls-live.mbn.co.kr/playlist.m3u8',{allowedHost:'hls-live.mbn.co.kr',fetchImpl:async()=>new Response(master.replace('low.m3u8','https://bad.example/a.m3u8'))});
 assert.equal(r.ok,false);
});
test('fixed seed count matches curated list and contains no embedded signature',async()=>{
 const config=JSON.parse(await readFile(new URL('../channels.json',import.meta.url),'utf8'));
 assert.equal(config.fixed.length,30);assert.equal(new Set(config.fixed.map(e=>e.url)).size,30);
 assert.ok(config.fixed.every(e=>!/[?&](?:Policy|Signature)=/i.test(e.url)));
 assert.ok(config.fixed.every(e=>!e.group.includes('教育')&&!e.group.includes('购物')));
});

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseM3u, fetchText, resolveMbn, renderM3u, readOptional, atomicWrite } from './lib.mjs';

const root=new URL('../',import.meta.url);
const config=JSON.parse(await readFile(new URL('channels.json',root),'utf8'));
const path=name=>fileURLToPath(new URL(name,root));
const seed=process.argv.includes('--seed');
const publish=process.env.PUBLISH_DYNAMIC==='true';
const publicFile=path('korean_iptv.m3u');
const localFile=path('korean_iptv.local.m3u');
const previous=[...parseM3u(await readOptional(localFile)),...parseM3u(await readOptional(publicFile))];
let incoming=[];let upstream='not-requested';
if(!seed) {
  try {
    const upstreamUrl=new URL(config.dynamic.mbn.upstream);
    if(upstreamUrl.protocol!=='https:' || upstreamUrl.hostname!=='raw.githubusercontent.com') throw Error('unexpected upstream');
    const result=await fetchText(upstreamUrl,{allowedHost:'raw.githubusercontent.com',maxBytes:512*1024});
    if(!result.text.trimStart().replace(/^\uFEFF/,'').startsWith('#EXTM3U')) throw Error('not a playlist');
    incoming=parseM3u(result.text);upstream='ok';
  } catch(e) {upstream='unavailable';console.warn('Upstream unavailable; will only consider still-valid previous MBN entries.');}
}
const resolved=seed?{entries:[],status:[]} : await resolveMbn({incoming,previous,minMinutes:config.dynamic.mbn.minimumRemainingMinutes,bitrates:config.dynamic.mbn.bitrates});
await atomicWrite(localFile,renderM3u([...resolved.entries,...config.fixed]));
await atomicWrite(publicFile,renderM3u([...(publish?resolved.entries:[]),...config.fixed]));
// No raw signed URLs are written into logs/status. Local list is gitignored.
const status={fixedEntries:config.fixed.length,upstream,dynamicPublishing:publish,localDynamicEntries:resolved.entries.length,mbn:resolved.status};
await atomicWrite(path('status.json'),JSON.stringify(status,null,2)+'\n');
console.log(JSON.stringify(status,null,2));

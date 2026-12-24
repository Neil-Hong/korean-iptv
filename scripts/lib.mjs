import { readFile, writeFile, rename } from 'node:fs/promises';

const HLS_HOST = 'hls-live.mbn.co.kr';
const MAX_BYTES = 512 * 1024;

export function parseM3u(text) {
  const entries = [];
  let item;
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#EXTINF:')) {
      const attr = Object.fromEntries([...line.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
      const comma = [...line].findIndex((c, i) => c === ',' && (line.slice(0,i).match(/"/g) || []).length % 2 === 0);
      item = {id: attr['tvg-id'] || '', name: comma >= 0 ? line.slice(comma+1) : '', group: attr['group-title'] || '', options: []};
    } else if (item && line.startsWith('#EXTVLCOPT:')) {
      item.options.push(line);
    } else if (item && /^https?:\/\//i.test(line)) {
      entries.push({...item, url: line});
      item = undefined;
    }
  }
  return entries;
}

// CloudFront custom policy uses '-' for '+', '~' for '/', '_' for '='.
export function getMbnCandidate(entry) {
  try {
    const url = new URL(entry.url);
    const match = url.pathname.match(/^\/mbn-on-air\/(1000|600)k\/playlist\.m3u8$/);
    if (url.protocol !== 'https:' || url.hostname !== HLS_HOST || url.port || url.username || url.password || !match) return null;
    if (!url.searchParams.get('Signature') || !url.searchParams.get('Key-Pair-Id')) return null;
    const encoded = url.searchParams.get('Policy');
    if (!encoded) return null;
    const decoded = Buffer.from(encoded.replace(/-/g,'+').replace(/~/g,'/').replace(/_/g,'='), 'base64').toString('utf8');
    const policy = JSON.parse(decoded);
    if (!Array.isArray(policy.Statement)) return null;
    const statements = policy.Statement.filter(s => typeof s.Resource === 'string' && /^(?:https?|http\*):\/\/hls-live\.mbn\.co\.kr\//.test(s.Resource));
    if (statements.length === 0) return null;
    const times = statements.map(s => Number(s.Condition?.DateLessThan?.['AWS:EpochTime'])).filter(Number.isFinite);
    if (!times.length) return null;
    const expiresAt = Math.min(...times) * 1000;
    const bitrate = Number(match[1]);
    return {id:'MBN.kr', name:`MBN [${bitrate}k · 动态源]`, group:'01 综合与新闻', options:[], url:entry.url, bitrate, expiresAt};
  } catch { return null; }
}

export function selectCandidates(entries, now, minimumRemainingMinutes) {
  return entries.map(getMbnCandidate).filter(c => c && c.expiresAt - now >= minimumRemainingMinutes * 60_000)
    .sort((a,b) => b.expiresAt-a.expiresAt);
}

export async function fetchText(url, {headers={}, allowedHost, maxBytes=MAX_BYTES, fetchImpl=fetch, timeout=12_000} = {}) {
  let current = new URL(url);
  for (let i=0; i<5; i++) {
    if (!['https:','http:'].includes(current.protocol) || current.username || current.password || (allowedHost && current.hostname !== allowedHost)) throw Error('blocked redirect');
    const response = await fetchImpl(current, {redirect:'manual', headers:{'User-Agent':'Mozilla/5.0 (compatible; KoreanIPTVManifestCheck/1.0)', ...headers},signal:AbortSignal.timeout(timeout)});
    if (response.status>=300 && response.status<400) {
      const location=response.headers.get('location');
      await response.body?.cancel();
      if (!location) throw Error('redirect without location');
      current=new URL(location,current);
      continue;
    }
    if (!response.ok) { await response.body?.cancel(); throw Error('HTTP '+response.status); }
    const ct=response.headers.get('content-type') || '';
    if (/^(video|audio|image)\//i.test(ct) && !/mpegurl/i.test(ct)) {await response.body?.cancel(); throw Error('not a text manifest');}
    const reader=response.body?.getReader();
    if (!reader) throw Error('empty response');
    let total=0; const chunks=[];
    try {
      while(true) {
        const {done,value}=await reader.read();
        if(done) break;
        total+=value.length;
        if(total>maxBytes) throw Error('manifest too large');
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(()=>{}); }
    return {text:Buffer.concat(chunks).toString('utf8'), final:current.href};
  }
  throw Error('too many redirects');
}

export function inspectManifest(text, base) {
  const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  if(lines[0]!=='#EXTM3U') return {type:'invalid'};
  const variants=[];
  for(let i=0;i<lines.length-1;i++) {
    if(lines[i].startsWith('#EXT-X-STREAM-INF:') && !lines[i+1].startsWith('#')) {
      const bandwidth=Number(lines[i].match(/(?:[:,])BANDWIDTH=(\d+)/)?.[1] || 0);
      try { variants.push({url:new URL(lines[i+1],base).href, bandwidth}); } catch {}
    }
  }
  if(variants.length) return {type:'master', variants:variants.sort((a,b)=>a.bandwidth-b.bandwidth)};
  const media=lines.some(x=>x.startsWith('#EXT-X-TARGETDURATION:')) && lines.some(x=>x.startsWith('#EXTINF:')) && lines.some(x=>!x.startsWith('#'));
  return {type:media && !lines.includes('#EXT-X-ENDLIST')?'live':'invalid'};
}

// Check manifests only. Never request media segments, encryption keys or recordings.
export async function checkManifest(url, options={}) {
  try {
    const top=await fetchText(url,options);
    const m=inspectManifest(top.text,top.final);
    if(m.type==='live') return {ok:true,reason:'media playlist'};
    if(m.type==='master') {
      for(const v of m.variants.slice(0,3)) {
        try {const child=await fetchText(v.url,options); if(inspectManifest(child.text,child.final).type==='live') return {ok:true,reason:'master + media playlist'};} catch {}
      }
      return {ok:false,reason:'child unavailable'};
    }
    return {ok:false,reason:'invalid or ended manifest'};
  } catch(e) {return {ok:false,reason: /^HTTP \d+$/.test(e.message)?e.message:'network/manifest error'};}
}

// New upstream is preferred, retaining a still-valid previous result only when necessary.
export async function resolveMbn({incoming=[],previous=[],now=Date.now(),minMinutes=90,bitrates=[1000,600],probe=async c=>checkManifest(c.url,{allowedHost:HLS_HOST})}) {
  const fresh=selectCandidates(incoming,now,minMinutes);
  const cached=selectCandidates(previous,now,minMinutes);
  const results=[];const status=[];
  for(const bitrate of bitrates) {
    const candidates=[...fresh.filter(c=>c.bitrate===bitrate).map(c=>({...c,origin:'upstream'})),...cached.filter(c=>c.bitrate===bitrate).map(c=>({...c,origin:'previous'}))];
    const seen=new Set();let chosen;
    for(const c of candidates) {
      if(seen.has(c.url)) continue;
      seen.add(c.url);
      const result=await probe(c);
      if(result.ok) {chosen=c;break;}
    }
    if(chosen) {results.push(chosen);status.push({bitrate,state:'available',origin:chosen.origin,expiresAt:new Date(chosen.expiresAt).toISOString()});}
    else status.push({bitrate,state:'omitted',reason:'no verified candidate with enough validity remaining'});
  }
  return {entries:results,status};
}

const escapeAttr=x=>String(x).replace(/["\r\n]/g,'').trim();
export function renderM3u(entries) {
  const lines=['#EXTM3U','# Auto-generated; HLS manifest checks do not prove playback or viewing rights.'];
  const seen=new Set();
  for(const e of entries) {
    if(seen.has(e.url)) continue;
    if(!/^https?:\/\//i.test(e.url) || /[\r\n]/.test(e.url)) throw Error('invalid URL');
    seen.add(e.url);
    lines.push(`#EXTINF:-1 tvg-id="${escapeAttr(e.id)}" tvg-name="${escapeAttr(e.name)}" group-title="${escapeAttr(e.group)}",${escapeAttr(e.name)}`);
    for(const opt of e.options || []) if(/^#EXTVLCOPT:http-(?:referrer|user-agent)=[^\r\n]+$/.test(opt)) lines.push(opt);
    lines.push(e.url);
  }
  return lines.join('\n')+'\n';
}
export async function readOptional(path) {try{return await readFile(path,'utf8');} catch(e){if(e.code==='ENOENT') return '';throw e;}}
export async function atomicWrite(path,content) {
  if(await readOptional(path)===content) return false;
  await writeFile(path+'.tmp',content,'utf8');await rename(path+'.tmp',path);return true;
}

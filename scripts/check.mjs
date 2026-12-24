import {readFile} from 'node:fs/promises';
import {checkManifest} from './lib.mjs';
const {fixed}=JSON.parse(await readFile(new URL('../channels.json',import.meta.url),'utf8'));
const results=[];
for(let i=0;i<fixed.length;i+=6) {
 await Promise.all(fixed.slice(i,i+6).map(async e=>{
  const headers={};
  for(const opt of e.options || []) {
   if(opt.startsWith('#EXTVLCOPT:http-referrer=')) headers.Referer=opt.split('=').slice(1).join('=');
   if(opt.startsWith('#EXTVLCOPT:http-user-agent=')) headers['User-Agent']=opt.split('=').slice(1).join('=');
  }
  const result=await checkManifest(e.url,{headers});
  results.push({id:e.id,name:e.name,...result});console.log(e.name, result.ok?'PASS':'UNVERIFIED',result.reason);
 }));
}
console.log('Passed',results.filter(x=>x.ok).length,'/',results.length,'(manifest only; fixed seed unchanged)');

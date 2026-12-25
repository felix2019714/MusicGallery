'use strict';
// IDs and stored orders are left intact. Each view chooses a playable copy.
let groupsById=new Map(),hiddenCount=0,cachePaths={lyrics:'',images:''};
const groupOf=id=>S.hideCopies===false?id:groupsById.get(id)??id;
function computeDuplicates(){
 const parents=new Map(),fingerprints=new Map(),metadata=new Map();
 function root(id){
   let p=id;
   while(parents.has(p))p=parents.get(p);
   if(id!==p)parents.set(id,p);
   return p;
 }
 function join(a,b){
   a=root(a);b=root(b);if(a!==b)parents.set(Math.max(a,b),Math.min(a,b));
 }
 const norm=v=>foldText(v||'').replace(/\s+/g,' ').trim();
 for(const t of db.values()){
   if(t.digest){
     if(fingerprints.has(t.digest))join(t.id,fingerprints.get(t.digest));
     else fingerprints.set(t.digest,t.id);
   }
   if(!t.artist?.trim()||!t.title?.trim()||t.duration<1)continue;
   const key=JSON.stringify([norm(t.title),norm(t.artist),norm(t.album)]);
   if(!metadata.has(key))metadata.set(key,[]);
   metadata.get(key).push(t);
 }
 for(const tracks of metadata.values()){
   if(tracks.length<2)continue;
   tracks.sort((a,b)=>a.duration-b.duration);
   let ref=tracks[0];
   for(const t of tracks){
     if(t.duration-ref.duration<=1)join(ref.id,t.id);else ref=t;
   }
 }
 groupsById=new Map([...db.keys()].map(id=>[id,root(id)]));
 hiddenCount=db.size-new Set(groupsById.values()).size;
}
function visibleTracks(order){
 if(S.hideCopies===false||!hiddenCount)return order.slice();
 const first=new Map();
 for(const id of order){
   const g=groupOf(id),prev=first.get(g);
   if(!prev||db.get(prev)?.missing&&!db.get(id)?.missing||loaded&&id===S.current)first.set(g,id);
 }
 return Array.from(first.values());
}
function reordered(raw,ordered){
 if(raw.length===ordered.length)return ordered;
 const buckets=new Map();
 for(const id of raw){
  const g=groupOf(id);
  if(!buckets.has(g))buckets.set(g,[]);
  buckets.get(g).push(id);
 }
 return ordered.flatMap(id=>buckets.get(groupOf(id)));
}
function refreshCopies(){
 liked=new Set(visibleTracks(S.likes));
 if(S.origin==='all:'&&!S.shuffle)S.queue=visibleTracks(S.order);
 else S.queue=visibleTracks(S.queue);
 selected.clear();anchor=0;
}
function cacheButtons(kind){
 return btn('cacheFolder:'+kind,'folder','更改缓存位置','secondary',16,'更改')+
 btn('cacheDefault:'+kind,'refresh','恢复默认目录','',16);
}
function extraPrefs(pref,choices){
 return pref('歌词优先级','首选来源不可用时自动回退。网络匹配优先带时间轴的歌词。',choices('priority',[['file','同名文件优先'],['embedded','内嵌歌词优先'],['network','网络歌词优先']],S.priority||'file'))+
 pref('封面来源','优先内嵌封面和本地图片，缺少时联网补查。','')+
 '</article><h3>联网缓存</h3><article>'+
 pref('歌词缓存',cachePaths.lyrics,cacheButtons('lyrics'))+
 pref('封面缓存',cachePaths.images,cacheButtons('images'))+
 '<p class="cacheTip">'+(mobile?'选择目录后，应用会把已有和新匹配的内容复制到专用子目录，保留应用内缓存。':'选择父目录后，自动建立专用子目录并复制已有缓存。旧文件保留。')+'</p></article><h3>资料库</h3><article>'+
 pref('重复歌曲',(hiddenCount?'发现 '+hiddenCount+' 个重复项。':'')+'内容相同，或标题、艺人、专辑相同且时长相差不超过 1 秒时只显示一首。',choices('hideCopies',[['true','隐藏重复项'],['false','显示全部']],String(S.hideCopies!==false)));
}

'use strict';
const $=id=>document.getElementById(id), html=(id,value)=>$(id).innerHTML=value;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const send=(action,data={})=>musicHost.post({action,...data});
const mobile=!!musicHost.mobile;
const btn=(action,glyph,label='',cls='',size=18,txt='')=>`<button class="${cls}" data-act="${action}" aria-label="${esc(label)}">${glyph?icon(glyph,size):''}${txt}</button>`;
const time=sec=>{let s=Math.max(0,Math.floor(sec||0));return (s>=3600?Math.floor(s/3600)+':':'')+String(Math.floor(s/60)%60).padStart(s>=3600?2:1,'0')+':'+String(s%60).padStart(2,'0')};
const titles={all:'所有歌曲',liked:'我喜欢的',recent:'最近添加',history:'最近播放',artists:'艺人',albums:'专辑',settings:'设置',folders:'文件夹'};
const sorts={manual:'手动顺序',title:'标题',artist:'艺人',album:'专辑',genre:'类型',duration:'时长',plays:'播放次数',added:'添加时间'};
let S={order:[],lists:[],likes:[],plays:{},history:[],theme:'dark',solid:false,volume:65,shuffle:false,repeat:0,queue:[],current:0,origin:'',folders:true};
let db=new Map(),sources=[],liked=new Set(),ids=[],page='all',group='',sort='manual',dir=1,selected=new Set(),anchor=0,scan=null,groups=[],shown=[];
let isPlaying=false,loaded=false,seconds=0,duration=0,drag=null,menuActions=[],timer,failures=0,counted=false,sliding=false,lastVolume=65;
const list=()=>S.lists.find(x=>x.id===page),rawOrder=()=>list()?.ids??S.order,base=()=>visibleTracks(rawOrder());
const inList=()=>page==='all'||!!list();
const editable=()=>inList()&&sort==='manual'&&!$('search').value.trim();
const key=()=>page+':'+group;
const save=()=>send('save',{state:S});
const foldText=s=>s.toLocaleLowerCase().normalize('NFKC');
const byName=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
function toast(text){
 $('toast').textContent=text;$('toast').hidden=false;clearTimeout(timer);timer=setTimeout(()=>$('toast').hidden=true,3100);
}
let batch=0,pending=new Set(),progressTimer,artFrame;
function checkpoint(){
 clearTimeout(progressTimer);progressTimer=null;
 S.pending=[...pending];save();
}
let retryPreparation;
function prepare(retryIds){
 clearTimeout(retryPreparation);
 const online=S.online!==false;
 const library=online||mobile?(retryIds??visibleTracks(S.order)):[];
 send('prepare',{batch:++batch,ids:[...pending],library,current:S.current,online,priority:S.priority||'file',hints:S.hints||{}});
}
function receiveArt(id,file,remote){
 const t=db.get(id);
 if(!t||!file||!(/^[A-F0-9]{64}(-hd)?\.jpg$/).test(file)||t.stageArt===file||remote&&(t.cover||t.stageArt&&!t.remoteArt))return;
 t.stageArt=file;t.remoteArt=remote;
 if(id===S.current){
   send('mediaArt',mediaArt(id));html('art',cover(id));
   if(!stage.hidden)stagePicture();
 }
 if(!artFrame)artFrame=requestAnimationFrame(()=>{
  artFrame=0;
  if((page==='artists'||page==='albums')&&!group)render();
  else paint();
  drawer();
 });
}
function update(data){
 db=new Map(data.tracks.map(t=>[t.id,t]));sources=data.sources;computeDuplicates();
 const clean=a=>a.filter(id=>db.has(id));
 S.order=clean(S.order);const have=new Set(S.order);
 const fresh=data.tracks.filter(t=>!have.has(t.id)).sort((a,b)=>byName.compare(a.path,b.path));
 S.order=S.order.concat(fresh.map(t=>t.id));
 S.lists.forEach(l=>l.ids=clean(l.ids));S.likes=clean(S.likes);liked=new Set(S.likes);S.history=clean(S.history);
 S.queue=clean(S.queue);
 if(!db.has(S.current)){loaded=isPlaying=false;duration=seconds=S.current=0;send('stop');}
 if(page.startsWith('dir')&&!sources[+page.slice(3)])page='all';
 refreshCopies();
 if(data.type==='init')pending=new Set(S.pending||[]);
 for(const id of pending)if(!db.has(id))pending.delete(id);
 if(data.type==='library'){
   const shown=new Set(visibleTracks(S.order));
   for(const t of fresh)if(shown.has(t.id)&&!t.missing)pending.add(t.id);
 }
 selected.clear();applyTheme();render();player();checkpoint();prepare();if(!$('stage').hidden)openStage();
}
function applyTheme(){
 let value=S.theme==='system'?(matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'):S.theme;
 document.documentElement.dataset.theme=value;document.body.classList.toggle('solid',S.solid);send('theme',{value});
}
matchMedia('(prefers-color-scheme:dark)').onchange=applyTheme;
const musicNote='<span class="brandNote" aria-hidden="true"></span>';
function nav(){
 function item(id,glyph,color,label,n='',sub=false,title=label){
  return `<button data-act="go:${id}" aria-label="${esc(title)}" class="nav ${sub?'sub':''} ${page===id?'on':''}"><span class="tile" style="--tile:${color}">${id==='all'?musicNote:icon(glyph,18,glyph==='heart')}</span><span class="navLabel">${esc(label)}</span><small>${n}</small></button>`;
 }
 html('nav',item('all','music','#0a84ff',titles.all,db.size-(S.hideCopies===false?0:hiddenCount))+item('recent','clock','#30bfa4',titles.recent)+item('artists','person','#ac62e1',titles.artists)+item('albums','disc','#5e5bde',titles.albums)+item('liked','heart','#ff305b',titles.liked,liked.size||'')+item('history','list','#f68e2b',titles.history)+
 '<hr>'+item('folders','folder','#ff9500','文件夹',sources.length?'<span class="disclosure '+(S.folders?'expanded':'')+'">'+icon('down',16)+'</span>':'')+
 (S.folders?sources.map((s,i)=>item('dir'+i,'drive','',folderName(s),'',true,s)).join(''):'')+
 item('add','plus','#29a3d0','添加')+item('rescan','refresh','#30c05d','重新扫描')+item('settings','gear','#8e8e93','设置')+
 '<div class="groupTitle">我的歌单<div class="spacer"></div>'+btn('new','plus','新建歌单','',17)+'</div>'+
 (S.lists.length?S.lists.map(l=>item(l.id,'list','',l.name,visibleTracks(l.ids).length,true)).join(''):btn('new','addlist','新建歌单','nav sub muted',18,'新建歌单')));
}
function folderName(s){return s.split('\\').pop()||s}
function status(){
 if(scan){
 html('status','<strong>正在扫描 · '+scan.count+' 首</strong><div class="ell">'+esc(scan.dir||'正在准备…')+'</div>'+btn('cancel','', '取消扫描','',0,'取消扫描'));return;
 }
 const n=page==='settings'?db.size:ids.length;
 html('status','<strong>'+n.toLocaleString()+' 首歌曲</strong>');
}
function go(id,g=''){
 if(mobile)musicHost.mode('');
 if(id!=='folders')document.body.classList.remove('navOpen');
 if(id==='folders'){if(!sources.length)return action('add');S.folders=!S.folders;save();nav();return;}
 if(['add','rescan'].includes(id))return action(id);
 page=id;group=g;sort='manual';dir=1;selected.clear();anchor=0;$('search').value='';$('drawer').hidden=true;
 render(true);player();
}
const groupName=t=>page==='artists'?t.artist||'未知艺人':(t.album||'未知专辑');
const folderIds=s=>S.order.filter(id=>mobile?db.get(id).roots.includes(s):db.get(id).path.toLowerCase().startsWith((s.endsWith('\\')?s:s+'\\').toLowerCase()));
function collect(){
 let a=base().slice();
 if(page==='liked'){const stars=new Set(S.likes.map(groupOf));a=a.filter(id=>stars.has(groupOf(id)));}
 if(page==='recent')a.sort((x,y)=>db.get(y).added-db.get(x).added||y-x);
 if(page==='history')a=visibleTracks(S.history);
 if(page.startsWith('dir'))a=visibleTracks(folderIds(sources[+page.slice(3)]));
 if(group)a=a.filter(id=>groupName(db.get(id))===group);
 if(group&&page==='albums')a.sort((x,y)=>db.get(x).disc-db.get(y).disc||db.get(x).number-db.get(y).number);
 const words=foldText($('search').value).trim().split(/\s+/).filter(Boolean);
 if(words.length)a=a.filter(id=>{
    const t=db.get(id);
    t.index??=foldText([t.title,t.artist,t.album,t.genre,t.path.split('\\').pop(),t.year].join(' '));
    return words.every(w=>t.index.includes(w));
 });
 if(sort!=='manual'){
   const val=id=>sort==='plays'?S.plays[id]||0:db.get(id)[sort];
   a.sort((x,y)=>dir*(typeof val(x)==='number'?val(x)-val(y):byName.compare(val(x),val(y))));
 }
 ids=a;
}
function render(reset=false){
 if(mobile)musicHost.resetRows();
 collect();nav();status();selection();
 const isGroups=['albums','artists'].includes(page)&&!group,prefs=page==='settings';
 $('title').textContent=group||list()?.name||titles[page]||folderName(sources[+page.slice(3)]||'');
 html('toggle',icon(group?'back':'panel',19));$('toggle').setAttribute('aria-label',group?'返回':'切换侧栏');
 $('searchbox').hidden=prefs;$('searchbox').querySelector('button').hidden=!$('search').value;
 $('search').placeholder=page==='all'?'搜索音乐':'搜索当前列表';
 html('actions',prefs?'':(list()?btn('listmenu','more','管理歌单','glass'):'')+
 (ids.length?btn('playall','play','播放全部','glass',15):'')+
 (!isGroups&&ids.length?btn('sort','sort','排序方式','glass',17,'<span class="optlabel">'+(inList()||sort!=='manual'?sorts[sort]:'排序')+'</span>'):''));
 $('columns').hidden=prefs||isGroups||!ids.length;
 $('rows').style.height='';
 if(reset)$('body').scrollTop=0;
 if(prefs){settings();return;}
 if(!ids.length){
  const q=$('search').value.trim(),first=!db.size,pl=list();
  const title=q?'没找到匹配的歌曲':first?'添加你的音乐':pl?'歌单里还没有歌曲':page==='liked'?'还没有喜欢的歌曲':page==='history'?'还没有播放记录':'这里还没有歌曲';
  const note=q?'试试其他歌名、艺人或专辑。':first?mobile?'选择文件夹以读取音乐、歌词和封面，<br>或扫描设备音乐。原文件会留在原处。':'选择音乐文件夹或硬盘，建立本地音乐资料库。<br>音乐文件会保留在原来的位置。':pl?mobile?'点歌曲旁的「…」，选择「添加到歌单」。':'在「所有歌曲」里选择歌曲，拖到左侧歌单即可添加。':page==='liked'?'点击歌曲旁的星标，喜欢的歌曲就会出现在这里。':page==='history'?'在资料库播放音乐后，可以在这里再次找到它。':'选取其他来源，或重新扫描文件夹。';
  html('rows','<div class="empty">'+sleevesFan()+'<h2>'+title+'</h2><p>'+note+'</p>'+(q?btn('clear','', '清除搜索','primary',0,'清除搜索'):first?
   btn('folder','folder','添加文件夹','primary',17,'添加文件夹')+'<div class="links">'+btn('drives','drive',mobile?'扫描设备音乐':'扫描硬盘','',16,mobile?'扫描设备音乐':'扫描硬盘')+'</div>':
   btn('go:all','music','浏览所有歌曲','primary',17,'浏览所有歌曲'))+'</div>');return;
 }
 if(isGroups){
  const map=new Map();
  for(let id of ids){let name=groupName(db.get(id));if(!map.has(name))map.set(name,[]);map.get(name).push(id);}
  groups=[...map].sort((a,b)=>byName.compare(a[0],b[0]));
  html('rows','<div class="groups">'+groups.map(([name,a],i)=>`<button data-act="group:${i}" class="group">${cover(a.find(id=>db.get(id).cover)||a[0],page==='artists'?'round':'')}<b class="ell">${esc(name)}</b><small>${a.length} 首歌曲</small></button>`).join('')+'</div>');return;
 }
 const head=(k,label,cls='')=>btn('by:'+k,'',sorts[k],cls+(k===sort?' active':''),0,label+(sort===k&&sort!=='manual'?(dir===1?' ↑':' ↓'):''));
 html('columns',(mobile?'':head('manual','#'))+head('title','标题')+head('artist','艺人','artist')+head('album','专辑','album')+head('genre','类型','genre')+head('plays','播放次数','count right')+head('duration','时长','right')+'<center>'+icon('star',15)+'</center><i></i>');
 $('rows').style.height=ids.length*50+'px';paint();
}
function cover(id,cls='',full=false){
 const t=db.get(id);
 let index=0;for(let s of (t.album||t.title)) index=(index*37+s.charCodeAt(0))%65521;index%=6;
 let pic=t.stageArt||t.cover;
 if(mobile&&pic&&!full)pic=pic.replace(/\.jpg$/,'-thumb.jpg');
 if(mobile&&!pic&&!full)return musicHost.placeholder(index,cls);
 return '<div class="cover '+cls+'">'+(pic?'<img loading="'+(mobile?'eager':'lazy')+'" decoding="async" draggable="false" src="https://'+(t.remoteArt&&t.stageArt?'cache':'art')+'.local/'+pic+'">':albumArt(index))+'</div>';
}
function paint(){
 if(mobile)return musicHost.paint();
 if($('columns').hidden)return;
 let top=$('body').scrollTop,a=Math.max(0,Math.floor(top/50)-5),b=Math.min(ids.length,Math.ceil((top+$('body').clientHeight)/50)+5);
 let rows='';
 for(let i=a;i<b;i++){
  rows+=songRow(i);
 }
 html('rows',rows);
}
function songRow(i){
  const id=ids[i],t=db.get(id),current=id===S.current,star=isLiked(id);
  return `<div data-id="${id}" data-pos="${i}" class="row line ${i%2?'alt':''} ${current?'playing':''} ${selected.has(id)?'selected':''} ${t.missing?'missing':''}" style="transform:translateY(${i*50}px)">
  ${mobile?'':`<div class="num">${btn('track:'+id,current&&isPlaying?'pause':'',current&&isPlaying?'暂停':'播放','',14,current&&isPlaying?'':String(i+1))}</div>`}
  <div class="song cell">${cover(id)}<span class="songText ell"><span class="ell">${t.missing?'[离线] ':''}${esc(t.title)}</span><small class="ell">${esc(t.artist||'未知艺人')}</small></span></div>
  <div class="cell artist">${esc(t.artist||'未知艺人')}</div><div class="cell album">${esc(t.album||'未知专辑')}</div><div class="cell genre subtle">${esc(t.genre||'–')}</div>
  <div class="cell count right subtle">${S.plays[id]||'–'}</div><div class="cell right subtle">${t.duration?time(t.duration):'–:––'}</div>
  <button data-act="star:${id}" aria-label="${star?'取消喜欢':'喜欢'}" class="star ${star?'liked':''}">${icon('star',16,star)}</button>${btn('more:'+id,'more','更多','quick',17)}${mobile?'<span class="pickBox" role="checkbox" aria-checked="'+selected.has(id)+'">'+icon('check',15)+'</span>':''}</div>`;
}
$('body').onscroll=()=>{if($('menu').hidden===false)closeMenu();if(mobile)musicHost.scroll();else paint()};
new ResizeObserver(paint).observe($('body'));
function selection(){
 if(mobile)return musicHost.selection();
 $('selectbar').hidden=selected.size<(mobile?1:2);
 if(!$('selectbar').hidden)html('selectbar','已选 '+selected.size+' 首'+btn('addSelected','addlist','添加到歌单','',17,'添加到歌单')+(list()?btn('removeSelected','close','从歌单移除','',16,'移除'):'')+btn('unselect','close','取消选择'));
}
function select(id,e){
 if(e.shiftKey&&anchor&&ids.includes(anchor)){
   const x=ids.indexOf(anchor),y=ids.indexOf(id);
   selected=new Set(ids.slice(Math.min(x,y),Math.max(x,y)+1));
 }else{
   if(!e.ctrlKey)selected.clear();
   if(selected.has(id))selected.delete(id);else selected.add(id);
   anchor=id;
 }
 selection();paint();
}
function settings(){
 const pref=(title,note,extra)=>'<div class="pref"><div>'+esc(title)+(note?'<small>'+esc(note)+'</small>':'')+'</div>'+extra+'</div>';
 const choices=(k,options,value)=>'<select data-pref="'+k+'">'+options.map(([v,l])=>'<option value="'+v+'" '+(value===v?'selected':'')+'>'+l+'</option>').join('')+'</select>';
 html('rows','<div class="settings"><h3>索引</h3><article>'+
 pref('添加','',btn('folder','folder','添加文件夹','secondary',16,'文件夹')+btn('drives','drive',mobile?'扫描设备音乐':'扫描硬盘','secondary',16,mobile?'设备音乐':'硬盘'))+sources.map((s,i)=>{
 const a=folderIds(s),missing=a.filter(id=>db.get(id).missing).length;
 return pref(s,a.length+' 首歌曲'+(missing?' · '+missing+' 首离线':''),btn('detach:'+i,'','取消管理','secondary',0,'取消管理'));}).join('')+
 '</article><h3>外观</h3><article>'+
 pref('主题','',choices('theme',[['system','跟随系统'],['light','浅色'],['dark','深色']],S.theme))+pref('背景','',choices('solid',[['false','毛玻璃'],['true','实色']],String(S.solid)))+
 '</article><h3>播放页</h3><article>'+pref('自动搜索歌词和封面','联网时后台补齐曲库歌词，导入时同时查找缺失封面。按歌名、艺人、专辑和时长匹配，不上传音频。',choices('online',[['true',mobile?'无线网络和移动网络':'允许联网'],['false','仅本地与缓存']],String(S.online!==false)))+
 (mobile?musicHost.networkPref(pref):'')+extraPrefs(pref,choices)+'</article><h3>关于 MusicGallery</h3><article>'+(mobile?musicHost.about(pref):pref('MusicGallery · Windows x64','资料库保存在 %LOCALAPPDATA%\\MusicGallery\\Music。',btn('help','info','快捷键','secondary',16,'快捷键')))+'</article></div>');
}

function menu(at,items,compact=false){
 if((innerWidth<=800||portrait.matches)&&document.body.classList.contains("navOpen")&&at.getBoundingClientRect){at=at.getBoundingClientRect();document.body.classList.remove("navOpen")}
 menuActions=[];const m=$('menu');m.classList.toggle('compact',compact);m.dataset.source=at.dataset?.act||'';
 m.innerHTML=items.map(v=>{
  if(!v)return '<hr>';
  const [glyph,label,fn,cls='']=v;menuActions.push(fn);
  return btn('menu:'+(menuActions.length-1),glyph,label,cls,16,'<span class="ell">'+esc(label)+'</span>');
 }).join('');
 m.hidden=false;let r=at.getBoundingClientRect?at.getBoundingClientRect():at;
 const safe=mobile?musicHost.insets:{top:0,left:0,right:0,bottom:0};
 m.style.left=Math.max(safe.left+6,Math.min(innerWidth-safe.right-m.offsetWidth-7,compact?r.right-m.offsetWidth:r.left))+'px';
 m.style.top=Math.max(safe.top+6,Math.min(innerHeight-safe.bottom-m.offsetHeight-7,r.bottom+4))+'px';
}
function closeMenu(){$('menu').hidden=true}
function dialog(title,content,ok,fn){
 closeMenu();let d=$('dialog');
 d.innerHTML='<h2>'+esc(title)+'</h2>'+content+'<div class="footer">'+btn('dismiss','','关闭','secondary',0,ok?'取消':'完成')+(ok?btn('confirm','',ok,'primary',0,ok):'')+'</div>';
 d.showModal();d.querySelector('input')?.select();
 d.onkeydown=e=>{if(e.key==='Enter'&&e.target.matches('input')&&!e.isComposing){e.preventDefault();d.querySelector('[data-act="confirm"]')?.click();}};
 const submit=d.querySelector('[data-act="confirm"]');
 if(submit)submit.onclick=()=>{if(fn(d.querySelector('input')?.value)!==false)d.close()};
}
function info(id){
 const t=db.get(id);if(!t)return;
 dialog('歌曲信息',cover(id,'',true)+'<dl>'+Object.entries({标题:t.title,艺人:t.artist,专辑:t.album,类型:t.genre,年份:t.year,曲目:t.number,时长:t.duration?time(t.duration):'',格式:t.path.split('.').pop().toUpperCase()+(t.rate?' · '+t.rate+' kbps':''),播放次数:String(S.plays[id]||0),文件:t.path}).map(([k,v])=>'<dt>'+k+'</dt><dd>'+esc(v||'–')+'</dd>').join('')+'</dl>',mobile?'分享文件':'显示原文件',()=>send('reveal',{id}));
}
function editList(l=null,tracks=[]){
 dialog(l?'重命名歌单':'新建歌单','<input placeholder="歌单名称" maxlength="64" value="'+esc(l?.name||'')+'"><p id="invalid" class="danger"></p>',l?'保存':'创建',v=>{
   const name=v.trim();
   if(!name||S.lists.some(a=>a!==l&&a.name.toLowerCase()===name.toLowerCase())){$('invalid').textContent=name?'这个名称已被使用':'请输入歌单名称';return false;}
   if(l)l.name=name;
   else{l={id:'p'+Date.now(),name,ids:[...tracks]};S.lists.push(l);}
   save();if(!tracks.length)go(l.id);else{nav();toast('已创建「'+name+'」并添加 '+tracks.length+' 首歌曲');}
 });
}
function manage(at,l){
 menu(at,[['list','重命名',()=>editList(l)],['close','删除歌单',()=>dialog('删除「'+l.name+'」？','<p>歌单中的歌曲仍会保留在资料库中。</p>','删除',()=>{
 S.lists=S.lists.filter(a=>a!==l);save();if(page===l.id)go('all');else nav();
 }),'danger']]);
}
function addTo(l,a){
 const exists=new Set(l.ids.map(groupOf)),fresh=a.filter(id=>!exists.has(groupOf(id)));l.ids.push(...fresh);
 syncOrder(l.id,l.ids);save();nav();if(list()===l)render();
 toast(fresh.length?'已添加 '+fresh.length+' 首到「'+l.name+'」':'歌曲已在歌单中');
}
function addMenu(at,a){
 menu(at,[['plus','新建歌单…',()=>editList(null,a)],...S.lists.map(l=>['list',l.name,()=>addTo(l,a)])]);
}
function removeTracks(a){
 const l=list();if(!l)return;
 const rm=new Set(a.map(groupOf));l.ids=l.ids.filter(id=>!rm.has(groupOf(id)));selected.clear();syncOrder(l.id,l.ids);save();render();toast('已从歌单移除 '+a.length+' 首');
}
const selectedIds=()=>ids.filter(id=>selected.has(id));
function trackMenu(at,id){
 const a=selected.has(id)?selectedIds():[id];
 const rect=at.getBoundingClientRect?at.getBoundingClientRect():at;
 menu(at,[['play','播放',()=>playFrom(id)],['next','下一首播放',()=>enqueue(a)],
 ['addlist','添加到歌单…',()=>addMenu(rect,a)],['star',isLiked(id)?'取消喜欢':'喜欢',()=>like(id)],
 ...(editable()?[['sort','移到指定位置…',()=>position(a)]]:[]),
 ...(list()?[['close','从歌单中移除',()=>removeTracks(a),'danger']]:[]),['info','歌曲信息',()=>info(id)],['folder',mobile?'分享文件…':'在文件资源管理器中显示',()=>send('reveal',{id})]]);
}
function position(a){
 const max=base().length-a.length+1;
 dialog('移到指定位置','<p>将选中的 '+a.length+' 首歌曲移到第几首？（1 – '+max+'）</p><input type="number" min="1" max="'+max+'" value="'+(base().indexOf(a[0])+1)+'">','移动',v=>{
   if(!Number.isInteger(+v)||+v<1||+v>max){$('dialog').querySelector('input').reportValidity();return false;}
   move(a,+v-1);
 });
}
function isLiked(id){return liked.has(id)||S.hideCopies!==false&&hiddenCount>0&&S.likes.some(i=>groupOf(i)===groupOf(id))}
function like(id){
 if(isLiked(id))S.likes=S.likes.filter(i=>groupOf(i)!==groupOf(id));else S.likes.push(id);liked=new Set(visibleTracks(S.likes));save();
 if(page==='liked'){selected.delete(id);render()}else{paint();nav()}
}
function sortBy(k){
 dir=sort===k?-dir:['added','plays'].includes(k)?-1:1;sort=k;selected.clear();render(true);
}
function syncOrder(id,a){
 if(S.origin===id+':'&&!S.shuffle){
  S.queue=visibleTracks(a);if(S.current&&!S.queue.some(id=>groupOf(id)===groupOf(S.current)))S.queue.unshift(S.current);drawer();
 }
}
function move(a,to,queue=false,scroll=true){
 const old=queue?S.queue:base(),set=new Set(a),left=old.filter(id=>!set.has(id));
 to=Math.max(0,Math.min(to,left.length));
 const next=left.slice(0,to).concat(a,left.slice(to));
 if(queue){S.queue=next;S.origin='';save();drawer();return}
 if(!editable())return;
 const preserved=reordered(rawOrder(),next);
 if(list())list().ids=preserved;else S.order=preserved;
 syncOrder(page,next);save();selected=new Set(mobile?[]:a);render();
 if(scroll){
  let body=$('body');if(to*50<body.scrollTop||(to+1)*50>body.scrollTop+body.clientHeight)body.scrollTop=Math.max(0,to*50-body.clientHeight/2);
 }
}
function shuffle(a){
 const b=[...a];for(let i=b.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[b[i],b[j]]=[b[j],b[i]]}return b;
}
function playFrom(id,all=false){
 if(!ids.length)return;
 S.origin=editable()?key():'';
 S.queue=S.shuffle?shuffle(ids):ids.slice();
 if(S.shuffle&&!all)S.queue=[id,...S.queue.filter(n=>n!==id)];
 start(all?S.queue[0]:id);
}
function mediaArt(id){
 const t=db.get(id);
 return {id,art:t?.stageArt||t?.cover||'',remote:!!(t?.remoteArt&&t?.stageArt)};
}
function systemCommand(command,ms){
 if(!loaded)return;
 switch(command){
   case 'play':if(!isPlaying)pause();break;
   case 'pause':if(isPlaying)pause();break;
   case 'next':step(1);break;
   case 'prev':step(-1);break;
   case 'stop':stop();break;
   case 'seek':
     if(duration<=0)return;
     seconds=Math.min(duration,Math.max(0,ms/1000));
     focusState.drag=false;focusState.seek=true;
     send('seek',{ms:Math.round(seconds*1000)});clock();
     if(!stage.hidden)followLine();
     break;
 }
}
function start(id,retry=false){
 if(!db.has(id))return;
 if(!retry)failures=0;
 S.current=id;isPlaying=true;loaded=true;seconds=0;duration=db.get(id).duration;counted=false;
 send('play',mediaArt(id));save();player();paint();
}
function stop(){
 loaded=isPlaying=false;seconds=0;duration=0;send('stop');player();paint();
}
function step(delta,auto=false,error=false){
 if(!S.queue.length){if(ids.length&&!auto)playFrom(ids[0],true);else stop();return}
 if(auto&&!error&&S.repeat===2)return start(S.current);
 let n=S.queue.indexOf(S.current)+delta;
 if(auto&&n>=S.queue.length&&S.repeat!==1){stop();return}
 if(n<0)n=S.queue.length-1;if(n>=S.queue.length)n=0;
 start(S.queue[n],error);
}
function pause(){
 if(!loaded){if(S.current)start(S.current);else if(S.queue.length)start(S.queue[0]);else if(ids.length)playFrom(ids[0],true);else toast('请先添加音乐');return;}
 isPlaying=!isPlaying;send(isPlaying?'resume':'pause');player();paint();
}
function enqueue(a){
 let set=new Set(a.filter(id=>id!==S.current));S.queue=S.queue.filter(id=>!set.has(id));S.origin='';
 S.queue.splice(S.queue.indexOf(S.current)+1,0,...set);
 save();drawer();toast('已设为下一首播放');
}
function range(el,v){el.value=v;el.style.setProperty('--v',100*el.value/(+el.max||1)+'%')}
function clock(){
 if(!$('stage').hidden)stageClock();
 if(sliding)return;
 $('progress').max=duration||1;range($('progress'),seconds);$('elapsed').textContent=time(seconds);$('length').textContent=time(duration);
 $('progress').disabled=!loaded||!duration;
}
function player(){
 const t=db.get(S.current);
 html('controls',btn('shuffle','shuffle','随机播放',S.shuffle?'active':'',18)+btn('prev','prev','上一首','',23)+btn('pause',isPlaying?'pause':'play',isPlaying?'暂停':'播放','',26)+btn('next','next','下一首','',23,'<svg class="skipPair" viewBox="0 0 30 24" aria-hidden="true"><path d="M3 5 15 12 3 19Z M16 5 28 12 16 19Z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>')+btn('repeat','repeat',['顺序播放','列表循环','单曲循环'][S.repeat],S.repeat?'active':'',19,S.repeat===2?'<b>1</b>':''));
 const artKey=t?[t.id,t.cover,t.stageArt].join(':'):'empty';
 if(!mobile||$('art').dataset.key!==artKey){html('art',t?cover(t.id):icon('music',23));$('art').dataset.key=artKey;}
 $('art').disabled=!t;
 if(mobile){
   document.body.classList.toggle('hasSong',!!t);
   if($('stage').hidden)musicHost.warmArt(t);
 }
 setMiniLabel(t);
 if(!loaded&&t)duration=t.duration;
 clock();range($('volume'),S.volume);html('mute',icon(S.volume?'speaker':'mute',19));html('queueBtn',icon('queue',20));drawer();
 if(!$('stage').hidden)stagePlayer();
}
function drawer(){
 $('queueBtn').classList.toggle('active',!$('drawer').hidden);
 if($('drawer').hidden)return;
 if(mobile)return musicHost.queue();
 const pos=$('drawer').querySelector('.qlist')?.scrollTop??Math.max(0,(S.queue.indexOf(S.current)-1)*49);
 html('drawer','<header><h2>待播清单</h2><small>'+S.queue.length+' 首</small>'+btn('emptyQ','','清空待播','',0,'清空')+btn('queue','close','关闭')+'</header><div class="qlist"></div>');
 const q=$('drawer').querySelector('.qlist');
 if(!S.queue.length){q.innerHTML='<p class="muted" style="padding:10px">待播清单为空</p>';return}
 q.innerHTML='<div style="position:relative;height:'+S.queue.length*49+'px"></div>';
 q.onscroll=()=>{
 let s='',from=Math.max(0,Math.floor(q.scrollTop/49)-4);
 for(let i=from;i<Math.min(from+Math.ceil(q.clientHeight/49)+10,S.queue.length);i++){
 const id=S.queue[i],t=db.get(id);
 s+='<div class="qrow '+(id===S.current?'playing':'')+'" style="position:absolute;left:0;right:0;top:'+i*49+'px" data-q="'+id+'" data-pos="'+i+'">'+cover(id)+'<div class="ell">'+esc(t.title)+'<small class="ell">'+esc(t.artist||'未知艺人')+'</small></div>'+(id===S.current?icon('music'):btn('dropQ:'+id,'close','移出队列','',15))+'</div>';
 }q.firstChild.innerHTML=s;
 };
 q.scrollTop=pos;q.onscroll();
}
function handle(m){
 if(m.batch!==undefined&&m.batch!==batch)return;
 switch(m.type){
  case 'mediaCommand':systemCommand(m.command,m.ms);break;
  case 'cachedCovers':for(const [id,file] of Object.entries(m.covers))receiveArt(+id,file,true);break;
  case 'preparedArt':receiveArt(m.id,m.detail.value,!/^(本地|内嵌)/.test(m.detail.source));break;
  case 'prepared':
   pending.delete(m.id);
   if(!progressTimer)progressTimer=setTimeout(checkpoint,2500);
   break;
  case 'prepareDone':
   if(progressTimer)checkpoint();
   if(m.retry?.length&&S.online!==false)retryPreparation=setTimeout(()=>prepare(m.retry),120000);
   break;
  case 'networkRestored':
   if(S.online!==false){
     prepare();
     if(mobile&&!stage.hidden&&!focusState.shownLyrics&&['offline','error','dns','timeout','tls'].includes(focusState.status))stageLookup();
   }
   break;
  case 'detail':stageDetail(m);break;
  case 'cacheChanged':cachePaths=m.cache;prepare();if(page==='settings')settings();toast('缓存位置已更新');break;
  case 'windowState':windowState(m);break;
  case 'init':cachePaths=m.cache;Object.assign(S,m.state);if(!mobile)send('volume',{value:S.volume});update(m);break;
  case 'library':update(m);break;
  case 'drives':dialog('扫描硬盘','<p>递归扫描所选硬盘，跳过系统目录、链接和不可访问的文件。大容量硬盘可能需要几分钟。</p>'+m.items.map((d,i)=>btn('drive:'+i,'drive',d.path,'option',19,esc(d.label||'本地磁盘')+' ('+esc(d.path)+') · '+d.gb+' GB')).join(''));shown=m.items;break;
  case 'scanning':scan=m;status();break;
  case 'cancelled':scan=null;status();toast('已取消扫描，资料库保持不变');break;
  case 'done':scan=null;status();toast('扫描完成 · '+visibleTracks(S.order).length+' 首'+(hiddenCount&&S.hideCopies!==false?' · 隐藏 '+hiddenCount+' 个重复项':'')+(m.offline?' · '+m.offline+' 个目录离线':'')+(m.warns?' · '+m.warns+' 项访问或标签读取异常':''));break;
  case 'time':
   if(!loaded||m.id!==S.current)break;
   seconds=Math.max(0,m.sec);if(m.duration>0)duration=m.duration;
   if(mobile){clock();break} // The Android service owns playback state and history, including while locked.
   if(isPlaying&&m.paused)send('resume');else if(!isPlaying&&!m.paused)send('pause');
   if(!counted&&!m.paused){
    failures=0;counted=true;S.plays[m.id]=(S.plays[m.id]||0)+1;S.history=[m.id,...S.history.filter(n=>n!==m.id)].slice(0,500);
    save();if(page==='history')render();else paint();
   }
   clock();break;
  case 'end':if(m.id===S.current&&loaded)step(1,true);break;
  case 'failed':
   if(m.id!==S.current||!loaded)break;
   toast('无法播放「'+db.get(m.id).title+'」，请检查文件或存储设备');
   if(++failures>=Math.min(8,S.queue.length))stop();else step(1,true,true);
   break;
  case 'error':toast(m.text);break;
 }
}
musicHost.receive(handle);

function action(code,at=$('actions')){
 if(mobile&&musicHost.action(code,at))return;
 if(code==='openStage'||code.startsWith('stage')||code==='follow')return stageAction(code,at);
 const [act,arg]=code.split(':'),id=+arg;
 if(mobile&&act==='networkTest')return musicHost.checkNetwork();
 if(mobile&&act==='networkSettings'){send('appNetworkSettings');return}
 if(scan&&['folder','drives','drive','rescan','detach'].includes(act)){toast('请先完成或取消当前扫描');return}
 switch(act){
  case 'go':if(arg==='add')action('add',at);else go(arg);break;
  case 'cacheFolder':case 'cacheDefault':send('cacheFolder',{kind:arg,reset:act==='cacheDefault'});break;
  case 'toggle':if(group)go(page);else document.body.classList.toggle((innerWidth<=800||portrait.matches)?'navOpen':'fold');break;
  case 'group':go(page,groups[id][0]);break;
  case 'clear':$('search').value='';selected.clear();render(true);break;
  case 'menu':menuActions[id]?.();break;
  case 'dismiss':$('dialog').close();break;
  case 'add':menu(at,[['folder','添加文件夹…',()=>action('folder')],['drive',mobile?'扫描设备音乐…':'扫描硬盘…',()=>action('drives')]]);break;
  case 'folder':case 'drives':case 'cancel':send(act);break;
  case 'drive':$('dialog').close();send('drive',{path:shown[id].path});break;
  case 'rescan':if(sources.length)send('rescan');else action('folder');break;
  case 'detach':{
    const path=sources[id];
    dialog('取消管理此来源？','<p>'+esc(path)+'</p><p>仅由此来源索引的歌曲也将从资料库和歌单移除。原文件会保留在原处。</p>','取消管理',()=>send('remove',{path}));break;
  }
  case 'new':document.body.classList.remove('navOpen');editList();break;
  case 'listmenu':manage(at,list());break;
  case 'sort':menu(at,Object.entries(sorts).filter(([k])=>!mobile||!['genre','duration','added'].includes(k)).map(([k,s])=>[sort===k?'check':'',k==='manual'&&!inList()?'默认顺序':s,()=>sortBy(k),sort===k?'active':''] ).concat(mobile&&inList()?[null,['sort','开始手动排序',()=>musicHost.mode('sort')]]:[]));break;
  case 'by':sortBy(arg);break;
  case 'star':like(id);break;
  case 'more':trackMenu(at,id);break;
  case 'track':if(S.current===id&&loaded)pause();else playFrom(id);break;
  case 'playall':playFrom(ids[0],true);break;
  case 'pause':pause();break;
  case 'prev':case 'next':step(act==='prev'?-1:1);break;
  case 'shuffle':
    S.shuffle=!S.shuffle;
    if(S.shuffle)S.queue=(S.current?[S.current]:[]).concat(shuffle(S.queue.filter(n=>n!==S.current)));
    else if(S.origin){const key=S.origin.split(':')[0];S.queue=visibleTracks(key==='all'?S.order:S.lists.find(x=>x.id===key)?.ids||S.queue);}
    save();player();break;
  case 'repeat':S.repeat=(S.repeat+1)%3;save();player();break;
  case 'queue':
   if($('drawer').hidden)$('drawer').replaceChildren();
   $('drawer').hidden=!$('drawer').hidden;drawer();break;
  case 'dropQ':S.queue=S.queue.filter(n=>n!==id);S.origin='';save();drawer();break;
  case 'emptyQ':S.queue=S.current?[S.current]:[];S.origin='';save();drawer();break;
  case 'mute':if(S.volume){lastVolume=S.volume;S.volume=0}else S.volume=lastVolume;send('volume',{value:S.volume});save();player();break;
  case 'infoNow':info(S.current);break;
  case 'unselect':selected.clear();selection();paint();break;
  case 'addSelected':addMenu(at,selectedIds());break;
  case 'removeSelected':removeTracks(selectedIds());break;
  case 'help':if(mobile)return musicHost.help();dialog('快捷键','<dl style="grid-template-columns:130px auto">'+Object.entries({'Ctrl + O':'添加文件夹','Ctrl + F':'搜索','Ctrl + N':'新建歌单','Ctrl + A':'全选当前列表','空格':'播放 / 暂停','Ctrl + ← / →':'上一首 / 下一首','Alt + ↑ / ↓':'移动选中的歌曲','Enter':'播放所选歌曲','Delete':'从当前歌单移除','Esc':'取消选择或关闭面板'}).map(([a,b])=>'<dt>'+a+'</dt><dd>'+b+'</dd>').join('')+'</dl>');break;
 }
}
$('searchbox').querySelector('span').innerHTML=icon('search',16);
$('searchbox').querySelector('button').innerHTML=icon('close',15);
$('search').oninput=()=>{selected.clear();render(true)};
$('volume').oninput=e=>{S.volume=+e.target.value;range(e.target,S.volume);send('volume',{value:S.volume});html('mute',icon(S.volume?'speaker':'mute',19))};
$('volume').onchange=save;
$('progress').oninput=e=>{sliding=true;range(e.target,+e.target.value);$('elapsed').textContent=time(+e.target.value)};
$('progress').onchange=e=>{sliding=false;seconds=+e.target.value;send('seek',{ms:Math.round(seconds*1000)})};
document.addEventListener('change',e=>{
 const k=e.target.dataset.pref;if(!k)return;
 S[k]=['solid','online','hideCopies'].includes(k)?e.target.value==='true':e.target.value;if(k==='hideCopies'){refreshCopies();render();drawer()}
 if(k==='priority'||k==='online'||k==='hideCopies')prepare();
 applyTheme();save();
});
document.addEventListener('keydown',e=>{
 if($('dialog').open)return;
 if(!$('stage').hidden){
   if(e.key==='Escape'&&$('menu').hidden&&$('drawer').hidden){closeStage();return}
   if(!['Escape',' ','ArrowLeft','ArrowRight'].includes(e.key))return;
 }
 if(e.key==='Escape'){
  if(mobile){musicHost.back();return}
  document.body.classList.remove('navOpen');closeMenu();$('drawer').hidden=true;drawer();action('unselect');if($('search').value)action('clear');$('search').blur();return;
 }
 const k=e.key.toLowerCase();
 if(e.ctrlKey&&k==='f'){e.preventDefault();if(page==='settings')go('all');$('search').select();return}
 if(e.target.matches('input:not([type=range]),select'))return;
 if(e.ctrlKey&&k==='o')action('folder');
 else if(e.ctrlKey&&k==='n')editList();
 else if(e.ctrlKey&&k==='a'&&!$('columns').hidden){if(mobile)musicHost.mode('pick');selected=new Set(ids);selection();paint()}
 else if(k===' '&&!e.repeat)pause();
 else if(e.ctrlKey&&k==='arrowleft')step(-1);
 else if(e.ctrlKey&&k==='arrowright')step(1);
 else if(k==='enter'&&selected.size)playFrom(selectedIds()[0]);
 else if(k==='delete'&&list()&&selected.size)removeTracks(selectedIds());
 else if(e.altKey&&selected.size&&editable()&&['arrowup','arrowdown'].includes(k)){
   const a=selectedIds();move(a,ids.indexOf(a[0])+(k==='arrowup'?-1:1));
 }else return;
 e.preventDefault();
});
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-act]');
 const toggleMenu=b?.dataset.act;
 const collapse=(toggleMenu==='sort'||mobile&&toggleMenu==='stageMenu')&&!$('menu').hidden&&$('menu').dataset.source===toggleMenu;
 closeMenu();
 if(collapse)return;
 if(b){action(b.dataset.act,b);return}
 if(portrait.matches&&e.target.closest('#player')&&currentTrack()){openStage();return}
 if(e.target!==document.body&&!e.target.closest('#drawer')){$('drawer').hidden=true;drawer()}
});
document.addEventListener('contextmenu',e=>{
 e.preventDefault();closeMenu();if($('dialog').open)return;
 const row=e.target.closest('[data-id]'),item=e.target.closest('.nav'),rect={left:e.clientX,bottom:e.clientY};
 if(row)trackMenu(rect,+row.dataset.id);
 if(item){const l=S.lists.find(x=>'go:'+x.id===item.dataset.act);if(l)manage(rect,l);}
});
let oldTap=0,oldId=0;
document.addEventListener('pointerdown',e=>{
 if(!e.target.closest(mobile?'#menu,[data-act=sort],[data-act=stageMenu]':'#menu,[data-act=sort]'))closeMenu();
 if(e.button||e.target.closest('button,input,select')||$('dialog').open)return;
 if(mobile&&(e.target.closest('.row')||e.pointerType==='touch'&&!e.target.closest('.cover')))return;
 const r=e.target.closest('.row,.qrow');
 if(!r)return;
 const q=!!r.dataset.q,id=+(r.dataset.q||r.dataset.id);
 drag={q,id,x:e.clientX,y:e.clientY,active:false,ids:!q&&selected.has(id)?selectedIds():[id]};
 document.body.setPointerCapture(e.pointerId);
});
function cleanDrop(){
 for(const el of document.querySelectorAll('.insert,.after,.over'))el.classList.remove('insert','after','over');
}
function target(x,y){
 const el=document.elementFromPoint(x,y);if(!el)return {};
 const item=el.closest('.nav'),l=item&&S.lists.find(l=>'go:'+l.id===item.dataset.act);
 if(l&&!drag.q)return {l,el:item};
 let row=el.closest(drag.q?'.qrow':'.row');
 if(!row&&!drag.q&&el.closest('#body')&&!$('columns').hidden)row=$('rows').lastElementChild;
 if(!row)return {};
 const r=row.getBoundingClientRect(),after=y>r.top+r.height/2;
 return {el:row,pos:+row.dataset.pos+Number(after),after};
}
function dragFrame(){
 if(!drag?.active)return;
 const {cx,cy,q}=drag,pane=q?document.querySelector('.qlist'):$('body');
 if(!pane)return;
 const r=pane.getBoundingClientRect();
 if(cx>=r.left&&cx<=r.right){
   if(cy<r.top+32)pane.scrollTop-=14;
   else if(cy>r.bottom-32)pane.scrollTop+=14;
 }
 cleanDrop();
 const t=target(cx,cy);if(t.l||q||editable())t.el?.classList.add(t.l?'over':t.after?'after':'insert');
 requestAnimationFrame(dragFrame);
}
document.addEventListener('pointermove',e=>{
 if(!drag)return;
 drag.cx=e.clientX;drag.cy=e.clientY;
 if(!drag.active&&Math.hypot(drag.cx-drag.x,drag.cy-drag.y)>5){
   drag.active=true;document.body.style.cursor='grabbing';dragFrame();
 }
});
document.addEventListener('pointercancel',()=>{cleanDrop();drag=null;document.body.style.cursor=''});
document.addEventListener('pointerup',e=>{
 if(!drag)return;
 const {id,active,q,ids:a}=drag,t=target(e.clientX,e.clientY);
 cleanDrop();drag=null;document.body.style.cursor='';
 if(!active){
   if(q){start(id);return}
   if(mobile&&e.pointerType==='touch'){musicHost.tap(id);return}
   const now=performance.now();
   if(!e.ctrlKey&&!e.shiftKey&&id===oldId&&now-oldTap<400){oldTap=0;playFrom(id);return}
   oldTap=now;oldId=id;select(id,e);return;
 }
 if(t.l)return addTo(t.l,a);
 if(t.pos===undefined)return;
 if(!q&&!editable()){toast(inList()?'清空搜索并切回「手动顺序」后即可拖动':'在所有歌曲或歌单中可以手动排序');return}
 const set=new Set(a),before=(q?S.queue:ids).slice(0,t.pos).filter(n=>!set.has(n)).length;
 move(a,before,q,false);
});

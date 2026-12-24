#if DEBUG
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Windows.Interop;
using Windows.Media.Control;
namespace MusicGallery;

sealed partial class Shell
{
    sealed class Samples(byte[] cover):HttpMessageHandler{
        public int Calls;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage m,CancellationToken ct){
            Interlocked.Increment(ref Calls);
            await Task.Delay(70,ct);
            var url=m.RequestUri!;
            if(url.Host=="coverartarchive.org"){
                var content=new ByteArrayContent(cover);content.Headers.ContentType=new("image/png");
                return new(){Content=content};
            }
            string data=url.Host=="lrclib.net"?"""[{"trackName":"海岸公路","artistName":"时差乐队","albumName":"沿途风景","duration":20,"plainLyrics":"纯文本"},{"trackName":"海岸公路","artistName":"时差乐队","duration":20,"syncedLyrics":"[00:01.00]本地模拟接口匹配结果"}]""":
            """{"release-groups":[{"id":"12345678-1234-4000-9000-aaaaaaaaaaaa","title":"沿途风景","artist-credit":[{"name":"时差乐队"}]}]}""";
            return new(){Content=new StringContent(data,System.Text.Encoding.UTF8,"application/json")};
        }
    }
    [DllImport("user32.dll")] static extern nint WindowFromPoint(System.Drawing.Point p);
    [DllImport("user32.dll")] static extern nint GetAncestor(nint hwnd,uint flags);
    [DllImport("user32.dll")] static extern nint GetForegroundWindow();
    void VerifyFullscreen(string log){
        var hwnd=new WindowInteropHelper(this).Handle;
        var monitor=MonitorBounds(hwnd);
        GetWindowRect(hwnd,out var rect);
        bool front=GetForegroundWindow()==hwnd;
        bool covered=GetAncestor(WindowFromPoint(new((monitor.Left+monitor.Right)/2,monitor.Bottom-8)),2)==hwnd;
        File.AppendAllText(log,$"Fullscreen {rect.Left},{rect.Top} {rect.Right}x{rect.Bottom} monitor={monitor.Right}x{monitor.Bottom} foreground={front} bottom={covered}\n");
        if(!immersive||!rect.Equals(monitor)||front&&!covered)throw new Exception("fullscreen failed");
    }
    async Task Verify(){
        try{
            string log=Path.Combine(Home,"check.txt");
            async Task<string> JS(string s){
                var result=await Web.ExecuteScriptAsync("(()=>{try{return ("+s+")}catch(e){return 'ERROR '+e.stack}})()");
                if(result.StartsWith("\"ERROR"))throw new Exception(result);
                return result;
            }
            async Task Check(string s){
                var ok=await JS(s);
                File.AppendAllText(log,s+" -> "+ok+"\n");
                if(ok!="true")throw new Exception("Failed: "+s+" got "+ok);
            }
            static Task Settle()=>Task.Delay(490);
            await Task.Delay(400);
            if(File.Exists(Path.Combine(Home,"identity.flag"))){
                var release=Path.GetFullPath(Path.Combine(Base,"..","..","output","MusicGallery-Dev","MusicGallery.exe"));
                if(!File.Exists(release))throw new Exception("Missing release");
                DesktopIdentity.Register(release);
                File.AppendAllText(log,"Registered "+release+"\n");
            }
            if(File.Exists(Path.Combine(Home,"backfill.flag"))){
                var source=new Samples(File.ReadAllBytes(Path.Combine(Home,"..","fixtures","sub","cover.png")));
                companion=new(lib,source);
                var dir=Path.Combine(Home,"older");Directory.CreateDirectory(dir);
                File.Copy(Path.Combine(Home,"..","fixtures","01.mp3"),Path.Combine(dir,"01.mp3"));
                await JS("S.online=false");await Scan(dir);await Settle();
                await JS("pending.clear(),checkpoint(),handle({type:'networkRestored'})");await Settle();
                if(source.Calls!=0)throw new Exception("offline mode");
                await JS("S.online=true,handle({type:'networkRestored'})");
                await Task.Delay(1100);
                await Check("S.current===0 && !pending.size && stage.hidden");
                var hit=lib.Cache.Read(1,"lyrics",Companion.Identify(lib.Map[1],"","",""));
                if(hit==null||!Companion.Timed(hit.Value))throw new Exception("missing background lyrics");
                await JS("prepare()");await Settle();
                if(source.Calls!=1)throw new Exception("calls "+source.Calls);
                File.AppendAllText(log,"LIBRARY BACKFILL PASS\n");return;
            }
            if(File.Exists(Path.Combine(Home,"system.flag"))){
                await JS("S.online=false");
                var folder=Path.Combine(Home,"local");
                Directory.CreateDirectory(folder);
                string fixture=Path.Combine(Home,"..","fixtures","sub");
                File.Copy(Path.Combine(fixture,"cover.png"),Path.Combine(folder,"cover.png"),true);
                for(int i=1;i<=2;i++){
                    string file=Path.Combine(folder,$"{i}.flac");
                    File.Copy(Path.Combine(fixture,"10.flac"),file,true);
                    using var tag=TagLib.File.Create(file);
                    tag.Tag.Title="MusicGallery test "+i;
                    tag.Tag.Performers=["Session QA"];
                    tag.Tag.Album="Silent fixtures";
                    tag.Tag.Lyrics=string.Join("\n",Enumerable.Range(1,63).Select(n=>"同步测试 "+n));
                    tag.Save();
                }
                await Scan(folder);await Settle();
                await JS("playFrom(1),openStage()");
                await Task.Delay(1500);
                await Check("focusState.estimated && focusState.lines.length===63 && focusState.current>=0");
                var manager=await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
                var session=manager.GetSessions().FirstOrDefault(x=>x.SourceAppUserModelId.Contains("MusicGallery",StringComparison.OrdinalIgnoreCase));
                if(session==null||session.SourceAppUserModelId!=DesktopIdentity.Id)throw new Exception("MusicGallery SMTC not registered");
                var meta=await session.TryGetMediaPropertiesAsync();
                File.AppendAllText(log,$"SMTC {session.SourceAppUserModelId} {meta.Title} {meta.Artist} cover={meta.Thumbnail!=null} {session.GetPlaybackInfo().PlaybackStatus} duration={session.GetTimelineProperties().EndTime}\n");
                if(meta.Title!="MusicGallery test 1"||meta.Artist!="Session QA"||meta.Thumbnail==null||
                   session.GetTimelineProperties().EndTime.TotalSeconds<19||session.GetPlaybackInfo().PlaybackStatus!=GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing)
                    throw new Exception("Session metadata or timeline mismatch");
                if(!await session.TryPauseAsync())throw new Exception("System pause");
                await Settle();await Check("!isPlaying");
                if(session.GetPlaybackInfo().PlaybackStatus!=GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused)throw new Exception("System paused state");
                if(!await session.TryChangePlaybackPositionAsync(TimeSpan.FromSeconds(9).Ticks))throw new Exception("System seek");
                await Settle();await Check("Math.abs(seconds-9)<0.7 && focusState.current>20");
                if(!await session.TryPlayAsync())throw new Exception("System play");
                await Task.Delay(900);await Check("isPlaying&&seconds>9&&focusState.current>25");
                if(!await session.TrySkipNextAsync())throw new Exception("System next");
                await Task.Delay(800);await Check("S.current===2&&isPlaying");
                if((await session.TryGetMediaPropertiesAsync()).Title!="MusicGallery test 2")throw new Exception("Stale track");
                if(!await session.TrySkipPreviousAsync())throw new Exception("System previous");
                await Task.Delay(800);await Check("S.current===1&&isPlaying");
                await session.TryStopAsync();await Settle();await Check("!isPlaying&&!loaded");
                var fake=new Samples(File.ReadAllBytes(Path.Combine(fixture,"cover.png")));
                var service=new Companion(lib,fake);
                var q=new Lookup("海岸公路","时差乐队","沿途风景",20);
                foreach(bool online in new[]{true,false}){
                    var list=new List<Detail>();
                    await Task.Run(()=>service.Run(lib.Map[1],q,online,false,d=>{if(d.Kind=="lyrics")list.Add(d);},CancellationToken.None,"embedded"));
                    if(!Companion.Timed(list.Last().Value)||!list.Last().Source.Contains("LRCLIB")||fake.Calls!=1)
                        throw new Exception("Plain FLAC did not upgrade to cached timeline");
                }
                File.AppendAllText(log,"SMTC AND PLAIN FLAC PASS\n");return;
            }
            if(File.Exists(Path.Combine(Home,"prefetch-only.flag"))){
                var testSource=new Samples(File.ReadAllBytes(Path.Combine(Home,"..","fixtures","sub","cover.png")));
                companion=new(lib,testSource);
                if(lib.Data.Sources.Count==0){
                    var root=Path.Combine(Home,"incoming");Directory.CreateDirectory(root);
                    File.Copy(Path.Combine(Home,"..","fixtures","01.mp3"),Path.Combine(root,"01.mp3"));
                    await JS("S.online=true");
                    await Scan(root);
                    for(int i=0;i<45;i++){await Task.Delay(140);if(await JS("!!db.get(1)?.remoteArt&&!pending.size")=="true")break;}
                    await Check("db.get(1).remoteArt && !pending.size && stage.hidden && document.querySelector('.row img').naturalWidth>0");
                    await Check("S.current===0");
                    if(testSource.Calls!=5)throw new Exception("prefetch calls "+testSource.Calls);
                    await JS("S.online=false,save()");
                }else{
                    await Check("S.online===false && db.get(1).remoteArt && !pending.size");
                }
                int calls=testSource.Calls;
                await JS("S.current=1,player(),openStage()");
                await Settle();
                await Check("focusState.source.includes('缓存') && focusState.art.includes('缓存') && focusState.lines.length===1 && sleeve.querySelector('img').naturalWidth>0");
                await JS("closeStage()");await Settle();
                await Check("(openStage(),focusState.lines.length===1)");
                if(testSource.Calls!=calls)throw new Exception("Unexpected repeat network request");
                File.AppendAllText(log,"IMPORT CACHE PASS\n");
                return;
            }
            if(File.Exists(Path.Combine(Home,"cover-only.flag"))){
                using var deadline=new CancellationTokenSource(TimeSpan.FromSeconds(28));
                var q=new Lookup("稻香","周杰伦","魔杰座",223.45);
                var hit=await Task.Run(()=>companion.Artwork(q,deadline.Token));
                if(hit==null||!File.Exists(Path.Combine(lib.Cache.Paths.Images,hit.Value)))throw new Exception("No fallback artwork");
                lib.Cache.Write(1,q,hit);
                var file=lib.Cache.Read(1,"image",q)!.Value;
                await JS("document.body.append(Object.assign(document.createElement('img'),{id:'coverProbe',src:'https://cache.local/"+file+"'}))");
                await Settle();
                await Check("$('coverProbe').naturalWidth>0");
                File.AppendAllText(log,"LIVE COVER PASS "+hit.Source+"\n");
                var film=new Lookup("体面","于文文","",282.77);
                var second=await Task.Run(()=>companion.Artwork(film,deadline.Token));
                if(second==null||!File.Exists(Path.Combine(lib.Cache.Paths.Images,second.Value)))throw new Exception("No film cover");
                File.AppendAllText(log,"FILM COVER PASS "+second.Source+"\n");
                return;
            }
            if(lib.Data.Sources.Count>0){
                await Check("S.order[0]===3 && S.lists[0].ids.join(',')==='2,3,1' && S.likes.includes(2) && S.firstLyricMs[3]===350");
                await Scan(null);
                await Task.Delay(350);
                await Check("db.size===14 && S.order[0]===3 && S.lists[0].ids[0]===2");
                if(File.Exists(Path.Combine(Home,"cache-paths.json"))){
                    await JS("S.online=false,S.current=1,player(),openStage()");
                    await Task.Delay(750);
                    await Check("focusState.source.includes('缓存')&&focusState.art.includes('缓存')&&$('sleeve img')===null&&document.querySelector('#sleeve img').naturalWidth>0");
                }
                File.AppendAllText(log,"RELOAD PASS\n");return;
            }
            await Settle();
            await JS("S.online=false");
            await Scan(Path.Combine(Home,"..","fixtures"));
            await Task.Delay(650);
            await Check("db.size===14 && ids.length===14 && pending.size===14");
            await Check("[...$('actions').children].map(b=>b.dataset.act).join(',')==='playall,sort' && !$('actions').querySelector('.primary')");
            await JS("window.sortTest=document.querySelector('[data-act=sort]'),sortTest.click()");
            await Check("!$('menu').hidden");
            await JS("sortTest.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})),sortTest.click()");
            await Check("$('menu').hidden");
            await JS("trackMenu($('actions'),1)");
            await Check("!$('menu').querySelector('hr')&&!/队尾|移到最前|移到最后/.test($('menu').textContent)");
            await JS("closeMenu(),go('settings')");
            await Check("document.querySelector('.settings h3').textContent==='索引' && document.querySelector('.pref>div').textContent==='添加'");
            await JS("go('all')");
            await Check("[...db.values()].some(t=>t.artist&&t.duration>1 && t.cover)");
            await Check("db.get(1).duration>19 && db.get(1).duration<21");
            var copy=Path.Combine(Home,"duplicate");
            Directory.CreateDirectory(copy);
            File.Copy(lib.Map[1].Path,Path.Combine(copy,"copy.mp3"),true);
            File.Copy(lib.Map[9].Path,Path.Combine(copy,"rename.wav"),true);
            await Scan(copy);
            await Task.Delay(400);
            await Check("hiddenCount===2 && db.size===16 && ids.length===14");
            await JS("S.hideCopies=false,refreshCopies(),render()");
            await Check("ids.length===16");
            await JS("S.hideCopies=true,refreshCopies(),render()");
            lib.Commit(lib.Remove(copy));Sync();await Task.Delay(330);
            await Check("db.size===14 && ids.length===14");
            async Task Drag(int from,int to){
                var pos=JsonSerializer.Deserialize<double[]>(await JS("(()=>{const b=document.querySelector('.row').getBoundingClientRect();return [b.left+57,b.top+8]})()"))!;
                async Task Input(string type,int row){
                    await Web.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",JsonSerializer.Serialize(new{type,x=pos[0],y=pos[1]+50*row,button="left",buttons=type=="mouseReleased"?0:1,clickCount=1}));
                    await Task.Delay(95);
                }
                await Input("mousePressed",from);
                await Input("mouseMoved",to);
                await Input("mouseReleased",to);
            }
            await Drag(2,0);
            await Check("S.order[0]===3");
            await JS("like(2),editList(null,[3,1,2]),$('dialog').querySelector('input').value='夜间漫步',$('dialog').querySelector('[data-act=confirm]').click(),go(S.lists[0].id)");
            await Drag(2,0);
            await Check("S.order[0]===3 && ids.join(',')==='2,3,1'");
            await JS("go('all'),sortBy('title'),sortBy('manual'),playFrom(3)");
            async Task WaitTime(){
                for(int i=0;i<20;i++){
                    await Task.Delay(250);
                    File.AppendAllText(log,player!.State+" "+player.Time+" "+await JS("[seconds,S.current,isPlaying]")+"\n");
                    if(await JS("seconds>0")=="true")break;
                }
            }
            await WaitTime();
            await Check("isPlaying && seconds>0 && S.plays[3]===1");
            await JS("pause(),action('unselect'),$('toast').hidden=true");
            await Settle();
            if(File.Exists(Path.Combine(Home,"verify-public-metadata.flag"))){
                using var deadline=new CancellationTokenSource(TimeSpan.FromSeconds(32));
                var probe=new Lookup("MusicGalleryFixture008a42","Miles Davis","Kind of Blue",20);
                var result=new System.Collections.Concurrent.ConcurrentBag<string>();
                await Task.Run(()=>companion.Run(lib.Map[1],probe,true,true,
                    item=>result.Add($"{item.Kind} {item.Status} {item.Source}"),deadline.Token));
                File.AppendAllLines(log,result);
            }
            var sample=new Samples(File.ReadAllBytes(Path.Combine(Home,"..","fixtures","sub","cover.png")));
            companion=new(lib,sample);
            await JS("S.online=false,$('art').click()");
            await Task.Delay(420);
            await Check("!stage.hidden&&focusState.lines.length===9&&focusState.source==='本地 LRC'");
            await JS("displayLyrics('[00:00.00]作词：示例\\n[00:05.00]<00:05.00>窗<00:05.50>前<00:06.00>\\n[00:08.00]下一句')");
            await Check("focusState.current===-1 && verse.classList.contains('waiting') && !$('prelude').hidden && getComputedStyle(focusState.nodes[0]).visibility==='visible' && $('prelude').getBoundingClientRect().bottom<focusState.nodes[0].getBoundingClientRect().top && !verse.querySelector('.current')");
            await JS("timeDialog()");
            await Check("$('cueTime').value==='0:05.000' && parseCue('1:03.25')===63250 && parseCue('63.25')===63250 && Number.isNaN(parseCue('0:60'))");
            await JS("$('cueTime').value='0:06.250',$('cueTime').oninput()");
            await Check("offset()===-1250 && (syncLine(6.249),focusState.waiting) && (syncLine(6.25),focusState.current===0&&!focusState.waiting&&$('prelude').hidden) && (syncLine(9.25),focusState.current===1)");
            await JS("$('dialog').querySelector('.timingReset').click()");
            await Check("$('cueTime').value==='0:05.000' && offset()===0");
            await JS("$('dialog').querySelector('[data-act=dismiss]').click()");
            await Settle();
            await JS("syncLine(5.7)");
            await Check("focusState.current===0 && focusState.lines[0].cursor===1 && !verse.querySelector('[title]')");
            await Check("(()=>{const ink=verse.querySelector('.current .ink'),base=ink.parentNode.firstChild;let prev=-1;for(let i=0;i<100;i++){syncLine(5+i/100);const css=getComputedStyle(ink);const x=parseFloat(css.clipPath.split(',')[3]);if(!isFinite(x)||x<prev||ink.parentNode.firstChild!==base||css.color!=='rgb(255, 255, 255)'||css.transitionDuration!=='0s')return false;prev=x}return true})()");
            await JS("syncLine(6.4)");
            await Check("focusState.current===-1 && !focusState.waiting && $('prelude').hidden && focusState.position===0");
            await JS("stageLookup()");await Task.Delay(440);
            await Check("parseLyrics('[00:01.10]A\\n[00:01.10]B').lines[0].sub[0]==='B'");
            await Check("parseLyrics('<tt><p begin=\"00:00:01.500\"><span begin=\"1.5s\" end=\"2s\">A</span></p></tt>').lines[0].parts[0].end===2");
            await JS("focusState.nodes[4].click()");
            await Task.Delay(950);
            await Check("focusState.current===4 && Math.abs(seconds-8)<0.6");
            await JS("seconds=9,stageClock()");
            await Check("focusState.current===4&&focusState.lines[4].cursor>=3");
            await JS("send('seek',{ms:9000})");await Task.Delay(490);
            await Settle();
            await JS("window.sweep=[],window.begin=performance.now(),window.noteScroll=()=>{sweep.push(verse.scrollTop);if(performance.now()-begin<950)requestAnimationFrame(noteScroll)},requestAnimationFrame(noteScroll),pause()");
            await Task.Delay(450);
            await JS("begin=performance.now(),sweep=[],requestAnimationFrame(noteScroll)");
            await Task.Delay(1600);
            await JS("pause()");
            File.AppendAllText(log,"Live scroll "+await JS("[sweep.length, new Set(sweep).size,focusState.current]")+"\n");
            await Check("focusState.current>=5 && !focusState.browse");
            await JS("action('stageFull')");
            await Task.Delay(500);
            VerifyFullscreen(log);
            await Check("document.body.classList.contains('fullscreen')&&$('stage').offsetHeight===innerHeight");
            await JS("action('queue')");
            await Check("$('drawer').offsetWidth<=288&&$('drawer').offsetHeight<=369&&getComputedStyle($('drawer')).backdropFilter.includes('blur')&&getComputedStyle($('drawer')).backgroundColor.includes('rgba')");
            await JS("action('queue')");
            await JS("action('stageFull')");
            await Task.Delay(500);
            if(immersive)throw new Exception("restore failed");
            WindowState=System.Windows.WindowState.Maximized;
            await Settle();Fullscreen(true);await Settle();VerifyFullscreen(log);Fullscreen(false);await Settle();
            if(WindowState!=System.Windows.WindowState.Maximized)throw new Exception("maximize restore failed");
            WindowState=System.Windows.WindowState.Normal;
            await Settle();
            var beforeWidth=Width;
            var beforeHeight=Height;
            for(int i=0;i<10;i++){
                Width=i%2==0?760:930;Height=810;await Task.Delay(35);
                await Check("getComputedStyle(document.querySelector('aside')).transitionDuration==='0s'&&+getComputedStyle(document.querySelector('aside')).zIndex<+getComputedStyle(stage).zIndex");
            }
            Width=748;Height=515;
            await Settle();
            await Check("$('deck').getBoundingClientRect().bottom<=innerHeight+1");
            Width=425;Height=805;
            await Settle();
            await Check("$('versePanel').clientHeight>220 && $('stageControls').getBoundingClientRect().bottom<=innerHeight");
            await Check("!$('credits') && !document.querySelector('[data-act=stageFull]').offsetWidth && !document.querySelector('#stageBar [data-act=stageLyrics]').offsetWidth && !document.querySelector('[data-act=stageBack]').textContent");
            await Check("!document.querySelector('[title],.grip') && document.querySelector('.wordsButton').offsetWidth>0 && !document.querySelector('#stageControls [data-act=shuffle]').offsetWidth");
            await Check("[...$('stageControls').children].every(e=>e.offsetHeight===e.offsetWidth)");
            await Check("stage.getBoundingClientRect().top===0 && $('backdrop').clientHeight===innerHeight && $('backdrop').clientWidth===innerWidth");
            await JS("document.querySelector('[data-act=stageMenu]').click()");
            await Settle();
            await Check("$('menu').classList.contains('compact') && $('menu').children.length===3 && $('menu').offsetWidth<=200 && getComputedStyle($('menu').children[1],'::before').content==='none'");
            await JS("$('menu').lastElementChild.click()");
            await Check("$('dialog').open && $('dialog').querySelector('h2').textContent==='歌词校准' && $('dialog').scrollWidth<=$('dialog').clientWidth");
            await JS("$('dialog').querySelectorAll('[data-shift]')[1].click()");
            await Check("offset()===-100 && !S.firstLyricMs?.[S.current] && $('cueTime').value==='0:00.100'");
            await JS("$('dialog').querySelector('.cueNow').click()");
            await Check("Math.abs(parseCue($('cueTime').value)-seconds*1000)<2");
            await JS("$('cueTime').value='18.5',$('cueTime').oninput()");
            await Check("focusState.waiting && !$('prelude').hidden && $('prelude').getBoundingClientRect().bottom<focusState.nodes[0].getBoundingClientRect().top && getComputedStyle(focusState.nodes[0]).visibility==='visible'");
            await JS("$('dialog').querySelector('[data-act=dismiss]').click()");
            await Check("offset()===0");
            await JS("closeMenu(),document.querySelector('.wordsButton').click()");
            await Settle();
            await Check("stage.classList.contains('artOnly') && sleeve.offsetWidth>270 && $('stageControls').getBoundingClientRect().bottom<=innerHeight");
            await Check("Math.abs(sleeve.getBoundingClientRect().y-document.querySelector('.spread').getBoundingClientRect().y)<2 && $('meta').getBoundingClientRect().top>=sleeve.getBoundingClientRect().bottom");
            await JS("sleeve.click()");
            await Check("reduced.matches || (coverMotion.effect.getTiming().easing==='linear' && wordsMotion.effect.target===panel)");
            await Task.Delay(550);
            await Check("!stage.classList.contains('artOnly') && sleeve.offsetWidth<125 && verse.querySelector('.current .ink').offsetWidth>0");
            await Check("(()=>{displayLyrics('[00:00.00]'+('自动换行'.repeat(8)));syncLine(5.8);const line=focusState.lines[0];return line.chars[line.cursor].y>0&&line.chars.at(-1).y>=line.height*2})()");
            await JS("stageLookup()");await Task.Delay(390);
            Width=340;Height=360;
            await Settle();
            await Check("$('versePanel').clientHeight>70 && $('stageControls').getBoundingClientRect().bottom<=innerHeight+1");
            foreach(var size in new[]{(900,360),(1050,700),(650,500),(380,680),(815,580)}){
                Width=size.Item1;Height=size.Item2;await Task.Delay(210);
                await Check("$('stageControls').getBoundingClientRect().bottom<=innerHeight+1 && $('sleeve').getBoundingClientRect().top>=34 && $('versePanel').clientWidth>175");
            }
            Width=beforeWidth;Height=beforeHeight;
            await Settle();
            await Check("[...document.querySelectorAll('#stageBar button:not(.on)')].every(b=>getComputedStyle(b).borderTopWidth==='0px' && getComputedStyle(b).backgroundColor==='rgba(0, 0, 0, 0)')");
            await JS("document.querySelector('[data-act=stageMenu]').click()");
            await Check("$('menu').classList.contains('compact') && $('menu').children.length===3 && $('menu').lastElementChild.textContent==='歌词校准'");
            await JS("$('menu').lastElementChild.click(),$('dialog').querySelectorAll('[data-shift]')[1].click()");
            await Check("offset()===-100");
            await JS("$('dialog').querySelector('.timingReset').click()");
            await Check("offset()===0");
            await JS("$('dialog').querySelector('input').value='121',$('dialog').querySelector('[data-act=confirm]').click()");
            await Check("$('dialog').open");
            await JS("$('dialog').querySelector('input').value='0.35',$('dialog').querySelector('[data-act=confirm]').click()");
            await Check("S.current===3 && offset()===-350 && S.firstLyricMs[3]===350 && !$('dialog').open");
            await JS("closeMenu(),S.online=true,step(1)");
            await Check("reduced.matches || ($('backdrop').lastElementChild.getAnimations().length>0 && sleeve.lastElementChild.getAnimations().length>0)");
            await WaitTime();
            await Task.Delay(900);
            await Check("S.current===1 && offset()===0 && focusState.source==='LRCLIB' && focusState.art==='Cover Art Archive'");
            await Check("focusState.lines.length===1 && $('sleeve').querySelector('img').naturalWidth>0");
            lib.Cache.Configure(true,Home);lib.Cache.Configure(false,Home);MapCache();
            if(!Directory.EnumerateFiles(lib.Cache.Paths.Lyrics,"*.lrc").Any()||!Directory.EnumerateFiles(lib.Cache.Paths.Images,"*.jpg").Any())
                throw new Exception("Cache migration failed");
            await JS("S.online=false,stageLookup()");
            await Task.Delay(400);
            await Check("focusState.art.includes('缓存') && focusState.source.includes('缓存')");
            await JS("S.online=true,start(10)");
            await Task.Delay(800);
            await Check("focusState.art==='本地封面' && focusState.source==='本地 LRC'");
            if(sample.Calls!=5)throw new Exception("Unexpected requests "+sample.Calls);
            var isolated=lib.Map[1] with {Path=Path.Combine(copy,"copy.mp3")};
            using(var tagged=TagLib.File.Create(isolated.Path)){tagged.Tag.Lyrics="[00:01.00]内嵌测试";tagged.Save();}
            File.WriteAllText(Path.ChangeExtension(isolated.Path,".lrc"),"[00:01.00]文件测试");
            foreach(var (mode,expected) in new[]{("file","本地 LRC"),("embedded","内嵌歌词"),("network","LRCLIB · 缓存")}){
                string? source=null;
                await companion.Run(isolated,Companion.Identify(isolated,"","",""),false,false,
                    item=>{if(item.Kind=="lyrics")source=item.Source;},CancellationToken.None,mode);
                if(source!=expected)throw new Exception(mode+" got "+source);
                File.AppendAllText(log,mode+" "+source+" OK\n");
            }
            await JS("stageDetail({id:1,job:focusState.job-1,detail:{kind:'lyrics',value:'outdated'}})");
            await Check("focusState.id===10 && focusState.lines.length===9");
            await JS("closeStage()");
            await Check("reduced.matches || stage.getAnimations()[0].effect.getTiming().duration===380");
            await Task.Delay(480);
            await Check("stage.hidden");
            await JS("start(3)");
            await JS("step(1)");
            await WaitTime();
            await Check("S.current===S.order[1] && seconds>0");
            await JS("pause(),action('queue'),move([S.queue[3]],1,true)");
            await Check("S.queue[1]!==S.order[1]");
            await Settle();
            await JS("go('albums'),S.theme='light',applyTheme()");
            await Settle();
            Width=748;Height=520;
            await JS("go('all')");
            await Settle();
            await JS("go('settings')");
            await Settle();
            Width=425;Height=805;
            await JS("go('all')");await Settle();
            await Check("$('art').clientWidth>0 && $('bar').scrollWidth<=$('bar').clientWidth && $('player').scrollWidth<=$('player').clientWidth");
            await Check("[...$('controls').children].filter(b=>b.offsetWidth).map(b=>b.dataset.act).join(',')==='pause,next' && !$('audio').offsetWidth && !$('progress').offsetWidth && $('player').getBoundingClientRect().top>innerHeight*.8");
            await Check("!document.querySelector('.row .brandNote') && !$('status').textContent.includes('分钟') && !$('status').textContent.includes('来源')");
            await JS("setMiniLabel({title:'长标题'.repeat(18),artist:'长歌手'.repeat(18)}),refreshLabel()");
            await Check("reduced.matches || miniName.getAnimations({subtree:true}).length===2");
            await JS("player(),$('art').focus(),$('body').scrollTop=9999");
            await Check("getComputedStyle($('now')).outlineStyle==='none'");
            await Task.Delay(230);
            await Check("$('rows').lastElementChild.getBoundingClientRect().bottom<=$('player').getBoundingClientRect().top");
            await JS("window.beforeY=$('body').scrollTop,window.song=S.current,$('name').click()");
            await Check("reduced.matches || stage.getAnimations()[0].effect.getKeyframes()[0].clipPath.includes('inset')");
            await Task.Delay(540);
            await Check("!stage.hidden && stage.classList.contains('artOnly')");
            await JS("document.querySelector('[data-act=stageBack]').click()");
            await Check("reduced.matches || focusState.exiting && stage.getAnimations()[0].effect.getTiming().duration===420");
            await Task.Delay(540);
            await Check("stage.hidden && !focusState.exiting && S.current===song && $('body').scrollTop===beforeY");
            await JS("action('toggle')");
            await Check("reduced.matches || document.querySelector('aside').getAnimations().length>0");
            await Settle();
            await JS("S.theme='dark',applyTheme()");await Settle();
            await Check("getComputedStyle(document.querySelector('.nav .brandNote'),'::before').clipPath.includes('noteOutline')");
            await JS("action('toggle'),$('body').scrollTop=0");await Settle();
            await JS("go('settings'),$('body').scrollTop=560");await Settle();
            Width=340;Height=360;
            await JS("go('all')");await Settle();
            await Check("$('art').clientWidth>0 && $('bar').scrollWidth<=$('bar').clientWidth && $('player').scrollWidth<=$('player').clientWidth");
            await Check("edges.childElementCount===8 && getComputedStyle(caption).getPropertyValue('-webkit-app-region')==='drag'");
            await JS("caption.querySelector('[data-window=max]').click()");
            await Settle();
            await Check("document.body.classList.contains('maximized') && edges.offsetWidth===0");
            await JS("caption.querySelector('[data-window=max]').click()");
            await Settle();
            await Check("!document.body.classList.contains('maximized') && edges.firstChild.offsetWidth===5");
            await JS("go('all'),$('search').value='01',$('search').oninput()");
            await Check("ids.length>0 && ids.length<14");
            await JS("S.online=false,save()");
            await Task.Delay(500);
            File.AppendAllText(log,"PASS\n");
        }catch(Exception ex){Failure(ex,true);}
        finally{Close();}
    }
}
#endif



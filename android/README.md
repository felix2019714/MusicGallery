# MusicGallery 0.1.6 安卓预览版

从 [Android Release](https://github.com/felix2019714/MusicGallery/releases/tag/android-v0.1.6) 下载并安装 `MusicGallery-0.1.6-Android.apk`。与上一版使用相同包名和签名，建议直接覆盖安装，卸载会清空应用私有数据。支持 Android 8.0 及以上的 ARM64、ARMv7、x86_64 和 x86 设备。请使用更新过的 Android System WebView，界面需要较新的 Chromium 功能。预览版关闭了应用调试，使用开发机的调试证书签名。正式发布需另配长期签名证书。

## 初次使用

- 首次启动直接由系统询问音乐读取及通知权限，具体权限随 Android 版本变化，应用不再另弹说明窗口。新版 Android 的目录读写通过系统文件选择器授权，不申请所有文件访问权限。应用按屏幕最小宽度区分手机和平板，无需设备识别码。
- 首选「添加文件夹」。在 Android 的文件选择器中选 Music 或指定专辑目录并授权，可读取子目录、同名 LRC、TTML、TXT 及同目录图片。音乐文件留在原处。
- 「扫描设备音乐」需要音频读取权限，使用系统媒体库。系统可能同时收录录音等音频，通常不会提供旁边的歌词文件。两种来源可以同时添加。新增或移动文件后在侧栏点「重新扫描」。取消管理来源不会删除音乐。
- 点歌名播放，点小封面打开播放页。长按歌曲进入多选，点右侧圆圈勾选，可批量设置下一首播放、添加至我喜欢、添加至歌单和全选。
- 在所有歌曲或自建歌单中，点排序图标，选择底部「开始手动排序」。列表移位后，长按任意一行再拖动，靠近上下边缘可连续滚动。点返回或再次点排序图标退出。待播清单保留直接拖动小封面的操作。
- 竖屏浮条显示封面、歌名、歌手、上一首、播放或暂停、下一首。封面左缘对齐到浮条左端圆弧与直线的交点。最小屏宽低于 600 dp 的手机曲库锁定竖屏，打开播放页后支持跟随系统旋转，平板曲库支持横竖屏。音量滑块和实体音量键共用系统媒体音量。
- 点底部浮条进入播放页，点大封面切换歌词。横竖屏都可从封面、标题或顶部空白处向下滑动返回曲库。在歌词中间滑动仍用于浏览，滑到顶部后再下拉可返回。点歌词跳转，滑动浏览，右上角「…」可校准歌词及切换随机播放。横屏支持双栏。系统返回键会先关闭菜单、队列或播放页。切到后台后可从系统媒体卡片查看歌曲、歌手、封面和进度，控制播放或切歌。
- 默认允许使用无线网络和移动网络。Android 在安装时授予清单声明的 INTERNET 和 ACCESS_NETWORK_STATE 权限。若手机另有应用流量限制，可在「设置 → 播放页 → 联网检测」查看当前连接、检查两项歌词服务，并从「打开应用信息」进入设备设置。检测使用固定测试曲名。若选择「仅本地与缓存」，检测不会向外发起请求。
- 歌曲开始播放时优先匹配当前曲目，曲库后台任务暂缓发起新请求。打开播放页会复用正在进行的查询和已有结果。优先显示可用的时间轴缓存，再按设置核对本地来源。需要联网时并行查询 LRCLIB 和网易云音乐，先返回的合适时间轴可立即显示。多位歌手参与时按首位艺人、曲名及歌曲时长筛选。搜索失败时可在歌词区点「重试」，或从右上角「…」进入「搜索歌词与封面」修正曲名和歌手。封面使用网易云音乐和 iTunes 的元数据服务。查询使用曲名、艺人等信息，曲名可能来自文件名。不会上传音频。完全离线时，可在导入前打开「设置 → 播放页 → 仅本地与缓存」。
- 播放时整列歌词上移，当前句首行固定在歌词区上部并逐字点亮。多行歌词与翻译一起移动。手动浏览后可点「回到当前句」，或停留 4 秒自动恢复跟随。设置页的「关于 MusicGallery」列出了版本号和制作者 Felix H，点「操作说明」一行的「查看」可打开帮助。
- 播放页由安卓原生视图绘制封面和背景，歌词、控制键及菜单沿用共享界面。原生图层只读取已缓存的本地图片。快速连续切歌时会合并尚未开始的播放请求。
- 导入后保存歌曲信息和列表封面缩略图。旧曲库升级后在后台补建缩略图。曲库、歌单、收藏、历史、歌词校准和缓存保存在应用私有目录，与 Windows 版分开。更改缓存位置会向所选目录的 MusicGallery-Lyrics 或 MusicGallery-Covers 子目录复制已有和后续匹配的内容，应用仍使用内部缓存。卸载会清除私有数据。

## 构建

用 Android Studio 打开当前 `android` 目录，保留同级 `web` 目录。应用将共享界面作为资源打包，不需要本地服务器。原生服务负责播放、媒体会话、音频焦点和后台切歌。使用 VideoLAN LibVLC Android 3.6.5，源代码见 [VideoLAN](https://code.videolan.org/videolan/vlc-android)，LGPL 2.1 许可随 APK 分发。

本机使用 Android Studio 自带 JBR 21、SDK 36、Build Tools 34.0.0、Gradle 8.11.1 和 Android Gradle Plugin 8.2.0。项目使用腾讯 Gradle 分发镜像和官方 SHA-256。构建时优先复用项目中的临时离线仓库及经过校验的 LibVLC 文件，缺少时通过 Google Maven 和 Maven Central 解析。

在当前目录运行以下 PowerShell 命令。

```powershell
$env:JAVA_HOME='L:\Android Studio\jbr'
$env:ANDROID_HOME="$env:LOCALAPPDATA\Android\Sdk"
.\gradlew.bat :app:lintPreview :app:assemblePreview
New-Item -ItemType Directory -Force ..\output | Out-Null
Copy-Item app\build\outputs\apk\preview\app-preview.apk ..\output\MusicGallery-0.1.6-Android.apk
```

本机已有缓存时可添加 `--offline`。调试可使用 `:app:assembleDebug`。普通 `release` 构建没有预设签名密钥。

## 回归验证

运行 `:app:assembleDebug :app:assembleDebugAndroidTest` 后，在专用测试设备安装调试 APK 和测试 APK。第一条命令使用模拟数据检查匹配、缓存、播放优先、请求复用和离线模式。第二条命令联网查询公版曲目的时间轴，报告来源和耗时。第三条命令额外检查混音版曲目元数据及中西文曲目的时间轴可用性。

```powershell
adb shell am instrument -w com.musicgallery.player.test/com.musicgallery.player.LookupChecks
adb shell am instrument -w -e live public com.musicgallery.player.test/com.musicgallery.player.LookupChecks
adb shell am instrument -w -e live true com.musicgallery.player.test/com.musicgallery.player.LookupChecks
```

```powershell
& "$env:JAVA_HOME\bin\javac.exe" -encoding UTF-8 -d ..\.build\tagtest app\src\main\java\com\musicgallery\player\Tags.java tests\TagsTest.java
& "$env:JAVA_HOME\bin\java.exe" -cp ..\.build\tagtest com.musicgallery.player.TagsTest
```

使用已有的 `../tests/fixtures.ps1` 生成静音样本。向独立模拟器的 Music 目录复制样本后，依次检查文件夹授权、扫描设备音乐、重复项、长按多选、创建歌单、收藏、重新启动、封面与歌词过渡、歌词跳转、横竖屏切换、拖动队列、系统媒体控制和后台自动切歌。测试样本不会打进安装包。

0.1.6 继续使用 0.1.5 的逐句跟随方式。播放页切换时由 Android 分层绘制背景和封面。曲库保留当前歌曲的一张解码封面，重复进入同一首歌会复用歌词排版。回归检查包括竖屏连续进出、横屏返回、下滑关闭、点封面显示歌词和切歌后的封面状态。模拟器采用软件图形加速，帧耗时与真机不同。

0.1.5 在 Android 15 模拟器上用静音样本配合自编的定时文本，检查 1170 × 2532 手机和 2560 × 1600 平板布局。重点检查连续换句后的当前句首行位置、长句折行、附带副行、点句跳转和手动浏览后恢复。使用相邻两句高度不同的样本，核对每次换句结束后的首行是否回到相同位置。设备动效关闭时直接定位。

0.1.4 在 Android 15 模拟器上用逐秒计时的合成文本和静音样本检查横竖屏自动跟随、手动浏览后恢复、上下曲点击反馈、185 首待播清单、关于信息和操作说明。联网耗时取决于设备连接和服务响应。

0.1.3 在 1600 × 2560 的 Android 15 模拟器上检查竖屏浮条对齐、横竖屏菜单、185 首测试队列滚动、封面与歌词过渡和连续切歌。队列使用静音样本与测试索引。联网测试检查两首录屏中歌曲的曲名、艺人、时长和时间轴可用性。

0.1.2 在 Android 15 x86_64 模拟器上验证手机和平板布局、横竖屏下滑返回、系统授权和封面歌词过渡。0.1.1 已检验系统媒体卡片和音量联动，并使用 1,200 条测试索引检查快滑。歌词匹配的 Android 测试使用模拟响应验证主备服务、艺人和时长筛选及缓存。还在模拟器内使用《Auld Lang Syne》的测试索引检查联网查询、缓存和播放页显示，使用多艺人混音版曲名核对候选元数据。未下载歌曲音频。未在 ARM 真机上检验实际音质、厂商后台限制、功耗或不同网络下的歌词命中率。

内嵌歌词支持常见的 ID3 USLT、毫秒 SYLT、FLAC/Vorbis 注释、Opus 及 M4A 歌词标签，复杂分包、特殊编码和损坏标签可能需要同名歌词文件。

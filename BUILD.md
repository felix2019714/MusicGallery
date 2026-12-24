# 构建 MusicGallery 0.1.0

使用 Windows x64、PowerShell 7、.NET 10 SDK 和 WebView2。系统媒体接口使用 Windows SDK 10.0.19041 的 .NET 引用。此版本使用 .NET SDK 10.0.405 构建。将 Gallery 0.1.0 的压缩包解压到本机，执行以下命令并将路径替换为实际的目录。

~~~powershell
.\build.ps1 -GalleryDir 'D:\Gallery-0.1.0-x64'
~~~

脚本使用其中的 vlc 目录和 Raw\LICENSE.LGPL，不会调用 Gallery。NuGet 还原使用 .build\packages。日常调试直接运行 output\MusicGallery-Dev\MusicGallery.exe。如需生成 Windows x64 压缩包，请在命令后加 `-Package`，结果位于 `output` 目录。也可将 `-GalleryDir` 指向已解压的 MusicGallery 发布目录，脚本会从 `licenses` 子目录读取许可证。

## 回归检查

需要已加入 PATH 的 FFmpeg。先执行上面的构建。静音样本仅存在于 .build，歌词样本见 tests\demo.lrc。请在全新验证目录上运行首次检查。

~~~powershell
$env:NUGET_PACKAGES="$pwd\.build\packages"
.\tests\fixtures.ps1 "$pwd\.build\fixtures"
dotnet publish app -c Debug -r win-x64 --self-contained true -o .build\debug
Copy-Item output\MusicGallery-Dev\vlc .build\debug\vlc -Recurse
Start-Process .build\debug\MusicGallery.exe -ArgumentList @('--verify', ('"{0}\.build\qa"' -f $pwd)) -WindowStyle Hidden -Wait
Get-Content .build\qa\check.txt
~~~

要单独验证 Windows 系统媒体控制，请在新的验证目录中建立 system.flag 空文件后再运行验证命令。测试使用静音 FLAC，核对本应用的媒体会话、封面、进度、控制指令和无时间戳歌词回退。

再次运行同一条 Start-Process 命令验证重启和重扫。测试仅在 Debug 版启用，使用隔离目录、静音输出和模拟的联网匹配响应。若验证目录里有 verify-public-metadata.flag 文件，还会执行一次真实的封面服务与虚构歌名网络检查。正式应用没有调试入口。

界面通过 web/host.js 使用消息接口。其他平台可以实现同名的 post 和 receive 方法，提供文件选择、扫描、播放、缓存和窗口管理等原生能力。当前随附的原生端是 Windows WPF 与 WebView2。

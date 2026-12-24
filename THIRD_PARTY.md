# Third-party components

MusicGallery dynamically loads unmodified libraries. See the licenses directory and the VLC folder in the binary package.

- .NET and Windows Desktop 10.0.16, Microsoft and contributors. MIT and included notices. https://github.com/dotnet/runtime and https://github.com/dotnet/wpf
- Microsoft Edge WebView2 SDK 1.0.3179.45. Microsoft license and notices. https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3179.45
- Windows SDK .NET projection and WinRT.Runtime, Microsoft. https://www.nuget.org/packages/Microsoft.Windows.SDK.NET.Ref/10.0.19041.57
- TagLibSharp 2.3.0. Brian Nickel, Gabriel Burt, Stephen Shaw and contributors. LGPL 2.1. https://github.com/mono/taglib-sharp/tree/TaglibSharp-2.3.0
- LibVLCSharp 3.9.4. VideoLAN and contributors. LGPL 2.1 or later. https://code.videolan.org/videolan/LibVLCSharp/-/tree/3.9.4
- VLC 3.0.23 x64. VideoLAN and contributors. The original runtime from the supplied Gallery 0.1.0 local distribution is included with vlc/AUTHORS.txt and vlc/COPYING.txt. Individual modules have their own applicable licenses. https://download.videolan.org/pub/videolan/vlc/3.0.23/

The application loads LibVLC, LibVLCSharp and TagLibSharp as separate files, which can be replaced with compatible builds. No music is included.

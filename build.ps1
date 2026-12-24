param(
 [Parameter(Mandatory)][string]$GalleryDir,
 [string]$Dotnet="dotnet",
 [switch]$Package
)
$ErrorActionPreference="Stop"
Set-Location $PSScriptRoot
$env:NUGET_PACKAGES="$pwd\.build\packages"
$name=if($Package){'MusicGallery-'+([xml](Get-Content app\MusicGallery.csproj -Raw)).Project.PropertyGroup.Version+'-x64'}else{'MusicGallery-Dev'}
$out="$pwd\output\$name"
if(!(Test-Path -LiteralPath "$GalleryDir\vlc\libvlc.dll")){throw 'Choose the extracted Gallery folder containing vlc'}
$lgpl=Join-Path $GalleryDir 'Raw\LICENSE.LGPL'
if(!(Test-Path -LiteralPath $lgpl)){$lgpl=Join-Path $GalleryDir 'licenses\LGPL-2.1.txt'}
& $Dotnet publish app -c Release -r win-x64 --self-contained true -p:DebugType=None -p:DebugSymbols=false -o $out
if($LASTEXITCODE){throw 'Build failed'}
New-Item -ItemType Directory -Force -Path "$out\licenses","$out\vlc" |Out-Null
Copy-Item "$GalleryDir\vlc\*" "$out\vlc" -Recurse -Force
Copy-Item README.md,THIRD_PARTY.md,BUILD.md $out
Copy-Item -LiteralPath $lgpl -Destination "$out\licenses\LGPL-2.1.txt"
$specs=@('microsoft.web.webview2\1.0.3179.45','microsoft.netcore.app.runtime.win-x64\10.0.16','microsoft.windowsdesktop.app.runtime.win-x64\10.0.16')
foreach($spec in $specs){
 $folder=Join-Path $env:NUGET_PACKAGES $spec
 $key=$spec.Split('\')[0]
 Get-ChildItem $folder -File |Where-Object Name -Match 'LICENSE|NOTICE'|ForEach-Object {Copy-Item $_.FullName "$out\licenses\$key-$($_.Name)"}
}
if(!$Package){Get-Item "$out\MusicGallery.exe"|Select-Object FullName,Length;return}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip="$out.zip"
if(Test-Path $zip){$zip="$out-$(Get-Date -Format yyyyMMdd-HHmmss).zip"}
[IO.Compression.ZipFile]::CreateFromDirectory($out,$zip,[IO.Compression.CompressionLevel]::Optimal,$true)
Get-Item $zip|Select-Object FullName,Length


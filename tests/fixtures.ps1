param([string]$Folder)
$ErrorActionPreference="Stop"
New-Item -Path "$Folder\sub" -ItemType Directory -Force | Out-Null
# A PCM fixture containing digital silence for decoder and queue tests only.
$wav = [IO.BinaryWriter]::new([IO.File]::Create("$Folder\test.wav"))
$wav.Write([Text.Encoding]::ASCII.GetBytes("RIFF"))
$wav.Write([int](36+640000))
$wav.Write([Text.Encoding]::ASCII.GetBytes("WAVEfmt "))
$wav.Write([int]16)
$wav.Write([short]1)
$wav.Write([short]1)
$wav.Write([int]16000)
$wav.Write([int]32000)
$wav.Write([short]2)
$wav.Write([short]16)
$wav.Write([Text.Encoding]::ASCII.GetBytes("data"))
$wav.Write([int]640000)
$wav.Write([byte[]]::new(640000))
$wav.Close()
$names=@('海岸公路','夜行电车','云端来信','Sunlight','雾中的灯塔','晚风停留','Slow Motion','北纬三十度','遥远的山谷','Afterglow','远方的岛屿','晴日','午后的雨','回到港口')
$artists=@('时差乐队','南方来客','夏川','The Paper Moons','方舟','月光信号','林间回声')
$albums=@('沿途风景','城市深处','风的颜色','Soft Focus','蓝色时刻','星空漫游','四季留声')
for($i=0;$i -lt 13;$i++){
 $dest=if($i -lt 8){$Folder}else{"$Folder\sub"}
 $ext=@("mp3","flac","m4a","ogg")[$i%4]
 $track=$i+1
 $name=("{0:D2}" -f $track)
 $genre=@("Indie","Pop","Ambient","Electronic")[$i%4]
 & ffmpeg.exe -hide_banner -loglevel error -y -i "$Folder\test.wav" -metadata "title=$($names[$i])" -metadata "artist=$($artists[$i%7])" -metadata "album=$($albums[$i%7])" -metadata "genre=$genre" -metadata "track=$track" "$dest\$name.$ext"
 if($LASTEXITCODE){throw 'fixture encoding failed'}
}
$icon=[IO.File]::ReadAllBytes("$PSScriptRoot\..\app\MusicGallery.ico")
$last=6+16*([BitConverter]::ToUInt16($icon,4)-1)
$start=[BitConverter]::ToUInt32($icon,$last+12)
[IO.File]::WriteAllBytes("$Folder\sub\cover.png",$icon[$start..($icon.Length-1)])
Copy-Item "$PSScriptRoot\demo.lrc" "$Folder\03.lrc"
Copy-Item "$PSScriptRoot\demo.lrc" "$Folder\sub\09.lrc"

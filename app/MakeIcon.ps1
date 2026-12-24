# Package the original note into a Windows multi-resolution rounded icon.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationCore,WindowsBase
$image=[Windows.Media.Imaging.BitmapImage]::new([Uri]::new((Resolve-Path "$PSScriptRoot\..\web\music-note.jpg").Path))
$sizes=16,20,24,32,40,48,64,96,128,256
$frames=[Collections.Generic.List[byte[]]]::new()
foreach($n in $sizes){
    $visual=[Windows.Media.DrawingVisual]::new()
    $dc=$visual.RenderOpen()
    $bounds=[Windows.Rect]::new(0,0,$n,$n)
    $dc.PushClip([Windows.Media.RectangleGeometry]::new($bounds,$n*.274,$n*.274))
    $dc.DrawImage($image,$bounds)
    $dc.Pop()
    $dc.Close()
    $target=[Windows.Media.Imaging.RenderTargetBitmap]::new($n,$n,96,96,[Windows.Media.PixelFormats]::Pbgra32)
    $target.Render($visual)
    $png=[Windows.Media.Imaging.PngBitmapEncoder]::new()
    $png.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($target))
    $buf=[IO.MemoryStream]::new()
    $png.Save($buf)
    $frames.Add($buf.ToArray())
    $buf.Dispose()
}
$dest=[IO.MemoryStream]::new()
$writer=[IO.BinaryWriter]::new($dest)
$writer.Write([uint16]0)
$writer.Write([uint16]1)
$writer.Write([uint16]$sizes.Length)
$position=6+16*$sizes.Length
for($i=0;$i -lt $sizes.Length;$i++){
    $width=[byte]($sizes[$i]%256)
    $writer.Write($width)
    $writer.Write($width)
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]32)
    $writer.Write([uint32]$frames[$i].Length)
    $writer.Write([uint32]$position)
    $position+=$frames[$i].Length
}
foreach($frame in $frames){$writer.Write($frame)}
$writer.Flush()
[IO.File]::WriteAllBytes("$PSScriptRoot\MusicGallery.ico",$dest.ToArray())
$writer.Dispose()

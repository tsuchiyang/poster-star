param([Parameter(Mandatory=$true)][string]$ImagePath)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$stream=[IO.File]::OpenRead([IO.Path]::GetFullPath($ImagePath))
try {
    $image=[Drawing.Image]::FromStream($stream,$true,$true)
    try {
        if ($image.Width -lt 1 -or $image.Height -lt 1 -or ([long]$image.Width*$image.Height) -gt 80000000) { throw 'Invalid or excessive image dimensions.' }
        $bitmap=New-Object Drawing.Bitmap $image
        try {
            [void]$bitmap.GetPixel(0,0)
            [void]$bitmap.GetPixel($bitmap.Width-1,$bitmap.Height-1)
            @{width=$bitmap.Width;height=$bitmap.Height;format=$image.RawFormat.Guid.ToString();decoder='Windows-GDI-bitmap';decoded=$true} | ConvertTo-Json -Compress
        } finally {$bitmap.Dispose()}
    } finally {$image.Dispose()}
} finally {$stream.Dispose()}

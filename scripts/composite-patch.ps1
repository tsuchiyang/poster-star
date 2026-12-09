# Optional local compositing. MIT. No image model, resampling, drawing, or text rendering.
[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$Source,
 [Parameter(Mandatory=$true)][string]$Candidate,
 [Parameter(Mandatory=$true)][double[]]$Roi,
 [Parameter(Mandatory=$true)][string]$Output
)
$ErrorActionPreference='Stop'
if ($env:OS -ne 'Windows_NT') { throw 'This adapter requires Windows System.Drawing; no packages will be installed.' }
if ($PSVersionTable.PSEdition -ne 'Desktop' -or $PSVersionTable.PSVersion -lt [version]'5.1') { throw 'This adapter supports Windows PowerShell 5.1 (powershell.exe) with built-in .NET Framework System.Drawing. PowerShell 7/Core is not supported; run the script with powershell.exe. No packages will be installed.' }
if ($Roi.Count -ne 4) { throw 'ROI must contain exactly four integers: x0,y0,x1,y1.' }
foreach ($value in $Roi) {
 if ([double]::IsNaN($value) -or [double]::IsInfinity($value) -or $value -ne [Math]::Truncate($value) -or $value -lt 0 -or $value -gt [int]::MaxValue) { throw 'ROI coordinates must be finite nonnegative integers.' }
}
$sourcePath=[IO.Path]::GetFullPath($Source)
$candidatePath=[IO.Path]::GetFullPath($Candidate)
$outputPath=[IO.Path]::GetFullPath($Output)
$reportPath=$outputPath+'.json'
foreach ($inputPath in @($sourcePath,$candidatePath)) { if (-not (Test-Path -LiteralPath $inputPath -PathType Leaf)) { throw "Missing input file: $inputPath" } }
if ($outputPath -eq $sourcePath -or $outputPath -eq $candidatePath) { throw 'Output must not overwrite either input.' }
if ([IO.Path]::GetExtension($outputPath) -ine '.png') { throw 'Output must be a new lossless .png file.' }
if (-not (Test-Path -LiteralPath ([IO.Path]::GetDirectoryName($outputPath)) -PathType Container)) { throw 'Output parent directory must already exist.' }
if ((Test-Path -LiteralPath $outputPath) -or (Test-Path -LiteralPath $reportPath)) { throw 'Output or report already exists; use a new path.' }
Add-Type -AssemblyName System.Drawing
if (-not ('PosterLocalPatchV2' -as [type])) {
 Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.IO;
using System.Drawing;
using System.Drawing.Imaging;
public static class PosterLocalPatchV2 {
 static byte[] OmitEncoderColorMetadata(byte[] bytes) {
  // GDI+ adds sRGB/gAMA to a newly encoded PNG. Omit those declarations;
  // retain encoded image chunks unchanged and verify the saved RGB samples below.
  using(var output=new MemoryStream()) {
   output.Write(bytes,0,8);
   for(int p=8;p+12<=bytes.Length;) {
    int size=(bytes[p]<<24)|(bytes[p+1]<<16)|(bytes[p+2]<<8)|bytes[p+3];
    if(size<0 || (long)p+12+size>bytes.Length)throw new InvalidOperationException("Invalid encoder PNG chunk.");
    string type=System.Text.Encoding.ASCII.GetString(bytes,p+4,4);
    if(type!="eXIf" && type!="iCCP" && type!="gAMA" && type!="sRGB" && type!="cHRM")output.Write(bytes,p,size+12);
    p+=size+12;if(type=="IEND")break;
   }
   return output.ToArray();
  }
 }
 public static void CheckPng(string path) {
  byte[] bytes=File.ReadAllBytes(path);
  byte[] sig={137,80,78,71,13,10,26,10};
  if(bytes.Length<33)throw new ArgumentException("Invalid PNG input.");
  for(int i=0;i<8;i++)if(bytes[i]!=sig[i])throw new ArgumentException("Only PNG inputs supported.");
  if(bytes[24]!=8 || bytes[25]!=2)throw new ArgumentException("Only matching 8-bit RGB PNG supported; indexed/grayscale/RGBA/16-bit are rejected.");
  // Avoid implicit orientation/color-profile handling; no conversion is part of this route.
  for(int p=8;p+12<=bytes.Length;) {
   long size=((long)bytes[p]<<24)|((long)bytes[p+1]<<16)|((long)bytes[p+2]<<8)|bytes[p+3];
   if(size>int.MaxValue || p+12+size>bytes.Length)throw new ArgumentException("Invalid PNG chunk length.");
   string type=System.Text.Encoding.ASCII.GetString(bytes,p+4,4);
   if(type=="eXIf" || type=="iCCP" || type=="gAMA" || type=="sRGB" || type=="cHRM")throw new ArgumentException("Oriented/color-profile PNG not supported without an explicit conversion contract.");
   p+=(int)size+12;if(type=="IEND")break;
  }
 }
 public static object Run(string sourcePath,string candidatePath,int x0,int y0,int x1,int y1,string outputPath) {
  CheckPng(sourcePath);CheckPng(candidatePath);
  using(var source=new Bitmap(sourcePath))using(var candidate=new Bitmap(candidatePath)) {
   if(source.Width!=candidate.Width || source.Height!=candidate.Height || source.PixelFormat!=candidate.PixelFormat)throw new ArgumentException("Dimensions/channel modes must match; no rescaling or conversion.");
   if(source.PixelFormat!=PixelFormat.Format24bppRgb)throw new ArgumentException("Decoded input must be 24-bit RGB.");
   if(x1<=x0 || y1<=y0 || x0<0 || y0<0 || x1>source.Width || y1>source.Height)throw new ArgumentException("ROI is empty or outside the source canvas.");
   // GDI+ Clone may return ARGB even for a 24-bit source. Allocate matching
   // RGB storage and copy samples directly; never draw/rescale the input.
   using(var result=new Bitmap(source.Width,source.Height,PixelFormat.Format24bppRgb)) {
    for(int y=0;y<source.Height;y++)for(int x=0;x<source.Width;x++)result.SetPixel(x,y,source.GetPixel(x,y));
    for(int y=y0;y<y1;y++)for(int x=x0;x<x1;x++)result.SetPixel(x,y,candidate.GetPixel(x,y));
    using(var encoded=new MemoryStream()) {
     result.Save(encoded,ImageFormat.Png);
     byte[] png=OmitEncoderColorMetadata(encoded.ToArray());
     using(var file=new FileStream(outputPath,FileMode.CreateNew,FileAccess.Write)) {file.Write(png,0,png.Length);}
    }
   }
   // Re-decode the persisted PNG; this verifies pixels rather than compressed file bytes.
   CheckPng(outputPath);
   using(var saved=new Bitmap(outputPath)) {
    if(saved.Width!=source.Width || saved.Height!=source.Height || saved.PixelFormat!=source.PixelFormat)throw new InvalidOperationException("Saved dimensions/channel mode changed.");
    long protectedPixels=0,outsideChanged=0,insideChanged=0,patchMismatch=0;
    long[] outsideChangedChannels=new long[3];int[] outsideMaxAbsDifference=new int[3];
    for(int y=0;y<source.Height;y++)for(int x=0;x<source.Width;x++) {
     int original=source.GetPixel(x,y).ToArgb(), actual=saved.GetPixel(x,y).ToArgb();
     if(x>=x0 && x<x1 && y>=y0 && y<y1) {if(original!=actual)insideChanged++;if(actual!=candidate.GetPixel(x,y).ToArgb())patchMismatch++;}
     else {
      protectedPixels++;if(original!=actual)outsideChanged++;
      int[] differences={Math.Abs(((original>>16)&255)-((actual>>16)&255)),Math.Abs(((original>>8)&255)-((actual>>8)&255)),Math.Abs((original&255)-(actual&255))};
      for(int channel=0;channel<3;channel++){if(differences[channel]!=0)outsideChangedChannels[channel]++;outsideMaxAbsDifference[channel]=Math.Max(outsideMaxAbsDifference[channel],differences[channel]);}
     }
    }
    if(outsideChanged!=0 || patchMismatch!=0)throw new InvalidOperationException("Persisted output failed exact pixel verification; inspect retained evidence.");
    return new {width=source.Width,height=source.Height,mode="8-bit RGB PNG",roi=new[]{x0,y0,x1,y1},protectedPixels,outsideChangedPixels=outsideChanged,outsideChangedChannelsRgb=outsideChangedChannels,outsideMaxAbsDifferenceRgb=outsideMaxAbsDifference,insideChangedPixels=insideChanged,insideCandidateMismatchPixels=patchMismatch,decodedOutputVerified=true};
   }
  }
 }
}
'@
}
$sourceHash=(Get-FileHash -LiteralPath $sourcePath -Algorithm SHA256).Hash
$candidateHash=(Get-FileHash -LiteralPath $candidatePath -Algorithm SHA256).Hash
$timer=[Diagnostics.Stopwatch]::StartNew()
$pixels=[PosterLocalPatchV2]::Run($sourcePath,$candidatePath,[int]$Roi[0],[int]$Roi[1],[int]$Roi[2],[int]$Roi[3],$outputPath)
$timer.Stop()
if ((Get-FileHash -LiteralPath $sourcePath -Algorithm SHA256).Hash -ne $sourceHash -or (Get-FileHash -LiteralPath $candidatePath -Algorithm SHA256).Hash -ne $candidateHash) { throw 'Input changed during operation; result cannot be accepted.' }
$report=[ordered]@{operation='local rectangle copy, not image-model mask editing';host=[ordered]@{edition=$PSVersionTable.PSEdition;version=$PSVersionTable.PSVersion.ToString();runtime='.NET Framework built-in System.Drawing'};source=$sourcePath;candidate=$candidatePath;output=$outputPath;sourceSha256=$sourceHash;candidateSha256=$candidateHash;outputSha256=(Get-FileHash -LiteralPath $outputPath -Algorithm SHA256).Hash;roiConvention='top-left origin, integer half-open [x0,y0,x1,y1)';pixels=$pixels;elapsedSeconds=$timer.Elapsed.TotalSeconds;visualAcceptance='Not performed by script: review target, adjacent glyphs, background and seams separately.';limits='Windows PowerShell 5.1 only; matching 8-bit RGB PNG without EXIF/color profile chunks only; no resizing/color conversion; PNG ancillary metadata is not carried into derived output; original files remain unchanged. No OCR or QR decoding.'}
$json=$report | ConvertTo-Json -Depth 6
$bytes=[Text.UTF8Encoding]::new($false).GetBytes($json+[Environment]::NewLine)
$stream=[IO.FileStream]::new($reportPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write)
try {$stream.Write($bytes,0,$bytes.Length)} finally {$stream.Dispose()}
$json

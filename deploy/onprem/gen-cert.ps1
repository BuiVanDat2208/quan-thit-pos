# Tạo chứng chỉ tự ký trên Windows. Ưu tiên openssl (Git for Windows), nếu không có dùng container alpine.
param([string]$LanIp = '127.0.0.1')
$ErrorActionPreference = 'Stop'
$dir = Join-Path $PSScriptRoot 'certs'
New-Item -ItemType Directory -Force $dir | Out-Null
if (Test-Path "$dir\mseller.crt") { Write-Host "Đã có chứng chỉ tại $dir (xoá để tạo lại)."; return }
$host_ = $env:COMPUTERNAME.ToLower()
$san = "subjectAltName=DNS:mseller.local,DNS:localhost,DNS:$host_.local,IP:$LanIp,IP:127.0.0.1"
$openssl = Get-Command openssl -ErrorAction SilentlyContinue
if (-not $openssl -and (Test-Path "$env:ProgramFiles\Git\usr\bin\openssl.exe")) { $openssl = "$env:ProgramFiles\Git\usr\bin\openssl.exe" }
if ($openssl) {
  & $openssl req -x509 -nodes -newkey rsa:2048 -days 3650 -keyout "$dir\mseller.key" -out "$dir\mseller.crt" -subj "/C=VN/O=mSeller/CN=mseller.local" -addext $san
} else {
  docker run --rm -v "${dir}:/out" alpine:3.20 sh -c "apk add --no-cache openssl >/dev/null && openssl req -x509 -nodes -newkey rsa:2048 -days 3650 -keyout /out/mseller.key -out /out/mseller.crt -subj '/C=VN/O=mSeller/CN=mseller.local' -addext '$san'"
}
if ($LASTEXITCODE -ne 0) { throw 'Tạo chứng chỉ thất bại' }
Write-Host "Đã tạo chứng chỉ cho mseller.local / $LanIp"
Write-Host "Để trình duyệt tin cậy: Import-Certificate -FilePath '$dir\mseller.crt' -CertStoreLocation Cert:\LocalMachine\Root"

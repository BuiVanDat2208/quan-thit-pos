<#
  Cài đặt Quan Thit POS on-prem trên Windows 10/11 bằng Docker Desktop.
  Chạy PowerShell "Run as Administrator":
    Set-ExecutionPolicy -Scope Process Bypass; .\install-windows.ps1
#>
param([switch]$SkipFirewall, [switch]$SkipBackupTask)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Rand([int]$bytes) { -join ((1..$bytes) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) }) }

Write-Host '== 1. Kiểm tra Docker Desktop ==' -ForegroundColor Cyan
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Write-Host 'Chưa có Docker Desktop. Đang thử cài bằng winget...'
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    winget install -e --id Docker.DockerDesktop --accept-package-agreements --accept-source-agreements
    Write-Host 'Đã cài Docker Desktop. Hãy khởi động lại máy, mở Docker Desktop rồi chạy lại script này.' -ForegroundColor Yellow
  } else {
    Write-Host 'Tải tại https://www.docker.com/products/docker-desktop/ rồi chạy lại script.' -ForegroundColor Yellow
  }
  exit 1
}
$ok = $false
for ($i = 0; $i -lt 30; $i++) {
  docker info *> $null
  if ($LASTEXITCODE -eq 0) { $ok = $true; break }
  if ($i -eq 0) {
    $dd = "$env:ProgramFiles\Docker\Docker\Docker Desktop.exe"
    if (Test-Path $dd) { Start-Process $dd }
    Write-Host 'Đang chờ Docker Desktop khởi động...'
  }
  Start-Sleep 5
}
if (-not $ok) { throw 'Docker Desktop chưa chạy. Mở Docker Desktop rồi thử lại.' }

Write-Host '== 2. Tạo file .env ==' -ForegroundColor Cyan
if (-not (Test-Path .env)) {
  $c = Get-Content ..\.env.example -Raw
  $c = $c -replace '(?m)^POSTGRES_PASSWORD=.*', "POSTGRES_PASSWORD=$(Rand 16)"
  $c = $c -replace '(?m)^JWT_SECRET=.*', "JWT_SECRET=$(Rand 32)"
  $c = $c -replace '(?m)^JWT_REFRESH_SECRET=.*', "JWT_REFRESH_SECRET=$(Rand 32)"
  $c = $c -replace '(?m)^DEPLOY_MODE=.*', 'DEPLOY_MODE=onprem'
  [IO.File]::WriteAllText("$PSScriptRoot\.env", $c, (New-Object Text.UTF8Encoding $false))
  Write-Host 'Đã tạo .env với mật khẩu ngẫu nhiên.'
}

Write-Host '== 3. Chứng chỉ tự ký ==' -ForegroundColor Cyan
$ip = (Get-NetIPAddress -AddressFamily IPv4 |
  Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)' -and $_.PrefixOrigin -ne 'WellKnown' } |
  Select-Object -First 1).IPAddress
if (-not $ip) { $ip = '127.0.0.1' }
& "$PSScriptRoot\gen-cert.ps1" -LanIp $ip
$envText = Get-Content .env -Raw
$envText = $envText -replace '(?m)^CORS_ORIGINS=.*', "CORS_ORIGINS=https://mseller.local,https://$ip,https://localhost"
[IO.File]::WriteAllText("$PSScriptRoot\.env", $envText, (New-Object Text.UTF8Encoding $false))

Write-Host '== 4. Khởi động dịch vụ ==' -ForegroundColor Cyan
New-Item -ItemType Directory -Force backups | Out-Null
docker compose -f docker-compose.onprem.yml up -d --build
if ($LASTEXITCODE -ne 0) { throw 'docker compose up thất bại' }

if (-not $SkipFirewall) {
  Write-Host '== 5. Mở cổng tường lửa 80/443 (mạng Private) ==' -ForegroundColor Cyan
  foreach ($p in 80, 443) {
    if (-not (Get-NetFirewallRule -DisplayName "Quan Thit POS $p" -ErrorAction SilentlyContinue)) {
      New-NetFirewallRule -DisplayName "Quan Thit POS $p" -Direction Inbound -Protocol TCP -LocalPort $p -Action Allow -Profile Private, Domain | Out-Null
    }
  }
}

if (-not $SkipBackupTask) {
  Write-Host '== 6. Sao lưu: container "backup" chạy cron 02:00; thêm Task Scheduler dự phòng 03:00 ==' -ForegroundColor Cyan
  $script = Join-Path (Resolve-Path ..\scripts) 'backup.ps1'
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`""
  $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At 3am
  Register-ScheduledTask -TaskName 'Quan Thit POS Backup (tuan)' -Action $action -Trigger $trigger -RunLevel Highest -Force | Out-Null
}

Write-Host 'Đang chờ backend sẵn sàng...'
$ready = $false
for ($i = 0; $i -lt 60; $i++) {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1/api/v1/health' -TimeoutSec 3
    if ($r.StatusCode -eq 200) { $ready = $true; break }
  } catch {}
  Start-Sleep 3
}
if ($ready) {
  Write-Host "✅ Cài đặt Quan Thit POS xong! Truy cập https://$ip (hoặc https://localhost trên máy này)." -ForegroundColor Green
  Write-Host "   Mẹo mDNS: đổi tên máy thành 'mseller' (Rename-Computer mseller) để dùng https://mseller.local"
  Write-Host "   Bản sao lưu: $PSScriptRoot\backups"
} else {
  Write-Host '⚠️  Backend chưa phản hồi. Xem log: docker compose -f docker-compose.onprem.yml logs backend' -ForegroundColor Yellow
}

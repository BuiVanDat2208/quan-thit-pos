# Khôi phục trên Windows. Dùng: .\restore.ps1 -File ..\onprem\backups\mseller_20261223_020000.dump
param(
  [Parameter(Mandatory = $true)][string]$File,
  [string]$ComposeFile = "$PSScriptRoot\..\onprem\docker-compose.onprem.yml"
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path $File)) { throw "Không tìm thấy $File" }
$ans = Read-Host "CẢNH BÁO: dữ liệu hiện tại sẽ bị ghi đè. Gõ 'dong y' để tiếp tục"
if ($ans -ne 'dong y') { Write-Host 'Đã huỷ.'; exit 1 }
$cid = (docker compose -f $ComposeFile ps -q postgres).Trim()
docker compose -f $ComposeFile stop backend
docker cp (Resolve-Path $File).Path "${cid}:/tmp/r.dump"
docker compose -f $ComposeFile exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner --no-privileges /tmp/r.dump; rm -f /tmp/r.dump'
docker compose -f $ComposeFile start backend
Write-Host 'Khôi phục hoàn tất.'

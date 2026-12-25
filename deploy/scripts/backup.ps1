# Sao lưu thủ công trên Windows (Docker Desktop). Dùng: .\backup.ps1 [-ComposeFile ..\onprem\docker-compose.onprem.yml]
param(
  [string]$ComposeFile = "$PSScriptRoot\..\onprem\docker-compose.onprem.yml",
  [string]$OutDir = "$PSScriptRoot\..\onprem\backups"
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$ts = Get-Date -Format 'yyyyMMdd_HHmmss'
$file = Join-Path $OutDir "mseller_$ts.dump"
Write-Host "Đang sao lưu vào $file ..."
docker compose -f $ComposeFile exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -Fc -Z 6 --no-owner --no-privileges "$POSTGRES_DB" > /tmp/b.dump'
if ($LASTEXITCODE -ne 0) { throw "pg_dump thất bại" }
$cid = (docker compose -f $ComposeFile ps -q postgres).Trim()
docker cp "${cid}:/tmp/b.dump" $file
docker compose -f $ComposeFile exec -T postgres rm -f /tmp/b.dump | Out-Null
Write-Host "Hoàn tất: $file ($([math]::Round((Get-Item $file).Length/1MB,2)) MB)"

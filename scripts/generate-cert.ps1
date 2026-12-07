param(
    [string]$LanIp = ""
)

$ErrorActionPreference = "Stop"

$jdk25Keytool = "C:\Program Files\Eclipse Adoptium\jdk-25.0.2.10-hotspot\bin\keytool.exe"
$keytool = if (Test-Path $jdk25Keytool) { $jdk25Keytool } else { "keytool" }

if ([string]::IsNullOrWhiteSpace($LanIp)) {
    $ipLine = ipconfig | Select-String -Pattern "IPv4.*:\s*(\d+\.\d+\.\d+\.\d+)" | Select-Object -First 1
    if ($ipLine -and $ipLine.Matches.Count -gt 0) {
        $LanIp = $ipLine.Matches[0].Groups[1].Value
    }
}

$san = "DNS:localhost,IP:127.0.0.1"
if (-not [string]::IsNullOrWhiteSpace($LanIp)) {
    $san = "$san,IP:$LanIp"
}

$keystorePath = Join-Path $PSScriptRoot "..\src\main\resources\keystore.p12"
$keystorePath = [System.IO.Path]::GetFullPath($keystorePath)

if (Test-Path $keystorePath) {
    Remove-Item $keystorePath -Force
}

Write-Host "Gerando certificado autoassinado em $keystorePath"
Write-Host "SAN: $san"

& $keytool -genkeypair `
    -alias teamplay `
    -keyalg RSA `
    -keysize 2048 `
    -storetype PKCS12 `
    -keystore $keystorePath `
    -storepass teamplay `
    -keypass teamplay `
    -validity 3650 `
    -dname "CN=TeamPlay Local, OU=LAN, O=TeamPlay, L=Local, ST=Local, C=BR" `
    -ext "SAN=$san"

Write-Host "Certificado gerado com sucesso!"

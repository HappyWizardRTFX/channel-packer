[CmdletBinding()]
param([switch]$Install)

$ErrorActionPreference = 'Stop'
$source = Split-Path -Parent $PSScriptRoot
$destination = Split-Path -Parent $source
$setup = Join-Path $destination 'Channel-Packer-setup.exe'
$registration = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Channel Packer'
$config = Get-Content -LiteralPath (Join-Path $source 'src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json
$target = 'x86_64-pc-windows-msvc'

function Assert-ReadyForUpdate {
    if (Get-Process -Name 'channel-packer' -ErrorAction SilentlyContinue) {
        throw 'Save your project and close Channel Packer before updating.'
    }
    $existing = Get-ItemProperty -LiteralPath $registration -ErrorAction SilentlyContinue
    if ($existing -and $existing.InstallLocation.Trim('"') -ne $destination) {
        throw "Channel Packer is currently installed at $($existing.InstallLocation)."
    }
}

if ($Install) { Assert-ReadyForUpdate }

Push-Location -LiteralPath $source
try {
    npm.cmd run tauri build -- --target $target --bundles nsis --ci --no-sign
    if ($LASTEXITCODE -ne 0) { throw "Tauri build exited with code $LASTEXITCODE." }

    $targetDir = if ($env:CARGO_TARGET_DIR) {
        [IO.Path]::GetFullPath($env:CARGO_TARGET_DIR, $source)
    } else {
        Join-Path $source 'src-tauri\target'
    }
    $bundleDir = Join-Path $targetDir "$target\release\bundle\nsis"
    $bundle = Join-Path $bundleDir "$($config.productName)_$($config.version)_x64-setup.exe"
    Copy-Item -LiteralPath $bundle -Destination $setup -Force
    Write-Output $setup

    if ($Install) {
        Assert-ReadyForUpdate
        $result = Start-Process -FilePath $setup -ArgumentList "/S /D=$destination" -WorkingDirectory $destination -WindowStyle Hidden -PassThru -Wait
        if ($result.ExitCode -ne 0) { throw "Channel Packer installer exited with code $($result.ExitCode)." }

        $app = Get-Item -LiteralPath (Join-Path $destination 'channel-packer.exe')
        $entry = Get-ItemProperty -LiteralPath $registration
        if ($app.VersionInfo.ProductVersion -ne $config.version -or $entry.InstallLocation.Trim('"') -ne $destination) {
            throw 'The installed Channel Packer version or path does not match the release.'
        }
        Write-Output $app.FullName
    }
} finally {
    Pop-Location
}

[CmdletBinding()]
param(
    [switch]$Install,
    [switch]$SkipTests,
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
if ($CheckOnly -and ($Install -or $SkipTests)) {
    throw '-CheckOnly cannot be combined with -Install or -SkipTests.'
}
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
    if (-not $SkipTests) {
        if (-not (Test-Path -LiteralPath (Join-Path $source 'node_modules') -PathType Container)) {
            throw 'Frontend dependencies are missing. Run npm ci from the source directory.'
        }

        npm.cmd test
        if ($LASTEXITCODE -ne 0) { throw "npm test exited with code $LASTEXITCODE." }

        cargo test --locked --manifest-path src-tauri/Cargo.toml
        if ($LASTEXITCODE -ne 0) { throw "Cargo tests exited with code $LASTEXITCODE." }

        node scripts/generate-alpha-guide.mjs --check
        if ($LASTEXITCODE -ne 0) { throw "Alpha guide verification exited with code $LASTEXITCODE." }

        npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw "Frontend build exited with code $LASTEXITCODE." }
    }

    if ($CheckOnly) {
        Write-Output 'All four release checks passed.'
        return
    }

    # Rust embeds source locations in panic messages. Keep local profile and
    # staging paths out of the shipped executable, including paths with spaces.
    $previousFlags = $env:CARGO_ENCODED_RUSTFLAGS
    try {
        $separator = [char]31
        $flags = @()
        if ($previousFlags) {
            $flags += $previousFlags -split $separator
        } elseif ($env:RUSTFLAGS) {
            $flags += $env:RUSTFLAGS.Trim() -split '\s+'
        }
        $cargoHome = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $HOME '.cargo' }
        $flags += "--remap-path-prefix=$HOME=home"
        $flags += "--remap-path-prefix=$([IO.Path]::GetTempPath().TrimEnd('\'))=build"
        $flags += "--remap-path-prefix=$source=channel-packer"
        $flags += "--remap-path-prefix=$cargoHome=cargo"
        if ($env:CARGO_TARGET_DIR) { $flags += "--remap-path-prefix=$env:CARGO_TARGET_DIR=target" }
        $env:CARGO_ENCODED_RUSTFLAGS = $flags -join $separator
        npm.cmd run tauri build -- --target $target --bundles nsis --ci --no-sign
        if ($LASTEXITCODE -ne 0) { throw "Tauri build exited with code $LASTEXITCODE." }
    } finally {
        $env:CARGO_ENCODED_RUSTFLAGS = $previousFlags
    }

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

Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'

function Assert-True([bool] $Condition, [string] $Message) {
    if (-not $Condition) { throw $Message }
}

function Assert-Failure([scriptblock] $Action, [string] $Message) {
    try {
        & $Action
    } catch {
        if ($_.Exception.Message -like "*$Message*") { return }
        throw
    }
    throw "Expected failure containing '$Message'."
}

function New-Zip([string] $Entry, [string] $Body) {
    if ([IO.File]::Exists($fixtureZip)) {
        [IO.File]::Delete($fixtureZip)
    }
    $archive = [IO.Compression.ZipFile]::Open($fixtureZip, [IO.Compression.ZipArchiveMode]::Create)
    try {
        $entryStream = $archive.CreateEntry($Entry).Open()
        $writer = New-Object IO.StreamWriter($entryStream)
        try {
            $writer.Write($Body)
        } finally {
            $writer.Dispose()
        }
    } finally {
        $archive.Dispose()
    }
}

function New-Manifest([string] $Mode) {
    $hash = (Get-FileHash -LiteralPath $fixtureZip -Algorithm SHA256).Hash
    $line = "$hash  cepheus-windows-x64.zip"
    switch ($Mode) {
        'incorrect' { $line = "$(('0' * 64))  cepheus-windows-x64.zip" }
        'not-exact' { $line = "$hash  cepheus-windows-x64.zip.bad" }
        'duplicate' { $line = "$line" + [Environment]::NewLine + "$line" }
    }
    [IO.File]::WriteAllText($fixtureManifest, $line)
}

# Resolve the public URLs using local fixtures. No network or release secrets are used.
function Invoke-RestMethod {
    [CmdletBinding()]
    param([string] $Uri, [string] $UserAgent)
    $fixtureUrls.Add($Uri)
    Assert-True ($Uri -ceq 'https://api.github.com/repos/Astrokoala-Studio/cepheus/releases/latest') "Unexpected latest URL $Uri."
    return [pscustomobject] @{ tag_name = $fixtureLatest }
}

function Invoke-WebRequest {
    [CmdletBinding()]
    param([string] $Uri, [string] $OutFile, [string] $UserAgent, [switch] $UseBasicParsing)
    $fixtureUrls.Add($Uri)
    $base = "https://github.com/Astrokoala-Studio/cepheus/releases/download/$fixtureDownloadTag"
    switch -CaseSensitive ($Uri) {
        "$base/SHA256SUMS" { [IO.File]::Copy($fixtureManifest, $OutFile) }
        "$base/cepheus-windows-x64.zip" { [IO.File]::Copy($fixtureZip, $OutFile) }
        default { throw "Unexpected asset URL $Uri." }
    }
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$installer = Join-Path (Join-Path $PSScriptRoot '..\..') 'install.ps1'
$location = Join-Path ([IO.Path]::GetTempPath()) ('cepheus-installer-test-' + [Guid]::NewGuid().ToString('N'))
[void] [IO.Directory]::CreateDirectory($location)
$fixtureZip = Join-Path $location 'fixture.zip'
$fixtureManifest = Join-Path $location 'SHA256SUMS'
$fixtureUrls = New-Object 'System.Collections.Generic.List[string]'
$fixtureLatest = 'v1.2.3'
$fixtureDownloadTag = 'v1.2.3'
$initialDirectory = $env:CEPHEUS_INSTALL_DIR
$initialVersion = $env:CEPHEUS_VERSION
$initialProcessPath = $env:Path
$registry = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
$initialUserPath = $registry.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
$initialPathKind = $null
if ($null -ne $initialUserPath) {
    $initialPathKind = $registry.GetValueKind('Path')
}

try {
    $registry.SetValue('Path', '%LOCALAPPDATA%\CepheusInstallerFixture', [Microsoft.Win32.RegistryValueKind]::ExpandString)
    $env:CEPHEUS_INSTALL_DIR = Join-Path $location 'Custom install directory'
    $env:CEPHEUS_VERSION = $null
    $installed = Join-Path $env:CEPHEUS_INSTALL_DIR 'cepheus.exe'
    New-Zip 'cepheus.exe' 'first release'
    New-Manifest 'valid'
    & $installer
    Assert-True ($fixtureUrls.Count -eq 3) 'Expected latest metadata and exactly two pinned downloads.'
    Assert-True ([IO.File]::ReadAllText($installed) -ceq 'first release') 'Latest executable is missing or damaged.'
    Assert-True (($env:Path.Split(';') | Select-Object -First 1) -ceq $env:CEPHEUS_INSTALL_DIR) 'Current process PATH is missing the install directory.'

    $env:CEPHEUS_VERSION = '1.2.4-rc.1'
    $fixtureDownloadTag = 'v1.2.4-rc.1'
    $fixtureUrls.Clear()
    New-Zip 'cepheus.exe' 'second release'
    New-Manifest 'valid'
    & $installer
    Assert-True ($fixtureUrls.Count -eq 2) 'Pinned releases must not request latest metadata.'
    Assert-True ([IO.File]::ReadAllText($installed) -ceq 'second release') 'The second install did not replace the existing executable.'
    $userPath = $registry.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    Assert-True ($userPath -ceq "$env:CEPHEUS_INSTALL_DIR;%LOCALAPPDATA%\CepheusInstallerFixture") 'User PATH is missing the install directory, duplicated it, or changed its expandable entry.'
    Assert-True ($registry.GetValueKind('Path') -eq [Microsoft.Win32.RegistryValueKind]::ExpandString) 'User PATH registry type changed.'

    New-Manifest 'incorrect'
    Assert-Failure { & $installer } 'SHA-256 mismatch'
    New-Manifest 'not-exact'
    Assert-Failure { & $installer } 'exactly one checksum'
    New-Manifest 'duplicate'
    Assert-Failure { & $installer } 'exactly one checksum'
    New-Zip '../cepheus.exe' 'outside'
    New-Manifest 'valid'
    Assert-Failure { & $installer } 'archive root'
    Assert-True ([IO.File]::ReadAllText($installed) -ceq 'second release') 'A failed install damaged the installed executable.'
    Assert-True (-not [IO.File]::Exists((Join-Path $location 'cepheus.exe'))) 'An archive entry escaped the install directory.'

    $fixtureLatest = 'v0.6.10'
    $env:CEPHEUS_VERSION = 'latest'
    $fixtureUrls.Clear()
    Assert-Failure { & $installer } 'predates checksummed native releases'
    Assert-True ($fixtureUrls.Count -eq 1) 'Legacy releases should only request latest metadata.'
    $env:CEPHEUS_VERSION = 'v1.2.3/../invalid'
    $fixtureUrls.Clear()
    Assert-Failure { & $installer } 'must be a release version'
    Assert-True ($fixtureUrls.Count -eq 0) 'An invalid release pin triggered a network request.'
    Assert-True (@(Get-ChildItem -LiteralPath $env:CEPHEUS_INSTALL_DIR -Force).Count -eq 1) 'Temporary install files were left behind.'
} finally {
    if ($null -eq $initialUserPath) {
        $registry.DeleteValue('Path', $false)
    } else {
        $registry.SetValue('Path', $initialUserPath, $initialPathKind)
    }
    $registry.Dispose()
    $env:Path = $initialProcessPath
    $env:CEPHEUS_INSTALL_DIR = $initialDirectory
    $env:CEPHEUS_VERSION = $initialVersion
    Remove-Item -LiteralPath $location -Recurse -Force
}

Write-Host 'Windows installer checks passed.'

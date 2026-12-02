& {
    Set-StrictMode -Version 2
    $ErrorActionPreference = 'Stop'

    function Add-CepheusPathEntry([string] $PathValue, [string] $Directory, [bool] $Expand) {
        foreach ($entry in $PathValue.Split(';')) {
            $candidate = $entry.Trim().Trim('"')
            if ($Expand) {
                $candidate = [Environment]::ExpandEnvironmentVariables($candidate)
            }
            $candidate = $candidate.Replace('/', '\').TrimEnd('\')
            if ([string]::Equals($candidate, $Directory, [StringComparison]::OrdinalIgnoreCase)) {
                return $PathValue
            }
        }
        if ([string]::IsNullOrEmpty($PathValue)) {
            return $Directory
        }
        return "$Directory;$PathValue"
    }

    function Add-CepheusToPath([string] $Directory) {
        $env:Path = Add-CepheusPathEntry $env:Path $Directory $false
        try {
            $registry = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
            try {
                $old = $registry.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
                $kind = [Microsoft.Win32.RegistryValueKind]::String
                if ($null -ne $old) {
                    $kind = $registry.GetValueKind('Path')
                }
                $updated = Add-CepheusPathEntry $old $Directory ($kind -eq [Microsoft.Win32.RegistryValueKind]::ExpandString)
                if ($updated -ceq $old) {
                    return
                }
                $registry.SetValue('Path', $updated, $kind)
            } finally {
                $registry.Dispose()
            }

            # Windows Explorer refreshes its environment when it receives WM_SETTINGCHANGE.
            if (-not ('CepheusInstaller.EnvironmentNotification' -as [type])) {
                Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

namespace CepheusInstaller {
    public static class EnvironmentNotification {
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr SendMessageTimeout(
            IntPtr window, uint message, IntPtr wParam, string lParam,
            uint flags, uint timeout, out IntPtr result);

        public static void Broadcast() {
            IntPtr result;
            SendMessageTimeout(new IntPtr(0xffff), 0x001a, IntPtr.Zero, "Environment", 2, 1000, out result);
        }
    }
}
'@
            }
            [CepheusInstaller.EnvironmentNotification]::Broadcast()
        } catch {
            Write-Warning "Cepheus is installed at $Directory. To keep it on PATH for future shells, add that directory to your user PATH in Windows settings."
        }
    }

    function Get-CepheusTag([string] $Repository) {
        $tag = $env:CEPHEUS_VERSION
        if ([string]::IsNullOrEmpty($tag) -or $tag -ceq 'latest') {
            try {
                $latest = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repository/releases/latest" -UserAgent 'cepheus-installer' -ErrorAction Stop
                $tag = [string] $latest.tag_name
            } catch {
                throw 'Could not resolve the latest Cepheus release. Set CEPHEUS_VERSION to a published version to install it directly.'
            }
        } elseif ($tag -cmatch '^[0-9]') {
            $tag = "v$tag"
        }
        if ($tag -cnotmatch '\Av[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?\z') {
            throw 'CEPHEUS_VERSION must be a release version such as 1.0.0 or v1.0.0.'
        }
        if ($tag.StartsWith('v0.')) {
            throw "Cepheus $tag predates checksummed native releases. Use a published v1.0.0 or later, or build from source at https://github.com/$Repository#readme."
        }
        return $tag
    }

    function Get-CepheusAsset([string] $BaseUrl, [string] $Asset, [string] $Destination) {
        try {
            Invoke-WebRequest -Uri "$BaseUrl/$Asset" -OutFile $Destination -UseBasicParsing -UserAgent 'cepheus-installer' -ErrorAction Stop
        } catch {
            throw "Could not download $Asset from $BaseUrl. Check that the selected release publishes this asset."
        }
    }

    function Save-CepheusExecutable([string] $ArchiveFile, [string] $StageFile) {
        Add-Type -AssemblyName System.IO.Compression
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $archive = [IO.Compression.ZipFile]::OpenRead($ArchiveFile)
        try {
            if ($archive.Entries.Count -ne 1 -or $archive.Entries[0].FullName -cne 'cepheus.exe' -or $archive.Entries[0].Length -eq 0) {
                throw 'The ZIP must contain only a nonempty cepheus.exe at the archive root.'
            }
            $source = $archive.Entries[0].Open()
            try {
                $destination = [IO.File]::Open($StageFile, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
                try {
                    $source.CopyTo($destination)
                    $destination.Flush($true)
                } finally {
                    $destination.Dispose()
                }
            } finally {
                $source.Dispose()
            }
        } finally {
            $archive.Dispose()
        }
    }

    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
        throw 'This installer runs on Windows. Use install.sh on Linux, macOS, or HarmonyOS PC.'
    }
    $architecture = $env:PROCESSOR_ARCHITEW6432
    if ([string]::IsNullOrEmpty($architecture)) {
        $architecture = $env:PROCESSOR_ARCHITECTURE
    }
    if ($architecture -ne 'AMD64') {
        throw 'This release provides a Windows x64 executable.'
    }

    $installDirectory = $env:CEPHEUS_INSTALL_DIR
    if ([string]::IsNullOrEmpty($installDirectory)) {
        $installDirectory = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)) 'Cepheus\bin'
    }
    if ($installDirectory -cnotmatch '\A[A-Za-z]:[\\/]' -or $installDirectory -match '[;\x00-\x1f]') {
        throw 'CEPHEUS_INSTALL_DIR must be an absolute local Windows path without semicolons or control characters.'
    }
    $installDirectory = [IO.Path]::GetFullPath($installDirectory).TrimEnd('\', '/')
    if ($installDirectory.Length -le 2) {
        throw 'CEPHEUS_INSTALL_DIR must name a directory below the drive root.'
    }

    $repository = 'Astrokoala-Studio/cepheus'
    $asset = 'cepheus-windows-x64.zip'
    $originalProtocol = [Net.ServicePointManager]::SecurityProtocol
    $downloadDirectory = $null
    $stageDirectory = $null
    try {
        if ($PSVersionTable.PSEdition -eq 'Desktop') {
            [Net.ServicePointManager]::SecurityProtocol = $originalProtocol -bor [Net.SecurityProtocolType]::Tls12
        }
        $tag = Get-CepheusTag $repository
        $baseUrl = "https://github.com/$repository/releases/download/$tag"
        $downloadDirectory = Join-Path ([IO.Path]::GetTempPath()) ("cepheus-install-" + [Guid]::NewGuid().ToString('N'))
        [void] [IO.Directory]::CreateDirectory($downloadDirectory)

        $manifestPath = Join-Path $downloadDirectory 'SHA256SUMS'
        Get-CepheusAsset $baseUrl 'SHA256SUMS' $manifestPath
        $assetPattern = '\A([0-9A-Fa-f]{64}) [ *]' + [regex]::Escape($asset) + '\z'
        $hashes = @(
            foreach ($line in [IO.File]::ReadLines($manifestPath)) {
                $match = [regex]::Match($line, $assetPattern)
                if ($match.Success) {
                    $match.Groups[1].Value
                }
            }
        )
        if ($hashes.Count -ne 1) {
            throw "SHA256SUMS must contain exactly one checksum for $asset."
        }

        $archivePath = Join-Path $downloadDirectory $asset
        Get-CepheusAsset $baseUrl $asset $archivePath
        if ((Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash -ne $hashes[0]) {
            throw "SHA-256 mismatch for $asset."
        }

        [void] [IO.Directory]::CreateDirectory($installDirectory)
        $stageDirectory = Join-Path $installDirectory ('.cepheus-install-' + [Guid]::NewGuid().ToString('N'))
        [void] [IO.Directory]::CreateDirectory($stageDirectory)
        $staged = Join-Path $stageDirectory 'cepheus.exe'
        Save-CepheusExecutable $archivePath $staged
        $executable = Join-Path $installDirectory 'cepheus.exe'

        if ([IO.File]::Exists($executable)) {
            if (([IO.File]::GetAttributes($executable) -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
                throw "Cannot replace a reparse point at $executable."
            }
            $backup = Join-Path $stageDirectory 'previous.exe'
            try {
                [IO.File]::Replace($staged, $executable, $backup)
            } catch {
                if (-not [IO.File]::Exists($executable) -and [IO.File]::Exists($backup)) {
                    try {
                        [IO.File]::Move($backup, $executable)
                    } catch {
                        $stageDirectory = $null
                        throw "Could not restore the previous executable. Its backup is at $backup."
                    }
                }
                throw
            }
        } else {
            [IO.File]::Move($staged, $executable)
        }

        Add-CepheusToPath $installDirectory
        Write-Host "Installed Cepheus $tag to $executable"
        Write-Host 'Run cepheus --version to check the installation.'
    } finally {
        [Net.ServicePointManager]::SecurityProtocol = $originalProtocol
        foreach ($directory in @($stageDirectory, $downloadDirectory)) {
            if ($null -ne $directory) {
                Remove-Item -LiteralPath $directory -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
    }
}

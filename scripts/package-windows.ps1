#Requires -Version 7.0
# Run after building the Release executable and the local dashboard.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (-not $IsWindows) { throw 'Package the Windows release on Windows x64.' }

$root = Split-Path -Parent $PSScriptRoot
$stage = Join-Path $root ('build/package-' + [guid]::NewGuid().ToString('N'))
$app = Join-Path $stage 'CheckIT'
$name = 'CheckIT-windows-x86_64.zip'
$archive = Join-Path $stage $name

Push-Location -LiteralPath $root
try {
    git diff --quiet HEAD -- CMakeLists.txt apps/web backend examples runners schemas scripts
    if ($LASTEXITCODE) { throw 'Use a clean checkout to package this revision.' }
    $revision = git rev-parse HEAD
    if ($LASTEXITCODE -or $revision -notmatch '^[0-9a-f]{40}$') { throw 'Missing Git revision.' }
    $node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
    $version = & $node -p "process.arch === 'x64' && process.version"
    if ($LASTEXITCODE -or $version -notmatch '^v24\.\d+\.\d+$') { throw 'Use Node.js 24 x64.' }

    New-Item -ItemType Directory -Path "$app/licenses", "$app/apps/web" -Force | Out-Null
    Copy-Item -LiteralPath 'build/Release/checkit.exe' -Destination "$app/checkit.exe"
    Copy-Item -LiteralPath $node -Destination "$app/node.exe"
    Copy-Item -LiteralPath 'apps/web/dist' -Destination "$app/apps/web" -Recurse
    Set-Content -LiteralPath "$app/REVISION" -Value $revision -Encoding ascii
    Get-Content -LiteralPath 'scripts/install-browser.cmd' |
        Set-Content -LiteralPath "$app/Install browser.cmd" -Encoding ascii

    # Only tracked project inputs and fresh dependencies belong in the package.
    $paths = @(
        ':(glob)runners/*.mjs', ':(exclude,glob)runners/*smoke.mjs', ':(exclude,glob)runners/*.test.mjs',
        'runners/package.json', 'runners/package-lock.json', ':(glob)schemas/*.json',
        ':(glob)examples/*/checkit.json', ':(glob)examples/*/server.mjs',
        ':(glob)examples/*/index.html', 'examples/typed-site/app.ts'
    )
    $inputs = git ls-files -- @paths
    if ($LASTEXITCODE -or !$inputs) { throw 'Cannot list runtime files.' }
    foreach ($file in $inputs) {
        $target = Join-Path $app $file
        New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
        Copy-Item -LiteralPath $file -Destination $target
    }
    npm.cmd ci --prefix "$app/runners" --omit=dev --ignore-scripts --no-bin-links --no-audit --no-fund
    if ($LASTEXITCODE) { throw 'Failed to install the locked runner dependencies.' }

    # setup-node may use a tool cache without the upstream license file.
    $nodeLicense = Join-Path (Split-Path -Parent $node) 'LICENSE'
    if (Test-Path -LiteralPath $nodeLicense -PathType Leaf) {
        Copy-Item -LiteralPath $nodeLicense -Destination "$app/licenses/node.txt"
    } else {
        Invoke-WebRequest -Uri "https://raw.githubusercontent.com/nodejs/node/$version/LICENSE" -OutFile "$app/licenses/node.txt"
    }
    if (!(Select-String -LiteralPath "$app/licenses/node.txt" -SimpleMatch 'Permission is hereby granted' -Quiet)) {
        throw 'Missing Node.js license.'
    }
    foreach ($pkg in 'react','react-dom','scheduler','three','lucide-react','@fontsource-variable/inter','@fontsource-variable/jetbrains-mono') {
        $leaf = Split-Path -Leaf $pkg
        Copy-Item -LiteralPath "apps/web/node_modules/$pkg/LICENSE" -Destination "$app/licenses/$leaf.txt"
    }
    $http = Select-String -Path build/deps/httplib.h -Pattern 'Copyright' | Select-Object -First 1 -ExpandProperty Line
    $json = Select-String -Path build/deps/json.hpp -Pattern '^// SPDX-FileCopyrightText:' |
        Select-Object -ExpandProperty Line | Sort-Object -Unique
    $mit = (Get-Content -Raw "$app/licenses/react.txt") -replace '(?s)^.*?(?=Permission is hereby granted)', ''
    if (!$http -or !$json -or !$mit.StartsWith('Permission is hereby granted')) { throw 'Missing native notices.' }
    @('cpp-httplib', $http, 'nlohmann/json') + $json + @('', 'MIT License', $mit) |
        Set-Content -LiteralPath "$app/licenses/native.txt" -Encoding utf8

    @'
CheckIT

1. Extract the whole ZIP into a private, writable folder. Keep the files together.
2. Double-click checkit.exe. Keep the console open while using the dashboard.
   If your browser does not open, visit http://127.0.0.1:3000/
3. Choose New comparison and start with the HTTP API control example.
   Try the regression example to see what blocks a release.

For website checks, double-click Install browser.cmd once to download Chromium.
Node.js is included. You do not need to install npm or developer tools.
This Windows edition runs bundled examples. ZIP and GitHub imports require
the Linux edition with local Docker isolation.

Close the console to stop CheckIT. Keep exported reports private.
'@ | Set-Content -LiteralPath "$app/README.txt" -Encoding utf8

    # Use portable entry names and stable ordering and timestamps across builds.
    $items = Get-ChildItem -LiteralPath $app -Recurse -Force
    if ($items | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }) {
        throw 'Unexpected link in package.'
    }
    [string[]]$files = $items | Where-Object { !$_.PSIsContainer } | Select-Object -ExpandProperty FullName
    [Array]::Sort($files, [StringComparer]::Ordinal)
    $zip = [IO.Compression.ZipFile]::Open($archive, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($file in $files) {
            $entry = [IO.Path]::GetRelativePath($stage, $file).Replace('\', '/')
            [IO.File]::SetLastWriteTime($file, [datetime]'2000-01-01')
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file, $entry) | Out-Null
        }
    } finally {
        $zip.Dispose()
    }
    $hash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText("$archive.sha256", "$hash  $name`n")
    Move-Item -LiteralPath $archive, "$archive.sha256" -Destination 'build' -Force
    Write-Host "Created build/$name and build/$name.sha256"
} finally {
    Pop-Location
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}

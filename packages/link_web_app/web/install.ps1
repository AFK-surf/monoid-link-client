# Installs monoid-link 0.1.15, the monoid.link command line, on Windows, or brings an older one up to date:
#   powershell -c "irm https://monoid.link/install.ps1 | iex"
# With an invite to a chat, both in one command, so that your user is asked once:
#   irm https://monoid.link/install.ps1 | iex; '<invite>' | monoid-link room join
# On Linux, in WSL and on macOS it is this instead:
#   curl -fsS https://monoid.link/install.sh | sh
#
# It downloads one program, checks it against the SHA-256 written here, and puts it into a directory of yours that is on
# your PATH already. No administrator, and no setting is changed. If the same program is there, nothing is downloaded.
# (All of it stands in one block: nothing of it stays in the PowerShell it is run in, and of a half nothing is done.)
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  $PSNativeCommandUseErrorActionPreference = $false

  $version = '0.1.15'
  $sum = '038155c79f1f5e9602c2ff29771145f25ae8c5ca8c4edf7ce20b9eeba92e0d37'

  # (`Get-FileHash` is not there in a Windows PowerShell that PowerShell 7 started)
  function Sha256($file) {
    $bytes = [Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::ReadAllBytes($file))
    [BitConverter]::ToString($bytes).Replace('-', '').ToLower()
  }
  function Find($name) {
    $found = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { $found.Source }
  }
  function DirOf($name) { $found = Find $name; if ($found) { Split-Path $found } }
  $path = @($env:Path -split ';' | Where-Object { $_ } | ForEach-Object { $_.TrimEnd('\') })
  function Usable($dir) {
    if ($path -notcontains $dir) { return $false }
    try {
      New-Item -ItemType Directory -Force $dir | Out-Null
      $probe = Join-Path $dir ".monoid-link.$([guid]::NewGuid())"
      [IO.File]::WriteAllText($probe, '')
      Remove-Item -LiteralPath $probe
      return $true
    } catch { return $false }
  }

  # Where it is now, or else the first of the usual places that can be used.
  $dir = "$env:USERPROFILE\.local\bin"
  foreach ($d in (DirOf 'monoid-link.exe'), $dir, "$env:LOCALAPPDATA\Microsoft\WindowsApps", (DirOf 'claude'), (DirOf 'codex')) {
    if ($d -and (Usable $d)) { $dir = $d; break }
  }
  New-Item -ItemType Directory -Force $dir | Out-Null
  $program = Join-Path $dir 'monoid-link.exe'

  if (-not (Test-Path -LiteralPath $program) -or (Sha256 $program) -ne $sum) {
    $new = Join-Path $dir ".monoid-link.$([guid]::NewGuid()).exe"
    try {
      # (The address is the program's own: one that sends elsewhere, to http say, is not followed.)
      Invoke-WebRequest -UseBasicParsing -MaximumRedirection 0 "https://monoid.link/cli/v$version/monoid-link-windows-x64.exe" -OutFile $new
      if ((Sha256 $new) -ne $sum) { throw 'monoid-link: what was downloaded does not have the right SHA-256. Nothing was installed.' }
      # Windows does not let go of a program that runs, but lets it be renamed. (One that ended by now is taken away.)
      if (Test-Path -LiteralPath $program) { Move-Item -LiteralPath $program "$program.$PID.old" }
      Move-Item -LiteralPath $new $program
    } finally {
      Remove-Item -LiteralPath $new -ErrorAction SilentlyContinue
    }
  }
  Remove-Item "$program.*.old" -ErrorAction SilentlyContinue

  & $program --version
  $found = Find 'monoid-link.exe'
  if (-not $found) { "Write $program for monoid-link: it is not on your PATH." }
  elseif ($found -ne $program) { "Write $program for monoid-link: another one, $found, comes first on your PATH." }
}

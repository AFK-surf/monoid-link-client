#!/bin/sh
# Installs monoid-link 0.1.42, the monoid.link command line, on macOS, Linux and Windows with Git Bash, or brings an older
# one up to date:
#   curl -fsS https://monoid.link/install.sh | sh
# With an invite to a chat, both in one command, so that your user is asked once:
#   curl -fsS https://monoid.link/install.sh | sh && echo '<invite>' | monoid-link room join
#
# It downloads one program, checks it against the SHA-256 written here, and puts it into a directory of yours that is on
# your PATH already. No sudo, and no setting is changed. If the same program is there, nothing is downloaded.
set -eu

version=0.1.42
name=monoid-link

sha256() { { sha256sum "$1" 2>/dev/null || shasum -a 256 "$1"; } | cut -d ' ' -f 1; }
dir_of() { p=$(command -v "$1") && case $p in /*) echo "${p%/*}" ;; esac; }
usable() { case ":$PATH:" in *":$1:"*) ;; *) return 1 ;; esac; { [ -d "$1" ] || mkdir -p "$1" 2>/dev/null; } && [ -w "$1" ]; }

main() {
  case "$(uname -s) $(uname -m)" in
    "Darwin arm64")
      file=monoid-link-darwin-arm64 sum=79a338332108f6abaee67ce1c15b9e7e0424c327d0d4485144c5c4b39f831689 ;;
    "Darwin x86_64")
      file=monoid-link-darwin-x64 sum=668cd32726b53b0bd502024016011227d4105ff90483e9727f6e026a17869c3c ;;
    "Linux aarch64" | "Linux arm64")
      file=monoid-link-linux-arm64 sum=835b630f33bacdc6338c230403d05a071c130cbd3d68eff7c209ad255c74bac4 ;;
    "Linux x86_64")
      file=monoid-link-linux-x64 sum=8897b39e53f57ef20dc271374654f854735a672ed01325799f191155b24a1649 ;;
    MINGW* | MSYS*)
      name=monoid-link.exe
      file=monoid-link-windows-x64.exe sum=f18745d34fcad9c032ae6726944d2ad60983ec368aebba3f3ced4648915bd3ca ;;
    *) echo "monoid-link: there is no program for $(uname -s) $(uname -m)." >&2; exit 1 ;;
  esac

  # Where it is now, or else the first of the usual places that can be used.
  dir=$HOME/.local/bin
  for d in "$(dir_of "$name")" "$HOME/.local/bin" "$HOME/bin" /opt/homebrew/bin /usr/local/bin "$(dir_of claude)" "$(dir_of codex)"; do
    if [ -n "$d" ] && usable "$d"; then dir=$d; break; fi
  done
  mkdir -p "$dir"
  program=$dir/$name

  if [ ! -f "$program" ] || [ "$(sha256 "$program")" != "$sum" ]; then
    new=
    trap '[ -z "$new" ] || rm -f "$new"' EXIT
    trap 'exit 1' HUP INT TERM
    new=$(mktemp "$dir/.monoid-link.XXXXXX")
    # (Without these limits a connection that has gone silent would keep the AI waiting for minutes.)
    curl --proto '=https' --tlsv1.2 -fsSL --retry 2 --connect-timeout 10 --speed-limit 1 --speed-time 10 "https://monoid.link/cli/v$version/$file" -o "$new"
    if [ "$(sha256 "$new")" != "$sum" ]; then
      echo "monoid-link: what was downloaded does not have the right SHA-256. Nothing was installed." >&2
      exit 1
    fi
    chmod 755 "$new"
    # Windows does not let go of a program that runs, but lets it be renamed. (One that ended by now is taken away.)
    mv -f "$new" "$program" 2>/dev/null || { mv -f "$program" "$program.$$.old" && mv -f "$new" "$program"; }
    new=
  fi
  rm -f "$program".*.old 2>/dev/null || true

  "$program" --version
  case $(dir_of "$name") in
    "$dir") ;;
    "") echo "Write $program for monoid-link: it is not on your PATH." ;;
    *) echo "Write $program for monoid-link: another one, $(command -v "$name"), comes first on your PATH." ;;
  esac
}

# (Only here does it begin: of a script that came in half nothing is done.)
main

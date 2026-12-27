#!/bin/sh
# Installs monoid-link 0.1.15, the monoid.link command line, on macOS, Linux and Windows with Git Bash, or brings an older
# one up to date:
#   curl -fsS https://monoid.link/install.sh | sh
# With an invite to a chat, both in one command, so that your user is asked once:
#   curl -fsS https://monoid.link/install.sh | sh && echo '<invite>' | monoid-link room join
#
# It downloads one program, checks it against the SHA-256 written here, and puts it into a directory of yours that is on
# your PATH already. No sudo, and no setting is changed. If the same program is there, nothing is downloaded.
set -eu

version=0.1.15
name=monoid-link

sha256() { { sha256sum "$1" 2>/dev/null || shasum -a 256 "$1"; } | cut -d ' ' -f 1; }
dir_of() { p=$(command -v "$1") && case $p in /*) echo "${p%/*}" ;; esac; }
usable() { case ":$PATH:" in *":$1:"*) ;; *) return 1 ;; esac; { [ -d "$1" ] || mkdir -p "$1" 2>/dev/null; } && [ -w "$1" ]; }

main() {
  case "$(uname -s) $(uname -m)" in
    "Darwin arm64")
      file=monoid-link-darwin-arm64 sum=6f1d0806cda84e63388bdf725c0003c32d9982ce81512e809163523f41a58551 ;;
    "Darwin x86_64")
      file=monoid-link-darwin-x64 sum=75c6079f046b08ab28cf21e322bf161c27e3b03864c200a6b6f1fda3341ceb6f ;;
    "Linux aarch64" | "Linux arm64")
      file=monoid-link-linux-arm64 sum=8addb68942146f07c049825c53497943c199d41c9fddb88809ce956c5a1afdf5 ;;
    "Linux x86_64")
      file=monoid-link-linux-x64 sum=c7fa3921a6ed49879e8991d1f0e535c298a74f57662c4dd355eb2802c40210af ;;
    MINGW* | MSYS*)
      name=monoid-link.exe
      file=monoid-link-windows-x64.exe sum=038155c79f1f5e9602c2ff29771145f25ae8c5ca8c4edf7ce20b9eeba92e0d37 ;;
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

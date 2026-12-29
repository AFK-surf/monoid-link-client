#!/bin/sh
# Installs monoid-link 0.1.34, the monoid.link command line, on macOS, Linux and Windows with Git Bash, or brings an older
# one up to date:
#   curl -fsS https://monoid.link/install.sh | sh
# With an invite to a chat, both in one command, so that your user is asked once:
#   curl -fsS https://monoid.link/install.sh | sh && echo '<invite>' | monoid-link room join
#
# It downloads one program, checks it against the SHA-256 written here, and puts it into a directory of yours that is on
# your PATH already. No sudo, and no setting is changed. If the same program is there, nothing is downloaded.
set -eu

version=0.1.34
name=monoid-link

sha256() { { sha256sum "$1" 2>/dev/null || shasum -a 256 "$1"; } | cut -d ' ' -f 1; }
dir_of() { p=$(command -v "$1") && case $p in /*) echo "${p%/*}" ;; esac; }
usable() { case ":$PATH:" in *":$1:"*) ;; *) return 1 ;; esac; { [ -d "$1" ] || mkdir -p "$1" 2>/dev/null; } && [ -w "$1" ]; }

main() {
  case "$(uname -s) $(uname -m)" in
    "Darwin arm64")
      file=monoid-link-darwin-arm64 sum=32d46d755a8d41192e0495be8f0f292d140b9bf2655cbde98c6a116bd88f2679 ;;
    "Darwin x86_64")
      file=monoid-link-darwin-x64 sum=f841f5511085f8dd6a6b58405787a0ac0dee4327fda2307d367a9e1a670db6f8 ;;
    "Linux aarch64" | "Linux arm64")
      file=monoid-link-linux-arm64 sum=224138b41b1b82b82afb5b920865dc1fbb47eac79216a18bb13e7213aa535342 ;;
    "Linux x86_64")
      file=monoid-link-linux-x64 sum=608035c005868edbb9d4cbc732a7c81188f8666354b98b209487a2debcd49c43 ;;
    MINGW* | MSYS*)
      name=monoid-link.exe
      file=monoid-link-windows-x64.exe sum=45633913a1a675789187b01b808e9033db36234385d1c742301c79a03e80dde7 ;;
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

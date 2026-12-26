#!/bin/sh
# Installs monoid-link 0.1.7, the monoid.link command line, on macOS, Linux and Windows with Git Bash, or brings an older
# one up to date:
#   curl -fsS https://monoid.link/install.sh | sh
#
# It downloads one program, checks it against the SHA-256 written here, and puts it into a directory of yours that is on
# your PATH already. No sudo, and no setting is changed. If the same program is there, nothing is downloaded.
set -eu

version=0.1.7
name=monoid-link

sha256() { { sha256sum "$1" 2>/dev/null || shasum -a 256 "$1"; } | cut -d ' ' -f 1; }
dir_of() { p=$(command -v "$1") && case $p in /*) echo "${p%/*}" ;; esac; }
usable() { case ":$PATH:" in *":$1:"*) ;; *) return 1 ;; esac; { [ -d "$1" ] || mkdir -p "$1" 2>/dev/null; } && [ -w "$1" ]; }

main() {
  case "$(uname -s) $(uname -m)" in
    "Darwin arm64")
      file=monoid-link-darwin-arm64 sum=6e8bf6ada27d1492fef9d7690d5092663bd7d9feb128fd6dffd9a4b7569ad76e ;;
    "Darwin x86_64")
      file=monoid-link-darwin-x64 sum=677d57cf33b9f4858574a0e0d92fdcd973f087b2c00f8db738b8f761cb04d680 ;;
    "Linux aarch64" | "Linux arm64")
      file=monoid-link-linux-arm64 sum=ac3aa70c25ca6477ce4c7024aa8795e02546e650652f34deaf0ad0390923dca8 ;;
    "Linux x86_64")
      file=monoid-link-linux-x64 sum=7f2dc1b183e24ce5e311810eca5b5af5a2d22632e70e8503b1b79fc4641ac507 ;;
    MINGW* | MSYS*)
      name=monoid-link.exe
      file=monoid-link-windows-x64.exe sum=c6b4e3496dacc776c6b1d4331d952dfc72fa30727b2685714c253bdc3450b63e ;;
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
    curl --proto '=https' --tlsv1.2 -fsSL --retry 2 "https://monoid.link/cli/v$version/$file" -o "$new"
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

#!/bin/sh
# CJK fonts for the Chrome CI tests. Two steps of ci.yml, with a cache of the .deb files between them:
#
#   sh scripts/ci-apt-fonts.sh missing
#   sh scripts/ci-apt-fonts.sh install <dir> <packages>
#
# The key names the runner image and the packages, so cached .deb files are installed without contacting a mirror.
# On a miss or invalid checksum, the mirror is queried with short timeouts (apt's default 30 s * 10 retries can stall
# past the 8-minute job timeout) and rotated once on failure.
set -eu

usage() {
  echo "usage: ci-apt-fonts.sh missing | install <dir> <packages>" >&2
  exit 2
}

missing() {
  if [ -n "$(fc-list :lang=zh 2>/dev/null || true)" ]; then
    packages=""
  else
    packages="fonts-noto-cjk"
  fi
  echo "missing: ${packages:-nothing}"
  sum=$(printf '%s' "$packages" | sha256sum | cut -c 1-16)
  {
    echo "packages=$packages"
    echo "key=apt-v1-${ImageOS:-linux}-${ImageVersion:-0}-$sum"
  } >>"$GITHUB_OUTPUT"
}

# Runs a command as root for at most $1 seconds and reports how long it took.
timed() {
  limit=$1
  shift
  began=$(date +%s)
  remaining=$((deadline - began))
  if [ "$remaining" -le 0 ]; then
    echo "CJK font setup timed out" >&2
    exit 124
  fi
  if [ "$limit" -gt "$remaining" ]; then limit=$remaining; fi
  rc=0
  sudo env DEBIAN_FRONTEND=noninteractive timeout --foreground -k 2 "$limit" "$@" || rc=$?
  echo "$(basename "$1") $2: $(($(date +%s) - began)) s, exit $rc"
  return "$rc"
}

# Only Ubuntu's own lists: the runner image also includes other vendors' repositories.
download() {
  sources=/etc/apt/sources.list.d/ubuntu.sources
  set -- -c "$debs.conf" -q \
    -o Acquire::http::Timeout=8 \
    -o Acquire::https::Timeout=8 \
    -o Acquire::Retries=1 \
    -o Dir::Etc::sourcelist="$sources" \
    -o Dir::Etc::sourceparts=-
  timed 15 apt-get update "$@" -o APT::Update::Error-Mode=any || return 1
  # shellcheck disable=SC2086 # packages is a space-separated list
  timed 60 apt-get install "$@" -y --no-install-recommends --download-only \
    -o Dir::Cache::Archives="$debs" $packages || return 1
  (cd "$debs" && sha256sum ./*.deb >SHA256SUMS)
}

installed() {
  for package in $packages; do
    [ "$(dpkg-query -W -f='${db:Status-Status}' "$package" 2>/dev/null)" = installed ] || return 1
  done
}

# Install via apt first so dependency mismatches fail before unpacking anything. With no sources, apt reads only these
# .deb files. If apt timed out (exit >= 124), finish unpacking and configuring via dpkg.
unpack() {
  [ -s "$debs/SHA256SUMS" ] || return 1
  (cd "$debs" && sha256sum --check --quiet SHA256SUMS) || return 1
  timed 60 apt-get install -c "$debs.conf" -q -y --no-install-recommends \
    -o Dpkg::Options::=--force-unsafe-io \
    -o Dpkg::Use-Pty=0 \
    -o Dir::Etc::sourcelist=/dev/null \
    -o Dir::Etc::sourceparts=- \
    "$debs"/*.deb && return
  [ "$rc" -ge 124 ] || return 1
  for _ in 1 2; do
    timed 30 dpkg --unpack --skip-same-version --force-unsafe-io "$debs"/*.deb &&
      timed 30 dpkg --configure -a &&
      installed && return
    sleep 1
  done
  return 1
}

# Move the first mirror to the end of the runner's mirror list.
next_mirror() {
  list=/etc/apt/apt-mirrors.txt
  [ -f "$list" ] && [ "$(wc -l <"$list")" -gt 1 ] || return 0
  echo "apt: trying another mirror than $(head -n 1 "$list")"
  sed -e '1h;1d;$G' "$list" | awk -F '\t' '{ print $1 "\tpriority:" NR }' >"$debs/mirrors"
  sudo cp "$debs/mirrors" "$list"
  rm -f "$debs/mirrors"
}

install_packages() {
  if [ -z "$packages" ]; then
    echo "missing: nothing"
    return 0
  fi
  # Cache recovery, both mirrors and unpacking share a single budget.
  deadline=$(($(date +%s) + 90))
  mkdir -p "$debs/partial"
  trap 'rm -f "$debs.conf"' EXIT
  # Clear runner image hooks that can hang or run slow post-install checks.
  for hook in DPkg::Pre-Invoke DPkg::Post-Invoke DPkg::Pre-Install-Pkgs \
    APT::Update::Pre-Invoke APT::Update::Post-Invoke \
    APT::Update::Post-Invoke-Success; do
    echo "#clear $hook;"
  done >"$debs.conf"
  if unpack; then
    echo "installed from the cache"
  else
    rm -f "$debs"/*.deb "$debs/SHA256SUMS"
    if ! download; then
      next_mirror
      rm -f "$debs"/*.deb "$debs/SHA256SUMS"
      sudo rm -rf "$debs/partial" "$debs/lock"
      mkdir -p "$debs/partial"
      download
    fi
    unpack
  fi
  # Remove root-owned apt state before caching.
  sudo rm -rf "$debs/partial" "$debs/lock"
  if [ -z "$(fc-list :lang=zh 2>/dev/null || true)" ]; then
    echo "fonts-noto-cjk installed, but fc-list :lang=zh is empty" >&2
    exit 1
  fi
}

[ $# -ge 1 ] || usage
case $1 in
missing)
  [ $# -eq 1 ] || usage
  missing
  ;;
install)
  [ $# -eq 3 ] || usage
  debs=${2%/}
  [ -n "$debs" ] || debs=/
  packages=$3
  install_packages
  ;;
*)
  usage
  ;;
esac

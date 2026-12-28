#!/bin/sh
# Noto's CJK fonts for the Chrome tests, with a cache of the package kept by ci.yml:
#
#   sh scripts/ci-cjk-fonts.sh <cache dir>
#
# The package is pinned and only unpacked: its files land where the package manager puts them, and it has nothing to run.
# A package manager that is cut off on a slow runner leaves its lock and half a database to whoever tries next.
set -eu

dir=${1:?usage: ci-cjk-fonts.sh <cache dir>}
package=fonts-noto-cjk_20240730+repack1-1build1_all.deb
sum=be378a571b8f49b4b9146f7d13b31990950d35ee3e0bf1999f554c3ed5670dc0

whole() {
  [ -f "$dir/$package" ] && [ "$(sha256sum "$dir/$package" | cut -d ' ' -f 1)" = "$sum" ]
}

if whole; then
  echo "$package: from the cache"
else
  mkdir -p "$dir"
  # The last one keeps what the others drop once a newer version is out.
  for ubuntu in \
    http://azure.archive.ubuntu.com/ubuntu \
    https://archive.ubuntu.com/ubuntu \
    https://snapshot.ubuntu.com/ubuntu/20261201T000000Z; do
    curl -fsSL --connect-timeout 5 --speed-limit 1000000 --speed-time 10 \
      -o "$dir/$package" "$ubuntu/pool/main/f/fonts-noto-cjk/$package" && whole && break
    echo "$package: not from $ubuntu" >&2
  done
  whole
fi

sudo dpkg-deb --extract "$dir/$package" /

# Reading the new fonts once also keeps Chrome from waiting for it later.
korean=$(fc-match -f '%{family[0]}' sans-serif:lang=ko)
if [ "$korean" != "Noto Sans CJK KR" ]; then
  echo "Korean text would be drawn with $korean" >&2
  exit 1
fi

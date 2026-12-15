#!/bin/sh
set -eu
umask 077
caller=$PWD
cd "$(dirname "$0")"
root="$HOME/.local/share/rex-council-next"
bin="$HOME/.local/bin"
entry="$bin/council-next"
mkdir -p "$root/releases" "$bin"
if [ -e "$entry" ] && [ ! -L "$entry" ]; then
  echo "保留已有文件 $entry，请先检查" >&2
  exit 1
fi
previous=$(readlink "$entry" || true)
case "${1:-}" in
 --rollback)
  next=$(readlink "$root/previous") || { echo '没有旧候选可回滚，原 council 仍可使用' >&2; exit 1; }
  ;;
 ''|--binary)
  if [ "$#" -eq 0 ]; then
    bun install --frozen-lockfile
    bun run compile
    artifact=dist/council-next
  else
    case "$2" in
      /*) artifact=$2 ;;
      *) artifact="$caller/$2" ;;
    esac
  fi
  "$artifact" --help >/dev/null
  hash=$(shasum -a 256 "$artifact" | cut -d' ' -f1)
  release="$root/releases/$hash"
  next="$release/council-next"
  mkdir -p "$release"
  if [ ! -e "$next" ]; then
    install -m 700 "$artifact" "$next.$$"
    mv "$next.$$" "$next"
  fi
  cmp "$artifact" "$next"
  ;;
 *) echo 'install-next.sh [--binary PATH | --rollback]' >&2; exit 2 ;;
esac
test -x "$next"
replace_link() {
  ln -s "$1" "$2.$$"
  mv -fh "$2.$$" "$2"
}
if [ -n "$previous" ] && [ "$previous" != "$next" ]; then
  replace_link "$previous" "$root/previous"
fi
replace_link "$next" "$entry"
echo "已安装 $entry · council 保持不变"

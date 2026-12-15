#!/bin/sh
set -eu
umask 077
caller=$PWD
cd "$(dirname "$0")"
root="$HOME/.local/share/multiag"
bin="$HOME/.local/bin"
entry="$bin/multiag"
alias_path="$bin/council-next"
mkdir -p "$root/releases" "$bin"
for file in "$entry" "$alias_path"; do
  if [ -L "$file" ]; then
    case "$(readlink "$file")" in
      "$root"/releases/*/multiag|"$HOME"/.local/share/rex-council-next/releases/*/council-next) continue ;;
      "$entry") if [ "$file" = "$alias_path" ]; then continue; fi ;;
    esac
  elif [ ! -e "$file" ]; then
    continue
  fi
  echo "保留已有文件 $file，请先检查" >&2
  exit 1
done
previous=$(readlink "$entry" || readlink "$alias_path" || true)
case "${1:-}" in
 --rollback)
  next=$(readlink "$root/previous") || { echo '没有旧候选可回滚，原 council 仍可使用' >&2; exit 1; }
  ;;
 ''|--binary)
  if [ "$#" -eq 0 ]; then
    bun install --frozen-lockfile
    bun run compile
    artifact=dist/multiag
  else
    case "$2" in
      /*) artifact=$2 ;;
      *) artifact="$caller/$2" ;;
    esac
  fi
  "$artifact" --help >/dev/null
  hash=$(shasum -a 256 "$artifact" | cut -d' ' -f1)
  release="$root/releases/$hash"
  next="$release/multiag"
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
if [ -x "$previous" ] && [ "$previous" != "$next" ]; then
  replace_link "$previous" "$root/previous"
fi
replace_link "$next" "$entry"
replace_link "$entry" "$alias_path"
echo "已安装 $entry · 兼容 council-next · council 保持不变"

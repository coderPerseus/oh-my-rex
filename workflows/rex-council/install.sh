#!/bin/zsh
set -eu
cd "${0:A:h}"
base="$HOME/.local/share/rex-council"
mkdir -p "$base" "$HOME/.local/bin"
[[ -x "$base/venv/bin/python" ]] || python3 -m venv "$base/venv"
"$base/venv/bin/python" -m pip install -q prompt_toolkit rich openpyxl defusedxml
cp council.py council_files.py council_agents.py council_tui.py council_controls.py "$base/"
cat > "$HOME/.local/bin/council" <<'EOF'
#!/bin/zsh
base="$HOME/.local/share/rex-council"
exec "$base/venv/bin/python" "$base/council.py" "$@"
EOF
chmod +x "$HOME/.local/bin/council"

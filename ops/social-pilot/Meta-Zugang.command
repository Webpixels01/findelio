#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
target=cabanik@192.168.30.103
session_dir=$(mktemp -d /tmp/findelio-meta.XXXXXXXX)
socket="$session_dir/ssh"
cleanup() {
  ssh -S "$socket" -O exit "$target" >/dev/null 2>&1 || true
  rmdir "$session_dir" 2>/dev/null || true
}
trap cleanup EXIT
echo 'Verbinde mit VM 103. Falls SSH fragt, zuerst das VM-Passwort eingeben.'
ssh -M -S "$socket" -o ControlPersist=5m -fnN "$target"
ssh -S "$socket" "$target" 'umask 077 && cat > "$HOME/findelio-social-pilot/authorize-meta.py"' < authorize-meta.py
ssh -S "$socket" -t "$target" 'python3 "$HOME/findelio-social-pilot/authorize-meta.py"'

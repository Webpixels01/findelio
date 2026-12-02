#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
target=cabanik@192.168.30.103
mode=${1:-draft}
case "$mode" in draft|activate) ;; *) exit 2 ;; esac
temp_dir=$(mktemp -d /tmp/findelio-firmen.XXXXXXXX)
socket="$temp_dir/ssh"
cleanup() {
  ssh -S "$socket" -O exit "$target" >/dev/null 2>&1 || true
  rm -rf "$temp_dir"
}
trap cleanup EXIT
echo "Anmeldung an der n8n-VM über OpenVPN. Das VM-Passwort wird bei der Eingabe nicht angezeigt."
ssh -M -S "$socket" -o ControlPersist=5m -o ConnectTimeout=10 -fnN "$target"
remote=$(ssh -S "$socket" "$target" 'mktemp -d "$HOME/findelio-update.XXXXXXXX"')
[[ "$remote" =~ ^/home/cabanik/findelio-update\.[a-zA-Z0-9]+$ ]]
COPYFILE_DISABLE=1 tar --no-xattrs -cf - daily.cjs publication.cjs render.cjs fresh-reels.workflow.json install-fresh.sh |
  ssh -S "$socket" "$target" "tar -xf - -C '$remote'"
mkdir -p ../../output/social/probelauf
ssh -S "$socket" -t "$target" "cd '$remote' && bash install-fresh.sh '$mode'" |
  tee ../../output/social/probelauf/firmenauswahl-installation.log

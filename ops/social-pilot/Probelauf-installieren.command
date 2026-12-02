#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
target=${1:-cabanik@192.168.30.103}
temp_dir=$(mktemp -d /tmp/findelio-install.XXXXXXXX)
socket="$temp_dir/ssh"
cleanup() {
  ssh -S "$socket" -O exit "$target" >/dev/null 2>&1 || true
  rm -rf "$temp_dir"
}
trap cleanup EXIT
cp ../../public/findelio-logo-horizontal.svg "$temp_dir/logo.svg"
cp ../../public/findelio-logo-dark.svg "$temp_dir/logo-dark.svg"
mkdir "$temp_dir/musik"
cp ../../musik/*.wav "$temp_dir/musik/"
cp ../../rock-2026-11-24-04-29-19-utc/331music_rock_short-02.mp3 "$temp_dir/music.mp3"
echo "Verbinde mit $target. Falls SSH nach deinem VM-Passwort fragt, bleibt die Eingabe unsichtbar."
ssh -M -S "$socket" -o ControlPersist=5m -fnN "$target"
COPYFILE_DISABLE=1 tar --no-xattrs -cf - Dockerfile .dockerignore compose.yaml render.cjs daily.cjs variation.cjs tracks.json publication.cjs authorize-meta.py install-vm.sh -C "$temp_dir" logo.svg logo-dark.svg music.mp3 musik |
  ssh -S "$socket" "$target" 'umask 077 && mkdir -p "$HOME/findelio-social-pilot" && tar -xf - -C "$HOME/findelio-social-pilot"'
echo 'Der Render-Container wird installiert. sudo fragt möglicherweise nach deinem VM-Passwort.'
mkdir -p ../../output/social/probelauf
ssh -S "$socket" -t "$target" 'bash "$HOME/findelio-social-pilot/install-vm.sh"' |
  tee ../../output/social/probelauf/installation.log

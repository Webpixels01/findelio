#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
mkdir -p vorschauen secrets
# Pick the Compose network used by this installation, including custom names.
networks=$(sudo docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' n8n)
network=''
for candidate in $networks; do
  network=$candidate
  if [ "$(sudo docker network inspect -f '{{index .Labels "com.docker.compose.network"}}' "$candidate")" = default ]; then
    break
  fi
done
if [ -z "$network" ] || [ "$network" = host ] || [ "$network" = bridge ] || [ "$network" = none ]; then
  echo 'Kein geeignetes benutzerdefiniertes Docker-Netz am n8n-Container gefunden.'
  exit 1
fi
cat > .env <<ENV
N8N_NETWORK=$network
PILOT_MUSIC_FILE=./music.mp3
PILOT_LOGO_FILE=./logo.svg
PILOT_UID=$(id -u)
PILOT_GID=$(id -g)
ENV
sudo docker compose -p findelio-social-pilot config --quiet
if sudo docker inspect findelio-social-pilot-findelio-render-1 >/dev/null 2>&1; then
  sudo docker inspect -f 'Vorheriger Zustand: {{.State.Status}}, Neustarts: {{.RestartCount}}' findelio-social-pilot-findelio-render-1
  sudo docker logs --tail 18 findelio-social-pilot-findelio-render-1
fi
sudo docker compose -p findelio-social-pilot up -d --build findelio-render
sudo docker compose -p findelio-social-pilot ps
sudo docker compose -p findelio-social-pilot exec -T findelio-render node -e '
  const fs = require("node:fs");
  const {tracks,musicPath} = require("./variation.cjs");
  for (const track of tracks) fs.accessSync(musicPath(track.file),fs.constants.R_OK);
  fs.accessSync("/app/logo-dark.svg",fs.constants.R_OK);
  console.log(tracks.length + " Musiktitel und Dunkelmodus-Logo im laufenden Container lesbar.");'
sudo docker exec n8n node -e '
  (async () => {
    for (let attempt = 1; attempt <= 8; attempt++) {
      try {
        const response = await fetch("http://findelio-render:8080/healthz", { signal: AbortSignal.timeout(4000) });
        if (response.ok && await response.text() === "ready") {
          console.log("Render-Dienst aus n8n erreichbar.");
          return;
        }
        throw new Error("HTTP " + response.status);
      } catch (error) {
        if (attempt === 8) throw error;
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
    }
  })().catch(error => { console.error(error); process.exitCode = 1; });'

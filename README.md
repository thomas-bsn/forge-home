# forge-home

A self-hosted start page for your apps, with their live status. Everything is configured from the browser.

> The interface is currently in French.

## Install

```bash
git clone https://github.com/thomas-bsn/forge-home.git && cd forge-home
docker compose up -d
```

Open http://localhost:3000 (or your server's address) and follow the setup wizard.

> ⚠️ Until the wizard is completed, **anyone who opens the page can set it up**. Complete it right after installing.

## Customize for your server

Never edit `docker-compose.yml` or `Dockerfile`: the next `git pull` would conflict with your changes. Use these files instead, which git ignores:

**Port, Docker network, environment variables** → `docker-compose.override.yml`. Docker Compose merges it automatically.

```bash
cp docker-compose.override.example.yml docker-compose.override.yml
# uncomment what you need
```

**The image itself** (e.g. adding a CA certificate) → copy the Dockerfile and tell Compose to build from the copy:

```bash
cp Dockerfile Dockerfile.local
```

```yaml
# docker-compose.override.yml
services:
  homepage:
    build:
      dockerfile: Dockerfile.local
```

## Update

```bash
git pull
docker compose up -d --build
```

Your configuration is kept: it lives in the `homepage-data` volume. Signed-in admins see a notice when a new version is out.

If `git pull` complains about local changes, move them to the override files above, then run `git checkout -- docker-compose.yml Dockerfile`.

## Update your projects from the page

Optional. The signed-in owner can update projects that live on the server as a git clone with a Docker Compose file, forge-home included. It requires a password or Discord login: with editing open to everyone, the feature stays off.

The container has no access to Docker or git. It only drops an empty file named after a project; a script on the host, `updater/forge-updater.sh`, checks that name against its own list, then runs `git pull --ff-only`, `docker compose build`, `docker compose up -d` and checks that the containers are running and not unhealthy.

**1. Create the shared folders** as the user who normally runs `git pull` and `docker compose` (they must be in the `docker` group; root is not needed). Create them before starting the container, or Docker creates them as root.

```bash
sudo install -d -o "$(id -u)" -g "$(id -g)" -m 755 /srv/forge-updates /srv/forge-updates/status
# The container runs as uid 1000 and writes here; your group lets the script delete requests.
sudo install -d -o 1000 -g "$(id -g)" -m 770 /srv/forge-updates/requests
```

**2. List your projects** in a file outside the shared folder, e.g. `~/.config/forge-updater.conf`. One per line: `id|Name|/absolute/path`, where the id uses only `a-z`, `0-9` and `-`.

```
home|forge-home|/home/me/forge-home
forgeyard|Forgeyard|/home/me/forgeyard
```

Each project needs an upstream branch that this user can fetch without typing a password.

**3. Run the script** with systemd, in `/etc/systemd/system/forge-updater.service`:

```ini
[Unit]
Description=forge-home project updater
After=network-online.target docker.service
Wants=network-online.target

[Service]
User=me
ExecStart=/home/me/forge-home/updater/forge-updater.sh /home/me/.config/forge-updater.conf /srv/forge-updates
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now forge-updater
```

Without systemd (Synology and similar), add this to the task scheduler or `crontab -e`, as the same user, **every minute**. An update then starts within a minute, and a run that is still busy is never doubled.

```
* * * * * /home/me/forge-home/updater/forge-updater.sh --once /home/me/.config/forge-updater.conf /srv/forge-updates
```

**4. Connect the page**: uncomment the update lines in `docker-compose.override.yml`, then `docker compose up -d`. Keep `status` mounted read-only. `UPDATES_SELF` is the id of forge-home in your list, so the page knows when it is updating itself.

An **updates** button then appears in the header for the signed-in owner, highlighted when a project is behind, updating or failed. Its panel has a button to look for new commits right away. When forge-home updates itself, the page reconnects and reloads on its own; an unsaved draft in the editor is kept.

Good to know:

- There is no automatic rollback. If an update fails, the page shows the step and the log, and you can retry; going back to an older commit is done by hand.
- A container that exits with code 0 counts as fine as long as another one is running, because one-off tasks such as migrations do that. A worker that stops cleanly by mistake is not reported.
- Local changes or commits that block `git pull --ff-only` stop the update before anything is built.
- New commits are checked every 15 minutes, or on demand from the panel. The page considers the script stopped after 3 minutes of silence.
- Updating runs whatever the upstream repository contains, just like doing it by hand. Only list repositories you trust.
- URL credentials (`https://user:token@…`) are masked in the log, but other secrets printed by a build are not. The log is visible to the signed-in owner and to users of the server.
- Restart the script after editing its config, or when an update changes the script itself.

## Lost password / start over

```bash
docker compose exec homepage rm /data/config.json
```

The setup wizard comes back on the next page load.

## Development

```bash
npm install
npm run dev   # http://localhost:5173
```

To publish a release: `gh release create vX.Y.Z --generate-notes`. A GitHub Action then sets `version` in `package.json` to match and pushes the commit to `main`.

## License

[MIT](LICENSE)

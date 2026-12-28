# Lolilob

A self-hosted 3D lobby game for remote teams. Share a link, pick a robot and meet in a playful browser world—no accounts required.

![Lolilob lobby gameplay](docs/media/lolilob-walkthrough.gif)

**[Play locally](#self-host)** · [How to host it](#self-host) · [Contribute](CONTRIBUTING.md)

## Features

- Join by link with a name, colour and robot style.
- Create separate lobby links so each group has its own room and player limit.
- Walk, wave, dance, chat by text or voice, and explore the city rooms.
- Visit the rooftop and party room, then play capture the flag with nets, bananas and bots.
- Use desktop or phone controls. The server keeps movement and game state authoritative.

## Self-host

Requires Node.js 22 or newer.

```sh
git clone https://github.com/OMRYZUTA/lolilob.git
cd lolilob
npm install
npm run build
npm start
```

Open `http://localhost:8080`. To use another address, set `PORT` and `HOST`. Put the app behind HTTPS when sharing it outside your private network so voice and WebSocket traffic are protected.

### Deploy to Render

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/OMRYZUTA/lolilob)

The included blueprint uses Render's free plan. Free services sleep while idle, so the first visit may take a minute to wake.

### Container

A ready-to-run image is published at `ghcr.io/omryzuta/lolilob` for version tags. Pull a release and run it on port 8080:

```sh
docker run --rm -p 8080:8080 ghcr.io/omryzuta/lolilob:latest
```

## Safety limits

Each lobby holds up to 32 players. A server keeps at most 256 room records and clears empty rooms on its 30-second cleanup cycle.

## Privacy

Lolilob has no accounts, analytics or telemetry. Names and chat are kept in memory only while the server runs. A shared room link is a bearer link: anyone who has it can join. Do not use it for confidential conversations. Voice chat is sent to the other players in the room and is not recorded by the game.

## Checks

```sh
npm run typecheck
npm test
npx playwright test --project=chromium
npx playwright test --project=webkit
```

## Credits and licenses

The application code is MIT licensed. The photos retain their individual Creative Commons licenses and attribution in [CREDITS.md](CREDITS.md). The robot model is CC0. See [LICENSE](LICENSE) for the code license.

## Community

Please read [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) and [SECURITY.md](SECURITY.md) before participating.

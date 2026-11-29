# Lore Keeper

Lore Keeper is a zero-build, zero-dependency voice-first story studio. It uses browser APIs for microphone capture, speech recognition, synthesized ambience and earcons, and speech playback. Your world data stays in browser `localStorage`; no account, API key, application backend, or external service is needed.

## Run locally

1. In the project folder run:

   ```sh
   python -m http.server 3000
   ```

2. Open [http://localhost:3000](http://localhost:3000) and allow microphone access.
3. If microphone access or speech recognition is unavailable, use **Simulate Sample Voice Note** or dictate directly into the notebook with Wispr Flow / Windows Voice Typing. Opening `index.html` directly still shows the sample fallback, but browsers restrict speech recognition on `file://`.

Python is only needed as a local static file server; it is not an application dependency.

## Run with Docker

With Docker Engine and the Compose plugin installed, start the static site from this folder:

```sh
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000). Stop it with `Ctrl+C`, or run `docker compose down` in another terminal. The image is a small `nginx:alpine` static server; there are no API keys, environment files, build dependencies, or application packages.

## GitHub Pages

Publish this folder as a static site (for example, deploy the repository root from the `main` branch). No build step or secrets are required. Microphone access is available on the HTTPS GitHub Pages URL. Speech recognition support depends on the browser and operating system.

## Features

- Torn-paper notebook and rounded slate chalkboard themes, with an editable transcript and theme choice saved locally.
- Persistent microphone capture using one reusable stream and one `en-US` Web Speech recognition instance; live interim text and waveform, with four-second silence stop.
- Dictation directly into the notebook with Wispr Flow / Windows Voice Typing triggers lore extraction, name suggestions, and mood ambience.
- Local lore book with editable worlds, characters, and traits; dynamically detected names, trait context matching, and spoken recall.
- Optional voice command listener for naming, corrections, ambience, playback, export, and continuing a scene.
- Procedural ambience, Web Audio earcons, optional voice enhancement, and mixed WAV export.
- Data is stored per browser profile. “Sign In (Demo Sync)” is deliberately an offline demo affordance; it does not transmit or sync data.

Google Fonts are an optional visual enhancement in the stylesheet; if unavailable, the app uses local system and cursive fallbacks. All application logic and audio generation are local and require no third-party service.

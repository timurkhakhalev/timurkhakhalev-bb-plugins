# GIF Reactions

React to your agent with a GIF: search KLIPY, save your own, and watch them loop in the chat.

- **Recent:** the picker opens on the GIFs you used last, saved or not.
- **Saved:** upload `.mp4`, `.gif`, or `.webm` files (up to 20 MB), drop them anywhere in the BB window while the picker is open, or star GIFs from KLIPY and from chat messages. No account or API key needed.
- **KLIPY:** trending GIFs and search, with your own free API key.
- **Inline playback:** sent GIFs play in a silent loop in the chat.
- **Reaction note for the agent:** picking from the gallery adds one small **GIF** pill to the message, however many GIFs it has. On send, the agent also gets a short hidden note that they are silent reactions. Files attached any other way get no pill.

## Install

```sh
bb plugin install "git:https://github.com/timurkhakhalev/timurkhakhalev-bb-plugins.git@semver:gif-reactions/:^0.1.0" --subdirectory plugins/gif-reactions
```

Requires BB 0.52 or newer.

## Usage

1. Open a chat with a model that accepts video: any Gemini model or Codex GPT-6.3-Astra or newer. Other models can be allowed in the plugin settings.
2. Click **`+` → `GIF`** in the composer, or press `Cmd+Shift+G` / `Ctrl+Shift+G`.
3. Click a GIF to attach it, or `Shift`+click to send it at once. A setting makes a plain click send.

## KLIPY API key (optional)

1. Create a free API key at [partner.klipy.com](https://partner.klipy.com).
2. Open the plugin settings (the gear in the picker) and paste it into **KLIPY API key**.

A test key is limited to [100 requests per hour](https://klipy.com/api-overview); each search and each loaded page is one request. You can apply for a production key in the KLIPY Partner Panel.

The key stays on the BB server. KLIPY receives your search text, the locale from settings, and a random ID created for your BB server. GIF previews load in your browser directly from KLIPY.

## Development

```sh
bun install
bun run check
bb plugin build .
bb plugin install path:.
```

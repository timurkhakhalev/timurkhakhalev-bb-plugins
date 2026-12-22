## What you get

Answer your agent the way you would answer a friend in a messenger. Open the picker from **+ → GIF** in the composer or with Cmd+Shift+G (Ctrl+Shift+G), choose a GIF, and it is attached to your message. After you send it, the GIF loops silently right in the chat.

The picker has three tabs:

- **Recent** shows the GIFs you used last.
- **Saved** is your own collection. Upload MP4, GIF, or WebM files, drop them anywhere in the window while the picker is open, or star a GIF from KLIPY or from a chat message.
- **KLIPY** shows trending GIFs and search results.

## How it works

The agent receives the GIF as a file attachment. A GIF chosen in the picker also adds one small **GIF** pill to the message. With it, the agent gets a short note that the GIFs are your reaction and have no sound. Delete the pill before sending if the file is not a reaction. Files attached any other way get no pill.

Saved GIFs are stored on your BB server, up to 20 MB each.

## Requirements

- BB 0.52 or newer.
- A model that accepts video. The picker is enabled for Gemini models and Codex GPT-6.3-Astra or newer. You can add other models or turn the check off in the plugin settings.
- For the KLIPY tab, your own free API key from [KLIPY](https://partner.klipy.com). Search text and a random ID created for your BB server are sent to KLIPY, and GIF previews load from its servers. Recent and Saved work without a key.

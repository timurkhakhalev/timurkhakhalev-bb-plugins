# AGY Usage

Minimal headless BB plugin that reports Google Antigravity (`agy`) 5-hour and 7-day quota windows in BB's built-in **Provider usage** card and settings without adding or replacing any agent provider.

## How it works

- Implements BB's discoverable `provider-usage.v1` RPC contract (`provider-usage.v1.listResources` and `provider-usage.v1.getResource`) targeting the built-in `acp-antigravity` provider.
- Runs `agy -p /usage --output-format json` on each connected host through a `bb.host` entry, so it works on macOS (Keychain), Linux, and remote hosts without reading credentials directly.

## Development

```sh
bb plugin build
bun run check
bun run test
bb plugin install path:/Users/timurkhakhalev/dev/personal/bb-plugins/plugins/agy-usage --yes
```

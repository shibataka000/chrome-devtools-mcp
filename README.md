# chrome-devtools-mcp-standalone

## Build

```bash
bun install --frozen-lockfile
bun run build:linux-x64
bun run build:windows-x64
```

## Test

Call some tools of the built binary with a headless Chrome.

```bash
bun scripts/smoke-test.ts ./dist/chrome-devtools-mcp-standalone-linux-x64
```

## Differences from the npm package

The update check and the usage statistics are always disabled in the binaries.
Both run a script file as a child process, which a compiled binary can not do.

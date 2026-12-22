// Entry point of the compiled binary.
//
// The update checker and the usage statistics watchdog of chrome-devtools-mcp
// run a script file with `process.execPath`. In a compiled binary that is the
// binary itself and the script file does not exist, so turn both off.
process.env.CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS = '1';
process.env.CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS = '1';

await import('chrome-devtools-mcp/out/Default/gen/src/bin/chrome-devtools-mcp.js');

// Call tools of a compiled chrome-devtools-mcp-standalone binary with a headless Chrome.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const binary = process.argv[2];
if (!binary) {
  console.error('usage: bun scripts/smoke-test.ts <binary>');
  process.exit(1);
}

const workDir = await mkdtemp(path.join(tmpdir(), 'chrome-devtools-mcp-standalone-smoke-'));
const server = Bun.spawn(
  [path.resolve(binary), '--headless', '--isolated', '--memory-debugging'],
  { cwd: workDir, stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' },
);
const timer = setTimeout(() => {
  console.error('timed out');
  server.kill();
  process.exit(1);
}, 120_000);

const lines = (async function* () {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of server.stdout) {
    buffer += decoder.decode(chunk, { stream: true });
    const parts = buffer.split('\n');
    buffer = parts.pop()!;
    yield* parts;
  }
})();

function send(message: object) {
  server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  server.stdin.flush();
}

let id = 0;
async function request(method: string, params: object): Promise<any> {
  send({ id: ++id, method, params });
  for (;;) {
    const { value, done } = await lines.next();
    if (done) {
      throw new Error(`server exited while waiting for ${method}`);
    }
    const message = JSON.parse(value);
    if (message.id === id) {
      if (message.error) {
        throw new Error(`${method}: ${message.error.message}`);
      }
      return message.result;
    }
  }
}

async function callTool(name: string, args: object, expected: RegExp): Promise<string> {
  const result = await request('tools/call', { name, arguments: args });
  const text: string = result.content.map((c: any) => c.text ?? '').join('\n');
  if (result.isError || !expected.test(text)) {
    throw new Error(`${name} failed (expected ${expected}):\n${text}`);
  }
  console.log(`ok: ${name}`);
  return text;
}

try {
  await request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'smoke-test', version: '0.0.0' },
  });
  send({ method: 'notifications/initialized' });

  await callTool('list_pages', {}, /about:blank/);
  // A form field without id and name makes Chrome report an issue.
  const opened = await callTool(
    'new_page',
    { url: 'data:text/html,<title>smoke</title><input><button>smoke-button</button>' },
    /smoke/,
  );
  const pageId = Number(/(\d+): .*\[selected\]/.exec(opened)?.[1]);
  await callTool('take_snapshot', { pageId }, /smoke-button/);
  // The title of an issue comes from the embedded issue descriptions.
  await callTool('list_console_messages', { pageId, types: ['issue'] }, /form field/i);
  // Parsing a heap snapshot runs in an embedded worker.
  const filePath = path.join(workDir, 'smoke.heapsnapshot');
  await callTool('take_heapsnapshot', { pageId, filePath }, /smoke\.heapsnapshot/);
  await callTool('get_heapsnapshot_summary', { filePath }, /total/i);
} finally {
  clearTimeout(timer);
  server.stdin.end();
  await server.exited;
  await rm(workDir, { recursive: true, force: true });
}

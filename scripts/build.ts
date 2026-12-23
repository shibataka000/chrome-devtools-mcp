// Compile chrome-devtools-mcp into a single executable.
//
// The package reads some of its files from disk at runtime. `bun build
// --compile` does not put them into the executable, so the sources which refer
// to them are rewritten while bundling.
import { readdir } from 'node:fs/promises';
import path from 'node:path';

const targets = {
  'linux-x64': { target: 'bun-linux-x64', outfile: 'chrome-devtools-mcp-standalone-linux-x64' },
  'windows-x64': { target: 'bun-windows-x64', outfile: 'chrome-devtools-mcp-standalone-windows-x64.exe' },
} as const;

const name = process.argv[2] as keyof typeof targets;
if (!Object.hasOwn(targets, name)) {
  console.error(`usage: bun scripts/build.ts <${Object.keys(targets).join('|')}>`);
  process.exit(1);
}

const root = path.resolve(import.meta.dirname, '..');
const src = path.join(root, 'node_modules/chrome-devtools-mcp/out/Default/gen/src');
const descriptionsDir = path.join(src, 'third_party/issue-descriptions');
const workers = [
  'devtools-formatter-worker.js',
  'devtools-heap-snapshot-worker.js',
].map(file => path.join(src, 'third_party', file));

// Files which must be rewritten. The build fails if one of them is not bundled,
// so that an update of the package can not silently break the executable.
const pending = new Set([
  'devtools/issueDescriptions.js',
  'devtools/DevtoolsUtils.js',
  'processors/HeapSnapshotManager.js',
]);

async function issueDescriptionsModule(): Promise<string> {
  const files = (await readdir(descriptionsDir)).filter(file => file.endsWith('.md')).sort();
  if (files.length === 0) {
    throw new Error(`no issue descriptions found in ${descriptionsDir}`);
  }
  const descriptions = Object.fromEntries(
    await Promise.all(
      files.map(async file => [file, await Bun.file(path.join(descriptionsDir, file)).text()]),
    ),
  );
  return `
const issueDescriptions = ${JSON.stringify(descriptions)};
export async function loadIssueDescriptions() {}
export function getIssueDescription(fileName) {
  return issueDescriptions[fileName] ?? null;
}
export const ISSUE_UTILS = { loadIssueDescriptions, getIssueDescription };
`;
}

// Replace `import.meta.resolve('../third_party/<worker>')` with the URL of the
// worker embedded in the executable. `import.meta.url` of the bundle is at the
// root of the embedded file system, where the workers keep their path relative
// to `root`.
async function rewriteWorkerUrl(file: string): Promise<string> {
  const pattern = /import\.meta\s*\.resolve\(\s*'\.\.\/third_party\/(devtools-[\w-]+-worker\.js)'\s*\)/g;
  let count = 0;
  const contents = (await Bun.file(file).text()).replace(pattern, (_, worker) => {
    count++;
    const embedded = workers.find(w => path.basename(w) === worker);
    if (!embedded) {
      throw new Error(`${file}: ${worker} is not an entry point`);
    }
    const relative = path.relative(root, embedded).replaceAll(path.sep, '/');
    return `new URL('./${relative}', import.meta.url).href`;
  });
  if (count !== 1) {
    throw new Error(`${file}: expected 1 worker reference, found ${count}`);
  }
  return contents;
}

const { target, outfile } = targets[name];
const result = await Bun.build({
  entrypoints: [path.join(root, 'scripts/entry.js'), ...workers],
  root,
  target: 'bun',
  external: ['*bidi/bidi.js', '/bundled/*'],
  compile: { target, outfile: path.join(root, 'dist', outfile) },
  plugins: [
    {
      name: 'embed-runtime-files',
      setup(build) {
        build.onLoad({ filter: /[\\/]chrome-devtools-mcp[\\/]out[\\/].*\.js$/ }, async ({ path: file }) => {
          const relative = path.relative(src, file).replaceAll(path.sep, '/');
          if (!pending.delete(relative)) {
            return undefined;
          }
          const contents =
            relative === 'devtools/issueDescriptions.js'
              ? await issueDescriptionsModule()
              : await rewriteWorkerUrl(file);
          return { contents, loader: 'js' };
        });
      },
    },
  ],
});

if (!result.success || pending.size > 0) {
  for (const log of result.logs) {
    console.error(log);
  }
  if (pending.size > 0) {
    console.error(`not found in the bundle: ${[...pending].join(', ')}`);
  }
  process.exit(1);
}
console.log(result.outputs.map(output => output.path).join('\n'));

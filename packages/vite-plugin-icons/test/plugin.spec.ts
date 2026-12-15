// Required notice: Copyright (c) 2024, Will Shown <ch-ui@willshown.com>

import assert from 'node:assert';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLIENT_ID,
  IconsPlugin,
  SPRITE_ELEMENT_ID,
  UPDATE_EVENT,
  type IconsPluginParams,
} from '../src';

// @ts-ignore
const __dirname = dirname(fileURLToPath(import.meta.url));

// Set ICONS_TEST_VITE to the path of another Vite to test against it.
const vite: typeof import('vite') = await import(
  process.env.ICONS_TEST_VITE ?? 'vite'
);

const symbolPattern =
  'ph--([a-z]+[a-z-]*)--(bold|duotone|fill|light|regular|thin)';

const assetPath = (name: string, variant: string) =>
  resolve(
    __dirname,
    `../../icons/node_modules/@phosphor-icons/core/assets/${variant}/${name}${
      variant === 'regular' ? '' : `-${variant}`
    }.svg`,
  );

type Sent = { type: string; event?: string; data?: any };

const fixture = async () => {
  const root = await mkdtemp(join(tmpdir(), 'ch-ui-icons-'));
  await writeFile(
    join(root, 'index.html'),
    `<!doctype html><html><head></head><body><svg><use href="#ph--x--regular"/></svg><script type="module" src="/main.ts"></script></body></html>`,
  );
  await writeFile(
    join(root, 'main.ts'),
    `export const icon = 'ph--anchor--bold';`,
  );
  return root;
};

const devServer = async (root: string, options: Partial<IconsPluginParams>) => {
  const server = await vite.createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    server: { port: 0, watch: null },
    plugins: [
      IconsPlugin({
        symbolPattern,
        assetPath,
        contentPaths: [join(root, '**/*.ts')],
        ...options,
      }),
    ],
  });
  const sent: Sent[] = [];
  const send = server.ws.send.bind(server.ws);
  server.ws.send = ((payload: any, data?: any) => {
    sent.push(
      typeof payload === 'string'
        ? { type: 'custom', event: payload, data }
        : payload,
    );
    return send(payload, data);
  }) as typeof server.ws.send;
  await server.listen();
  return { server, sent };
};

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

test('dev server injects the sprite and updates it in place', async () => {
  const root = await fixture();
  const { server, sent } = await devServer(root, { inject: true });
  try {
    const html = await server.transformIndexHtml(
      '/index.html',
      await readFile(join(root, 'index.html'), 'utf8'),
    );
    assert.ok(html.includes(`id="${SPRITE_ELEMENT_ID}"`), 'sprite injected');
    assert.ok(html.includes('id="ph--x--regular"'), 'symbol from the page');
    assert.ok(html.includes('id="ph--anchor--bold"'), 'symbol from content');
    assert.ok(html.includes(CLIENT_ID), 'client script added');

    // A module with a new symbol: one custom update, no reload.
    sent.length = 0;
    await writeFile(
      join(root, 'more.ts'),
      `export const icon = 'ph--planet--thin';`,
    );
    await server.transformRequest('/more.ts');
    await wait(200);

    const updates = sent.filter((payload) => payload.event === UPDATE_EVENT);
    assert.equal(updates.length, 1, 'one update');
    assert.ok(updates[0].data.version > 0);
    assert.ok(updates[0].data.sprite.includes('id="ph--planet--thin"'));
    assert.ok(
      !sent.some((payload) => payload.type === 'full-reload'),
      'no full reload',
    );

    const client = await server.transformRequest(CLIENT_ID);
    assert.ok(
      client?.code.includes(UPDATE_EVENT),
      'client listens for updates',
    );
  } finally {
    await server.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('dev server serves the sprite file from memory', async () => {
  const root = await fixture();
  const { server } = await devServer(root, { spriteFile: 'icons.svg' });
  try {
    const url = server.resolvedUrls?.local[0];
    assert.ok(url, 'server has a URL');
    const response = await fetch(new URL('icons.svg', url));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/svg+xml');
    assert.ok((await response.text()).includes('id="ph--anchor--bold"'));
    assert.ok(
      !existsSync(join(root, 'public', 'icons.svg')),
      'nothing written to publicDir',
    );
  } finally {
    await server.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('dev server leaves out symbols with no asset', async () => {
  const root = await fixture();
  await writeFile(
    join(root, 'typo.ts'),
    `export const icon = 'ph--no-such-icon--bold';`,
  );
  const { server } = await devServer(root, { spriteFile: 'icons.svg' });
  try {
    const url = server.resolvedUrls?.local[0];
    const sprite = await (await fetch(new URL('icons.svg', url!))).text();
    assert.ok(sprite.includes('id="ph--anchor--bold"'));
    assert.ok(!sprite.includes('ph--no-such-icon--bold'));
  } finally {
    await server.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('build injects the sprite and writes the sprite file', async () => {
  const root = await fixture();
  try {
    await vite.build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [
        IconsPlugin({
          symbolPattern,
          assetPath,
          contentPaths: [join(root, '**/*.ts')],
          spriteFile: 'icons.svg',
          inject: true,
        }),
      ],
    });
    const html = await readFile(join(root, 'dist', 'index.html'), 'utf8');
    assert.ok(html.includes(`id="${SPRITE_ELEMENT_ID}"`), 'sprite injected');
    assert.ok(html.includes('id="ph--anchor--bold"'));
    assert.ok(!html.includes(CLIENT_ID), 'no dev client in a build');
    const file = await readFile(join(root, 'dist', 'icons.svg'), 'utf8');
    assert.ok(file.includes('id="ph--anchor--bold"'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('requires somewhere to put the sprite', () => {
  assert.throws(() =>
    IconsPlugin({ symbolPattern, assetPath, contentPaths: [] }),
  );
});

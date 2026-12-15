// Required notice: Copyright (c) 2024, Will Shown <ch-ui@willshown.com>
// Based upon @tailwindcss/vite, fetched on 9 April 2024 from <https://github.com/tailwindlabs/tailwindcss/blob/next/packages/%40tailwindcss-vite/package.json>

import {
  type BundleParams,
  compileSprite,
  makeSprite,
  scanString,
} from '@ch-ui/icons';
import fg from 'fast-glob';
import fs from 'fs';
import picomatch from 'picomatch';
import type { Plugin, ViteDevServer } from 'vite';
import { join, resolve } from 'path';
import { clientSource } from './client';

export type IconsPluginParams = Omit<BundleParams, 'spritePath'> & {
  /**
   * Where the sprite is served, relative to Vite’s `base`. In a build the
   * sprite is written to this path under `publicDir`; in the dev server it is
   * served from memory and nothing is written.
   */
  spriteFile?: string;
  /**
   * Put the sprite inside every HTML page Vite serves or builds, so icons can
   * refer to symbols as `#symbol` with no extra request. In the dev server the
   * page’s sprite is replaced in place when new symbols appear.
   */
  inject?: boolean;
  verbose?: boolean;
};

const PLUGIN_NAME = 'IconsPlugin';

/** The custom HMR event that carries a new sprite version to the page. */
export const UPDATE_EVENT = 'ch-ui:icons-update';
/** The custom HMR event a page sends with the version it already has. */
export const SYNC_EVENT = 'ch-ui:icons-sync';
/** The `id` of the sprite element `inject` puts in the page. */
export const SPRITE_ELEMENT_ID = 'ch-ui-icons';
/** The module the dev server adds to each page to apply updates. */
export const CLIENT_ID = '/@ch-ui/vite-plugin-icons/client';

const xmlProlog = /^\s*<\?xml[^>]*\?>\s*/;

const inlineSprite = (sprite: string, version: number) =>
  sprite
    .replace(xmlProlog, '')
    .replace(
      '<svg',
      `<svg id="${SPRITE_ELEMENT_ID}" data-version="${version}" aria-hidden="true" style="position:absolute;inline-size:0;block-size:0;overflow:hidden"`,
    );

const joinBase = (base: string, path: string) =>
  `${base.endsWith('/') ? base : `${base}/`}${path.replace(/^\/+/, '')}`;

export const IconsPlugin = ({
  assetPath,
  symbolPattern,
  contentPaths,
  spriteFile,
  inject = false,
  config,
  verbose,
}: IconsPluginParams): Plugin[] => {
  if (!spriteFile && !inject) {
    throw new Error(
      `[${PLUGIN_NAME}] Set \`spriteFile\`, \`inject\`, or both, so the sprite has somewhere to go.`,
    );
  }

  const pms = contentPaths.map((contentPath) =>
    picomatch(contentPath, { windows: true }),
  );
  const isContent = (viteQuery: string) => {
    const [filepath] = viteQuery.split('?');
    return !!pms.find((pm) => pm(filepath));
  };
  const shouldIgnore = (filepath: string) => !isContent(filepath);

  let rootDir: string;
  let base = '/';
  let spritePath: string | undefined;
  let server: ViteDevServer | null = null;
  const detectedSymbols = new Set<string>();
  const visitedFiles = new Set<string>();
  const status = { updated: false };
  // The sprite compiled in memory for the dev server and `inject`, and how
  // many times the dev server has changed it.
  let sprite: Promise<string> | null = null;
  let version = 0;

  const scan = (src: string) => {
    let updated = false;
    const nextCandidates = scanString({ contentString: src, symbolPattern });
    Array.from(nextCandidates).forEach((candidate) => {
      if (!detectedSymbols.has(candidate)) {
        detectedSymbols.add(candidate);
        updated = true;
        sprite = null;
      }
    });

    return updated;
  };

  //
  // The sprite as the dev server and `inject` see it: compiled in memory.
  //

  const symbolExp = new RegExp(symbolPattern);
  const warnedSymbols = new Set<string>();

  // In the dev server a symbol with no asset is left out with a warning, so a
  // typo in one icon name does not take every other icon down with it.
  const servableSymbols = () => {
    if (!server) {
      return detectedSymbols;
    }
    const servable = new Set<string>();
    for (const symbol of detectedSymbols) {
      const match = symbol.match(symbolExp);
      const path =
        match && match[1] && match[2] && resolve(assetPath(...match.slice(1)));
      if (path && fs.existsSync(path)) {
        servable.add(symbol);
      } else if (!warnedSymbols.has(symbol)) {
        warnedSymbols.add(symbol);
        server.config.logger.warn(
          `[${PLUGIN_NAME}] No asset for ${symbol}${
            path ? ` at ${path}` : ''
          }; it is left out of the sprite.`,
        );
      }
    }
    return servable;
  };

  const currentSprite = () => {
    if (!sprite) {
      sprite = compileSprite(
        { assetPath, symbolPattern, spritePath: spriteFile, config },
        servableSymbols(),
      );
      // Let a failed compile be retried on the next request.
      sprite.catch(() => {
        sprite = null;
      });
    }
    return sprite;
  };

  const updatePayload = async () => ({
    version,
    sprite: inject ? inlineSprite(await currentSprite(), version) : null,
  });

  let pendingUpdate: ReturnType<typeof setTimeout> | null = null;

  // Rebuild the sprite in memory and tell open pages, instead of writing a
  // file that would make Vite reload them.
  const publishUpdate = async () => {
    if (pendingUpdate) {
      clearTimeout(pendingUpdate);
      pendingUpdate = null;
    }
    sprite = null;
    version += 1;
    const data = await updatePayload();
    server?.ws.send({ type: 'custom', event: UPDATE_EVENT, data });
    if (verbose) {
      console.log(
        `[${PLUGIN_NAME}] Updated the sprite to ${detectedSymbols.size} icons (version ${version}).`,
      );
    }
  };

  const reportError = (error: unknown) =>
    server?.config.logger.error(
      `[${PLUGIN_NAME}] Could not build the sprite: ${error}`,
    );

  // Called when the dev server finds symbols it has not seen. Symbols found
  // by many modules at once make one update.
  const scheduleUpdate = () => {
    if (!server || pendingUpdate) {
      return;
    }
    pendingUpdate = setTimeout(() => {
      pendingUpdate = null;
      publishUpdate().catch(reportError);
    }, 20);
  };

  const noteScan = (match: boolean) => {
    status.updated ||= match;
    if (match) {
      scheduleUpdate();
    }
  };

  return [
    {
      // Step 1: Scan source files incrementally.
      name: '@ch-ui/icons:scan',
      enforce: 'pre',

      configResolved: (config) => {
        rootDir = resolve(config.root);
        base = config.base;
        spritePath = spriteFile && resolve(config.publicDir, spriteFile);
      },

      buildStart() {
        if (verbose) {
          console.log(
            `[${PLUGIN_NAME}] Scanning content globs for icon patterns...`,
          );
        }

        for (const contentPath of contentPaths) {
          const files = fg.sync(contentPath, { absolute: true });

          if (verbose) {
            console.log(
              `[${PLUGIN_NAME}] Found ${files.length} files matching ${contentPath}`,
            );
          }

          for (const file of files) {
            if (!visitedFiles.has(file)) {
              visitedFiles.add(file);
              try {
                const src = fs.readFileSync(file, 'utf8');
                const match = scan(src);
                status.updated ||= match;
              } catch (err) {
                if (verbose) {
                  console.warn(
                    `[${PLUGIN_NAME}] Could not read file: ${file}`,
                    err,
                  );
                }
              }
            }
          }
        }

        if (verbose) {
          console.log(
            `[${PLUGIN_NAME}] Total detected symbols: ${detectedSymbols.size}`,
          );
        }
      },

      configureServer: (_server) => {
        server = _server;
        const spriteUrl = spriteFile && joinBase(base, spriteFile);

        // A page that loaded an older sprite than the current one, such as
        // one that missed an update while it was loading, catches up here.
        server.ws.on(SYNC_EVENT, (data: { version?: number }, client) => {
          if ((data?.version ?? 0) < version) {
            updatePayload().then((payload) =>
              client.send(UPDATE_EVENT, payload),
            );
          }
        });

        server.middlewares.use((req, res, next) => {
          const [pathname] = (req.url ?? '').split('?');

          // Serve the sprite from memory.
          if (spriteUrl && pathname === spriteUrl) {
            currentSprite().then(
              (contents) => {
                res.setHeader('Content-Type', 'image/svg+xml');
                res.setHeader('Cache-Control', 'no-cache');
                res.end(contents);
              },
              (error) => next(error),
            );
            return;
          }

          // Process chunks.
          if (req.url?.indexOf('/virtual:') === -1) {
            const match = req.url?.match(/^(\/@fs)?(.+)\.(\w+)$/);
            if (match) {
              const [, prefix, path, ext] = match;
              const filename = join((prefix ? '' : rootDir) + `${path}.${ext}`);
              if (!visitedFiles.has(filename)) {
                visitedFiles.add(filename);
                if (isContent(filename)) {
                  try {
                    const src = fs.readFileSync(filename, 'utf8');
                    noteScan(scan(src));
                  } catch (err) {
                    console.error('Missing file', req.url);
                  }
                }
              }
            }
          }

          next();
        });
      },

      resolveId: (id) => (server && id === CLIENT_ID ? CLIENT_ID : undefined),

      load: (id) =>
        server && id === CLIENT_ID
          ? clientSource({
              spriteUrl: spriteFile ? joinBase(base, spriteFile) : null,
              updateEvent: UPDATE_EVENT,
              syncEvent: SYNC_EVENT,
              spriteElementId: SPRITE_ELEMENT_ID,
            })
          : undefined,

      transformIndexHtml: async (html) => {
        const match = scan(html);
        status.updated ||= match;
        if (server && match) {
          // This page’s own symbols are new: put them in the sprite it gets
          // now, and let pages already open catch up.
          await publishUpdate();
        }

        const tags = server
          ? [
              {
                tag: 'script',
                attrs: { type: 'module', src: joinBase(base, CLIENT_ID) },
                injectTo: 'head' as const,
              },
            ]
          : [];

        if (!inject) {
          return { html, tags };
        }

        const markup = inlineSprite(await currentSprite(), version);
        const body = /<body[^>]*>/i;
        return {
          html: body.test(html)
            ? html.replace(body, (opening) => `${opening}${markup}`)
            : `${markup}${html}`,
          tags,
        };
      },

      transform: (src, id) => {
        if (!shouldIgnore(id)) {
          noteScan(scan(src));
        }
      },
    },
    {
      // Step 2: Write sprite.
      // NOTE: This must run before the public directory is copied.
      name: '@ch-ui/icons:write',
      apply: 'build',

      transform: async () => {
        if (spritePath && status.updated) {
          status.updated = false;
          await makeSprite(
            { assetPath, symbolPattern, spritePath, contentPaths, config },
            detectedSymbols,
          );

          if (verbose) {
            console.log(
              `[${PLUGIN_NAME}] Generated sprite with ${detectedSymbols.size} icons.`,
            );
          }
        }
      },
    },
  ] satisfies Plugin[];
};

export default IconsPlugin;

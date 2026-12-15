// Required notice: Copyright (c) 2024, Will Shown <ch-ui@willshown.com>

import { BundleParams } from './types';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname, basename } from 'node:path';
import SVGSpriter from 'svg-sprite';

type Resource = {
  path: string;
  contents: string | Buffer;
};

type CompileResult = Record<string, Record<string, Resource>>;

const compile = async (
  {
    assetPath,
    symbolPattern,
    spritePath,
    config = {},
  }: Omit<BundleParams, 'contentPaths'>,
  symbols: Set<string>,
): Promise<CompileResult> => {
  const resolvedSpritePath = resolve(spritePath);

  const sprite = new SVGSpriter({
    dest: dirname(resolvedSpritePath),
    mode: {
      symbol: { dest: '.', sprite: basename(resolvedSpritePath) },
      ...config.mode,
    },
    ...config,
  });

  const symbolExp = new RegExp(symbolPattern);

  await Promise.all(
    Array.from(symbols)
      .map((symbol) => {
        const match = symbol.match(symbolExp);
        if (match && match[1] && match[2]) {
          const [_, ...matches] = match;
          const svgPath = resolve(assetPath(...matches));
          return readFile(svgPath, 'utf-8').then((svg) =>
            sprite.add(symbol, symbol, svg),
          );
        } else {
          return null;
        }
      })
      .filter(Boolean),
  );
  const { result } = await sprite.compileAsync();
  return result as CompileResult;
};

/**
 * Writes the sprite for `symbols` to `spritePath`.
 */
export const makeSprite = async (
  params: BundleParams,
  symbols: Set<string>,
) => {
  const result = await compile(params, symbols);
  return Promise.all(
    Object.values(result).flatMap((mode) =>
      Object.values(mode).map((resource) =>
        mkdir(dirname(resource.path), { recursive: true }).then(() =>
          writeFile(resource.path, resource.contents),
        ),
      ),
    ),
  );
};

/**
 * Returns the sprite for `symbols` as a string instead of writing it, for
 * tools that serve it from memory. `spritePath` is optional and only names
 * the sprite for `svg-sprite`.
 */
export const compileSprite = async (
  {
    spritePath = 'sprite.svg',
    ...params
  }: Omit<BundleParams, 'contentPaths' | 'spritePath'> & {
    spritePath?: string;
  },
  symbols: Set<string>,
): Promise<string> => {
  const result = await compile({ ...params, spritePath }, symbols);
  const sprite = result.symbol?.sprite ?? Object.values(result)[0]?.sprite;
  if (!sprite) {
    throw new Error('svg-sprite produced no symbol sprite.');
  }
  return sprite.contents.toString();
};

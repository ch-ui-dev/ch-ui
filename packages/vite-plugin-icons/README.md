# `@ch-ui/vite-plugin-icons`

A Vite plugin for spriting icons used in your project in a Tailwind-like way.

## Install & configure

```shell
pnpm add -D @ch-ui/vite-plugin-icons
```

```ts
import IconsPlugin from '@ch-ui/vite-plugin-icons';
// ...
export default defineConfig((env) => ({
  // In a build the plugin writes the sprite to the project’s `publicDir`
  publicDir: resolve(__dirname, '../dist/assets'),
  // ...
  plugins: [
    // ...
    IconsPlugin({
      // Define the regular expression for the symbols you intend to use for your project; the expression must capture any strings you need to determine the path to the SVG asset.
      symbolPattern:
        'ph-icon--([a-z]+[a-z-]*)--(bold|duotone|fill|light|regular|thin)',
      // The matches in your regular expression are spread onto `assetPath` which must return the path to the SVG file specified by the symbol.
      assetPath: (name, variant) =>
        `./packages/icons/node_modules/@phosphor-icons/core/assets/${variant}/${name}${
          variant === 'regular' ? '' : `-${variant}`
        }.svg`,
      // Tell the plugin how to name the sprite, relative to `publicDir` and Vite’s `base`.
      spriteFile: 'sprite.svg',
      // Optionally, also put the sprite inside every HTML page, so icons can use `#symbol`.
      // inject: true,
      // Tell the plugin in which files to look for icon symbols.
      contentPaths: ['**/*.stories.tsx'],
    }),
    // ...
  ],
}));
// ...
```

Vite 5, 6, 7 and 8 are supported.

## Dev server

The dev server never writes the sprite to disk, since a new file in `publicDir`
would make Vite reload the page. It compiles the sprite in memory, serves it at
`spriteFile`, and adds a small client module to each page. When a module turns
up a symbol it has not seen, the plugin rebuilds the sprite and the client
applies it in place:

- with `inject`, the page’s sprite element (`#ch-ui-icons`) is swapped for the
  new one, and every `<use href="#symbol">` picks up the new symbols at once;
- without it, each `<use>` that points at `spriteFile` gets a
  `?ch-ui-icons=<version>` query, because browsers keep the first copy of an
  external sprite for as long as the page is open.

In the dev server a symbol whose SVG asset is missing is left out of the sprite
with a warning, so one mistyped name does not break every other icon. A build
still fails on it; `@ch-ui/vite-plugin-icons/validate` finds such symbols ahead
of time.

## Inline sprite

With `inject: true` the sprite goes inside each HTML page Vite serves or builds,
as a hidden `<svg id="ch-ui-icons">` at the start of `<body>`. Icons then refer
to symbols by fragment alone, with no extra request:

```html
<svg viewBox="0 0 256 256"><use href="#ph--planet--thin" /></svg>
```

`spriteFile` may be left out when `inject` is set; set one or the other, or
both.

## Usage example

The following example is provided for a React component, but this plugin will work for any text content you might happen to use.

```tsx
import React, { ComponentPropsWithRef, forwardRef } from 'react';

const SPRITE = './assets/sprite.svg';

type IconName = string;
type IconVariant = 'bold' | 'duotone' | 'fill' | 'light' | 'regular' | 'thin';

type IconProps = ComponentPropsWithRef<'svg'> & {
  symbol: `ph-icon--${IconName}--${IconVariant}`;
};

const Icon = forwardRef<SVGSVGElement, IconProps>(
  ({ symbol, ...props }, forwardedRef) => {
    return (
      <svg viewBox="0 0 256 256" {...props} ref={forwardedRef}>
        <use href={`${SPRITE}#${symbol}`} />
      </svg>
    );
  },
);

export const ExampleIcons = () => {
  return (
    <>
      <style>{`
        svg{ inline-size: 4rem; block-size: 4rem; display: inline-block; margin:.25rem; color: blue }
      `}</style>
      <Icon symbol="ph-icon--address-book--regular" />
      <Icon symbol="ph-icon--planet--thin" />
      <Icon symbol="ph-icon--anchor--bold" />
      <Icon symbol="ph-icon--cards-three--light" />
      <Icon symbol="ph-icon--map-pin-simple-area--duotone" />
    </>
  );
};
```

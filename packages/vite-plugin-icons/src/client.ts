// Required notice: Copyright (c) 2024, Will Shown <ch-ui@willshown.com>

export type ClientOptions = {
  spriteUrl: string | null;
  updateEvent: string;
  syncEvent: string;
  spriteElementId: string;
};

/**
 * The module the dev server adds to each page. It applies sprite updates in
 * place, so a new icon never reloads the page:
 * - an injected sprite is swapped for the new one;
 * - every `<use>` that points at the sprite file gets the new version in its
 *   query, because browsers keep the first copy of an external sprite for as
 *   long as the page is open.
 */
export const clientSource = (options: ClientOptions) => `
const options = ${JSON.stringify(options)};
const versionParameter = 'ch-ui-icons';
const spritePath = options.spriteUrl
  ? new URL(options.spriteUrl, document.baseURI).pathname
  : null;
const spriteElement = () => document.getElementById(options.spriteElementId);

let version = Number(spriteElement()?.dataset.version ?? 0);

const refresh = (node) => {
  if (!spritePath || version === 0 || !(node instanceof Element)) {
    return;
  }
  const uses = node.localName === 'use' ? [node] : [];
  uses.push(...node.querySelectorAll('use'));
  for (const use of uses) {
    for (const name of ['href', 'xlink:href']) {
      const value = use.getAttribute(name);
      if (!value) {
        continue;
      }
      const url = new URL(value, document.baseURI);
      if (
        url.pathname !== spritePath ||
        url.searchParams.get(versionParameter) === String(version)
      ) {
        continue;
      }
      url.searchParams.set(versionParameter, String(version));
      use.setAttribute(name, url.pathname + url.search + url.hash);
    }
  }
};

if (spritePath) {
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        refresh(record.target);
      } else {
        record.addedNodes.forEach(refresh);
      }
    }
  }).observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['href', 'xlink:href'],
  });
}

if (import.meta.hot) {
  import.meta.hot.on(options.updateEvent, (update) => {
    if (update.version <= version) {
      return;
    }
    version = update.version;
    if (update.sprite) {
      const current = spriteElement();
      if (current) {
        current.outerHTML = update.sprite;
      } else {
        document.body.insertAdjacentHTML('afterbegin', update.sprite);
      }
    }
    refresh(document.documentElement);
  });
  import.meta.hot.send(options.syncEvent, { version });
}
`;

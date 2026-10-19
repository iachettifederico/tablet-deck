export const MAX_SVG_BYTES = 16 * 1024;
const PREFIX = 'data:image/svg+xml;base64,';
const invalid = () => new Error('SVG icons must be canonical UTF-8 SVG image data, at most 16 KiB.');

// This validates the representation, not XML safety. Render only through <img>.
export function validateSvgDataUrl(value) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX) || value.length > PREFIX.length + Math.ceil(MAX_SVG_BYTES / 3) * 4) throw invalid();
  const encoded = value.slice(PREFIX.length);
  if (!encoded || encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw invalid();
  let binary; let source;
  try {
    binary = atob(encoded);
    if (btoa(binary) !== encoded || !binary.length || binary.length > MAX_SVG_BYTES) throw invalid();
    source = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, char => char.charCodeAt(0)));
  } catch { throw invalid(); }
  if (!source.trim() || source.includes('\0')) throw invalid();
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new Error('SVG DTD and entity declarations are not supported.');
  return value;
}

export function svgDataUrl(source) {
  if (typeof source !== 'string') throw invalid();
  const bytes = new TextEncoder().encode(source);
  if (!bytes.length || bytes.length > MAX_SVG_BYTES) throw invalid();
  return validateSvgDataUrl(PREFIX + btoa(String.fromCharCode(...bytes)));
}

// Font Awesome metadata is loaded by the editor only, not by tablet views.
export const ICON_PAGE_SIZE = 60;
const CATALOG_VERSION = '7.3.1';
const CATALOG_COUNTS = Object.freeze({ solid: 1422, regular: 169, brands: 572 });

export function validateIconCatalog(catalog) {
  const invalid = () => { throw new Error('Font Awesome catalog is incomplete or does not match the bundled version.'); };
  if (!catalog || catalog.schemaVersion !== 1 || catalog.package !== '@fortawesome/fontawesome-free' || catalog.version !== CATALOG_VERSION
    || !Array.isArray(catalog.icons) || catalog.icons.length !== 2163 || !catalog.counts) invalid();
  const counts = { solid: 0, regular: 0, brands: 0 }; const ids = new Set();
  for (const style of Object.keys(counts)) if (catalog.counts[style] !== CATALOG_COUNTS[style]) invalid();
  for (const icon of catalog.icons) {
    if (!icon || !Object.hasOwn(counts, icon.style) || typeof icon.name !== 'string' || !icon.name
      || icon.id !== `fa-${icon.style}-${icon.name}` || ids.has(icon.id) || typeof icon.label !== 'string' || !icon.label
      || typeof icon.keywords !== 'string') invalid();
    try { validateSvgDataUrl(icon.data); } catch { invalid(); }
    ids.add(icon.id); counts[icon.style]++;
  }
  for (const style of Object.keys(counts)) if (counts[style] !== CATALOG_COUNTS[style]) invalid();
  return catalog;
}

export function findIcons(query = '', style = 'all', catalog = []) {
  const normalized = query.trim().toLowerCase();
  const terms = normalized.split(/\s+/).filter(Boolean);
  const matches = catalog.filter(icon => (style === 'all' || icon.style === style)
    && terms.every(term => `${icon.id} ${icon.name} ${icon.label} ${icon.keywords}`.toLowerCase().includes(term)));
  const exact = icon => icon.name === normalized || icon.id === normalized || icon.label.toLowerCase() === normalized;
  return matches.sort((a, b) => Number(exact(b)) - Number(exact(a)));
}

export function catalogPage(catalog, query = '', style = 'all', requestedPage = 0) {
  const matches = findIcons(query, style, catalog);
  const pages = Math.max(1, Math.ceil(matches.length / ICON_PAGE_SIZE));
  const page = Math.max(0, Math.min(pages - 1, Number.isInteger(requestedPage) ? requestedPage : 0));
  const offset = page * ICON_PAGE_SIZE;
  return { icons: matches.slice(offset, offset + ICON_PAGE_SIZE), total: matches.length, page, pages,
    start: matches.length ? offset + 1 : 0, end: Math.min(offset + ICON_PAGE_SIZE, matches.length) };
}

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { svgDataUrl } from '../public/icons.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const packageRoot = join(root, 'node_modules/@fortawesome/fontawesome-free');
const styles = ['solid', 'regular', 'brands'];
try {
  if (process.argv.slice(2).some(arg => arg !== '--check')) throw new Error('Usage: node scripts/build-icon-catalog.mjs [--check]');
  const pkg = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'));
  const expectedVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies['@fortawesome/fontawesome-free'];
  if (pkg.version !== expectedVersion) throw new Error('Font Awesome package does not match the exact pinned version.');
  const metadata = JSON.parse(readFileSync(join(packageRoot, 'metadata/icon-families.json'), 'utf8'));
  const icons = []; const counts = { solid: 0, regular: 0, brands: 0 };
  for (const [name, icon] of Object.entries(metadata)) {
    for (const variant of icon.familyStylesByLicense.free) {
      if (variant.family !== 'classic') continue;
      if (!styles.includes(variant.style)) throw new Error(`Unsupported free style: ${variant.style}`);
      const style = variant.style;
      const original = readFileSync(join(packageRoot, `svgs/${style}/${name}.svg`), 'utf8');
      // Retain the original attribution comment and artwork. Only set image color.
      const svg = original.replace('<svg ', '<svg color="#edf2ed" ');
      const keywords = [name, ...(icon.search?.terms || []), ...(icon.aliases?.names || [])].filter(term => typeof term === 'string').join(' ');
      icons.push({ id: `fa-${style}-${name}`, name, label: icon.label, style, keywords, data: svgDataUrl(svg) });
      counts[style]++;
    }
  }
  icons.sort((a, b) => styles.indexOf(a.style) - styles.indexOf(b.style) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const catalog = { schemaVersion: 1, package: pkg.name, version: pkg.version, source: 'https://fontawesome.com', license: 'CC-BY-4.0', modification: 'Root SVG color set to #edf2ed for the dark deck; original paths and attribution retained.', counts, icons };
  const directory = join(root, 'public/fontawesome');
  const files = [
    ['catalog.json', JSON.stringify(catalog) + '\n'],
    ['LICENSE.txt', readFileSync(join(packageRoot, 'LICENSE.txt'), 'utf8')],
  ];
  if (process.argv.includes('--check')) {
    for (const [name, content] of files) {
      if (readFileSync(join(directory, name), 'utf8') !== content) throw new Error(`Generated ${name} is stale. Run npm run icons:build.`);
    }
  } else {
    mkdirSync(directory, { recursive: true });
    for (const [name, content] of files) writeFileSync(join(directory, name), content);
  }
  console.log(`Font Awesome Free ${pkg.version}: ${icons.length} icons (${counts.solid} solid, ${counts.regular} regular, ${counts.brands} brands).`);
} catch (error) {
  console.error(`Error: ${error.message}`); process.exitCode = 1;
}

# Third-party notices

## Font Awesome Free 7.3.1

- Author: Fonticons, Inc. / Font Awesome — https://fontawesome.com
- Source package: `@fortawesome/fontawesome-free`, exactly pinned to `7.3.1` in `package.json` and `package-lock.json`.
- Icon artwork license: **Creative Commons Attribution 4.0 International (CC BY 4.0)** — https://creativecommons.org/licenses/by/4.0/
- Full upstream notices: [`public/fontawesome/LICENSE.txt`](public/fontawesome/LICENSE.txt).

The application ships all 2,163 canonical free Classic icon/style variants: 1,422 Solid, 169 Regular and 572 Brands. Alternate filenames are indexed as search aliases rather than duplicate artwork. Pro-only icons and font files are not shipped.

`scripts/build-icon-catalog.mjs` generates the local catalog from the pinned package. Every SVG retains its upstream attribution comment and original paths. The only artwork presentation adjustment is adding `color="#edf2ed"` on the SVG root so `currentColor` artwork is visible against the dark interface. This change is also noted in the generated catalog and picker.

The package's metadata/non-icon code uses the MIT license and its fonts use SIL OFL 1.1; the unmodified full upstream notice is included even though this application does not distribute its font files or execute the Font Awesome JavaScript runtime.

Brand icons are trademarks of their respective owners. Use them only to represent the company, product or service they identify; their inclusion does not imply endorsement.

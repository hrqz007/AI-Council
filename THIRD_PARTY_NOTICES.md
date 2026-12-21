# Third-party notices

The top-level license covers the original application contributions. The following bundled materials retain their respective notices and terms. Preserve them when redistributing the corresponding files.

| Bundled material | Notice and attribution |
| --- | --- |
| Sites Vite plugin | OpenAI, MIT. [Notice](build/sites-vite-plugin.LICENSE) |
| shadcn components and vendored Tailwind styles | shadcn, MIT. [Notice](vendor/shadcn-tailwind-4.13.0.LICENSE.md) |
| PDF.js | Mozilla contributors, [Apache 2.0](public/pdfjs/LICENSE). The bundled worker carries its upstream header |
| PDF CMaps and fonts | [CMaps](public/pdfjs/cmaps/LICENSE), [Foxit](public/pdfjs/standard_fonts/LICENSE_FOXIT), [Liberation](public/pdfjs/standard_fonts/LICENSE_LIBERATION) |
| PDF rendering libraries | Keep all six LICENSE files alongside the JBIG2, OpenJPEG and QCMS assets in public/pdfjs/wasm |
| Noto Serif SC, Tinos and STIX Two Math | SIL Open Font License 1.1. [Noto](public/document-fonts/NotoSerif-OFL.txt), [Tinos](public/document-fonts/Tinos-OFL.txt), [STIX](public/document-fonts/OFL-STIXTwoMath.txt), [sources and hashes](public/document-fonts/sources.json) |
| English pronunciation data | [ipa-dict](public/ipa/LICENSE), [cmudict-ipa](public/ipa/cmudict-ipa-LICENSE) and [CMUdict](public/ipa/CMUdict-LICENSE). [Provenance](public/ipa/ASSET-NOTES.md) |

The repository includes dependency manifests and a lockfile. Installed npm packages are omitted from the source archive. Review their upstream licenses separately when distributing compiled bundles or dependencies. No research paper PDF or saved user workspace is required for the supplied tests.

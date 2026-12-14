# Fonts

The public site's fonts (#445), self-hosted so the page loads nothing from another origin (the CSP stays `default-src 'self'`). Each is the latin subset, which covers Spanish (á é í ó ú ñ ¿ ¡ ° ·), taken from its Fontsource package at a pinned version and not added as a dependency. Both are under the SIL Open Font License 1.1, whose text is next to them. `site/server.mjs` serves only these files, from a fixed allow-list, and `tests/site.test.mts` checks the served bytes against the checksums below.

| File | Package | Upstream | sha256 |
| --- | --- | --- | --- |
| `inter-latin-400-normal.woff2` | `@fontsource/inter@5.3.2` (`files/inter-latin-400-normal.woff2`) | https://github.com/rsms/inter | `8909904ab6c872eb994093482a88a28eca2cd95912d7b6fecd72103b0dc07edc` |
| `space-grotesk-latin-400-normal.woff2` | `@fontsource/space-grotesk@5.3.1` (`files/space-grotesk-latin-400-normal.woff2`) | https://github.com/floriankarsten/space-grotesk | `65fd17fcbd2e2f522940b5f67ead3d23329e02891aa5495e74d11a499c0b0673` |
| `space-grotesk-latin-700-normal.woff2` | `@fontsource/space-grotesk@5.3.1` (`files/space-grotesk-latin-700-normal.woff2`) | https://github.com/floriankarsten/space-grotesk | `35f8aec56cfd5cbfdb03cc68733a54a0b05bb3617ffcd5fd332badc0b045ca55` |

Licenses: `OFL-Inter.txt` (Inter, the `LICENSE` of `@fontsource/inter@5.3.2`) and `OFL-SpaceGrotesk.txt` (Space Grotesk, the `LICENSE` of `@fontsource/space-grotesk@5.3.1`). The packages are `https://registry.npmjs.org/@fontsource/inter/-/inter-5.3.2.tgz` and `https://registry.npmjs.org/@fontsource/space-grotesk/-/space-grotesk-5.3.1.tgz`.

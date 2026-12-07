# Dépendances tierces embarquées (vendoring)

Servies depuis le même domaine pour pouvoir appliquer une CSP `script-src 'self'` (pas de CDN, pas de SRI à maintenir).

| Fichier | Source | Version |
| --- | --- | --- |
| `lucide.min.js` | `lucide` (`dist/umd/lucide.min.js`) | 0.469.0 |
| `sodium.min.js` | `libsodium-wrappers`, empaqueté avec esbuild (`--bundle --minify --format=iife`), expose `window.sodium` | 0.7.13 |

Pour mettre à jour : `npm pack <paquet>@<version>`, remplacer le fichier, puis mettre à jour ce tableau.

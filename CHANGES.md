# Changements appliqués (audit en 5 axes)

1. **Sécurité du token** : CSP stricte (`script-src 'self'`) dans `index.html`, Lucide et libsodium embarqués dans `js/vendor/` (plus de CDN), script de thème externalisé (`js/theme.js`), valeurs échappées dans les SVG injectés via `innerHTML`.
2. **Backend** : purge périodique des sessions, limitation de débit (`/auth`, `/api`, webhook), `SESSION_SECRET` obligatoire en production, journal JSON, JSON invalide → 400, corps trop gros → 413, en-têtes HSTS/nosniff/no-store, `TRUST_PROXY`.
3. **Workflow généré** (`js/workflow.js`) : actions épinglées par SHA, pas de preview pour les PR de forks, `cancel-in-progress` pour les previews, commentaire sur l'exécution de `BUILD_COMMAND`, polling `setupAuto` avec backoff (≤ 22 requêtes au lieu de 41).
4. **Structure** : `makeWF` extrait dans un module testable, ESLint (`npm run lint`), Prettier configuré (`npm run format`, non imposé en CI car cela reformaterait tout le code).
5. **Tests/CI** : 17 tests (serveur, CSP, workflow), CI avec lint + `npm audit`, CodeQL, Dependabot, actions de la CI épinglées par SHA.

Non fait (à planifier) : migration complète en ES modules, tests Playwright, remplacement des `<a href="#">` de navigation par des `<button>` / routeur.

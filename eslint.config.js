'use strict';
const js = require('@eslint/js'), globals = require('globals');

module.exports = [
  { ignores: ['js/vendor/**', 'node_modules/**'] },
  js.configs.recommended,
  {
    // Front : scripts classiques chargés par index.html (pas de modules).
    files: ['js/**/*.js'],
    languageOptions: { sourceType: 'script', ecmaVersion: 2023, globals: { ...globals.browser, module: 'readonly', lucide: 'readonly' } },
    rules: {
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      // Garde-fous XSS : le DOM se construit avec h() / textContent ; innerHTML reste réservé aux SVG générés (valeurs échappées).
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-script-url': 'error',
    },
  },
  {
    files: ['server/**/*.js', 'test/**/*.js', 'eslint.config.js'],
    languageOptions: { sourceType: 'commonjs', ecmaVersion: 2023, globals: { ...globals.node } },
    rules: { 'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }], 'no-empty': ['error', { allowEmptyCatch: true }] },
  },
];

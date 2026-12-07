const test = require('node:test'), assert = require('node:assert');
const { makeWF, PUBLIC_VAR_RE } = require('../js/workflow.js');

const lines = (y) => y.split('\n');

test('workflow : branche de production injectée et échappée', () => {
  assert.match(makeWF('main'), /branches: \["main"\]/);
  assert.match(makeWF('release/1.0'), /branches: \["release\/1\.0"\]/);
  assert.match(makeWF('a"b'), /branches: \["a\\"b"\]/);
});
test('workflow : toutes les actions tierces sont épinglées par SHA de commit', () => {
  const uses = lines(makeWF()).filter((l) => /\buses:/.test(l));
  assert.ok(uses.length >= 5);
  for (const l of uses) assert.match(l, /uses: [\w.-]+\/[\w.-]+@[0-9a-f]{40}\b/, 'action non épinglée : ' + l.trim());
});
test('workflow : pas de preview pour les PR venant d\'un fork', () => {
  assert.match(makeWF(), /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
});
test('workflow : les previews annulent les builds obsolètes, pas la production', () => {
  const y = makeWF();
  assert.match(y, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
});
test('workflow : permissions minimales explicites', () => {
  const y = makeWF();
  assert.match(y, /permissions:\n {2}contents: write\n {2}pull-requests: write\n/);
  assert.ok(!/permissions: write-all/.test(y));
});
test('workflow : seules les variables publiques sont injectées, jamais les secrets', () => {
  const re = new RegExp(PUBLIC_VAR_RE);
  for (const k of ['VITE_API_URL', 'NEXT_PUBLIC_X', 'PUBLIC_KEY', 'REACT_APP_Y']) assert.ok(re.test(k), k);
  for (const k of ['NOTIFY_WEBHOOK_URL', 'BUILD_COMMAND', 'API_SECRET', 'MY_VITE_X']) assert.ok(!re.test(k), k);
  assert.ok(!makeWF().includes('toJSON(secrets)'));
});
test('workflow : fermeture de PR = nettoyage sans build', () => {
  const y = makeWF();
  assert.match(y, /types: \[opened, reopened, synchronize, closed\]/);
  assert.ok((y.match(/github\.event\.action != 'closed'/g) || []).length >= 4);
});

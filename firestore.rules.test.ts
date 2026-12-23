import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rules = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8'));

// Verify Eight Pillars structural & Dirty Dozen assertions on production firestore.rules
assert.match(rules, /rules_version\s*=\s*'2';/, 'Must use rules_version 2');
assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/, 'Must start with default-deny');
assert.match(rules, /request\.auth\.token\.email_verified == true/, 'Must verify email_verified');
assert.match(rules, /function isValidId\(id\)/, 'Must define isValidId');
assert.match(rules, /function hasParentUser\(userId\)/, 'Must enforce parent Master Gate');
assert.match(rules, /incoming\(\)\.createdAt == request\.time/, 'Must enforce server timestamp on createdAt');
assert.match(rules, /incoming\(\)\.updatedAt == request\.time/, 'Must enforce server timestamp on updatedAt');
assert.match(rules, /resource\.data\.ownerId == request\.auth\.uid/, 'Must enforce owner on list queries');
assert.match(rules, /match \/trades\/\{tradeId\}[\s\S]*allow update: if false;/, 'Closed trades must be immutable');
assert.match(rules, /algo\.symbols\.size\(\) <= 20/, 'Must bound algo.symbols list');

for (const collectionPath of Object.keys(blueprint.firestore)) {
  const seg = collectionPath.split('/')[2] || collectionPath.split('/')[1];
  assert.ok(rules.includes(seg), `Collection ${collectionPath} must have a match block in firestore.rules`);
}

console.log('firestore.rules structural checks passed for all blueprint collections.');

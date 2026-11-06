// Renderiza o realm.json (template) substituindo ${VAR} pelos valores do ambiente.
//
// O Keycloak 26 NÃO substitui placeholders no import do realm, então o compose roda
// este script num container one-shot (realm-render) que grava o realm final num volume
// lido pelo Keycloak. Substitui só valores STRING, depois de fazer parse do JSON — por
// isso secrets com aspas/barras não quebram o arquivo.
//
// Uso: node render-realm.mjs <template.json> <saida.json>

import { readFileSync, writeFileSync } from 'node:fs';

const [, , source, target] = process.argv;
if (!source || !target) {
  console.error('uso: node render-realm.mjs <template.json> <saida.json>');
  process.exit(2);
}

const PLACEHOLDER = /\$\{([A-Z0-9_]+)\}/g;
const missing = new Set();

function substitute(value) {
  return value.replace(PLACEHOLDER, (match, name) => {
    const resolved = process.env[name];
    if (resolved === undefined || resolved === '') {
      missing.add(name);
      return match;
    }
    return resolved;
  });
}

function walk(node) {
  if (typeof node === 'string') return substitute(node);
  if (Array.isArray(node)) return node.map(walk);
  if (node !== null && typeof node === 'object') {
    return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, walk(value)]));
  }
  return node;
}

const realm = walk(JSON.parse(readFileSync(source, 'utf8')));

if (missing.size > 0) {
  console.error(
    `render-realm: variáveis ausentes no .env: ${[...missing].join(', ')}`,
  );
  process.exit(1);
}

writeFileSync(target, `${JSON.stringify(realm, null, 2)}\n`);
console.log(`render-realm: realm renderizado em ${target}`);

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const root = fileURLToPath(new URL('../', import.meta.url))

function lignesUtiles(nom) {
  return fs.readFileSync(path.join(root, nom), 'utf8')
    .split('\n')
    .filter(ligne => ligne.trim() !== '' && !ligne.trim().startsWith('#'))
}

test('le bundle par défaut n’insère que ses propres lignes', () => {
  const lignes = lignesUtiles('cordis.patch.yml')
  const entreesRacine = lignes.filter(ligne => ligne.startsWith('- '))
  assert.deepEqual(entreesRacine, ['- insert:'])
  assert.equal(lignes.some(ligne => /^\s*-\s+id:\s*session-query-sqlite\s*$/.test(ligne)), false)
})

test('la surcharge optionnelle de recherche reste séparée du bundle par défaut', () => {
  const manifeste = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.equal(manifeste.dsh.bundle.patch, './cordis.patch.yml')
  const lignes = lignesUtiles('cordis.search-sqlite.patch.yml')
  assert.ok(lignes.some(ligne => /^- id:\s*session-query-sqlite\s*$/.test(ligne)))
  assert.ok(lignes.some(ligne => /^\s+openAt:\s*first-search\s*$/.test(ligne)))
})

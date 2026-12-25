import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspectRecords, selectRecords } from '../dw-records.mjs'

const rows = [{ name: 'hidden-value', value: 4, id: 'x', api_key: 'private' },
  { id: 'x', value: 'four' }, { name: 'demo' }]
test('counts conflicts and duplicate row positions without disclosing values', () => {
  const r = inspectRecords(rows, 'id')
  assert.deepEqual(r.duplicates, [[1,2]])
  assert.deepEqual(r.invalidKeys,[3])
  assert.equal(r.columns.find(f=>f.name==='value').conflict,true)
  assert.equal(r.columns.find(f=>f.name==='name').missing,1)
  assert.doesNotMatch(JSON.stringify(r), /hidden-value|private/)
})
test('selection rejects implicit scope, conflicts, credentials and nested objects', () => {
  for (const opts of [{}, {fields:['name']},{confirm:true}, ...['api_key','value','unknown'].map(k=>({confirm:true,fields:[k]})),{confirm:true,fields:['id'],key:'id'}])
    assert.throws(()=>selectRecords(rows,opts))
  assert.throws(()=>selectRecords([{x:{secret:'value'}}],{confirm:true,fields:['x']}))
  assert.throws(()=>inspectRecords([null]))
  assert.throws(()=>inspectRecords([], 'missing'))
})
test('projections preserve independent records, including false and zero', () => {
  assert.deepEqual(selectRecords([{a:false,b:0,c:3},{a:true}],{fields:['a','b'],confirm:true}),[{a:false,b:0},{a:true,b:null}])
  assert.deepEqual(inspectRecords([]),{count:0,columns:[]})
})
test('CLI uses no auth, refuses overwrites and rejects upload flags', t => {
  const folder=mkdtempSync(join(tmpdir(),'local-records-'))
  t.after(()=>rmSync(folder,{recursive:true,force:true}))
  const input=join(folder,'data.json'), output=join(folder,'new.json')
  writeFileSync(input,JSON.stringify(rows))
  const cli=(...args)=>spawnSync(process.execPath,[fileURLToPath(new URL('../dw.mjs',import.meta.url)),'records',...args],{encoding:'utf8',env:{}})
  assert.equal(cli('inspect',input,'--key','id').status,0)
  const args=['select',input,'--include-field','name','--confirm','-o',output]
  assert.notEqual(cli(...args,'--publish').status,0)
  assert.equal(cli(...args).status,0)
  assert.deepEqual(JSON.parse(readFileSync(output)),[{name:'hidden-value'},{name:null},{name:'demo'}])
  assert.notEqual(cli(...args).status,0)
  writeFileSync(input,'[private-data]')
  assert.doesNotMatch(cli('inspect',input).stderr,/private-data/)
})

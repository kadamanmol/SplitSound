import {readFile} from "node:fs/promises"
import {test} from "node:test"
import assert from "node:assert/strict"
import {Router} from "../chrome/extension/router.js"
import {regression} from "./chrome/regression.mjs"
import {stress} from "./chrome/stress.mjs"
import {matrix,simulate,extended,delayed} from "./audio/timing.mjs"

// The adapter uses only the reviewed JS modules/pages from this checkout.
// It never fetches executable code or opens a browser, microphone or audio device.
test("extension lifecycle, controls and settings",async t=>{
  const files={}
  for (const name of ["router.js","engine.js","worker.js","options.js","panel.js","options.html","panel.html"]) {
    const path="chrome/extension/"+name
    files[path]=await readFile(new URL("../"+path,import.meta.url),"utf8")
  }
  const results=await regression(files)
  assert.equal(results.length,117)
  for (const r of results) await t.test(r.name,()=>assert.ok(r.pass))
})

test("route lifecycle stress",async()=>{
  const result=await stress(Router)
  assert.equal(result.steps,100000)
  assert.equal(result.started,result.closed)
  assert.equal(result.prepared,result.disposed)
})

test("modeled queue sizing",()=>{
  const trials=matrix()
  assert.equal(trials.length,576)
  for(const row of trials){
    assert.ok(!row.unsupported && row.first>=0 && !row.trim && !row.empty && !row.over,JSON.stringify(row))
  }
  assert.equal(simulate(192000,32000,512,8192).unsupported,true)
})

test("large block and clock drift sweep",()=>{
  const rows=extended()
  assert.equal(rows.length,4320)
  assert.equal(rows.filter(r=>r.unsupported).length,550)
  for (const r of rows) if (!r.unsupported)
    assert.ok(r.first>=0 && !r.empty && !r.over && !r.trim,JSON.stringify(r))
})

test("recover from delayed input without overflow or repeated starvation",()=>{
  for (const [delay,maxDrops] of [[0,0],[2,0],[5,0],[10,2],[20,3],[40,6],[80,7]]) {
    const rows=delayed(delay)
    assert.equal(rows.length,256)
    for (const r of rows)
      assert.ok(r.first>=0 && !r.over && !r.trim && r.empty<=maxDrops,JSON.stringify(r))
  }
})

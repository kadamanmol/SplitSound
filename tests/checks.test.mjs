import {readFile} from "node:fs/promises"
import {test} from "node:test"
import assert from "node:assert/strict"
import {Router} from "../chrome/extension/router.js"
import {regression} from "./chrome/regression.mjs"
import {stress} from "./chrome/stress.mjs"
import {matrix,simulate} from "./audio/timing.mjs"

// The adapter uses only the reviewed JS modules/pages from this checkout.
// It never fetches executable code or opens a browser, microphone or audio device.
test("extension lifecycle, controls and settings",async t=>{
  const files={}
  for (const name of ["router.js","engine.js","worker.js","options.js","panel.js","options.html","panel.html"]) {
    const path="chrome/extension/"+name
    files[path]=await readFile(new URL("../"+path,import.meta.url),"utf8")
  }
  const results=await regression(files)
  assert.equal(results.length,55)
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

import {Router} from "../../chrome/extension/router.js"
async function exercise(Router) {
  let checks=0,stops=0,alerts=0
  function check(value,msg) { if(!value)throw Error(msg); checks++ }
  const router=new Router({
    capture:async()=>({live:true}), live:s=>s.live,
    release:s=>{s.live=false;stops++},warn:()=>alerts++,
    prepare:async(s,d)=>({ready:()=>d!=="bad",gain(v){this.level=v},close(){this.closed=true}})
  })
  const run=(op,id=1,props={})=>router.run({op,id,...props})
  const devices=(...devices)=>run("devices",1,{devices})
  await run("start",1,{token:"a",device:"speaker",level:0.6})
  await run("start",2,{token:"b",device:"headset",level:0.7})
  const a=router.routes.get(1),b=router.routes.get(2),first=a.output
  check(a.output!==b.output,"independent outputs")
  await run("level",2,{muted:true})
  check(b.output.level===0 && a.output.level===0.6,"independent mute")
  try { await run("switch",1,{device:"bad",level:0.1}) }catch{}
  check(a.output===first && !first.closed && a.level===0.6,"rollback")
  await devices("speaker")
  check(!b.output && b.stream.live && a.output===first,"suspension")
  await devices("speaker","headset-copy")
  check(!b.output,"no lookalike reconnection")
  await devices("speaker","headset")
  check(b.output.level===0 && b.muted,"reconnect stays muted")
  await run("level",2,{muted:false})
  check(b.output.level===0.7,"restored volume")
  await run("switch",1,{device:"dock"})
  check(first.closed && a.device==="dock","commit")
  await run("settings",1,{reconnect:false})
  await devices("dock");await devices("dock","headset")
  check(!b.output,"manual mode")
  b.stream.live=false
  await run("check",2)
  check(alerts===1 && router.routes.size===1,"capture lost")
  await run("all")
  check(stops===2 && !router.routes.size,"cleanup")
  try { await run("start",1,{token:"a",device:"bad"}) }catch{}
  check(stops===3 && !router.routes.size,"initial failure cleanup")
  return checks
}
console.log(await exercise(Router), "routing checks passed")

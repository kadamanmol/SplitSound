// Deterministic in-memory route lifecycle soak.
export async function stress(Router,steps=100000) {
  let seed=0x51a170d
  const rand=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296)
  let started=0,closed=0,prepared=0,disposed=0,duplicates=0,max=0,rejected=0,observations=0
  const router=new Router({
    async capture(){started++;return {active:true}},
    live:s=>s.active,release(s){if(!s.active)duplicates++;s.active=false;closed++},warn(){},
    async prepare(stream,device){
      if(device==="bad")throw Error("rejected")
      prepared++
      return {device,stream,open:true,ready(){return this.open&&stream.active},
        gain(g){this.volume=g},close(){if(!this.open)duplicates++;disposed++;this.open=false}}
    }
  })
  for(let i=0;i<steps;i++){
    const id=Math.floor(rand()*20)+1,n=rand(),device=["a","b","c","d","bad"][Math.floor(rand()*5)]
    const op=n<.24?"start":n<.47?"level":n<.61?"switch":n<.73?"stop":n<.90?"devices":n<.96?"settings":n<.99?"health":"all"
    const before=JSON.stringify(router.rows())
    try {
      await router.run({op,id,token:op==="start"?"1":null,device,label:device,reconnect:rand()<.7,
        level:rand()*1.6-.3,muted:rand()<.5,devices:["a","b","c","d"].filter(()=>rand()<.7)})
    } catch(e){
      rejected++
      if(JSON.stringify(router.rows())!==before)throw Error("rollback "+i)
    }
    if(op==="all" && router.routes.size)throw Error("all")
    let targets=0
    for(const r of router.routes.values()){
      observations++
      if(!r.stream.active||r.level<0||r.level>1)throw Error("range")
      if(r.output){
        targets++
        if(!r.output.open||r.output.stream!==r.stream||r.output.device!==r.device||
           r.output.volume!==(r.muted?0:r.level))throw Error("isolation")
      }
    }
    if(prepared-disposed!==targets||started-closed!==router.routes.size||duplicates)throw Error("lifetime "+i)
    max=Math.max(max,router.routes.size)
  }
  await router.run({op:"all"})
  if(started!==closed||prepared!==disposed||duplicates) throw Error("teardown")
  return {steps,max,started,closed,prepared,disposed,duplicates,rejected,observations}
}

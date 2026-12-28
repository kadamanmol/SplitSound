// The environment is in memory. This test neither queries real devices nor opens a tab.
const events=()=> {
  const handlers=new Map()
  return {addEventListener(name,fn){handlers.set(name,fn)}, fire(name){handlers.get(name)?.()}}
}
let handler,checks=0,visible=["a","b"]
const live=[],contexts=[],signals=[]
function ok(value,why) { if(!value)throw Error(why);checks++ }
const runtime={
  id:"test",onMessage:{addListener(fn){handler=fn}},
  async sendMessage(msg){signals.push(msg);return {reconnect:true}}
}
const fakeDevices={
  ...events(),
  async enumerateDevices(){return visible.map(deviceId=>({kind:"audiooutput",deviceId}))},
  async getUserMedia(opts){
    ok(opts.audio.mandatory.chromeMediaSource==="tab" && !opts.video,"tab capture only")
    const track={...events(),readyState:"live",stop(){this.readyState="ended"}}
    const stream={...events(),active:true,getAudioTracks:()=>[track],getTracks:()=>[track]}
    live.push(stream)
    return stream
  }
}
class MockContext {
  constructor(opts) {
    Object.assign(this,events(),{state:"suspended",currentTime:0,destination:{}})
    ok(opts.sinkId.type==="none","no audible default during setup")
    contexts.push(this)
  }
  createGain() {
    this.level={value:0,cancelAndHoldAtTime(){},cancelScheduledValues(){},linearRampToValueAtTime(v){this.value=v}}
    return {gain:this.level,connect(){},disconnect(){}}
  }
  createMediaStreamSource(){ return {connect:g=>g} }
  async setSinkId(id){if(!visible.includes(id))throw Error("missing");this.sinkId=id}
  async resume(){this.state="running"}
  async close(){this.state="closed"}
}
globalThis.chrome={runtime}
Object.defineProperty(globalThis,"navigator",{value:{mediaDevices:fakeDevices},configurable:true})
globalThis.AudioContext=MockContext
await import("../../chrome/extension/engine.js")
const cmd=(op,id=1,extra={})=>new Promise(resolve=>{
  handler({target:"engine",cmd:{op,id,...extra}},{id:"test"},resolve)
})
const settle=()=>new Promise(resolve=>setTimeout(resolve,0))
await cmd("start",1,{token:"one",device:"a",level:0.4})
await cmd("start",2,{token:"two",device:"b",level:0.7})
await settle()
ok((await cmd("list")).rows.length===2,"two streams")
ok((await cmd("switch",1,{device:"lost"})).error==="missing","invalid switch")
ok(contexts[0].level.value===0.4 && contexts[0].state==="running","preserve first output")
ok(contexts[2].state==="closed","dispose failed candidate")
visible=["a"]
contexts[1].fire("error")
await settle()
ok((await cmd("list")).rows[1].waiting,"wait after device loss")
ok(contexts[1].level.value===0 && live[1].active,"keep capture quiet")
visible=["a","b"]
fakeDevices.fire("devicechange")
await settle()
ok(contexts.at(-1).sinkId==="b" && contexts.at(-1).level.value===0.7,"reconnect and restore level")
live[1].active=false
live[1].fire("inactive")
await settle()
ok(signals.some(s=>s.lost===2),"capture loss warning")
const left=(await cmd("list")).rows
ok(left.length===1 && left[0].id===1,"other tab survives")
await cmd("all")
ok(live.every(s=>s.getTracks()[0].readyState==="ended"),"release tracks")
ok(contexts.every(c=>c.state==="closed"),"release contexts")
console.log(checks,"browser adapter checks passed")

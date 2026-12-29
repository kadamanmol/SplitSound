// Virtual browser, worker and Web Audio adapters. No hardware or network dependencies.
export async function regression(src) {
  const file=name=>src["chrome/extension/"+name+".js"]
  const results=[]
  function check(name,value) { results.push({name,pass:!!value}) }
  async function settle(n=160){while(n--)await Promise.resolve()}
  function deferred(){
    let resolve,reject
    const promise=new Promise((yes,no)=>{resolve=yes;reject=no})
    return {promise,resolve,reject}
  }
  function events(){
    const map={}
    return {addEventListener(key,f){(map[key]??=[]).push(f)},fire(key,...a){for(const fn of map[key]||[])fn(...a)}}
  }
  function browser(delayed=false){
    let clock=0,seq=0
    const timers=new Map()
    const set=(f,ms)=>{timers.set(++seq,{t:clock+ms,f});return seq}
    const clear=i=>timers.delete(i)
    const advance=async ms=>{
      const end=clock+ms
      await settle()
      for(let n=0;n<1000;n++){
        const next=[...timers].filter(([,v])=>v.t<=end).sort((a,b)=>a[1].t-b[1].t)[0]
        if(!next) break
        clock=next[1].t;timers.delete(next[0]);next[1].f();await settle()
      }
      clock=end
      await settle()
    }
    const env={devices:["a","b","c"],active:1,contexts:[],tracks:[],session:{},local:{},advance,
      badges:0,writes:0,scans:0,tokens:0,gate:{},url:"https://example.org",now:()=>clock}
    if (delayed) env.prefWait=deferred()
    const media={...events(),async enumerateDevices(){
      env.scans++
      if(env.enumFail)throw Error("Device query refused")
      return env.devices.map(deviceId=>({deviceId,kind:"audiooutput",label:"Device "+deviceId}))
    },async getUserMedia(){
      if(env.deny)throw Error("Denied")
      if(env.captureWait)await env.captureWait.promise
      const track={...events(),readyState:"live",stop(){this.readyState="ended"}}
      env.tracks.push(track)
      return {...events(),get active(){return track.readyState==="live"},getAudioTracks:()=>[track],getTracks:()=>[track]}
    }}
    class Context {
      constructor(options){ Object.assign(this,events(),{currentTime:0,state:"suspended",sinkId:options.sinkId});env.contexts.push(this) }
      async setSinkId(id){
        if(env.gate[id])await env.gate[id].promise
        if(!env.devices.includes(id))throw Error("No such output")
        this.sinkId=id
      }
      async resume(){this.state="running"}
      createGain(){
        const gain=this.param={value:0,cancelAndHoldAtTime(){},cancelScheduledValues(){},linearRampToValueAtTime(v){this.value=v}}
        return {gain,connect(){},disconnect(){gain.value=0}}
      }
      createMediaStreamSource(stream){this.stream=stream;return {connect:gain=>gain}}
      async close(){this.state="closed"}
    }
    const listeners={}
    const url=name=>"chrome-extension://test/"+name
    const deliver=(name,msg,from)=>new Promise((yes,no)=>{
      if(env.rejectLevelAfter && msg.op==="level")
        return set(()=>no(Error("level message failed")),env.rejectLevelAfter)
      if(env.rejectLevel && msg.op==="level")return no(Error("worker asleep"))
      // Chrome serializes messages. The popup can also observe engine notifications.
      const clone=v=>v===undefined ? v : JSON.parse(JSON.stringify(v))
      const sender={id:"test",url:url(from+".html")}
      if (name==="worker" && from==="engine") listeners.panel?.(clone(msg),sender,()=>{})
      if(!listeners[name]?.(clone(msg),sender,v=>yes(clone(v))))no(Error("No receiver"))
    })
    const runtime=name=>({id:"test",getURL:url,getContexts:async()=>[{}],onMessage:{addListener:f=>listeners[name]=f},
      sendMessage:m=>deliver(m.target,m,name),openOptionsPage:()=>env.options=true})
    const storage={session:{get:async()=>({...env.session}),set:async data=>{env.writes++;Object.assign(env.session,JSON.parse(JSON.stringify(data)))}},
      local:{get:async initial=>env.prefWait?env.prefWait.promise:({...initial,...env.local}),
        set:async data=>Object.assign(env.local,data),remove:async keys=>keys.forEach(k=>delete env.local[k])},
      onChanged:{addListener:f=>env.onSetting=f}}
    const tabs={query:async()=>[{id:env.active,title:"Tab "+env.active,url:env.url}],onRemoved:{addListener:f=>env.closed=f}}
    const worker={storage,tabs,runtime:runtime("worker"),action:{setBadgeBackgroundColor:async()=>{},setBadgeText:async v=>{env.badges++;env.badge=v.text}},
      tabCapture:{getMediaStreamId:async({targetTabId})=>{env.tokens++;if(env.tokenWait)await env.tokenWait.promise;return "token-"+targetTabId},
        onStatusChanged:{addListener:f=>env.status=f}}}
    env.storage=storage
    env.installWorker=()=>Function("chrome",file("worker"))(worker)
    env.installWorker()
    const code=file("router").replace("export class","class")+"\n"+file("engine").replace(/^import .+$/m,"")
    Function("chrome","navigator","AudioContext","setTimeout","clearTimeout",code)({runtime:runtime("engine")},{mediaDevices:media},Context,set,clear)
    env.send=(op,id=1,data={})=>deliver("worker",{target:"worker",op,id,...data},"panel")
    env.state=async()=> (await deliver("engine",{target:"engine",cmd:{op:"list"}},"worker")).rows
    env.start=async(id=1,device="a",extra={})=>{env.active=id;const r=await env.send("start",id,{device,label:"Device "+device,...extra});await settle();return r}
    env.change=async ids=>{env.devices=ids;media.fire("devicechange");await settle()}
    env.drop=()=>delete listeners.engine
    env.media=media
    env.page=async name=>{
      const nodes={}
      const create=()=>({
        ...events(),children:[],attrs:{},value:"",hidden:false,disabled:false,
        replaceChildren(...v){this.children=v},
        setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]},
        add(o){if(!this.children.length)this.value=o.value;this.children.push(o)},
        get selectedOptions(){return this.children.filter(o=>o.value===this.value)}
      })
      const html=src["chrome/extension/"+name+".html"]
      for(const match of html.matchAll(/ id="([^"]+)"/g))nodes[match[1]]=create()
      if(nodes.card)nodes.card.content={firstElementChild:{cloneNode(){
        const fields={}
        return {querySelector(sel){return fields[sel]??=create()}}
      }}}
      if(nodes.all) nodes.all.disabled=true
      const document={body:create(),getElementById:id=>nodes[id],createElement:create}
      class Option{constructor(text,value){Object.assign(this,{text,value})}}
      const Async=Object.getPrototypeOf(async function(){}).constructor
      await new Async("document","chrome","navigator","Option","setTimeout","clearTimeout",file(name))(
        document,{runtime:runtime(name),storage,tabs},{mediaDevices:media},Option,set,clear)
      await settle()
      return nodes
    }
    return env
  }
  {
    const e=browser()
    e.url="chrome://extensions/"
    check("restricted page",(await e.start()).error&&e.tokens===0)
    e.url="https://example.org"
    check("wrong active tab",(await e.send("start",2,{device:"a"})).error&&e.tokens===0)
    e.deny=true
    check("denied capture",(await e.start()).error&&(await e.state()).length===0)
  }
  {
    const e=browser()
    await e.start(1,"a");await e.start(2,"b")
    e.gate.c=deferred()
    const wait=e.send("switch",1,{device:"c"})
    await settle()
    let mutedAt
    const mute=e.send("level",2,{muted:true}).then(()=>{mutedAt=e.now()})
    await e.advance(3999)
    check("mute during stalled switch",mutedAt<100 && e.contexts[1].param.value===0)
    await e.advance(1);await mute
    check("failed switch keeps old sink",(await wait).error && e.contexts[0].state==="running")
    e.gate.c.resolve();await settle()
    check("late sink promise cleaned",e.contexts[2].state==="closed")
  }
  {
    const e=browser();await e.start()
    e.tokenWait=deferred()
    const pending=e.start(2,"b")
    await settle();await e.send("all");e.tokenWait.resolve();await pending
    check("restore cancels earlier pending start",(await e.state()).length===0)
  }
  {
    const e=browser();await e.start()
    e.captureWait=deferred()
    const p=e.start(2,"b")
    await e.advance(4001)
    const error=(await p).error
    e.captureWait.resolve();await settle()
    check("late capture cleanup",error&&e.tracks.at(-1).readyState==="ended"&&(await e.state()).length===1)
  }
  {
    const e=browser();await e.start()
    await e.change([])
    const before=(await e.state())[0]
    e.devices=["a"];await e.advance(2001)
    check("timer reconnect without extra event",before.waiting&&!(await e.state())[0].waiting)
    e.onSetting({reconnect:{newValue:false}},"local");await settle()
    await e.change([]);await e.change(["a"]);await e.advance(10000)
    check("manual mode stays suspended",(await e.state())[0].waiting)
  }
  {
    const e=browser();await e.start();e.installWorker();await settle()
    check("worker restart preserves route",(await e.send("list")).rows.length===1)
    e.drop();e.status({status:"stopped",tabId:1});await settle()
    check("detect loss of mixer",e.badge==="!")
  }
  {
    const e=browser();await e.start();e.closed(1);await settle()
    check("close tab releases capture",e.tracks[0].readyState==="ended" && !(await e.state()).length)
  }
  {
    const e=browser();await e.start();e.tracks[0].stop();e.tracks[0].fire("ended");await settle()
    check("capture loss warning",e.badge==="!"&&(await e.send("list")).warning)
    await e.send("dismiss")
    check("dismiss warning",e.badge==="")
  }
  {
    const e=browser();await e.start()
    const {writes,badges}=e
    for(let i=0;i<240;i++)await e.send("level",1,{level:(i%101)/100})
    check("avoid metadata writes during 240 gain changes",e.writes===writes&&e.badges===badges)
  }
  {
    const e=browser();await e.start(1,"a");await e.start(2,"b")
    await e.change([])
    e.gate.a=deferred();e.gate.b=deferred()
    await e.change(["a","b"])
    let when
    const restore=e.send("all").then(()=>when=e.now())
    await e.advance(8100);await restore
    check("restore during stalled reconnects",when<100&&!(await e.state()).length)
  }
  {
    const e=browser();await e.start();e.enumFail=true
    e.contexts[0].fire("error");await settle()
    check("hardware error silences without enumeration",e.contexts[0].state==="closed"&&(await e.state())[0].waiting)
    e.enumFail=false;await e.advance(2001)
    check("recover after enumeration failure",!(await e.state())[0].waiting)
  }
  {
    const e=browser(true)
    await e.start();await e.change([]);await e.change(["a"])
    e.prefWait.resolve({reconnect:false});await settle()
    check("respect delayed reconnect preference",(await e.state())[0].waiting)
  }
  {
    const e=browser();e.devices=["default","communications","a","b"]
    const n=await e.page("panel")
    const q=s=>n.current.children[0].querySelector(s)
    check("exclude aliases",q("select").children.length===2)
    q("select").value="b";q("select").onchange()
    q("input").value=38;q("input").oninput()
    await q(".choose").onclick();await settle()
    let r=(await e.state())[0]
    check("route from popup",r.device==="b"&&r.level===0.38)
    q(".mute").onclick();await settle()
    check("mute and remember level",e.contexts[0].param.value===0 && e.local.levels.b===.38)
    q("select").value="a";q("select").onchange()
    await q(".choose").onclick();await settle()
    r=(await e.state())[0]
    check("switch muted route",r.muted&&r.device==="a"&&e.contexts.at(-1).param.value===0)
    await q(".stop").onclick();await settle()
    check("single route restore",n.count.textContent==="0 routed" && e.tracks[0].readyState==="ended")
    n.settings.onclick();check("open settings",e.options)
  }
  {
    const e=browser();await e.start(1,"a");await e.start(2,"b")
    const n=await e.page("panel")
    n.list.children[0].querySelector(".mute").onclick();await settle()
    check("control a second tab",!n.others.hidden && (await e.state())[0].muted && !(await e.state())[1].muted)
    await n.all.onclick()
    check("popup restore all",(await e.state()).length===0 && n.all.disabled)
  }
  {
    const e=browser();e.devices=[]
    const n=await e.page("panel")
    check("no outputs disables routing",n.current.children[0].querySelector(".choose").disabled)
  }
  {
    const e=browser();await e.start();e.enumFail=true
    const n=await e.page("panel")
    check("restore available when enumeration fails",!n.all.disabled)
  }
  {
    const e=browser();await e.start()
    const n=await e.page("panel"),button=n.current.children[0].querySelector(".mute")
    e.rejectLevel=true;button.onclick();await settle()
    check("rejected mute reverts to actual state",button.textContent==="Mute"&&!n.error.hidden)
  }
  {
    const e=browser();e.local={levels:{a:.12},last:"a",remember:true}
    const n=await e.page("options")
    check("no microphone before consent",e.tracks.length===0)
    await n.discover.onclick()
    check("microphone fallback closes track",e.tracks[0].readyState==="ended")
    e.deny=true;await n.discover.onclick()
    check("permission error message",n.message.textContent.includes("Denied"))
    n.remember.checked=false;await n.remember.onchange()
    check("disable suggestions clears storage",!("levels" in e.local)&&!("last" in e.local))
  }
  {
    const e=browser();let picks=0;e.media.selectAudioOutput=async()=>picks++
    const n=await e.page("options");await n.discover.onclick()
    check("picker avoids microphone",picks===1&&e.tracks.length===0)
  }
  {
    const e=browser();await e.start(1,"a");await e.start(2,"b")
    const n=await e.page("panel")
    const input=n.current.children[0].querySelector("input")
    const other=n.list.children[0].querySelector("input")
    input.value=15;other.value=73;input.onchange();other.onchange();await settle()
    check("concurrent preference saves",e.local.levels?.a===.73 && e.local.levels?.b===.15)
  }
  {
    const e=browser();await e.start(1,"a",{level:.9})
    await e.send("switch",1,{device:"b"})
    const inFlight=e.contexts.filter(c=>c.state==="running").length
    await e.advance(36)
    check("crossfade releases old sink",inFlight===2&&e.contexts[0].state==="closed"&&e.contexts[1].state==="running")
  }
  {
    const e=browser();await e.start()
    const wait=e.gate.b=deferred()
    const switching=e.send("switch",1,{device:"b"})
    await settle()
    e.tracks[0].stop();e.tracks[0].fire("ended")
    wait.resolve();await switching;await e.advance(40)
    check("capture ends mid-switch",!(await e.state()).length && e.contexts.every(c=>c.state==="closed"))
  }
  {
    const e=browser();await e.start()
    await e.change([]);await e.change(["b"]);await e.advance(10000)
    check("never substitute another device",(await e.state())[0].waiting && e.contexts.length===1)
  }
  {
    const e=browser();await e.start()
    await Promise.all(Array.from({length:100},(_,i)=>e.send("switch",1,{device:i%2?"a":"b"})))
    await e.advance(36)
    check("100 queued switches release retired contexts",e.contexts.filter(c=>c.state==="running").length===1)
  }
  {
    const e=browser();await e.start()
    const slow=e.gate.b=deferred()
    const sw=e.send("switch",1,{device:"b"})
    await settle()
    const stop=e.send("stop",1)
    await settle();slow.resolve()
    await Promise.all([sw,stop]);await e.advance(36)
    check("stop after accepted switch",e.tracks[0].readyState==="ended" && !(await e.state()).length)
  }
  {
    const e=browser();await e.start()
    e.contexts[0].sinkId="default";e.contexts[0].fire("sinkchange")
    check("sinkchange immediately zeros old gain",e.contexts[0].param.value===0)
    await settle()
  }
  {
    const e=browser();await e.start(1,"a");await e.start(2,"a")
    await e.send("level",2,{muted:true})
    check("independent gain on one output",e.contexts[0].param.value===.65 && e.contexts[1].param.value===0)
  }
  {
    const e=browser();await e.start()
    for(let i=0;i<100;i++){await e.change([]);await e.change(["a"])}
    await e.send("all")
    check("100 disconnect cycles leave no open context",e.contexts.every(c=>c.state==="closed")&&e.tracks[0].readyState==="ended")
  }
  {
    const e=browser();await e.start();e.contexts[0].fire("error");await settle()
    const first=e.contexts.length
    await e.advance(4000)
    check("healthy after render error",first===2&&e.contexts.length===2&&!(await e.state())[0].waiting)
  }
  {
    const e=browser();await e.start();e.enumFail=true
    await e.change([]);await e.advance(6001)
    check("failed enumeration triggers retry",e.scans>2)
  }
  {
    const e=browser();await e.start()
    const next=await e.start(1,"b");await e.advance(40)
    check("no duplicate capture",e.tracks.length===1&&e.tokens===1&&next.rows[0].device==="b")
  }
  {
    const e=browser()
    await e.start()
    e.gate.b=deferred()
    const sw=e.send("switch",1,{device:"b"})
    await settle()
    await e.send("level",1,{muted:true})
    e.gate.b.resolve()
    await sw
    check("mute survives same-tab switch",e.contexts.at(-1).param.value===0 && (await e.state())[0].muted)
  }
  {
    const e=browser()
    e.captureWait=deferred()
    const p=e.start()
    await settle()
    await e.send("all")
    e.captureWait.resolve()
    await p
    check("late initial capture is released after restore",!e.contexts.length && e.tracks[0].readyState==="ended")
  }
  {
    const e=browser()
    await e.start()
    e.gate.b=deferred()
    const p=e.send("switch",1,{device:"b"})
    await settle()
    await e.send("switch",1,{device:"c"})
    e.gate.b.resolve()
    await p;await e.advance(50)
    check("last switch wins across device delays",(await e.state())[0].device==="c"&&e.contexts.filter(c=>c.state==="running").length===1)
  }
  {
    const e=browser(true)
    await e.start()
    await e.change([])
    e.onSetting({reconnect:{newValue:false}},"local");await settle()
    e.prefWait.resolve({reconnect:true})
    await settle();await e.change(["a"])
    check("late preference snapshot cannot override opt-out",(await e.state())[0].waiting)
  }
  {
    const e=browser()
    await e.start();await e.change([])
    e.gate.a=deferred()
    await e.change(["a"])
    e.onSetting({reconnect:{newValue:false}},"local");await settle()
    e.gate.a.resolve();await settle()
    check("opt-out cancels reconnect in progress",(await e.state())[0].waiting && e.contexts.at(-1).state==="closed")
  }
  {
    const e=browser()
    await e.start();e.enumFail=true
    const n=await e.page("panel")
    await n.all.onclick()
    check("restore works with no device inventory",!(await e.state()).length&&e.tracks[0].readyState==="ended")
  }
  {
    const e=browser()
    await e.start()
    const ui=await e.page("panel")
    const control=ui.current.children[0].querySelector("input")
    control.value=39
    control.onchange()
    const opts=await e.page("options")
    await opts.reset.onclick()
    check("reset removes earlier pending suggestions",!("levels" in e.local)&&!("last" in e.local))
  }
  // Force the first route to pause in each asynchronous startup stage.
  for (const stage of ["token","capture","sink"]) {
    for (const delay of [50,250,1000,3500]) {
      for (const action of ["mute","zero","restore"]) {
        const e=browser(), gate=deferred()
        if (stage==="token") e.tokenWait=gate
        if (stage==="capture") e.captureWait=gate
        if (stage==="sink") e.gate.a=gate
        const ui=await e.page("panel")
        const find=s=>ui.current.children[0].querySelector(s)
        const start=find(".choose").onclick()
        await e.advance(delay)
        if (action==="mute") await find(".mute").onclick()
        if (action==="zero") {
          const slider=find("input")
          slider.value=0
          await slider.oninput()
          await slider.onchange()
        }
        if (action==="restore") await ui.all.onclick()
        gate.resolve()
        await start
        await e.advance(40)
        const rows=await e.state()
        const silent=rows.length===1 && e.contexts[0]?.param.value===0 &&
          (action==="mute" ? rows[0].muted : rows[0].level===0)
        const clean=!rows.length && e.contexts.every(c=>c.state==="closed") &&
          e.tracks.every(t=>t.readyState==="ended")
        check(action+" during "+stage+" at "+delay+" ms",action==="restore" ? clean : silent)
      }
    }
    for (const cancel of ["all","stop"]) {
      const e=browser(),gate=deferred()
      if(stage==="token")e.tokenWait=gate
      if(stage==="capture")e.captureWait=gate
      if(stage==="sink")e.gate.a=gate
      const start=e.start()
      await e.advance(100)
      if(stage!=="token") { e.installWorker();await settle() }
      const ui=await e.page("panel")
      const stop=ui.current.children[0].querySelector(".stop")
      const enabled=!ui.all.disabled && !stop.hidden
      if(enabled) await (cancel==="all" ? ui.all : stop).onclick()
      gate.resolve()
      await start
      await e.advance(40)
      check("fresh popup "+cancel+" during "+stage,enabled && !(await e.state()).length &&
        e.tracks.every(t=>t.readyState==="ended") && e.contexts.every(c=>c.state==="closed"))
    }
  }
  for (const delay of [0,50,200,500,749,800]) {
    const e=browser()
    e.local={last:"a",levels:{a:.15}}
    await e.start(1,"a",{level:.15})
    const ui=await e.page("panel")
    const get=s=>ui.current.children[0].querySelector(s)
    const slider=get("input")
    e.rejectLevelAfter=750
    slider.value=99
    const input=slider.oninput()
    await e.advance(delay)
    const change=get("input")===slider ? slider.onchange() : undefined
    await e.advance(810)
    await Promise.all([input,change])
    const reverted=Number(get("input").value)===15 && e.local.levels.a===.15
    await get(".stop").onclick()
    const fresh=await e.page("panel")
    await fresh.current.children[0].querySelector(".choose").onclick()
    await settle()
    check("reject volume before saving at "+delay+" ms",reverted && e.contexts.at(-1).param.value===.15)
  }
  {
    const e=browser()
    await e.start()
    e.storage.session.get=async()=>{throw Error("session unavailable")}
    e.installWorker()
    const ui=await e.page("panel")
    await e.send("level",1,{muted:true})
    check("mute despite unavailable session cache",e.contexts[0].param.value===0 && !ui.all.disabled)
    await ui.all.onclick()
    check("restore despite unavailable session cache",!(await e.state()).length && e.tracks[0].readyState==="ended")
  }
  for (const count of [3,12]) {
    const e=browser()
    const ids=Array.from({length:count},(_,i)=>"device"+i)
    e.devices=ids
    for(const [i,id] of ids.entries())await e.start(i+1,id)
    await e.change([])
    for(const id of ids.slice(0,-1))e.gate[id]=deferred()
    await e.change(ids)
    await e.advance(2999)
    check("healthy output among "+count+" reconnects",!(await e.state()).at(-1).waiting)
    await e.send("all")
    await e.advance(4100)
    check("cleanup after "+count+" reconnects",e.contexts.every(c=>c.state==="closed"))
  }
  {
    const e=browser()
    e.devices=["default","communications"]
    const options=await e.page("options"),ui=await e.page("panel")
    check("options and panel both exclude aliases",options.devices.children.length===0 &&
      ui.current.children[0].querySelector(".choose").disabled)
  }
  {
    const e=browser()
    e.enumFail=true
    let options
    try {options=await e.page("options")} catch {}
    check("device discovery failure shows a recovery path",options?.message.textContent?.includes("again"))
    e.enumFail=false
    await options?.discover.onclick()
    check("discovery retry",options?.devices.children.length===3)
  }
  {
    const e=browser()
    await e.send("save",1,{device:"b",level:.95})
    e.storage.local.remove=async()=>{throw Error("busy")}
    const options=await e.page("options")
    options.remember.checked=false
    await options.remember.onchange()
    const ui=await e.page("panel")
    const find=s=>ui.current.children[0].querySelector(s)
    check("ignore retained suggestions after opt-out",e.local.remember===false &&
      find("select").value==="a" && Number(find("input").value)===65)
  }
  {
    const e=browser()
    await e.start()
    e.enumFail=true
    await e.change(["a"])
    e.closed(1)
    await e.advance(60000)
    check("closing last tab clears device error",e.badge==="" && !(await e.state()).length)
  }
  {
    const e=browser()
    e.local={last:"a",levels:{a:.9,b:.05}}
    const ui=await e.page("panel")
    const find=s=>ui.current.children[0].querySelector(s)
    await find(".choose").onclick()
    find("select").value="b"
    find("select").onchange()
    await find(".choose").onclick()
    await e.advance(50)
    check("respect quieter headset suggestion",e.contexts.at(-1).param.value===.05 && e.local.levels.b===.05)
  }
  {
    const e=browser()
    e.local={last:"a",levels:{a:.9,b:.05}}
    const ui=await e.page("panel")
    const find=s=>ui.current.children[0].querySelector(s)
    await find(".choose").onclick()
    e.gate.b=deferred()
    find("select").value="b"
    find("select").onchange()
    const switchOutput=find(".choose").onclick()
    await settle()
    await find(".mute").onclick()
    e.gate.b.resolve()
    await switchOutput
    await e.advance(50)
    await find(".mute").onclick()
    check("mute during switch keeps the quieter destination level",e.contexts.at(-1).param.value===.05)
  }
  {
    const e=browser()
    e.gate.a=deferred()
    const start=e.start(1,"a",{level:.8})
    await settle()
    const ui=await e.page("panel")
    const find=s=>ui.current.children[0].querySelector(s)
    await find(".mute").onclick()
    find("input").value=11
    await find("input").oninput()
    e.gate.a.resolve()
    await start
    await settle()
    const row=(await e.state())[0]
    check("new popup adjusts a pending route",row.muted && row.level===.11 && e.contexts[0].param.value===0)
  }
  return results
}

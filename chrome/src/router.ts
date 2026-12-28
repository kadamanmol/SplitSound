export type Endpoint = {ready():boolean; gain(value:number):void; close(immediate?:boolean):void}
export interface BrowserAudio {
  capture(token:string,id:number):Promise<MediaStream>
  release(stream:MediaStream):void
  warn(id:number):void
  live(stream:MediaStream):boolean
  prepare(stream:MediaStream,device:string):Promise<Endpoint>
}
interface Route {
  id:number
  title:string
  stream:MediaStream
  level:number
  muted:boolean
  output?:Endpoint
  device?:string
  label?:string
}
type Levels = {level?:number; muted?:boolean}
export type Command = Levels & (
  | {op:"start"|"switch";id:number;device:string;label:string;token?:string;title?:string}
  | {op:"list"|"dismiss"|"all"|"health";id?:number}
  | {op:"stop"|"check"|"level";id:number}
  | {op:"devices";devices:string[];id?:number}
  | {op:"settings";reconnect:boolean;id?:number}
)
// The engine owns all live resources. No route is restored from disk.
export class Router {
  declare io:BrowserAudio
  declare routes:Map<number,Route>
  declare reconnect:boolean
  constructor(io:BrowserAudio) {
    this.io=io
    this.routes=new Map()
    this.reconnect=true
  }
  rows() {
    return [...this.routes.values()].map(({id,title,device,label,level,muted,output})=>
      ({id,title,device,label,level,muted,waiting:!output}))
  }
  adjust(row:Route) {
    row.output?.gain(row.muted ? 0 : row.level)
  }
  async switchTo(row:Route,device:string,label:string) {
    if (!device || device==="default" || device==="communications")
      throw Error("Choose a named output.")
    const previous=row.output
    const candidate=await this.io.prepare(row.stream,device)
    try {
      if (!this.io.live(row.stream) || !candidate.ready()) throw Error("Output unavailable.")
      candidate.gain(row.muted ? 0 : row.level)
    } catch(e) { candidate.close(); throw e }
    Object.assign(row,{output:candidate,device,label})
    previous?.close()
  }
  async run(cmd:Command) {
    const {op,id}=cmd
    let row=this.routes.get(id!)
    if (op==="start" || op==="switch") {
      const fresh=!row
      if (!row) {
        if (!cmd.token || op!=="start") throw Error("Reopen the menu on that tab.")
        const stream=await this.io.capture(cmd.token,cmd.id)
        row={id:cmd.id,title:cmd.title || 'Tab',stream,level:0.65,muted:false}
      }
      const old={level:row.level,muted:row.muted}
      this.level(row,cmd)
      try {
        await this.switchTo(row,cmd.device,cmd.label)
        this.routes.set(cmd.id,row)
      } catch(e) {
        Object.assign(row,old)
        if (fresh) this.io.release(row.stream)
        throw e
      }
    } else if (op==="level" && row) {
      this.level(row,cmd)
      this.adjust(row)
    } else if (op==="stop" || op==="all") {
      if (op==="all") for(const r of [...this.routes.values()]) this.stop(r)
      else if(row) this.stop(row)
    } else if (op==="check" && row && !this.io.live(row.stream)) {
      this.stop(row)
      this.io.warn(cmd.id)
    } else if (op==="health") {
      for (const r of this.routes.values()) {
        if (r.output && !r.output.ready()) {
          r.output.close(true)
          r.output=undefined
        }
      }
    } else if (op==="devices") {
      for (const r of this.routes.values()) {
        if (!this.io.live(r.stream)) { this.stop(r); this.io.warn(r.id); continue }
        const exists=cmd.devices.includes(r.device!)
        if (r.output && (!exists || !r.output.ready())) {
          r.output.close(true)
          r.output=undefined
        }
        if (!r.output && exists && this.reconnect) {
          try { await this.switchTo(r,r.device!,r.label!) } catch { /* pending until next device event */ }
        }
      }
    } else if (op==="settings") this.reconnect=cmd.reconnect
    return this.rows()
  }
  level(row:Route,cmd:Command) {
    if (Number.isFinite(cmd.level)) row.level=Math.max(0,Math.min(1,cmd.level!))
    if (typeof cmd.muted==="boolean") row.muted=cmd.muted
  }
  stop(row:Route) {
    this.routes.delete(row.id)
    row.output?.close(true)
    this.io.release(row.stream)
  }
}

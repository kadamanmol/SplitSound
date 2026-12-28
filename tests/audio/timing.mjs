// Block-level timing model. No Core Audio driver or physical latency measurements.
export function simulate(rate,output,inBlock,outBlock,ppm=0,seconds=60,offset=0,legacy=false) {
  const N=32768,K=32,step=rate/output
  const need=Math.ceil(outBlock*step*1.002)+K
  const minimum=legacy ? Math.floor(rate*.012) : Math.max(Math.floor(rate*.008),inBlock+need)
  if (minimum>N-inBlock+1) return {unsupported:true}
  let fill=0,phase=0,drift=0,stable=0,target=minimum,primed=false
  let empty=0,trim=0,over=0,first=-1,missing=0,peak=0
  const interval=inBlock/(rate*(1+ppm/1e6))
  let writes=0,reads=Math.floor(seconds*output/outBlock)
  for(let k=0;k<reads;k++){
    const now=k*outBlock/output
    while((writes+offset)*interval<=now+1e-10){
      if(inBlock>N-fill)over++
      else fill+=inBlock
      writes++
    }
    const goal=Math.max(target,need)
    if(!primed && fill<goal){if(first>=0)missing+=outBlock;continue}
    if(fill>3*goal){fill=goal;phase=0;trim++}
    if(first<0)first=now
    primed=true;peak=Math.max(peak,fill)
    const error=(fill-goal)/goal
    drift+=.015*(Math.max(-.001,Math.min(.001,error*.002))-drift)
    const delta=step*(1+drift)
    const run=Math.min(outBlock,Math.max(0,Math.ceil((fill-K+1-phase)/delta)))
    const consumed=Math.floor(phase+run*delta)
    phase=phase+run*delta-consumed;fill-=consumed
    if(run<outBlock){
      empty++;primed=false;phase=0;stable=0
      target=Math.min(N-inBlock+1,minimum*4,target+Math.floor(minimum/4));missing+=outBlock-run
    }
    if(++stable>1200){if(target>minimum)target=Math.max(minimum,target-Math.floor(minimum/4));stable=0}
  }
  return {empty,trim,over,first,missing,peakMs:peak*1000/rate}
}
export function matrix(legacy=false){
  const rows=[]
  for(const rate of [44100,48000]) for(const out of [44100,48000])
  for(const i of [128,256,512,1024,2048,4096]) for(const j of [128,256,512,1024])
  for(const d of [-100,0,100]) for(const offset of [0,.5])
    rows.push({rate,out,i,j,d,offset,...simulate(rate,out,i,j,d,60,offset,legacy)})
  return rows
}

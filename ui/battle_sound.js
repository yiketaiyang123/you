// One bus per mounted stage. No network requests or persisted preferences.
export function createBattleSound(){
    let context,master;
    const voices=new Set();
    function clear(){
        for(const v of voices){try{v.stop()}catch{}}
        voices.clear();
    }
    function toggle(){
        if(context){close();return false}
        try{
            context=new AudioContext();
            master=context.createGain();
            master.gain.value=.13;
            master.connect(context.destination);
            context.resume().catch(close);
            return true;
        }catch{close();return false}
    }
    function cue(element,kind='cast'){
        if(!context||context.state!=='running'||voices.size>=10)return;
        const base=({火:155,水:585,风:384,土:92,冥:118})[element]||220;
        const hit=kind==='hit',long=kind==='realm',len=hit?.16:long?1.25:.29;
        for(let i=0;i<(long?3:2);i++){
            const osc=context.createOscillator(),g=context.createGain(),t=context.currentTime+i*(long?.13:.012);
            osc.type=hit&&i===0?'triangle':'sine';
            const hz=base*[1,1.5,2.01][i];
            osc.frequency.setValueAtTime(hz*(hit?1.75:.55),t);
            osc.frequency.exponentialRampToValueAtTime(hz*(hit?.24:1),t+len*.55);
            g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(.45/(1+i),t+(hit?.006:len*.18));
            g.gain.exponentialRampToValueAtTime(.0001,t+len);
            osc.connect(g);g.connect(master);voices.add(osc);
            osc.onended=()=>{voices.delete(osc);osc.disconnect();g.disconnect()};
            osc.start(t);osc.stop(t+len+.01);
        }
    }
    function close(){clear();context?.close().catch(()=>{});context=master=null}
    return {toggle,clear,cue,close};
}


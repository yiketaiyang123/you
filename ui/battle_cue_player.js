import { score, drawCue, contactTime } from './battle_choreography.js';
import { createBattleSound } from './battle_sound.js';

// Receives a single event already resolved by combat-v7. Never owns the battle clock.
export function createCuePlayer() {
    const sound = createBattleSound();
    let enabled = false, audible = false, frame = 0, canvas;
    function clear() {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        canvas?.remove();
        canvas = null;
        sound.clear();
    }
    function dispose() {
        clear();
        sound.close();
        enabled = audible = false;
    }
    function launch(layer, source, target, card, event, duration, session) {
        if ((!enabled && !session.world) || !layer || !source || !target || !duration) return false;
        clear();
        try {
            const root = layer.getBoundingClientRect();
            if (!root.width || !root.height) return false;
            const point = el => {
                const r = el.getBoundingClientRect();
                return {x:r.left-root.left+r.width/2,y:r.top-root.top+r.height/2};
            };
            const a = point(source), b = point(target);
            const design = score(card,event);
            canvas = document.createElement('canvas');
            const ratio = Math.min(.8,880/root.width,640/root.height);
            canvas.width = Math.ceil(root.width*ratio);
            canvas.height = Math.ceil(root.height*ratio);
            canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated;pointer-events:none';
            const c = canvas.getContext('2d');
            if (!c) { clear(); return false; }
            c.scale(ratio,ratio);
            layer.append(canvas);
            let previous = performance.now(), t = 0, impact = false;
            const miss = event.kind==='miss';
            if (miss) b.x += b.x>a.x ? 48 : -48;
            sound.cue(design.main,design.tier?'realm':'cast');
            function step(now) {
                if (!canvas?.isConnected || !session.valid()) { clear(); return; }
                const dt = Math.max(0,now-previous);
                previous = now;
                if (!session.paused()) {
                    t += dt * session.speed() * .63 / duration;
                    if (t>=1) { clear(); return; }
                    try {
                        c.clearRect(0,0,root.width,root.height);
                        drawCue(c,design,a,b,contactTime(t,[.63],design.tier===3?.08:design.prefixTier>=6?.065:.037),Math.min(1.35,root.width/440),miss,session.stamp);
                        if (!impact && t>=.63 && !miss) { impact=true; sound.cue(design.main,'hit'); }
                    } catch { clear(); return; }
                }
                frame = requestAnimationFrame(step);
            }
            frame = requestAnimationFrame(step);
            return true;
        } catch { clear(); return false; }
    }
    return {
        launch, dispose, clear, silence:sound.clear,
        get enabled(){return enabled},
        get audible(){return audible},
        toggle(){ if(enabled) dispose(); else enabled=true; },
        toggleSound(){ if(enabled) audible=sound.toggle(); },
    };
}


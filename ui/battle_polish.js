// Mounted inside the battle shadow root. All effects are cosmetic.
export const battlePolish = `
#app{background:radial-gradient(ellipse at 50% 18%,#282b33,transparent 70%),#100f13}
.field{background:radial-gradient(ellipse at center,#343039 0%,#191b26 49%,#0c0e15 96%);border:1px solid #75603f;box-shadow:inset 0 0 0 3px #101018,inset 0 0 0 4px #c9a22730}
.lane:before{content:"";position:absolute;pointer-events:none;top:50%;left:50%;width:min(70%,32vh);aspect-ratio:1;transform:translate(-50%,-50%);border-radius:50%;background:repeating-conic-gradient(#d2b07388 0 1deg,transparent 1deg 7.5deg);mask:radial-gradient(circle,transparent 52%,black 53% 54%,transparent 55% 62%,black 63% 67%,transparent 68%);opacity:.48}
.lane.lit:before{animation:v7-orbit 1.6s ease-out both}
@keyframes v7-orbit{from{transform:translate(-50%,-50%) rotate(-36deg) scale(.72)}45%{opacity:1}to{transform:translate(-50%,-50%) rotate(12deg) scale(1.16)}}
.v7c{isolation:isolate;overflow:hidden;background:radial-gradient(circle at 50% 22%,rgba(var(--qc),.28),transparent 42%),linear-gradient(145deg,#242127,#11121a 62%,#211d1b);box-shadow:inset 0 0 0 2px #121017,inset 0 0 0 3px rgba(var(--qc),.25),0 3px 7px #0006;transition:transform .18s,border-color .18s,box-shadow .18s}
.v7c .v7c-desc,.v7c .v7c-ft,.v7c .v7c-cd{color:#c7bdab}
.v7c .v7c-sig{background:#14151d;outline:1px solid rgba(var(--qc),.45);outline-offset:2px;text-shadow:0 0 8px currentColor}
.v7c.on,.v7c:focus-visible{outline:2px solid #ffe2a0;outline-offset:-2px;box-shadow:inset 0 0 24px rgba(var(--qc),.38),0 0 12px rgba(var(--qc),.52)}
.v7c:not(.off):is(:hover,:focus-visible,.on):after,.flipcard.flip .front:after{content:"";position:absolute;inset:0;pointer-events:none;background:linear-gradient(110deg,transparent 33%,#fff3cb45 49%,#fff9e080 50%,transparent 62%);animation:v7-glint .64s ease-out both}
.flipcard.flip .front:after{animation-delay:.18s}
@keyframes v7-glint{from{transform:translateX(-115%)}to{transform:translateX(115%)}}
.chip.cur .av{box-shadow:0 0 0 2px #17141b,0 0 0 3px #dfbc73,0 0 15px #f3c26966}
.v7-impact{position:absolute;pointer-events:none;width:68px;height:68px;margin:-34px;border-radius:50%;color:#ff996d;animation:v7-burst .42s ease-out both;box-shadow:inset 0 0 12px currentColor,0 0 1px 1px currentColor}
.v7-impact:before,.v7-impact:after{content:"";position:absolute;inset:48% -18%;background:linear-gradient(90deg,transparent,currentColor,#fff,currentColor,transparent);transform:rotate(-38deg);filter:drop-shadow(0 0 4px currentColor)}
.v7-impact:after{display:none}
.v7-impact.critical{color:#ffd475;width:92px;height:92px;margin:-46px}
.v7-impact.critical:after,.v7-impact.restore:after{display:block;transform:rotate(52deg)}
.v7-impact.restore{color:#78f3bd;rotate:38deg}
.v7-impact.ward{color:#88d8ff;border:3px double;border-radius:45% 45% 60% 60%}
.v7-impact.ward:before{display:none}
@keyframes v7-burst{from{transform:scale(.35)}35%{opacity:1}to{opacity:0;transform:scale(1.2)}}
#v7-root.v7-frozen *,#v7-root.v7-frozen *:before,#v7-root.v7-frozen *:after{animation-play-state:paused!important}
@media(prefers-reduced-motion:reduce){
 #v7-root *,#v7-root *:before,#v7-root *:after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:0s!important}
 #v7-root .dmg{animation:none!important;opacity:1;transform:translate(-50%,-110%)}
 .v7-impact,.lane.lit:before,.flipcard.flip .front:after,.v7c:after{display:none}
}
`;

export function impact(avatar, ev) {
    if (!avatar || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const layer = avatar.getRootNode().querySelector('#floatLayer');
    if (!layer) return;
    const kind = ev.heal ? 'restore' : ev.shield || (ev.shieldHit && !ev.value) ? 'ward'
        : ev.kind === 'hit' || ev.value < 0 ? (ev.crit ? 'critical' : 'strike') : '';
    if (!kind) return;
    const r = avatar.getBoundingClientRect(), origin = layer.getBoundingClientRect();
    const ring = document.createElement('span');
    ring.className = 'v7-impact ' + kind;
    ring.style.left = (r.left + r.width / 2 - origin.left) + 'px';
    ring.style.top = (r.top + r.height / 2 - origin.top) + 'px';
    ring.addEventListener('animationend', e => { if (e.target === ring) ring.remove(); });
    layer.appendChild(ring);
}

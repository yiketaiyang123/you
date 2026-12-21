// Angles in degrees and ground distance. Within the radius 17 barrier even at 10v9.
export const slots = [[285,10.5],[308,10.1],[334,10.4],[272,13.4],[297,13.6],[321,13.9],[344,14.3],[257,15.6],[285,15.8],[177,11.95],[160,13.65],[151,10.84],[138,12.06],[122,11.16],[131,13.8],[114,13.4],[166,9.1],[147,14.3],[108,10.6]];
export const anchors=slots.map(([a,r])=>[r*Math.cos(a*Math.PI/180),0,r*Math.sin(a*Math.PI/180)]);
export function camera(w,h,yaw,zoom=1,pan=0,lift=0){
 const pitch=Math.atan(.387*h/(.398*w)),S=Math.sin(pitch),C=Math.cos(pitch),D=10*C/.34;
 const c=Math.cos(yaw),s=Math.sin(yaw),f=.02942*w*D;
 return ([X,Y,Z])=>{
  const x=c*X-s*Z,z=s*X+c*Z,depth=D/zoom-C*z-S*Y;
  return {x:w*(.536+pan)+f*x/depth,y:h*(.54+lift)+f*(S*z-C*Y)/depth,scale:f/depth,depth};
 };
}

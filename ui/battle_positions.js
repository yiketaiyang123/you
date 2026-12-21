// Angles in degrees and ground distance. Within the radius 17 barrier even at 10v9.
export const slots = [[285,10.5],[308,10.1],[334,10.4],[272,13.4],[297,13.6],[321,13.9],[344,14.3],[257,15.6],[285,15.8],[177,11.95],[160,13.65],[151,10.84],[138,12.06],[122,11.16],[131,13.8],[114,13.4],[166,9.1],[147,14.3],[108,10.6]];
export const anchors=slots.map(([a,r])=>[r*Math.cos(a*Math.PI/180),0,r*Math.sin(a*Math.PI/180)]);
// Phone formations stay in world space. Leave staggered lanes for the back row.
export const compactAnchors=[[279,9.4],[307,9.7],[334,10.5],[247,15.6],[289,16],[321,16],[350,15],[225,15.3],[268,16],[181.6,12.7],[168,14.3],[143.9,10.1],[139.6,12.6],[117.4,10.7],[126.8,14.6],[114.2,13.6],[182.8,9.1],[146.7,14.8],[104,10.3]].map(([a,r])=>[r*Math.cos(a*Math.PI/180),0,r*Math.sin(a*Math.PI/180)]);
export function camera(w,h,yaw,zoom=1,pan=0,lift=0){
 const pitch=Math.min(.575,Math.atan(.387*h/(.398*w))),S=Math.sin(pitch),C=Math.cos(pitch),D=10*C/.34;
 const c=Math.cos(yaw),s=Math.sin(yaw),f=.02942*w*D;
 return ([X,Y,Z])=>{
  const x=c*X-s*Z,z=s*X+c*Z,depth=D/zoom-C*z-S*Y;
  return {x:w*(.536+pan)+f*x/depth,y:h*(.54+lift)+f*(S*z-C*Y)/depth,scale:f/depth,depth};
 };
}

// Series of axonometric diagrams for the library. The covers describe view
// formats; only the featured flow below receives labels and edges from a scene.
const svg = (body, box = '0 0 300 142') =>
  `<svg viewBox="${box}" xmlns="http://www.w3.org/2000/svg" fill="none" aria-hidden="true">${body}</svg>`;
const point = (x,y,z = 0) => [150 + (x-y)*.94, 88 + (x+y)*.33-z];
const xy = coords => coords.map(value => value.toFixed(1)).join(',');
const face = (points, fill) => `<polygon points="${points.map(p => xy(point(...p))).join(' ')}" fill="${fill}"/>`;
const line = (points, color = 'var(--wire)') =>
  `<polyline points="${points.map(p => xy(point(...p))).join(' ')}" stroke="${color}"/>`;
function slab(x,y,z,w,d,h,top = 'var(--top)') {
  return face([[x,y+d,z],[x+w,y+d,z],[x+w,y+d,z+h],[x,y+d,z+h]],'var(--front)') +
    face([[x+w,y,z],[x+w,y+d,z],[x+w,y+d,z+h],[x+w,y,z+h]],'var(--side)') +
    face([[x,y,z+h],[x+w,y,z+h],[x+w,y+d,z+h],[x,y+d,z+h]],top);
}
const accent = 'var(--mark)';
function plate(type) {
  const pieces = [];
  switch (type) {
    case 'kanban':
      for (let i=0; i<3; i++) {
        const x = -64+i*44;
        pieces.push(slab(x,-43,0,34,80,3),slab(x+4,-37,3,26,7,2,accent));
        for (let j=0; j<[2,3,1][i]; j++) pieces.push(slab(x+4,-23+j*17,3,26,12,4));
      }
      break;
    case 'gantt':
      pieces.push(slab(-76,-39,0,148,80,2));
      for(let i=0;i<7;i++) pieces.push(line([[-68+i*21,-36,3],[-68+i*21,39,3]]));
      for(const [i,start,width] of [[0,-65,52],[1,-43,68],[2,-7,50],[3,24,41]])
        pieces.push(slab(start,-30+i*18,3,width,9,6,i===2?accent:'var(--front)'));
      break;
    case 'timeline':
      pieces.push(line([[-98,0,3],[96,0,3]]));
      for(let i=0;i<5;i++) {
        const x = -87+i*39, z=i===2?39:i%2?19:27;
        pieces.push(slab(x,-3,1,6,6,3,accent),line([[x+3,0,5],[x+3,0,z]]),
          slab(x-4,-8,z,17,16,2,i===2?accent:'var(--top)'));
      }
      break;
    case 'infographic':
      for(let i=0;i<7;i++) pieces.push(slab(-68+i*19,-16,0,13,32,[14,25,36,57,42,26,16][i],i===3?accent:'var(--top)'));
      break;
    case 'card':
      for(let i=0;i<4;i++) pieces.push(slab(-53-i*2,-32-i*2,i*9,100,65,2,i===3?'var(--top)':'var(--front)'));
      for(let i=0;i<3;i++) pieces.push(line([[-43,-23+i*10,30],[i?18:0,-23+i*10,30]],i?'var(--wire)':accent));
      break;
    case 'table':
      pieces.push(slab(-70,-39,0,140,78,4));
      for(let i=0;i<6;i++) pieces.push(line([[-70,-30+i*13,4],[70,-30+i*13,4]]));
      for(let i=0;i<4;i++) pieces.push(line([[-65+i*38,-39,4],[-65+i*38,39,4]]));
      pieces.push(slab(-26,-16,4,36,11,3,accent));break;
    case 'map':
      for(let i=0;i<11;i++) {
        const pts=Array.from({length:73},(_,j)=>{
          const t=j*Math.PI/36,r=(53-i*3.9)*(1+.13*Math.sin(t*3)+.07*Math.cos(t*5));
          return [Math.cos(t)*r*1.45,Math.sin(t)*r,i*3];
        });
        pieces.push(line(pts,i===7?accent:'var(--wire)'));
      }
      break;
    case 'relation-map': {
      const nodes = [[-64,-22,12],[-18,-36,20],[-36,24,8],[32,-18,16],[66,18,10],[18,34,6]];
      const edges = [[0,1],[0,2],[1,2],[1,3],[3,4],[3,5],[2,5]];
      for(const [a,b] of edges) pieces.push(line([nodes[a],nodes[b]], a===1&&b===3 ? accent : 'var(--wire)'));
      for(const [i,[x,y,z]] of nodes.entries()) pieces.push(slab(x-6,y-6,z,12,12,6,i===1||i===3?accent:'var(--top)'));
      break;
    }
    case 'diagram': {
      const frame = (x,y,w,d) => line([[x,y,1],[x+w,y,1],[x+w,y+d,1],[x,y+d,1],[x,y,1]]);
      pieces.push(frame(-86,-40,88,74),frame(8,-40,74,74));
      for(const [x,y,z] of [[-72,-32,6],[-72,-4,6],[-30,-32,6],[20,-32,12],[46,2,4],[-64,20,12]])
        pieces.push(slab(x,y,z,28,17,7,accent));
      pieces.push(line([[-44,-23,13],[-4,-23,13]],accent));
      pieces.push(line([[-4,-23,13],[20,-23,13]]));
      pieces.push(line([[20,-6,13],[20,2,6]]));
      break;
    }
    default: {
      const nodes = type==='star-map' ? [[-77,-9,8],[-48,-45,16],[-45,37,2],[-6,-5,26],[23,35,8],[43,-43,13],[75,6,18],[61,36,4]] :
        [[-74,-3,4],[-20,-6,18],[28,-42,7],[48,31,3],[80,0,12]];
      const edges = nodes.length>5 ? [[0,1],[0,2],[1,3],[2,3],[2,4],[3,5],[3,6],[4,7],[5,6],[6,7]] : [[0,1],[1,2],[1,3],[2,4],[3,4]];
      for(const [a,b] of edges) pieces.push(line([nodes[a],nodes[b]]));
      for(const [i,[x,y,z]] of nodes.entries()) pieces.push(slab(x-5,y-5,z,11,11,5,i===1?accent:'var(--top)'));
    }
  }
  return svg(`<g stroke="var(--wire)" stroke-width=".95" stroke-linejoin="round">${pieces.join('')}</g>`);
}
const covers = new Map();
export function cover(type) {
  if (!covers.has(type)) covers.set(type,plate(type));
  return covers.get(type);
}

const esc = str => String(str).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'})[c]);
const shorten = (label,n) => {
  const chars = Array.from(label);
  return esc(chars.length>n ? chars.slice(0,n-1).join('')+'…' : label);
};
// A wire surface folds around the decision point. The two paths only appear
// when their source and targets occur together in the evaluated flow.
function spindle(cx,cy,size) {
  const rings=[];
  for(let i=0;i<43;i++) {
    const t=i/42*Math.PI*2, pts=[];
    for(let j=0;j<=68;j++) {
      const a=j/68*Math.PI*2, r=size*(.70+.27*Math.cos(t));
      const x=r*Math.cos(a),y=r*Math.sin(a),z=size*.31*Math.sin(t)+size*.24*Math.sin(2*a+.45);
      pts.push(xy([cx+x*.91-y*.39,cy+x*.21+y*.50-z]));
    }
    rings.push(`<polyline points="${pts.join(' ')}" stroke="${i%7===0?'var(--cp-series-2)':'var(--cp-series-1)'}" opacity="${i%7===0?.82:.49}" stroke-width=".74"/>`);
  }
  return rings.join('');
}
const sculpture = spindle(185,118,103);
function tag(x,y,label,anchor='start') {
  return `<text x="${x}" y="${y}" text-anchor="${anchor}" fill="var(--cp-fg)" font-size="13" font-family="system-ui,sans-serif">${shorten(label,17)}</text>`;
}
export function flowCover(model) {
  const items = new Map(model?.items.map(item=>[item.id,item]));
  const outgoing = new Map();
  for(const edge of model?.edges ?? []) {
    if(!outgoing.has(edge.source)) outgoing.set(edge.source,[]);
    outgoing.get(edge.source).push(edge);
  }
  const source = [...outgoing].sort((a,b)=>b[1].length-a[1].length)[0];
  const edges = source?.[1].slice(0,2) ?? [];
  const labels = [];
  if(source) labels.push(tag(185,214,items.get(source[0]).label,'middle'));
  for(const [i,edge] of edges.entries()) {
    const endY=edges.length===1?120:65+i*103;
    labels.push(`<path d="M260 118 C313 118 314 ${endY} 386 ${endY}H420" stroke="var(--cp-series-1)" stroke-width="1.2"/>
      <path d="m413 ${endY-3} 7 3-7 3" stroke="var(--cp-accent)"/>
      <circle cx="435" cy="${endY}" r="6" stroke="var(--cp-accent)"/><circle cx="435" cy="${endY}" r="2" fill="var(--cp-accent)"/>
      ${tag(451,endY+4,items.get(edge.target).label)}
      <text x="368" y="${endY-8}" text-anchor="middle" fill="var(--cp-muted)" font-size="11">${shorten(edge.label,12)}</text>`);
  }
  return svg(`<g stroke="var(--cp-fg)" opacity=".16"><ellipse cx="185" cy="126" rx="139" ry="70" transform="rotate(-14 185 126)" stroke-dasharray="3 5"/><path d="M18 126h83m124 0h40M185 22v24m0 126v17"/></g>${sculpture}${labels.join('')}`, '0 0 615 242');
}

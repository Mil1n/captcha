/* Small server-side PNG renderer for decorative, high-contrast shapes. */
import { randomInt } from 'node:crypto';
import { deflateSync } from 'node:zlib';
const W=104,H=86;
export const SHAPES=Object.freeze(['circle','square','triangle','diamond','star','hexagon']);
const COLORS=[[117,231,197],[251,193,113],[162,186,255],[250,159,178],[143,226,250],[235,236,163]];
const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc32(buf){let c=0xffffffff;for(const byte of buf)c=crcTable[(c^byte)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function chunk(name,data){
  const header=Buffer.alloc(8);header.writeUInt32BE(data.length);header.write(name,4,'ascii');
  const checksum=Buffer.alloc(4);checksum.writeUInt32BE(crc32(Buffer.concat([header.subarray(4),data])));
  return Buffer.concat([header,data,checksum]);
}
const polar=(count,radius)=>Array.from({length:count},(_,i)=>{const a=-Math.PI/2+i*Math.PI*2/count;return [Math.cos(a)*radius,Math.sin(a)*radius];});
function points(shape){
  if(shape==='square')return [[-22,-22],[22,-22],[22,22],[-22,22]];
  if(shape==='diamond')return [[0,-30],[23,0],[0,30],[-23,0]];
  if(shape==='triangle')return polar(3,30);
  if(shape==='hexagon')return polar(6,27);
  if(shape==='star')return Array.from({length:10},(_,i)=>{const a=-Math.PI/2+i*Math.PI/5,r=i%2?12:30;return [Math.cos(a)*r,Math.sin(a)*r];});
  return null;
}
function inside(x,y,vertices){
  let hit=false;
  for(let i=0,j=vertices.length-1;i<vertices.length;j=i++){
    const [xi,yi]=vertices[i],[xj,yj]=vertices[j];
    if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)hit=!hit;
  }return hit;
}
export function tilePng(shape){
  if(!SHAPES.includes(shape))throw new Error('Unknown shape');
  const color=COLORS[randomInt(COLORS.length)],cx=W/2+randomInt(-3,4),cy=H/2+randomInt(-3,4);
  const ang=shape==='circle'?0:randomInt(-9,10)*Math.PI/180,cos=Math.cos(ang),sin=Math.sin(ang);
  const polygon=points(shape);
  const raw=Buffer.alloc(H*(1+W*3));
  for(let y=0;y<H;y++){
    const offset=y*(1+W*3);raw[offset]=0;
    for(let x=0;x<W;x++){
      let coverage=0;
      // Supersampling preserves clean edges without external image libraries.
      for(const dy of [.25,.75])for(const dx of [.25,.75]){
        const a=x+dx-cx,b=y+dy-cy,xx=a*cos+b*sin,yy=-a*sin+b*cos;
        if(shape==='circle'?xx*xx+yy*yy<=26*26:inside(xx,yy,polygon))coverage+=.25;
      }
      const bg=(x%13===0&&y%13===0)?[36,63,82]:[22,45,64];
      for(let k=0;k<3;k++)raw[offset+1+x*3+k]=Math.round(bg[k]*(1-coverage)+color[k]*coverage);
    }
  }
  const header=Buffer.alloc(13);header.writeUInt32BE(W,0);header.writeUInt32BE(H,4);header[8]=8;header[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}

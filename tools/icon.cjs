// The tray and installer use a small vector-derived application glyph.
const fs=require('node:fs'),{deflateSync,crc32}=require('node:zlib')
const size=256
function chunk(name,bytes){
 const head=Buffer.alloc(8),sum=Buffer.alloc(4)
 head.writeUInt32BE(bytes.length);head.write(name,4);sum.writeUInt32BE(crc32(Buffer.concat([head.subarray(4),bytes])))
 return Buffer.concat([head,bytes,sum])
}
const data=Buffer.alloc((size*4+1)*size),ihdr=Buffer.alloc(13)
ihdr.writeUInt32BE(size);ihdr.writeUInt32BE(size,4);ihdr.set([8,6],8)
for(let y=0;y<size;y++)for(let x=0;x<size;x++){
 let r=Math.hypot(x-128,y-128),u=Math.abs(x-128),a=y-49
 if(r>=126)continue
 const ink=(r>116&&r<122)||a>=0&&a<145&&u<=a*.56&&u>=(a-61)*.56||a>90&&a<108&&u<38
 data.set(ink?[48,198,255,255]:[5,14,22,255],(size*4+1)*y+1+x*4)
}
const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(data)),chunk('IEND',Buffer.alloc(0))])
fs.writeFileSync('app/icon.png',png)
const ico=Buffer.alloc(22);ico.set([0,0,1,0,1,0,0,0,0,0,1,0,32,0]);ico.writeUInt32LE(png.length,14);ico.writeUInt32LE(22,18)
fs.mkdirSync('assets',{recursive:true})
fs.writeFileSync('assets/icon.ico',Buffer.concat([ico,png]))

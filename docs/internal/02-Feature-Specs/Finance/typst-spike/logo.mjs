// Synthetic 120 × 360 variant of createTransparentLogoPng.
import sharp from 'sharp'
const input = Buffer.from('<svg width="120" height="360" viewBox="0 0 120 360" xmlns="http://www.w3.org/2000/svg"><rect x="24" y="72" width="72" height="216" rx="12" fill="#334155"/></svg>')
await sharp({ create: {width:120, height:360, channels:4, background:'rgba(0, 0, 0, 0)'} })
  .composite([{input}]).png().toFile('logo.png')

// gRPC-Web 最小 codec：纯函数，不依赖 DOM/网络。

export function vi(n) {
  const o = [];
  while (true) {
    const b = n & 0x7f;
    n >>>= 7;
    if (n) o.push(b | 0x80); else { o.push(b); break; }
  }
  return new Uint8Array(o);
}

export function cat(...arrs) {
  const total = arrs.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let p = 0;
  for (const a of arrs) { out.set(a, p); p += a.length; }
  return out;
}

export function str(field, s) {
  const b = new TextEncoder().encode(s);
  return cat(vi((field << 3) | 2), vi(b.length), b);
}

export function frame(msg) {
  const out = new Uint8Array(5 + msg.length);
  out[0] = 0;
  out[1] = (msg.length >>> 24) & 0xff;
  out[2] = (msg.length >>> 16) & 0xff;
  out[3] = (msg.length >>> 8) & 0xff;
  out[4] = msg.length & 0xff;
  out.set(msg, 5);
  return out;
}

export function body(buf) {
  if (buf.length < 5) return new Uint8Array(0);
  const len = (buf[1] << 24) | (buf[2] << 16) | (buf[3] << 8) | buf[4];
  return buf.slice(5, 5 + Math.min(len < 0 ? 0 : len, buf.length - 5));
}

export function readVarint(b, i) {
  let r = 0, s = 0;
  while (i < b.length) {
    const x = b[i++];
    r |= (x & 0x7f) << s;
    if (!(x & 0x80)) return [r >>> 0, i];
    s += 7;
    if (s > 35) return [r >>> 0, i];
  }
  return [r >>> 0, i];
}

export function fields(b) {
  const out = [];
  let i = 0;
  while (i < b.length) {
    const r1 = readVarint(b, i);
    const fn = r1[0] >>> 3;
    const wt = r1[0] & 7;
    i = r1[1];

    if (wt === 0) {
      const r2 = readVarint(b, i);
      out.push([fn, 'i', r2[0]]);
      i = r2[1];
    } else if (wt === 2) {
      const r3 = readVarint(b, i);
      out.push([fn, 'b', b.slice(r3[1], r3[1] + r3[0])]);
      i = r3[1] + r3[0];
    } else if (wt === 5) {
      i += 4;
    } else if (wt === 1) {
      i += 8;
    } else {
      break;
    }
  }
  return out;
}

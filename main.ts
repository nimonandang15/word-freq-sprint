const { readdirSync, readFileSync, writeFileSync } = require('node:fs');

// Top-10 word frequency.
// Words are lowercase a-z separated by whitespace (bytes < 97); no other
// byte occurs. Counting avoids allocating a string per word:
//  - words of 1-3 letters index a direct count array by their base-32 code;
//  - words of 4-12 letters are encoded exactly as two base-32 codes
//    (5 bits per letter, first 6 letters + remaining up to 6) and counted
//    in an open-addressing table keyed by that pair, so hash collisions
//    between different words are impossible to merge;
//  - longer words go to a second open-addressing table keyed by a hash of
//    the whole word, and a hit is only counted after a full byte-for-byte
//    comparison with the stored occurrence.
// Only the (at most) ten answer words are ever turned into strings, plus
// tied candidates that beat the current tenth word.

function decode(k1, k2) {
  let s = '';
  const g = [];
  let k = k1;
  while (k > 0) { g.push(k & 31); k >>>= 5; }
  for (let i = g.length - 1; i >= 0; i--) s += String.fromCharCode(96 + g[i]);
  if (k2) {
    const g2 = [];
    k = k2;
    while (k > 0) { g2.push(k & 31); k >>>= 5; }
    for (let i = g2.length - 1; i >= 0; i--) s += String.fromCharCode(96 + g2[i]);
  }
  return s;
}

// Lexicographic compare of an encoded word against a string: <0, 0 or >0.
function cmpKeyStr(k1, k2, w) {
  let len1, len2 = 0;
  if (k2) {
    len1 = 6;
    len2 = k2 < 32 ? 1 : k2 < 1024 ? 2 : k2 < 32768 ? 3 : k2 < 1048576 ? 4 : k2 < 33554432 ? 5 : 6;
  } else {
    len1 = k1 < 32 ? 1 : k1 < 1024 ? 2 : k1 < 32768 ? 3 : k1 < 1048576 ? 4 : k1 < 33554432 ? 5 : 6;
  }
  const total = len1 + len2;
  const m = total < w.length ? total : w.length;
  for (let p = 0; p < m; p++) {
    const letter = p < len1
      ? (k1 >>> ((len1 - 1 - p) * 5)) & 31
      : (k2 >>> ((len2 - 1 - (p - len1)) * 5)) & 31;
    const d = 96 + letter - w.charCodeAt(p);
    if (d) return d;
  }
  return total - w.length;
}

// Lexicographic compare of buf[start .. start+len) against a string.
function cmpRangeStr(buf, start, len, w) {
  const m = len < w.length ? len : w.length;
  for (let k = 0; k < m; k++) {
    const d = buf[start + k] - w.charCodeAt(k);
    if (d) return d;
  }
  return len - w.length;
}

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const files = readdirSync(inDir);
let name = files[0];
for (const f of files) if (f.endsWith('.in')) { name = f; break; }
const id = name.endsWith('.in') ? name.slice(0, -3) : name;
const buf = readFileSync(inDir + '/' + name);
const b = new Uint8Array(buf.buffer, buf.byteOffset, buf.length);
const n = buf.length;

// Main table for 4-12 letter words: parallel arrays plus an occupied list
// so the final selection scans distinct words, not table capacity.
let cap = 16384;
while (cap < 131072 && cap * 8 < n) cap <<= 1;
let mask = cap - 1;
let shift = 32 - (31 - Math.clz32(cap));
let k1s = new Int32Array(cap);
let k2s = new Int32Array(cap);
let cnts = new Int32Array(cap);
let occ = new Int32Array(cap);
let distinct = 0;

// Direct counts for 1-3 letter words, indexed by base-32 code
// (codes for different lengths occupy disjoint ranges, max code 27482).
const direct = new Int32Array(27483);
const docc = [];

// Long-word table, allocated lazily: [start+1, hash, len, count] per slot.
let lcap = 8192;
let lmask = lcap - 1;
let lshift = 19;
let ltab = null;
let locc = null;
let ldistinct = 0;

// The scan needs no per-byte bounds check: reading b past the end gives
// undefined, which fails every >= 97 test and stops the whitespace skip.
let i = 0;
while (i < n) {
  while (b[i] < 97) i++;
  if (i >= n) break;
  const st = i;
  let k1 = 0;
  let j = 0;
  while (j < 6) {
    const c = b[i];
    if (!(c >= 97)) break;
    k1 = (k1 << 5) | (c - 96);
    i++;
    j++;
  }
  let k2 = 0;
  if (j < 6) {
    if (j <= 3) {
      if (direct[k1] === 0) docc.push(k1);
      direct[k1]++;
      continue;
    }
  } else if (b[i] >= 97) {
    j = 0;
    while (j < 6) {
      const c = b[i];
      if (!(c >= 97)) break;
      k2 = (k2 << 5) | (c - 96);
      i++;
      j++;
    }
    if (j === 6 && b[i] >= 97) {
      // Word longer than 12 letters: hash the suffix, seeded by both codes
      // so the hash covers every letter of the word.
      let h = Math.imul(k1 ^ Math.imul(k2, 0x9e3779b1), 16777619);
      while (b[i] >= 97) {
        h = Math.imul(h ^ b[i], 16777619);
        i++;
      }
      const len = i - st;
      if (ltab === null) {
        ltab = new Int32Array(lcap * 4);
        locc = new Int32Array(lcap);
      }
      let slot = Math.imul(h, 2654435761) >>> lshift;
      for (;;) {
        const o = slot * 4;
        const s0 = ltab[o];
        if (s0 === 0) {
          ltab[o] = st + 1;
          ltab[o + 1] = h;
          ltab[o + 2] = len;
          ltab[o + 3] = 1;
          locc[ldistinct] = slot;
          if (++ldistinct > lcap * 0.7) {
            const old = ltab;
            const ocap = lcap;
            lcap <<= 1;
            lmask = lcap - 1;
            lshift--;
            ltab = new Int32Array(lcap * 4);
            locc = new Int32Array(lcap);
            let w = 0;
            for (let q = 0; q < ocap; q++) {
              const oo = q * 4;
              if (!old[oo]) continue;
              let sl = Math.imul(old[oo + 1], 2654435761) >>> lshift;
              while (ltab[sl * 4]) sl = (sl + 1) & lmask;
              const no = sl * 4;
              ltab[no] = old[oo];
              ltab[no + 1] = old[oo + 1];
              ltab[no + 2] = old[oo + 2];
              ltab[no + 3] = old[oo + 3];
              locc[w++] = sl;
            }
          }
          break;
        }
        if (ltab[o + 1] === h && ltab[o + 2] === len &&
            buf.compare(buf, st, st + len, s0 - 1, s0 - 1 + len) === 0) {
          ltab[o + 3]++;
          break;
        }
        slot = (slot + 1) & lmask;
      }
      continue;
    }
  }
  let slot = Math.imul(k1 ^ k2, 2654435761) >>> shift;
  for (;;) {
    const e1 = k1s[slot];
    if (e1 === 0) {
      k1s[slot] = k1;
      k2s[slot] = k2;
      cnts[slot] = 1;
      occ[distinct] = slot;
      if (++distinct > cap * 0.7) {
        const ok1 = k1s;
        const ok2 = k2s;
        const oc = cnts;
        const ocap = cap;
        cap <<= 1;
        mask = cap - 1;
        shift--;
        k1s = new Int32Array(cap);
        k2s = new Int32Array(cap);
        cnts = new Int32Array(cap);
        occ = new Int32Array(cap);
        let w = 0;
        for (let q = 0; q < ocap; q++) {
          if (!ok1[q]) continue;
          let sl = Math.imul(ok1[q] ^ ok2[q], 2654435761) >>> shift;
          while (k1s[sl]) sl = (sl + 1) & mask;
          k1s[sl] = ok1[q];
          k2s[sl] = ok2[q];
          cnts[sl] = oc[q];
          occ[w++] = sl;
        }
      }
      break;
    }
    if (e1 === k1 && k2s[slot] === k2) {
      cnts[slot]++;
      break;
    }
    slot = (slot + 1) & mask;
  }
}

// Selection: first the tenth-highest count (the threshold), then every word
// above it plus the lexicographically smallest words tied at it.
const totalDistinct = distinct + ldistinct + docc.length;
const topC = new Int32Array(10);
let topN = 0;
function considerC(c) {
  if (topN < 10) {
    let p = topN++;
    while (p > 0 && topC[p - 1] < c) { topC[p] = topC[p - 1]; p--; }
    topC[p] = c;
  } else if (c > topC[9]) {
    let p = 9;
    while (p > 0 && topC[p - 1] < c) { topC[p] = topC[p - 1]; p--; }
    topC[p] = c;
  }
}
for (let q = 0; q < distinct; q++) considerC(cnts[occ[q]]);
for (let q = 0; q < ldistinct; q++) considerC(ltab[locc[q] * 4 + 3]);
for (let q = 0; q < docc.length; q++) considerC(direct[docc[q]]);
const thresh = topN ? topC[topN - 1] : 0;

const winners = [];
const tiedBest = [];
let need = 0;
const tiedIdx = [];
const ltiedIdx = [];
const dtiedIdx = [];
if (totalDistinct > 10) {
  let winnersAbove = 0;
  for (let q = 0; q < distinct; q++) {
    const slot = occ[q];
    const c = cnts[slot];
    if (c > thresh) { winnersAbove++; winners.push([decode(k1s[slot], k2s[slot]), c]); }
    else if (c === thresh) tiedIdx.push(slot);
  }
  for (let q = 0; q < ldistinct; q++) {
    const slot = locc[q];
    const o = slot * 4;
    const c = ltab[o + 3];
    if (c > thresh) {
      winnersAbove++;
      winners.push([buf.toString('latin1', ltab[o] - 1, ltab[o] - 1 + ltab[o + 2]), c]);
    } else if (c === thresh) ltiedIdx.push(slot);
  }
  for (let q = 0; q < docc.length; q++) {
    const code = docc[q];
    const c = direct[code];
    if (c > thresh) { winnersAbove++; winners.push([decode(code, 0), c]); }
    else if (c === thresh) dtiedIdx.push(code);
  }
  need = 10 - winnersAbove;
} else {
  for (let q = 0; q < distinct; q++) {
    const slot = occ[q];
    winners.push([decode(k1s[slot], k2s[slot]), cnts[slot]]);
  }
  for (let q = 0; q < ldistinct; q++) {
    const o = locc[q] * 4;
    winners.push([buf.toString('latin1', ltab[o] - 1, ltab[o] - 1 + ltab[o + 2]), ltab[o + 3]]);
  }
  for (let q = 0; q < docc.length; q++) {
    winners.push([decode(docc[q], 0), direct[docc[q]]]);
  }
}

function offerTied(word, c) {
  let pos = tiedBest.length;
  while (pos > 0 && tiedBest[pos - 1][0] > word) pos--;
  tiedBest.splice(pos, 0, [word, c]);
  if (tiedBest.length > need) tiedBest.pop();
}
for (const slot of tiedIdx) {
  if (tiedBest.length < need ||
      cmpKeyStr(k1s[slot], k2s[slot], tiedBest[tiedBest.length - 1][0]) < 0) {
    offerTied(decode(k1s[slot], k2s[slot]), cnts[slot]);
  }
}
for (const slot of ltiedIdx) {
  const o = slot * 4;
  if (tiedBest.length < need ||
      cmpRangeStr(buf, ltab[o] - 1, ltab[o + 2], tiedBest[tiedBest.length - 1][0]) < 0) {
    offerTied(buf.toString('latin1', ltab[o] - 1, ltab[o] - 1 + ltab[o + 2]), ltab[o + 3]);
  }
}
for (const code of dtiedIdx) {
  if (tiedBest.length < need ||
      cmpKeyStr(code, 0, tiedBest[tiedBest.length - 1][0]) < 0) {
    offerTied(decode(code, 0), direct[code]);
  }
}

const all = winners.concat(tiedBest);
all.sort((a, b2) => b2[1] - a[1] || (a[0] < b2[0] ? -1 : 1));
let out = '';
for (const [w, c] of all) out += w + ' ' + c + '\n';
writeFileSync(outDir + '/' + id + '.out', out);

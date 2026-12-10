/* ============================================
   SacraDigit — Bad-word filter
   Used by the Prayer Wall. Rude words (English and
   Filipino) are replaced with asterisks, so a prayer
   request is never shown with them. The text is
   cleaned before it is saved, and again when it is
   shown (older rows, or anything the backend let by).

   Catches simple tricks too: capital letters, repeated
   letters ("fuuuck"), and look-alike symbols ("sh!t", "p0ta").
   It matches whole words, so "class" or "Scunthorpe"
   are never blocked.
   ============================================ */

const WORDS = [
  // English
  'fuck', 'fucking', 'fucker', 'motherfucker', 'shit', 'bullshit', 'bitch', 'asshole', 'bastard',
  'pussy', 'cunt', 'slut', 'whore', 'damn', 'crap', 'piss', 'wtf', 'stfu', 'nigger', 'nigga', 'faggot',
  // Filipino
  'pota', 'putangina', 'putang ina', 'putang', 'tangina', 'tang ina', 'gago', 'gaga', 'tarantado', 'tarantada',
  'ulol', 'bobo', 'tanga', 'inutil', 'punyeta', 'puta', 'pakyu', 'pakshet', 'lintik', 'hayop ka',
  'buwisit', 'bwisit', 'siraulo', 'hinayupak', 'kupal', 'pokpok', 'puki', 'pekpek', 'jakol',
  'animal ka', 'walanghiya', 'hindot', 'kantot', 'iyot', 'bayag', 'burat', 'tamod', 'engot', 'ungas', 'mangmang',
];

const LOOKALIKE = { '0': 'o', '1': 'i', '!': 'i', '3': 'e', '4': 'a', '@': 'a', '$': 's', '5': 's', '7': 't', '+': 't' };

// Longest first, so "putang ina" is matched before "putang".
const PATTERN = new RegExp(
  `(?<![a-z])(?:${[...WORDS].sort((a, b) => b.length - a.length).map((w) => w.replace(/\s+/g, '\\s+')).join('|')})(?![a-z])`,
  'gi',
);

/** One-to-one character map, so the mask lands on the same letters in the original text. */
function foldKeepingLength(text) {
  return String(text)
    .toLowerCase()
    .replace(/[0134!@$57+](?=[a-z])/gi, (c) => LOOKALIKE[c] || c); // only inside a word: "BITCH!" keeps its "!"
}

/** The text with every bad word replaced by asterisks (same length as the word). */
export function maskProfanity(text) {
  const original = String(text ?? '');
  const folded = foldKeepingLength(original);
  const mask = new Array(original.length).fill(false);
  // Repeated letters ("fuuuuck"): also test with the repeats squeezed, mapping back to the original.
  const squeezed = [];
  const origIndex = [];
  for (let i = 0; i < folded.length; i++) {
    let j = i;
    while (j + 1 < folded.length && folded[j + 1] === folded[i]) j++;
    const run = j - i + 1;
    if (run >= 3) { squeezed.push(folded[i]); origIndex.push([i, j]); } // squeeze a run of 3+ to one letter
    else for (let k = i; k <= j; k++) { squeezed.push(folded[k]); origIndex.push([k, k]); }
    i = j;
  }
  const flat = squeezed.join('');
  for (const m of flat.matchAll(PATTERN)) {
    const from = origIndex[m.index][0];
    const to = origIndex[m.index + m[0].length - 1][1];
    for (let k = from; k <= to; k++) mask[k] = true;
  }
  return [...original].map((ch, i) => (mask[i] && /\S/.test(ch) ? '*' : ch)).join('');
}

/** True when the text contains a bad word. */
export const hasProfanity = (text) => maskProfanity(text) !== String(text ?? '');

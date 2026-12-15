// Count Unicode code points without allocating an array for long notes.
function noteLength(text) {
  let count = 0;
  for (const char of text) if (char !== '\r' && char !== '\n') count++;
  return count;
}

if (typeof module !== 'undefined') module.exports = { noteLength };

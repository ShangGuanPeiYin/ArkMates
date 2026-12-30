// Only the speech copy is filtered; stored and displayed messages keep their text.
function speechText(text) {
  let result = '', depth = 0;
  for (const char of typeof text === 'string' ? text : '') {
    if (char === '(' || char === '（') {
      if (!depth) result += ' ';
      depth++;
    } else if ((char === ')' || char === '）') && depth) {
      depth--;
    } else if (!depth) result += char;
  }
  return result.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
}

function splitSpeechText(text, limit = 500) {
  const chars = Array.from(speechText(text));
  const chunks = [];
  while (chars.length) {
    let end = Math.min(limit, chars.length);
    if (end < chars.length) {
      let sentence = 0, space = 0;
      for (let i = 0; i < end; i++) {
        if (/[。！？!?；;\n]/u.test(chars[i]) || (chars[i] === '.' && /\s/u.test(chars[i + 1]))) sentence = i + 1;
        if (/\s/u.test(chars[i])) space = i + 1;
      }
      end = sentence || space || end;
    }
    const chunk = chars.splice(0, end).join('').trim();
    if (chunk && /[\p{L}\p{N}]/u.test(chunk)) chunks.push(chunk);
  }
  return chunks;
}

module.exports = { speechText, splitSpeechText };

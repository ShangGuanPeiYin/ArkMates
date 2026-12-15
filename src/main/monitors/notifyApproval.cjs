// Copied to the tool's configuration directory only on explicit opt-in.
// No stdout, permission decisions, command arguments or conversation content.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

function markerName(transcript) {
  return createHash('sha256').update(path.basename(transcript)).digest('hex') + '.pending';
}

if (require.main === module) {
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (input.hook_event_name === 'PermissionRequest' && input.transcript_path) {
      const file = path.join(__dirname, markerName(input.transcript_path));
      const tmp = path.join(__dirname, randomUUID() + '.tmp');
      fs.writeFileSync(tmp, '', { flag: 'wx', mode: 0o600 });
      fs.renameSync(tmp, file);
    }
  } catch { /* A notification failure must never affect a permission prompt. */ }
}

module.exports = { markerName };

const fs = require('fs');
const content = fs.readFileSync('src/lib/change-intelligence.server.ts', 'utf8');

// Find and replace the problematic line
const lines = content.split('\n');
for (let i = 0; i < lines.length; i++) {
  if (lines[i].includes('const packetId = `prewrite-${generateId(')) {
    lines[i] = '  const packetId = generateId("prewrite", { tenantId, repoFullName, timestamp: Date.now() });';
  }
}

fs.writeFileSync('src/lib/change-intelligence.server.ts', lines.join('\n'));
console.log('Fixed!');
const { readFileSync, writeFileSync } = require('fs');
const content = readFileSync('src/lib/change-intelligence.server.ts', 'utf8');
const lines = content.split('\n');
lines[111] = '  const packetId = generateId("prewrite", { tenantId, repoFullName, timestamp: Date.now() });';
writeFileSync('src/lib/change-intelligence.server.ts', lines.join('\n'));
console.log('Done');
const fs = require('fs');

const files = [
  'src/lib/providers.ts',
  'src/routes/api.mcp-tokens.ts',
  'src/routes/api.mcp.ts',
  'src/components/NykstBoard.tsx'
];

files.forEach(file => {
  try {
    const c = fs.readFileSync(file, 'utf8');
    console.log(file + ': OK (' + c.length + ' bytes)');
    // Specific checks
    if (file.includes('providers')) {
      console.log('  - Has PROVIDER_CATALOG:', c.includes('PROVIDER_CATALOG'));
      console.log('  - Has KEY_HINTS:', c.includes('KEY_HINTS'));
      console.log('  - Has LOCAL:', c.includes('LOCAL'));
      console.log('  - Has ollama/l:', c.toLowerCase().includes('ollama') || c.toLowerCase().includes('local'));
    }
    if (file.includes('api.mcp-tokens')) {
      console.log('  - Has POST handler:', c.includes('POST:'));
      console.log('  - Has createAccessToken:', c.includes('createAccessToken'));
    }
    if (file.includes('api.mcp.ts')) {
      console.log('  - Has handleMcpRequest:', c.includes('handleMcpRequest'));
      console.log('  - Has 3 methods (POST/GET/DELETE):', (c.match(/POST|GET|DELETE/g) || []).length);
    }
    if (file.includes('NykstBoard')) {
      console.log('  - Has twoColumn state:', c.includes('twoColumn'));
      console.log('  - Has setTwoColumn:', c.includes('setTwoColumn'));
      console.log('  - Has pushHistory:', c.includes('pushHistory'));
      console.log('  - Has popHistory:', c.includes('popHistory'));
      console.log('  - Has Back button:', c.includes('Back'));
      console.log('  - Has layout toggle:', c.includes('Two Column') || c.includes('twoColumn'));
    }
  } catch (e) {
    console.log(file + ': ERROR - ' + e.message);
  }
});
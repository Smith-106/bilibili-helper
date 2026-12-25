// Node 20+/22+/24 ESM .css 加载钩子（优先同步 registerHooks，Node 20 自动回退异步 register）

import fs from 'node:fs';
import * as nodeModule from 'node:module';
import { fileURLToPath } from 'node:url';

if (typeof nodeModule.registerHooks === 'function') {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) {
        const cssText = fs.readFileSync(fileURLToPath(url), 'utf8');
        return {
          format: 'module',
          shortCircuit: true,
          source: `export default ${JSON.stringify(cssText)};`,
        };
      }
      return nextLoad(url, context);
    },
  });
} else if (typeof nodeModule.register === 'function') {
  const hookSource = [
    "import fs from 'node:fs';",
    "import { fileURLToPath } from 'node:url';",
    'export async function load(url, context, nextLoad) {',
    "  if (url.endsWith('.css')) {",
    "    const cssText = fs.readFileSync(fileURLToPath(url), 'utf8');",
    '    return { format: "module", shortCircuit: true, source: `export default ${JSON.stringify(cssText)};` };',
    '  }',
    '  return nextLoad(url, context);',
    '}',
  ].join('\n');
  nodeModule.register(`data:text/javascript,${encodeURIComponent(hookSource)}`);
}

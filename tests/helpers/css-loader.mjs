// Node 20+/24 ESM .css 同步加载钩子（供 node --import ./tests/helpers/css-loader.mjs --test 直接测 src/ui/panel.js 等模块）

import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

registerHooks({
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

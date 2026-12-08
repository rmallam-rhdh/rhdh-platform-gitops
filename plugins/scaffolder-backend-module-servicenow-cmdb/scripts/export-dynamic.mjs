#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgDir = path.resolve(__dirname, '..');
const srcPkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
const distDir = path.join(pkgDir, 'dist');
const outDir = path.join(pkgDir, 'dist-dynamic');

if (!fs.existsSync(distDir)) {
  throw new Error('dist/ not found. Run `npm run build` before exporting.');
}

// 1. Recreate dist-dynamic/
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

// 2. Copy compiled dist/ and config.d.ts
fs.cpSync(distDir, path.join(outDir, 'dist'), { recursive: true });
const configDts = path.join(pkgDir, 'config.d.ts');
if (fs.existsSync(configDts)) {
  fs.copyFileSync(configDts, path.join(outDir, 'config.d.ts'));
}

// 3. Generate JSON config schema via backstage-cli (pure npm/node, no yarn)
try {
  const schemaJson = execFileSync(
    'npx',
    ['--no-install', 'backstage-cli', 'config:schema', '--package', srcPkg.name, '--format', 'json'],
    { cwd: pkgDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  fs.writeFileSync(path.join(outDir, 'dist', 'configSchema.json'), schemaJson);
  fs.writeFileSync(path.join(outDir, 'dist', '.config-schema.json'), schemaJson);
} catch (err) {
  console.warn('Warning: could not regenerate configSchema.json:', err.message);
}

// 4. Separate Backstage shared peerDependencies vs any non-Backstage runtime deps
const peerDependencies = {};
const bundledRuntimeDeps = {};
for (const [dep, ver] of Object.entries(srcPkg.dependencies ?? {})) {
  if (dep.startsWith('@backstage/')) {
    peerDependencies[dep] = ver;
  } else {
    bundledRuntimeDeps[dep] = ver;
  }
}

const dynamicPkg = {
  name: `${srcPkg.name}-dynamic`,
  version: srcPkg.version,
  description: srcPkg.description,
  license: srcPkg.license,
  main: './dist/index.cjs.js',
  types: './dist/index.d.ts',
  configSchema: srcPkg.configSchema,
  files: ['dist', 'config.d.ts'],
  exports: {
    '.': {
      require: './dist/index.cjs.js',
      types: './dist/index.d.ts',
      default: './dist/index.cjs.js',
    },
    './package.json': './package.json',
  },
  backstage: {
    ...srcPkg.backstage,
    'supported-versions': '1.49.2',
  },
  ...(Object.keys(bundledRuntimeDeps).length > 0
    ? { dependencies: bundledRuntimeDeps, bundleDependencies: true }
    : { bundleDependencies: true }),
  peerDependencies,
};

fs.writeFileSync(
  path.join(outDir, 'package.json'),
  `${JSON.stringify(dynamicPkg, null, 2)}\n`,
);

console.log(`Exported dynamic plugin to ${outDir} (pure npm/node, no yarn)`);

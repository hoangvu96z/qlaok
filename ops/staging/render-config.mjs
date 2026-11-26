#!/usr/bin/env node
// Render locally for review; installation and service reload are separate steps.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const host = process.env.QLAOK_PUBLIC_HOST || '';
const mediaHost = process.env.QLAOK_MEDIA_HOST || '';
const appRoot = process.env.QLAOK_STAGING_APP_ROOT || '';
const outputDir = process.argv[2];
const validHost = (value) => value.length <= 253 && /^(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(value);
if (!outputDir || !validHost(host) || !validHost(mediaHost) || !/^\/[A-Za-z0-9_./-]+$/.test(appRoot) || path.normalize(appRoot) !== appRoot) {
  throw new Error('Set QLAOK_PUBLIC_HOST, QLAOK_MEDIA_HOST, QLAOK_STAGING_APP_ROOT and an output directory.');
}
mkdirSync(outputDir, { recursive: true });
for (const [file, values] of [
  ['qlaok-staging.nginx.conf', { '@PUBLIC_HOST@': host, '@MEDIA_HOST@': mediaHost }],
  ['qlaok-staging.service', { '@APP_ROOT@': appRoot }],
]) {
  let content = readFileSync(path.join(root, file), 'utf8');
  for (const [placeholder, value] of Object.entries(values)) content = content.replaceAll(placeholder, value);
  writeFileSync(path.join(outputDir, file), content, { flag: 'wx', mode: 0o600 });
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { serverSourceVersion } from '../server-version.js';

test('frontend rebuilds do not require restarting the server; changed backend content does', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rairock-version-'));
  try {
    fs.mkdirSync(path.join(directory, 'dist'));
    fs.mkdirSync(path.join(directory, 'client'));
    fs.mkdirSync(path.join(directory, 'server'));
    fs.writeFileSync(path.join(directory, 'server.js'), 'export const version = 1;');
    fs.writeFileSync(path.join(directory, 'dist', 'index.html'), '<main>Before</main>');
    fs.writeFileSync(path.join(directory, 'server', 'routes.js'), 'export const route = 1;');
    const started = serverSourceVersion(directory);
    fs.writeFileSync(path.join(directory, 'dist', 'index.html'), '<main>After</main>');
    fs.writeFileSync(path.join(directory, 'client', 'main.js'), 'updated frontend');
    fs.utimesSync(path.join(directory, 'server.js'), new Date(), new Date());
    assert.equal(serverSourceVersion(directory), started, 'build and timestamp changes alone do not require a restart');
    fs.writeFileSync(path.join(directory, 'server', 'routes.js'), 'export const route = 2;');
    assert.notEqual(serverSourceVersion(directory), started, 'changed backend module needs a restart');
    fs.writeFileSync(path.join(directory, 'server', 'routes.js'), 'export const route = 1;');
    assert.equal(serverSourceVersion(directory), started);
    fs.writeFileSync(path.join(directory, 'server.js'), 'export const version = 2;');
    assert.notEqual(serverSourceVersion(directory), started, 'changed server entry point needs a restart');
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

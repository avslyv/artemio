const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { compileCapture } = require('./compile-capture.cjs');

process.chdir(path.resolve(__dirname, '..'));
const output = path.join('.build', 'PCMTests');
compileCapture('tests/native/pcm.swift', output);
execFileSync(output, [], { stdio: 'inherit' });

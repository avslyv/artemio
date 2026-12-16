const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const sources = [
  'AnswerVoice.swift',
  'AudioDevices.swift',
  'AudioProcesses.swift',
  'CapturedPCM.swift',
  'CaptureProtocol.swift',
  'CoreAudioProperties.swift',
  'DocumentOCR.swift',
  'MacAudioCapture.swift',
  'MicrophoneCapture.swift',
  'MovementShortcuts.swift',
  'ProviderInstances.swift',
  'SpeechSegments.swift',
  'SystemAudioCapture.swift',
].map(file => `native/macos/${file}`);

const frameworks = ['AppKit', 'AVFoundation', 'CoreAudio', 'PDFKit', 'Vision'];

function swiftCapture(args) {
  const compiler = ['swiftc', '-parse-as-library', '-swift-version', '5'];
  const links = frameworks.flatMap(name => ['-framework', name]);
  execFileSync('/usr/bin/xcrun', compiler.concat(links, sources, args), { stdio: 'inherit' });
}

function compileCapture(entry, output) {
  fs.mkdirSync('.build', { recursive: true });
  swiftCapture(['-O', entry, '-o', output]);
}

if (require.main === module) swiftCapture(['-typecheck', 'native/macos/Entry.swift']);

module.exports = { compileCapture };

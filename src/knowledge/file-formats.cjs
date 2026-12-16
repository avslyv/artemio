const path = require('node:path');
const { TextDecoder } = require('node:util');

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg'];
const OCR_EXTENSIONS = [...IMAGE_EXTENSIONS, 'bmp', 'gif', 'tif', 'tiff', 'webp'];
const MAC_OCR_EXTENSIONS = ['heic', 'heif'];
const UNSUPPORTED_TEXT = 'Unsupported file format. Choose a supported document, scan or UTF-8/UTF-16 text file.';
const DOCUMENT_EXTENSIONS = [
  'docx', 'docm', 'dotx', 'dotm',
  'xlsx', 'xlsm', 'xltx', 'xltm',
  'pptx', 'pptm', 'ppsx', 'ppsm', 'potx', 'potm',
  'odt', 'ods', 'odp', 'ott', 'ots', 'otp',
  'epub',
];

const extensionOf = file => path.extname(file).slice(1).toLowerCase();
const ocrImage = (extension, macOS) => OCR_EXTENSIONS.includes(extension) || (macOS && MAC_OCR_EXTENSIONS.includes(extension));

function decodePlainText(bytes, knowledge) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  let text;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new Error(UNSUPPORTED_TEXT);
  }
  if (/[\p{Cc}--[\t\n\v\f\r]]/v.test(text)) {
    throw new Error(UNSUPPORTED_TEXT);
  }
  const content = text.replace(/\r\n?/g, '\n').trim();
  if (!content) throw new Error('No readable text found.');
  if (knowledge && content.length > 1_000_000) {
    throw new Error('Document exceeds 1,000,000 characters. Split the document before importing.');
  }
  if (!knowledge && content.length > 100_000) {
    throw new Error('This document is too long. Import an excerpt of up to 100,000 characters.');
  }
  return content;
}

module.exports = { MAX_FILE_BYTES, IMAGE_EXTENSIONS, DOCUMENT_EXTENSIONS, extensionOf, ocrImage, decodePlainText };

const { name: APP_ID, productName: APP_NAME, version: APP_VERSION } = require('../../package.json');
const BUNDLE_ID = 'local.artemio';
const CAPTURE_BINARY = 'ArtemioCapture';
const SOURCE_ARCHIVE = `${APP_ID}-${APP_VERSION}-source.zip`;

module.exports = { APP_NAME, APP_ID, BUNDLE_ID, CAPTURE_BINARY, APP_VERSION, SOURCE_ARCHIVE };

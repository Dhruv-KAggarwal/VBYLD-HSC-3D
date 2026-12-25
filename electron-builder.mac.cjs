/**
 * The Mac build: everything in electron-builder.yml, with the Windows parts
 * swapped for Mac ones. Runs on a Mac only; see .github/workflows/mac.yml.
 *
 * With an Apple certificate in CSC_LINK the app is signed properly, and Apple is
 * asked to approve it when APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and
 * APPLE_TEAM_ID are set too. Without one it is signed for this file only, and
 * macOS asks people to confirm the first start in System Settings.
 */
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { load } = require('js-yaml');

const { win, nsis, ...shared } = load(readFileSync(join(__dirname, 'electron-builder.yml'), 'utf8'));
const signed = Boolean(process.env.CSC_LINK);

module.exports = {
  ...shared,
  files: [
    ...shared.files.filter((entry) => !entry.includes('onnxruntime-node/bin')),
    '!node_modules/onnxruntime-node/bin/napi-v6/{win32,linux}/**',
  ],
  extraResources: [
    ...shared.extraResources,
    // Beside the app's files, where desktop/main.cjs looks for them.
    { from: 'engines/ffmpeg', to: 'engines/ffmpeg' },
    { from: 'engines/colmap', to: 'engines/colmap' },
  ],
  mac: {
    target: [{ target: 'dmg', arch: ['arm64'] }],
    // Versionless for the same reason as the Windows installer.
    artifactName: 'Skyforge-Mac.${ext}',
    icon: 'desktop/build/icon.png',
    category: 'public.app-category.graphics-design',
    // COLMAP's libraries come from Homebrew's builds for this version.
    minimumSystemVersion: '15.0',
    ...(signed ? { hardenedRuntime: true, notarize: Boolean(process.env.APPLE_TEAM_ID) } : { identity: '-', hardenedRuntime: false, notarize: false }),
  },
  dmg: { title: 'Skyforge', sign: false },
};

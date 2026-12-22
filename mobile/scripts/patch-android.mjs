/* Patch the Capacitor-generated Android project — A.R.J.
   TravelForge is fully offline: remove the template INTERNET permission,
   force cleartext off, disable Android cloud/device-transfer backup of
   on-device travel data, and stamp versionName/versionCode from
   mobile/package.json so the APK version can never drift from the app.
   Every replacement is asserted before anything is written: if the
   generated project does not match expectations, this script fails
   loudly instead of reporting a success that never happened. */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'));
const [maj, min, pat] = pkg.version.split('.').map(Number);
const versionCode = maj * 10000 + min * 100 + pat;
const androidDir = join(here, '..', 'android', 'app', 'src');
const manifestPath = join(androidDir, 'main', 'AndroidManifest.xml');
const debugManifestPath = join(androidDir, 'debug', 'AndroidManifest.xml');
const gradlePath = join(here, '..', 'android', 'app', 'build.gradle');
const xmlDir = join(androidDir, 'main', 'res', 'xml');
const dataExtractionRulesPath = join(xmlDir, 'data_extraction_rules.xml');
const fullBackupContentPath = join(xmlDir, 'full_backup_content.xml');
/* Travel data (confirmation codes, document references, expenses) must
   never leave the device through Auto Backup or device transfer. Exclude
   every domain in both the Android 12+ rules and the legacy format. */
const backupExcludes = ['root', 'file', 'database', 'sharedpref', 'external']
  .map((domain) => `        <exclude domain="${domain}" path="." />`).join('\n');
const dataExtractionRules = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
    <cloud-backup>
${backupExcludes}
    </cloud-backup>
    <device-transfer>
${backupExcludes}
    </device-transfer>
</data-extraction-rules>
`;
const fullBackupContent = `<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
${backupExcludes.replaceAll('        ', '    ')}
</full-backup-content>
`;
if (!existsSync(manifestPath) || !existsSync(gradlePath)) {
  console.error('Android project not generated yet — run cap add android first.');
  process.exit(1);
}
function fail(message) {
  console.error('patch-android: ' + message);
  process.exit(1);
}
/* Strip INTERNET in both self-closing and paired-tag forms, and for the
   sdk-23 variant; the debug manifest template also grants INTERNET for
   live reload, which would otherwise ship in debug APKs. */
function stripInternet(manifest) {
  return manifest
    .replace(/\s*<uses-permission(?:-sdk-23)?\b[^>]*android\.permission\.INTERNET[^>]*\/>/g, '')
    .replace(/\s*<uses-permission(?:-sdk-23)?\b[^>]*android\.permission\.INTERNET[^>]*>[\s\S]*?<\/uses-permission(?:-sdk-23)?>/g, '');
}
function patchManifest(path, required) {
  if (!existsSync(path)) {
    if (required) fail('missing manifest: ' + path);
    return null;
  }
  let manifest = stripInternet(readFileSync(path, 'utf8'));
  const applicationAttrs = {
    usesCleartextTraffic: 'false',
    allowBackup: 'false',
    dataExtractionRules: '@xml/data_extraction_rules',
    fullBackupContent: '@xml/full_backup_content'
  };
  if (manifest.includes('<application')) {
    for (const [name, value] of Object.entries(applicationAttrs)) {
      const pattern = new RegExp('android:' + name + '="[^"]*"');
      if (pattern.test(manifest)) {
        manifest = manifest.replace(pattern, 'android:' + name + '="' + value + '"');
      } else {
        manifest = manifest.replace('<application',
          '<application android:' + name + '="' + value + '"');
      }
    }
  }
  if (manifest.includes('android.permission.INTERNET')) {
    fail('INTERNET permission still present in ' + path);
  }
  if (manifest.includes('android:usesCleartextTraffic="true"')) {
    fail('cleartext traffic still enabled in ' + path);
  }
  if (manifest.includes('android:allowBackup="true"')) {
    fail('Android backup still enabled in ' + path);
  }
  if (required) {
    for (const [name, value] of Object.entries(applicationAttrs)) {
      if (!manifest.includes('android:' + name + '="' + value + '"')) {
        fail('could not force android:' + name + '="' + value + '" in ' + path);
      }
    }
  }
  return manifest;
}
const manifest = patchManifest(manifestPath, true);
const debugManifest = patchManifest(debugManifestPath, false);
let gradle = readFileSync(gradlePath, 'utf8');
if (!/versionCode\s+\d+/.test(gradle)) fail('no versionCode found in build.gradle');
if (!/versionName\s+"[^"]*"/.test(gradle)) fail('no versionName found in build.gradle');
gradle = gradle.replace(/versionCode\s+\d+/, 'versionCode ' + versionCode)
  .replace(/versionName\s+"[^"]*"/, 'versionName "' + pkg.version + '"');
if (!new RegExp('versionCode\\s+' + versionCode + '\\b').test(gradle)) {
  fail('versionCode was not stamped to ' + versionCode);
}
if (!gradle.includes('versionName "' + pkg.version + '"')) {
  fail('versionName was not stamped to ' + pkg.version);
}
/* All assertions passed; only now write. */
mkdirSync(xmlDir, { recursive: true });
writeFileSync(dataExtractionRulesPath, dataExtractionRules);
writeFileSync(fullBackupContentPath, fullBackupContent);
writeFileSync(manifestPath, manifest);
if (debugManifest !== null) writeFileSync(debugManifestPath, debugManifest);
writeFileSync(gradlePath, gradle);
console.log('Android project patched: no INTERNET, cleartext off, backup off, version', pkg.version, '(' + versionCode + ')');

import { spawnSync } from 'node:child_process';
import path from 'node:path';

const MINIMUM_JAVA_MAJOR = 21;

function inspectJava(javaExecutable) {
  const result = spawnSync(javaExecutable, ['-XshowSettings:properties', '-version'], {
    encoding: 'utf8',
  });
  if (result.error || result.status !== 0) return null;

  const output = `${result.stdout}\n${result.stderr}`;
  const versionMatch = output.match(/version "(\d+)(?:\.(\d+))?/);
  if (!versionMatch) return null;

  const major = versionMatch[1] === '1'
    ? Number(versionMatch[2])
    : Number(versionMatch[1]);
  const homeMatch = output.match(/^\s*java\.home = (.+)$/m);
  const home = homeMatch?.[1]?.trim();

  if (!Number.isFinite(major) || !home) return null;
  return { major, home };
}

const javaExecutable = process.platform === 'win32' ? 'java.exe' : 'java';
const javaCandidates = [
  process.env.JAVA_HOME && path.join(process.env.JAVA_HOME, 'bin', javaExecutable),
  'java',
  '/opt/homebrew/opt/openjdk/bin/java',
  '/opt/homebrew/opt/openjdk@21/bin/java',
  '/usr/local/opt/openjdk/bin/java',
  '/usr/local/opt/openjdk@21/bin/java',
].filter(Boolean);

let selectedJava = null;
for (const candidate of javaCandidates) {
  const javaInfo = inspectJava(candidate);
  if (javaInfo && javaInfo.major >= MINIMUM_JAVA_MAJOR) {
    selectedJava = javaInfo;
    break;
  }
}

if (!selectedJava) {
  console.error(`Firebase CLI requires Java ${MINIMUM_JAVA_MAJOR}+. No compatible Java installation was found.`);
  process.exit(1);
}

const firebaseCommand = process.platform === 'win32' ? 'firebase.cmd' : 'firebase';
const env = {
  ...process.env,
  JAVA_HOME: selectedJava.home,
  PATH: `${path.join(selectedJava.home, 'bin')}${path.delimiter}${process.env.PATH ?? ''}`,
};

const result = spawnSync(
  firebaseCommand,
  [
    'emulators:exec',
    '--config',
    '../firebase.test.json',
    '--project',
    'demo-rameswaram-dry-fish',
    '--only',
    'firestore',
    'node --test tests/firestore.rules.test.mjs',
  ],
  {
    cwd: process.cwd(),
    env,
    stdio: 'inherit',
  },
);

if (result.error) {
  console.error(`Failed to start Firebase CLI: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);

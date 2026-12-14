import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const target = process.argv[2] || 'web';
if (target !== 'web') throw Error('Only web target is configured');

const root = process.cwd();
const exe = process.env.COCOS_CREATOR_EXE
 ? path.resolve(process.env.COCOS_CREATOR_EXE)
 : process.platform === 'win32'
  ? path.resolve('.tools/creator-3.8.8/CocosCreator.exe')
  : path.resolve('.tools/creator-3.8.8/CocosCreator.app/Contents/MacOS/CocosCreator');

if (!fs.existsSync(exe)) throw Error(`Creator 3.8.8 not installed at ${exe}`);

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const output = `paid-loafing-${target}-${stamp}`;
const buildDir = path.resolve('build');
fs.mkdirSync(buildDir, { recursive: true });

const base = JSON.parse(fs.readFileSync(`build-config/${target}.json`, 'utf8'));
base.outputName = output;
base.name = 'PaidLoafing';
const config = path.join(buildDir, `build-${target}-resolved.json`);
fs.writeFileSync(config, JSON.stringify(base, null, 2));

const args = ['--project', root, '--build', `configPath=${config}`];
const child = spawn(exe, args, { stdio: 'inherit' });

child.on('close', code => {
 const dir = path.join(buildDir, output);
 const succeeded = code === 36 && fs.existsSync(path.join(dir, 'index.html'));
 const manifest = {
  target,
  status: succeeded ? 'built' : 'failed',
  rawExitCode: code,
  output: dir,
  ended: new Date().toISOString(),
 };
 fs.writeFileSync(path.join(buildDir, 'build-web-manifest.json'), JSON.stringify(manifest, null, 2));
 console.log(JSON.stringify(manifest, null, 2));
 process.exitCode = succeeded ? 0 : 1;
});

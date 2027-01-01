// Compila native/helper.cs -> native/capto-helper.exe con el compilador de C# que trae Windows (.NET Framework 4).
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const fw = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const wm = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'WinMetadata');
const src = ['helper.cs', 'scroll.cs'].map((f) => path.join(__dirname, f));
const out = path.join(__dirname, 'capto-helper.exe');

if (fs.existsSync(out) && src.every((f) => fs.statSync(out).mtimeMs >= fs.statSync(f).mtimeMs)) { console.log('capto-helper.exe al día'); process.exit(0); }
const refs = [
  path.join(fw, 'System.Web.Extensions.dll'),
  path.join(fw, 'System.Runtime.dll'),
  path.join(fw, 'System.Runtime.WindowsRuntime.dll'), // proyección de tipos como Windows.Foundation.Rect
  path.join(fw, 'System.Threading.Tasks.dll'),
  ...['Windows.Foundation', 'Windows.Media', 'Windows.Graphics', 'Windows.Storage', 'Windows.Globalization'].map((n) => path.join(wm, n + '.winmd')),
].filter((f) => fs.existsSync(f));
const args = ['/nologo', '/optimize+', '/target:exe', '/platform:x64', '/codepage:65001', '/out:' + out, ...refs.map((r) => '/r:' + r), ...src];
try {
  console.log(execFileSync(path.join(fw, 'csc.exe'), args, { encoding: 'utf8' }));
} catch (e) {
  console.error(e.stdout || e.message);
  process.exit(1);
}
console.log('capto-helper.exe compilado', Math.round(fs.statSync(out).size / 1024) + ' KB');

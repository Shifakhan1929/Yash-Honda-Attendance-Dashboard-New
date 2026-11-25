const { spawn } = require('child_process');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

console.log('[DEV-FULL] Starting Backend Server (Port 3001) and Frontend Vite Dev (Port 3000)...');

const backend = spawn('node', ['backend/dev-server.js'], {
  cwd: rootDir,
  stdio: 'inherit'
});

const frontend = spawn(
  'cmd.exe',
  ['/d', '/s', '/c', 'npm run dev --workspace=frontend'],
  {
    cwd: rootDir,
    stdio: 'inherit'
  }
);

function cleanup() {
  console.log('\n[DEV-FULL] Shutting down development servers...');
  try { backend.kill(); } catch (e) { }
  try { frontend.kill(); } catch (e) { }
  process.exit(0);
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);

backend.on('exit', (code) => {
  if (code !== 0 && code !== null) {
    console.error(`[DEV-FULL] Backend server exited with code ${code}`);
    cleanup();
  }
});

frontend.on('exit', (code) => {
  if (code !== 0 && code !== null) {
    console.error(`[DEV-FULL] Frontend dev server exited with code ${code}`);
    cleanup();
  }
});

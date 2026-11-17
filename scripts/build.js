const { execSync } = require('child_process');
const path = require('path');

console.log('[BUILD] Starting production build for React + Vite frontend...');

// Execute Vite production build in frontend workspace
execSync('npm run build --workspace=frontend', {
  stdio: 'inherit',
  cwd: path.resolve(__dirname, '..')
});

console.log('[BUILD] Build completed successfully. Output ready in frontend/build.');

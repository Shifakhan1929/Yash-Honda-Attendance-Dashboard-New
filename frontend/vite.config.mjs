import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

function emitVersionManifest(buildId) {
  return {
    name: 'emit-version-manifest',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ buildId, builtAt: new Date().toISOString() }, null, 2)
      });
    }
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiTarget = env.VITE_API_URL || process.env.VITE_API_URL || 'http://localhost:3001';
  const commitPrefix = String(process.env.VERCEL_GIT_COMMIT_SHA || process.env.GIT_COMMIT || 'build')
    .trim()
    .slice(0, 10);
  const effectiveBuildId = mode === 'development' ? 'dev' : `${commitPrefix}-${Date.now()}`;

  return {
    plugins: [react(), emitVersionManifest(effectiveBuildId)],
    define: {
      __APP_BUILD_ID__: JSON.stringify(effectiveBuildId)
    },
    server: {
      port: 3000,
      open: false,
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true
        },
        '/ws': {
          target: apiTarget,
          ws: true,
          changeOrigin: true
        }
      }
    },
    build: {
      outDir: 'build',
      emptyOutDir: true
    }
  };
});

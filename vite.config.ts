import fs from 'node:fs';
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import tailwindcss from '@tailwindcss/vite';

const host = process.env.TAURI_DEV_HOST;
const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version?: string;
};
const appVersion = typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '0.0.0';

export default defineConfig(({ command }) => {
  const isBuild = command === 'build';
  if (isBuild) {
    process.env.NODE_ENV = 'production';
  }

  return {
    define: isBuild
      ? {
          'process.env.NODE_ENV': JSON.stringify('production'),
          __APP_VERSION__: JSON.stringify(appVersion),
        }
      : {
          __APP_VERSION__: JSON.stringify(appVersion),
        },
    plugins: [
      preact({
        reactAliasesEnabled: false,
        devToolsEnabled: !isBuild,
        devtoolsInProd: false,
        prefreshEnabled: !isBuild,
      }),
      tailwindcss({
        optimize: {
          minify: isBuild,
        },
      }),
    ],
    optimizeDeps: {
      exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'],
    },
    clearScreen: false,
    envPrefix: ['VITE_', 'TAURI_ENV_'],
    build: {
      target: 'esnext',
      sourcemap: false,
      minify: true,
      cssMinify: 'lightningcss',
      modulePreload: { polyfill: false },
      chunkSizeWarningLimit: 650,
      rolldownOptions: {
        output: {
          comments: false,
          codeSplitting: {
            groups: [
              {
                name: 'preact-vendor',
                test: /node_modules[\\/]preact/,
                priority: 4,
              },
              {
                name: 'three-vendor',
                test: /node_modules[\\/]three/,
                priority: 3,
              },
              {
                name: 'gsap-vendor',
                test: /node_modules[\\/]gsap/,
                priority: 2,
              },
              {
                name: 'tauri-vendor',
                test: /node_modules[\\/]@tauri-apps/,
                priority: 1,
              },
            ],
          },
          minify: {
            compress: {
              target: 'esnext',
              dropConsole: true,
              dropDebugger: true,
              unused: true,
              joinVars: true,
              sequences: true,
            },
            mangle: {
              toplevel: true,
              keepNames: false,
            },
          },
        },
      },
    },
  server: {
    host: host || '0.0.0.0',
    port: 3000,
    strictPort: true,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 3001,
        }
      : undefined,
      allowedHosts: true,
    },
  };
});

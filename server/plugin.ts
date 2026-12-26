import type { Plugin, Connect } from 'vite';
import { loadEnv } from 'vite';
import { resolve } from 'node:path';
import { createApi } from './api';

/**
 * Serves the Doctors API (see server/api.ts) from the Vite dev server and `vite preview`.
 * Settings come from .env: WALLBOARD_URL, WALLBOARD_USER, WALLBOARD_PASS, and optionally
 * APP_PASSWORD (locks the Doctors tab) and AUTH_SECRET. Doctor details are saved in DOCTORS/profiles.json.
 */
export function wallboardApi(): Plugin {
  let handle: ReturnType<typeof createApi>;
  const middleware: Connect.NextHandleFunction = async (req, res, next) => {
    const url = new URL(req.url ?? '/', 'http://local');
    if (!(await handle(req, res, url.pathname, url.searchParams))) next();
  };
  return {
    name: 'doctors-api',
    configResolved(config) {
      const env = loadEnv(config.mode, config.root, ['WALLBOARD_', 'APP_', 'AUTH_']);
      handle = createApi({
        wallboardUrl: env.WALLBOARD_URL || '',
        wallboardUser: env.WALLBOARD_USER || '',
        wallboardPass: env.WALLBOARD_PASS || '',
        cacheDir: resolve(config.root, 'DOCTORS/.wallboard-cache'),
        profilesFile: resolve(config.root, 'DOCTORS/profiles.json'),
        password: env.APP_PASSWORD || '',
        secret: env.AUTH_SECRET || '',
        requirePassword: false, // on this computer the lock is optional
      });
    },
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

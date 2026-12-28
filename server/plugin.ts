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
      const env = loadEnv(config.mode, config.root, ['WALLBOARD_', 'APP_', 'AUTH_', 'BRILLIANT_', 'TELEGRAM_', 'ALERT_']);
      handle = createApi({
        wallboardUrl: env.WALLBOARD_URL || '',
        wallboardUser: env.WALLBOARD_USER || '',
        wallboardPass: env.WALLBOARD_PASS || '',
        cacheDir: resolve(config.root, 'DOCTORS/.wallboard-cache'),
        profilesFile: resolve(config.root, 'DOCTORS/profiles.json'),
        password: env.APP_PASSWORD || '',
        secret: env.AUTH_SECRET || '',
        requirePassword: false, // on this computer the lock is optional
        cdr: {
          baseUrl: env.BRILLIANT_API_URL || '',
          accessKey: env.BRILLIANT_ACCESS_KEY || '',
          secretKey: env.BRILLIANT_SECRET_KEY || '',
          tz: env.BRILLIANT_API_TZ || 'UTC',
          cacheDir: resolve(config.root, '.cache/cdr'), // customer numbers: gitignored
        },
        alerts: {
          botToken: env.TELEGRAM_BOT_TOKEN || '',
          chatIds: (env.TELEGRAM_CHAT_ID || '').split(',').map((x) => x.trim()).filter(Boolean),
          stateFile: resolve(config.root, '.cache/alerts.json'), // which calls were already alerted
          secret: env.ALERT_SECRET || '',
          dropCampaigns: (env.WALLBOARD_ALERT_CAMPAIGNS ?? 'Neeramoy_CS').split(',').map((x) => x.trim()).filter(Boolean),
        },
      });
    },
    configureServer(server) {
      server.middlewares.use(middleware);
      // missed-call alerts to Telegram every minute while the dev server runs
      const timer = handle.startAlertTimer();
      if (timer) server.httpServer?.once('close', () => timer.close());
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

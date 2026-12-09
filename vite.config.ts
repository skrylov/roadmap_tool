import { Readable } from 'node:stream';
import { defineConfig, loadEnv, type Plugin } from 'vite';

function localDriveEndpoint(key: string): Plugin {
  return {
    name: 'local-drive-endpoint',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.headers.host !== 'localhost:5173' || !/^\/api\/drive(?:\?|$)/.test(req.url ?? '')) return next();
        try {
          const method = req.method ?? 'GET';
          const headers = new Headers();
          for (const [name, value] of Object.entries(req.headers)) {
            if (typeof value === 'string') headers.set(name, value);
          }
          const body = method === 'GET' || method === 'HEAD' ? undefined : Readable.toWeb(req);
          const request = new Request(new URL(req.url!, 'http://localhost:5173'), { method, headers, body, duplex: 'half' });
          const { onRequest } = await server.ssrLoadModule('/functions/api/drive.ts');
          const response = await onRequest({ request, env: { GOOGLE_DRIVE_API_KEY: key } });
          res.writeHead(response.status, Object.fromEntries(response.headers));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch {
          res.writeHead(502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ error: 'Drive retrieval unavailable.' }));
        }
      });
    },
  };
}

export default defineConfig(({ command, isPreview, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const clientId = env.VITE_GOOGLE_CLIENT_ID?.trim();
  const pickerKey = env.VITE_GOOGLE_PICKER_API_KEY?.trim();
  const projectNumber = env.VITE_GOOGLE_PROJECT_NUMBER?.trim();
  const sharing = env.VITE_DRIVE_SHARING_ENABLED === 'true' &&
    clientId && pickerKey && projectNumber ? { clientId, pickerKey, projectNumber } : null;
  const serverKey = command === 'serve' && !isPreview
    ? loadEnv(mode, process.cwd(), 'GOOGLE_DRIVE_API_KEY').GOOGLE_DRIVE_API_KEY : undefined;
  return {
    plugins: serverKey ? [localDriveEndpoint(serverKey)] : [],
    build: {
      rolldownOptions: { input: ['index.html', 'privacy.html', 'terms.html'] },
    },
    define: {
      __DRIVE_SHARING_DEV__: JSON.stringify(command === 'serve' && !isPreview),
      __DRIVE_OWNER_CONFIG__: JSON.stringify(sharing),
    },
  };
});

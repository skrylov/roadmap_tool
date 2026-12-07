import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ command, isPreview, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const clientId = env.VITE_GOOGLE_CLIENT_ID?.trim();
  const pickerKey = env.VITE_GOOGLE_PICKER_API_KEY?.trim();
  const projectNumber = env.VITE_GOOGLE_PROJECT_NUMBER?.trim();
  const sharing = env.VITE_DRIVE_SHARING_ENABLED === 'true' &&
    clientId && pickerKey && projectNumber ? { clientId, pickerKey, projectNumber } : null;
  return {
    define: {
      __DRIVE_SHARING_DEV__: JSON.stringify(command === 'serve' && !isPreview),
      __DRIVE_OWNER_CONFIG__: JSON.stringify(sharing),
    },
  };
});

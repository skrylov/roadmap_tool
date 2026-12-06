import { defineConfig } from 'vite';

export default defineConfig(({ command, isPreview }) => ({
  define: { __DRIVE_SHARING_DEV__: JSON.stringify(command === 'serve' && !isPreview) },
}));

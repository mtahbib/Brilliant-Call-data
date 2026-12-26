import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { wallboardApi } from './server/plugin';

export default defineConfig({
  plugins: [react(), wallboardApi()],
});

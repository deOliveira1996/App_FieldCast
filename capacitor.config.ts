import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: process.env.CAPACITOR_APP_ID || 'org.fieldcast.app',
  appName: process.env.CAPACITOR_APP_NAME || 'FieldCast',
  webDir: process.env.CAPACITOR_WEB_DIR || 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    Geolocation: {
      permissions: ['location', 'coarseLocation'],
    },
  },
};

export default config;

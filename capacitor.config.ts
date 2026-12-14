import type { CapacitorConfig } from '@capacitor/cli'

// Wraps the built web app (dist/client) into native shells. The Android app
// adds due-date reminders through @capacitor/local-notifications.
const config: CapacitorConfig = {
  appId: 'app.tasky.todo',
  appName: 'Nudge',
  webDir: 'dist/client',
  android: {
    backgroundColor: '#9ec3d4',
  },
}

export default config

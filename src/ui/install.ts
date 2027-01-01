import { DESKTOP } from '../lib/device';

interface InstallEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
let event: InstallEvent | undefined;
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  event = e as InstallEvent;
});
export const canInstall = () => !!event;
export const isInstalled = () =>
  DESKTOP || matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
export async function install() {
  await event?.prompt();
  await event?.userChoice;
  event = undefined;
}

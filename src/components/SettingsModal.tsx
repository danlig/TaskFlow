import React, { useRef, useState } from 'react';
import { Bell, Cloud, Download, Monitor, Moon, RotateCcw, Shield, Sun, Upload, Volume2, VolumeX, X } from 'lucide-react';
import { api } from '../api/client';
import { useAuthSync } from '../context/AuthSyncContext';
import { exportDatabaseToJson, importDatabaseFromJson } from '../db/backup';
import { updateSettings } from '../db/database';
import { seedSampleData } from '../db/seed';
import type { AppSettings } from '../types/todo';
import { useToast } from '../context/ToastContext';
import {
  getLocalTimezone,
  getNotificationPermission,
  isIosDevice,
  isNotificationSupported,
  isPushSupported,
  isStandalonePwa,
  showLocalNotification,
  subscribeToWebPush,
  unsubscribeFromWebPush,
} from '../utils/notifications';
import { playTaskCompleteSound, setSoundEnabledCache, unlockAudio } from '../utils/soundEffects';
import { BottomSheet } from './BottomSheet';

interface SettingsModalProps {
  isOpen: boolean;
  settings: AppSettings | undefined;
  onClose: () => void;
  onOpenAccount: () => void;
  onOpenAdmin: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  settings,
  onClose,
  onOpenAccount,
  onOpenAdmin,
}) => {
  const { showToast } = useToast();
  const { user, syncStatus, pendingAdminCount } = useAuthSync();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [testingNotification, setTestingNotification] = useState(false);

  if (!isOpen) return null;

  const currentTheme = settings?.theme ?? 'system';
  const notificationsEnabled = Boolean(settings?.notificationsEnabled);
  const soundEnabled = settings?.soundEnabled !== false;
  const iosDevice = isIosDevice();
  const standalonePwa = isStandalonePwa();
  const notifSupported = isNotificationSupported();
  const pushSupported = isPushSupported();
  const permission = getNotificationPermission();
  const iosNeedsHomeScreen = iosDevice && !standalonePwa;
  const notificationsActive = notificationsEnabled && permission === 'granted';

  const handleToggleSound = async () => {
    const next = !soundEnabled;
    setSoundEnabledCache(next);
    await updateSettings({ soundEnabled: next });
    if (next) {
      unlockAudio();
      playTaskCompleteSound(true);
      showToast({ message: 'Effetti sonori attivati' });
    } else {
      showToast({ message: 'Effetti sonori disattivati' });
    }
  };

  const handleToggleNotifications = async () => {
    if (pushBusy) return;
    if (notificationsEnabled) {
      setPushBusy(true);
      try {
        await updateSettings({ notificationsEnabled: false });
        if (pushSupported) {
          const endpoint = await unsubscribeFromWebPush();
          if (endpoint && user) {
            await api.unsubscribePush(endpoint).catch(() => {});
          }
        }
        showToast({ message: 'Notifiche promemoria disattivate' });
      } finally {
        setPushBusy(false);
      }
      return;
    }

    if (iosNeedsHomeScreen) {
      showToast({
        message: 'Su iPhone/iPad aggiungi prima TaskFlow alla schermata Home (Condividi → Aggiungi a schermata Home).',
      });
      return;
    }

    if (!notifSupported) {
      showToast({ message: 'Le notifiche non sono supportate in questo browser o contesto' });
      return;
    }

    let perm = Notification.permission;
    if (perm === 'default') {
      perm = await Notification.requestPermission();
    }

    if (perm !== 'granted') {
      showToast({
        message: 'Permesso notifiche negato: riabilitalo dalle impostazioni del browser o del dispositivo',
      });
      return;
    }

    setPushBusy(true);
    try {
      await updateSettings({ notificationsEnabled: true });
      let pushSubscribed = false;
      if (user && pushSupported) {
        try {
          const { publicKey } = await api.getVapidPublicKey();
          const sub = await subscribeToWebPush(publicKey);
          if (sub) {
            await api.subscribePush({
              endpoint: sub.endpoint,
              keys: sub.keys,
              timezone: getLocalTimezone(),
            });
            pushSubscribed = true;
          }
        } catch {
          // Local notifications still work even if offline or push server is unreachable
        }
      }

      showToast({
        message: pushSubscribed
          ? 'Notifiche push PWA attivate (anche in background)'
          : user
            ? 'Notifiche locali attivate per attività e abitudini'
            : 'Notifiche locali attivate (accedi per riceverle anche a app chiusa)',
      });
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestNotification = async () => {
    if (testingNotification) return;
    setTestingNotification(true);
    try {
      if (user && pushSupported && permission === 'granted') {
        try {
          const res = await api.sendTestPush();
          if (res.sent > 0) {
            showToast({ message: 'Notifica push di test inviata al dispositivo!' });
            return;
          }
        } catch {
          // Fallback to local Service Worker notification
        }
      }

      const shown = await showLocalNotification('Notifica di test · TaskFlow', {
        body: 'Le notifiche PWA funzionano correttamente su questo dispositivo.',
        tag: 'taskflow-test',
        renotify: true,
        data: { url: '/?view=today' },
      });
      showToast({
        message: shown
          ? 'Notifica locale di test inviata!'
          : 'Impossibile mostrare la notifica su questo dispositivo',
      });
    } finally {
      setTestingNotification(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const confirmed = window.confirm(
      'Importando un backup sostituirai tutti i progetti, etichette e attività attualmente salvati in locale. Continuare?'
    );
    if (!confirmed) return;

    setImporting(true);
    try {
      const summary = await importDatabaseFromJson(file);
      showToast({
        message: `Backup ripristinato (${summary.projects} progetti, ${summary.tasks} attività)`,
      });
      onClose();
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Errore durante l’importazione',
      });
    } finally {
      setImporting(false);
    }
  };

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="md:max-w-lg"
      panelClassName="p-5 pt-0 md:pt-5"
    >
      <div className="overflow-y-auto pt-1 md:pt-0">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-bold">Impostazioni & Backup locale</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[#777777] hover:bg-[#F2F2F2] md:p-1 dark:hover:bg-[#333333]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 text-sm">
          {/* Account & Sync */}
          <div className="rounded-xl border border-[#EEEEEE] p-3.5 dark:border-[#333333]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-start gap-3">
                <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-[#246FE0]" />
                <div>
                  <div className="text-xs font-semibold">
                    {user ? `@${user.username}` : 'Modalità anonima locale'}
                  </div>
                  <div className="text-[11px] text-[#777777] dark:text-[#999999]">
                    {user
                      ? syncStatus === 'offline'
                        ? 'Offline · le modifiche verranno sincronizzate al ritorno online.'
                        : 'Account collegato · sincronizzazione multi-dispositivo attiva.'
                      : 'Accedi per sincronizzare le attività su più dispositivi.'}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {user?.role === 'admin' && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAdmin();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E0E0E0] px-2.5 py-1.5 text-xs font-semibold hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:hover:bg-[#303030]"
                  >
                    <Shield className="h-3.5 w-3.5 text-[#DC4C3E]" />
                    Utenti
                    {pendingAdminCount > 0 && (
                      <span className="rounded-full bg-[#DC4C3E] px-1.5 text-[10px] text-white">
                        {pendingAdminCount}
                      </span>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAccount();
                  }}
                  className="rounded-lg bg-[#DC4C3E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#C53727]"
                >
                  {user ? 'Gestisci' : 'Accedi'}
                </button>
              </div>
            </div>
          </div>

          {/* Tema */}
          <div>
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-[#666666] uppercase dark:text-[#AAAAAA]">
              Aspetto
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'light', label: 'Chiaro', icon: Sun },
                  { id: 'dark', label: 'Scuro', icon: Moon },
                  { id: 'system', label: 'Sistema', icon: Monitor },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => void updateSettings({ theme: id })}
                  className={`flex items-center justify-center gap-2 rounded-xl border py-3 text-xs font-medium transition-colors sm:py-2.5 ${
                    currentTheme === id
                      ? 'border-[#DC4C3E] bg-[#DC4C3E]/10 text-[#DC4C3E]'
                      : 'border-[#E5E5E5] hover:bg-[#F7F7F7] dark:border-[#3A3A3A] dark:hover:bg-[#303030]'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Notifiche */}
          <div className="rounded-xl border border-[#EEEEEE] p-3.5 dark:border-[#333333]">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <Bell className="mt-0.5 h-4 w-4 shrink-0 text-[#DC4C3E]" />
                <div>
                  <div className="text-xs font-semibold">Promemoria & Notifiche PWA</div>
                  <div className="text-[11px] text-[#777777] dark:text-[#999999]">
                    {notificationsActive
                      ? user && pushSupported
                        ? 'Notifiche push in background attive per attività con orario e abitudini (anche ad app chiusa).'
                        : 'Notifiche locali attive ad app aperta. Accedi per riceverle anche in background.'
                      : 'Invia notifiche per attività con orario, abitudini e timer Pomodoro.'}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {notificationsActive && (
                  <button
                    type="button"
                    disabled={testingNotification}
                    onClick={handleTestNotification}
                    className="rounded-lg border border-[#E0E0E0] px-2.5 py-2 text-xs font-medium text-[#555555] hover:bg-[#F5F5F5] disabled:opacity-50 sm:py-1.5 dark:border-[#3A3A3A] dark:text-[#CCCCCC] dark:hover:bg-[#303030]"
                  >
                    {testingNotification ? '...' : 'Test'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={handleToggleNotifications}
                  className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-50 sm:py-1.5 ${
                    notificationsActive
                      ? 'bg-[#058527]/15 text-[#058527] dark:text-[#4BB543]'
                      : 'bg-[#F3F3F3] text-[#444444] hover:bg-[#E7E7E7] dark:bg-[#333333] dark:text-[#CCCCCC]'
                  }`}
                >
                  {notificationsActive ? 'Attive' : 'Attiva'}
                </button>
              </div>
            </div>
            {iosNeedsHomeScreen && (
              <div className="mt-2.5 rounded-lg bg-[#FFF7ED] px-2.5 py-2 text-[11px] text-[#9A3412] dark:bg-[#431407]/40 dark:text-[#FDBA74]">
                Su iOS/iPadOS le notifiche PWA richiedono l’installazione: tocca <strong>Condividi</strong> →{' '}
                <strong>Aggiungi a schermata Home</strong> e apri l’app da lì.
              </div>
            )}
            {permission === 'denied' && !iosNeedsHomeScreen && (
              <div className="mt-2.5 rounded-lg bg-[#FEF2F2] px-2.5 py-2 text-[11px] text-[#B91C1C] dark:bg-[#450A0A]/40 dark:text-[#FCA5A5]">
                Permesso notifiche bloccato dal browser: riabilitalo nelle impostazioni del sito o del dispositivo.
              </div>
            )}
          </div>

          {/* Suoni ed effetti */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[#EEEEEE] p-3.5 dark:border-[#333333]">
            <div className="flex items-start gap-3">
              {soundEnabled ? (
                <Volume2 className="mt-0.5 h-4 w-4 shrink-0 text-[#DC4C3E]" />
              ) : (
                <VolumeX className="mt-0.5 h-4 w-4 shrink-0 text-[#888888]" />
              )}
              <div>
                <div className="text-xs font-semibold">Suoni ed effetti</div>
                <div className="text-[11px] text-[#777777] dark:text-[#999999]">
                  Riproduce un suono al completamento delle attività e alla fine del timer Pomodoro (funziona anche offline).
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  unlockAudio();
                  playTaskCompleteSound(true);
                }}
                className="rounded-lg border border-[#E0E0E0] px-2.5 py-2 text-xs font-medium text-[#555555] hover:bg-[#F5F5F5] sm:py-1.5 dark:border-[#3A3A3A] dark:text-[#CCCCCC] dark:hover:bg-[#303030]"
              >
                Prova
              </button>
              <button
                type="button"
                onClick={handleToggleSound}
                className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors sm:py-1.5 ${
                  soundEnabled
                    ? 'bg-[#058527]/15 text-[#058527] dark:text-[#4BB543]'
                    : 'bg-[#F3F3F3] text-[#444444] hover:bg-[#E7E7E7] dark:bg-[#333333] dark:text-[#CCCCCC]'
                }`}
              >
                {soundEnabled ? 'Attivi' : 'Disattivati'}
              </button>
            </div>
          </div>

          {/* Backup JSON */}
          <div>
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-[#666666] uppercase dark:text-[#AAAAAA]">
              Backup e ripristino (IndexedDB → JSON)
            </h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={async () => {
                  await exportDatabaseToJson();
                  showToast({ message: 'Backup JSON esportato' });
                }}
                className="flex items-center justify-center gap-2 rounded-xl border border-[#E0E0E0] px-3 py-3 text-xs font-semibold hover:bg-[#F5F5F5] sm:py-2.5 dark:border-[#3A3A3A] dark:hover:bg-[#303030]"
              >
                <Download className="h-4 w-4 text-[#246FE0]" />
                Esporta backup JSON
              </button>

              <button
                type="button"
                disabled={importing}
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center justify-center gap-2 rounded-xl border border-[#E0E0E0] px-3 py-3 text-xs font-semibold hover:bg-[#F5F5F5] disabled:opacity-50 sm:py-2.5 dark:border-[#3A3A3A] dark:hover:bg-[#303030]"
              >
                <Upload className="h-4 w-4 text-[#DC4C3E]" />
                {importing ? 'Importazione...' : 'Importa da JSON'}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleImportFile}
                className="hidden"
              />
            </div>
          </div>

          {/* Ripristina esempi */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EEEEEE] pt-3 text-xs dark:border-[#333333]">
            <span className="text-[#777777] dark:text-[#999999]">
              {user
                ? 'Sincronizzato con il tuo account TaskFlow su Cloudflare D1.'
                : 'Tutti i dati restano salvati solo sul tuo dispositivo.'}
            </span>
            <button
              type="button"
              onClick={async () => {
                await seedSampleData();
                await updateSettings({ sampleDataDismissed: false });
                showToast({ message: 'Dati di esempio ripristinati' });
              }}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-medium text-[#666666] hover:bg-[#F2F2F2] sm:py-1.5 dark:text-[#AAAAAA] dark:hover:bg-[#333333]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Ripristina esempi
            </button>
          </div>
        </div>
      </div>
    </BottomSheet>
  );
};

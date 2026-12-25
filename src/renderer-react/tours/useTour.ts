import { useCallback, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { Tour as TourType, StepOptionsButton } from 'shepherd.js';
import { toast } from 'sonner';
import { useAuthStore } from '@/stores/auth.store';
import { useSettingsStore } from '@/stores/settings.store';
import { TOURS } from './tour-definitions';
import type { TourDefinition, TourStepDef } from './types';

/** The tours somebody has finished are kept on this device, like the theme. */
const storageKey = (userId: number | undefined) => `pharmasys-tours-${userId}`;

function readCompleted(userId: number | undefined): string[] {
  try {
    // Until somebody finishes one: the list that the whole shop used to share
    const shared = useSettingsStore.getState().getSetting('completed_tours', '[]');
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey(userId)) ?? shared);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function useTour() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const currentUser = useAuthStore((s) => s.currentUser);
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const [completed, setCompleted] = useState(() => readCompleted(currentUser?.id));
  const tourRef = useRef<TourType | null>(null);
  const startTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Check if user can see this tour/step based on role + permission */
  const canAccess = useCallback(
    (def: { requiredRole?: string[]; requiredPermission?: string }) => {
      if (!currentUser) return false;
      // Role check
      if (def.requiredRole && def.requiredRole.length > 0) {
        if (!def.requiredRole.includes(currentUser.role) && !isAdmin()) return false;
      }
      // Permission check
      if (def.requiredPermission) {
        if (!hasPermission(def.requiredPermission as any)) return false;
      }
      return true;
    },
    [currentUser, isAdmin, hasPermission]
  );

  /** Get tours available to the current user */
  const getAvailableTours = useCallback((): TourDefinition[] => {
    return TOURS.filter((tour) => canAccess(tour));
  }, [canAccess]);

  /** Check if a tour is completed */
  const isCompleted = useCallback((tourId: string) => completed.includes(tourId), [completed]);

  /** Nobody has seen a tour on this device yet under this name. */
  const isNewcomer = useCallback(
    () => localStorage.getItem(storageKey(currentUser?.id)) === null && completed.length === 0,
    [currentUser?.id, completed],
  );

  const saveCompleted = useCallback((tourIds: string[]) => {
    setCompleted(tourIds);
    try { localStorage.setItem(storageKey(currentUser?.id), JSON.stringify(tourIds)); } catch { /* ignore */ }
  }, [currentUser?.id]);

  /** Cancel any running tour */
  const cancelTour = useCallback(() => {
    if (startTimerRef.current) {
      clearTimeout(startTimerRef.current);
      startTimerRef.current = null;
    }
    if (tourRef.current) {
      // Shepherd v15: Tour has no destroy(); cancel() dismisses the tour and
      // tears down its step elements.
      tourRef.current.cancel();
      tourRef.current = null;
    }
  }, []);

  /** Start a specific tour */
  const startTour = useCallback(
    (tourId: string) => {
      // Cancel any existing tour
      cancelTour();

      const tourDef = TOURS.find((t) => t.id === tourId);
      if (!tourDef) return;

      // Filter steps by role/permission
      const filteredSteps = tourDef.steps.filter((step) => canAccess(step));
      if (filteredSteps.length === 0) return;

      // Navigate to the tour's page
      navigate(tourDef.route, { state: { tab: tourDef.tab } });

      // Small delay to let the page render
      const timer = setTimeout(async () => {
        const { default: Shepherd } = await import('shepherd.js');
        if (startTimerRef.current !== timer) return; // cancelled meanwhile
        startTimerRef.current = null;
        const totalSteps = filteredSteps.length;
        const isRtl = document.documentElement.dir === 'rtl';

        const tour = new Shepherd.Tour({
          useModalOverlay: true,
          defaultStepOptions: {
            scrollTo: { behavior: 'smooth', block: 'center' },
            cancelIcon: { enabled: true, label: t('Close') },
            classes: '',
          },
        });

        filteredSteps.forEach((stepDef: TourStepDef, index: number) => {
          const stepNum = index + 1;
          const isFirst = index === 0;
          const isLast = index === filteredSteps.length - 1;

          const buttons: StepOptionsButton[] = [];

          // Back button (not on first step)
          if (!isFirst) {
            buttons.push({
              text: t('Back'),
              action: () => tour.back(),
              classes: 'shepherd-button-secondary',
            });
          } else {
            // Skip button on first step
            buttons.push({
              text: t('Skip'),
              action: () => tour.cancel(),
              classes: 'shepherd-button-secondary',
            });
          }

          // Next / Done button
          buttons.push({
            text: isLast ? t('Done') : t('Next'),
            action: () => (isLast ? tour.complete() : tour.next()),
            classes: 'shepherd-button-primary',
          });

          const progressHtml = `
            <div class="shepherd-progress">
              <div class="shepherd-progress-bar">
                <div class="shepherd-progress-bar-fill" style="width: ${(stepNum / totalSteps) * 100}%"></div>
              </div>
              <span class="shepherd-progress-text">${stepNum} / ${totalSteps}</span>
            </div>
          `;

          tour.addStep({
            id: stepDef.id,
            title: t(stepDef.title),
            text: progressHtml + `<p>${t(stepDef.text)}</p>`,
            attachTo: stepDef.target
              ? { element: stepDef.target, on: (stepDef.position || 'auto') as any }
              : undefined,
            buttons: isRtl ? [...buttons].reverse() : buttons,
          });
        });

        tour.on('complete', () => {
          saveCompleted([...new Set([...readCompleted(currentUser?.id), tourId])]);
          toast.success(t('Tour completed!'));
          tourRef.current = null;
        });

        tour.on('cancel', () => {
          tourRef.current = null;
        });

        tourRef.current = tour;
        tour.start();
        saveCompleted(readCompleted(currentUser?.id)); // no newcomer any more
      }, 400);
      startTimerRef.current = timer;
    },
    [canAccess, cancelTour, currentUser?.id, navigate, t, saveCompleted]
  );

  /** Reset all completed tours */
  const resetAllTours = useCallback(() => {
    saveCompleted([]);
    toast.success(t('All tours have been reset'));
  }, [saveCompleted, t]);

  return useMemo(
    () => ({ startTour, cancelTour, getAvailableTours, isCompleted, isNewcomer, resetAllTours }),
    [startTour, cancelTour, getAvailableTours, isCompleted, isNewcomer, resetAllTours],
  );
}

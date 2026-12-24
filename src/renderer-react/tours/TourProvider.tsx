import { createContext, useContext, useEffect, useRef } from 'react';
import { useAuthStore } from '@/stores/auth.store';
import { useTour } from './useTour';

type TourContextType = ReturnType<typeof useTour>;

const TourContext = createContext<TourContextType | null>(null);

export function TourProvider({ children }: { children: React.ReactNode }) {
  const tour = useTour();
  const isFirstLaunch = useAuthStore((s) => s.isFirstLaunch);
  const latest = useRef(tour);
  latest.current = tour;

  // Destroy any active tour overlay when this provider unmounts (e.g., on logout)
  useEffect(() => () => latest.current.cancelTour(), []);

  // Auto-trigger welcome tour on first launch, once the page is fully rendered
  useEffect(() => {
    if (!isFirstLaunch || !latest.current.isNewcomer()) return;
    const timer = setTimeout(() => latest.current.startTour('welcome'), 1000);
    return () => clearTimeout(timer);
  }, [isFirstLaunch]);

  return (
    <TourContext.Provider value={tour}>
      {children}
    </TourContext.Provider>
  );
}

export function useTourContext(): TourContextType {
  const ctx = useContext(TourContext);
  if (!ctx) {
    throw new Error('useTourContext must be used within a TourProvider');
  }
  return ctx;
}

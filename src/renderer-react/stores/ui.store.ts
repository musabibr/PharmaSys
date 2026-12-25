import { create } from 'zustand';

type Theme = 'dark' | 'light';
type Density = 'auto' | 'comfort' | 'compact';

interface UiState {
  theme: Theme;
  density: Density;
  /** Only the icons of the menu, without the names. */
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
  setDensity: (density: Density) => void;
  cycleDensity: () => void;
  resolvedDensity: () => 'comfort' | 'compact';
}

const DENSITY_CYCLE: Density[] = ['auto', 'compact', 'comfort'];

export const useUiStore = create<UiState>((set, get) => ({
  theme: (localStorage.getItem('pharmasys-theme') as Theme) || 'light',

  density: (localStorage.getItem('pharmasys-density') as Density) || 'auto',

  // Earlier versions began small on most screens, so what they have kept isn't what somebody chose.
  sidebarCollapsed: localStorage.getItem('pharmasys-menu-small') === 'true',

  toggleSidebar: () => {
    const next = !get().sidebarCollapsed;
    localStorage.setItem('pharmasys-menu-small', String(next));
    set({ sidebarCollapsed: next });
  },

  toggleTheme: () => {
    const next = get().theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('pharmasys-theme', next);
    set({ theme: next });
  },

  setTheme: (theme) => {
    localStorage.setItem('pharmasys-theme', theme);
    set({ theme });
  },

  setDensity: (density) => {
    localStorage.setItem('pharmasys-density', density);
    set({ density });
  },

  cycleDensity: () => {
    const current = get().density;
    const idx = DENSITY_CYCLE.indexOf(current);
    const next = DENSITY_CYCLE[(idx + 1) % DENSITY_CYCLE.length];
    localStorage.setItem('pharmasys-density', next);
    set({ density: next });
  },

  resolvedDensity: () => {
    const d = get().density;
    if (d === 'auto') {
      return typeof window !== 'undefined' && window.innerHeight <= 800
        ? 'compact'
        : 'comfort';
    }
    return d;
  },
}));

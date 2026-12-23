import { create } from "zustand";

/**
 * Small UI-only store (zustand): transient shell state that is not server
 * state (that lives in TanStack Query) and not URL state (TanStack Router).
 */
interface UiState {
  sidebarOpen: boolean;
  paletteOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  setPaletteOpen: (open: boolean) => void;
  togglePalette: () => void;
}

export const useUiStore = create<UiState>()((set) => ({
  sidebarOpen: false,
  paletteOpen: false,
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  togglePalette: () => set((state) => ({ paletteOpen: !state.paletteOpen })),
}));

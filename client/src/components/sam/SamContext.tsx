import { createContext, useContext } from 'react';

export interface SamControls {
  isOpen: boolean;
  open: (opts?: { tour?: boolean }) => void;
  close: () => void;
}

export const SamContext = createContext<SamControls>({ isOpen: false, open: () => {}, close: () => {} });
export const useSam = () => useContext(SamContext);

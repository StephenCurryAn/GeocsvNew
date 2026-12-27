import { createContext, useContext } from 'react';
export type Member = { id: string; name: string | null; admin?: boolean; canSetup?: boolean };
export const Identity = createContext<Member>({ id: '', name: null });
export const useMember = () => useContext(Identity);

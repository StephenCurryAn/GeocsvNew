import { createContext, useContext } from 'react';
export type Member = { id: string; name: string | null };
export const Identity = createContext<Member>({ id: '', name: null });
export const useMember = () => useContext(Identity);

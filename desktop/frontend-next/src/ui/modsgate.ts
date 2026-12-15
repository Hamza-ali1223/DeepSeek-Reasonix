import type { SessionStatus } from "../port/session";

/** Mod settings stay hidden from UI surfaces and search until the kernel
 *  reports modsAvailable: true on session status (and modsSettings().available). */
export const modsShown = (status: SessionStatus | null | undefined): boolean => status?.modsAvailable === true;

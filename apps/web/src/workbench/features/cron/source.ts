import { createContext, useContext } from "react";

export const CronSourceNavigation = createContext<((runId: string) => void) | undefined>(undefined);
export const useCronSourceNavigation = () => useContext(CronSourceNavigation);

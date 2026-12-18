import { createContext, useContext } from "react";

import type { BusinessSummary } from "@/lib/queries";

export const BusinessContext = createContext<BusinessSummary | null>(null);

export function useBusiness(): BusinessSummary {
  const business = useContext(BusinessContext);
  if (!business) {
    throw new Error("useBusiness must be used inside the signed-in app shell");
  }
  return business;
}

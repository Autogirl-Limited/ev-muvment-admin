import type { Metadata } from "next";

import { PaymentHoldsPage } from "@/components/payment-holds/payment-holds-page";

export const metadata: Metadata = { title: "Payment holds" };

export default function Page() {
  return <PaymentHoldsPage />;
}

import type { Metadata } from "next";

import { RidesPage } from "@/components/rides/rides-page";

export const metadata: Metadata = { title: "Rides" };

export default function Page() {
  return <RidesPage />;
}

import type { Metadata } from "next";

import { DriverRidesPage } from "@/components/rides/driver-rides-page";

export const metadata: Metadata = { title: "Driver rides" };

export default async function Page({ params }: PageProps<"/rides/drivers/[key]">) {
  const { key } = await params;
  return <DriverRidesPage driverKey={decodeURIComponent(key)} />;
}

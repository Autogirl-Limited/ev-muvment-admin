import type { Metadata } from "next";

import { BoltVarianceReportPage } from "@/components/configurations/bolt-variance-report-page";

export const metadata: Metadata = { title: "Bolt variance report" };

export default function Page() {
  return <BoltVarianceReportPage />;
}

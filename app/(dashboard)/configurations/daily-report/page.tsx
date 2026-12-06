import type { Metadata } from "next";

import { DailyReportPage } from "@/components/configurations/daily-report-page";

export const metadata: Metadata = { title: "Daily payment report" };

export default function Page() {
  return <DailyReportPage />;
}

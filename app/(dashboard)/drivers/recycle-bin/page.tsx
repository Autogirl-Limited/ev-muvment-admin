import type { Metadata } from "next";

import { RecycleBinPage } from "@/components/people/recycle-bin-page";

export const metadata: Metadata = { title: "Recycle bin" };

export default function Page() {
  return <RecycleBinPage />;
}

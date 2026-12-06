import type { Metadata } from "next";

import { BoltVariancePage } from "@/components/bolt-variance/bolt-variance-page";

export const metadata: Metadata = { title: "Bolt vs DVA" };

export default function Page() {
  return <BoltVariancePage />;
}

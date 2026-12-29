import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HostelFlow — Multi-Tenant Hostel & PG Management System",
  description:
    "Manage beds, residents, KYC, monthly billing, deposits, complaints, leaves, gate logs, and multi-hostel reports in one system.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}

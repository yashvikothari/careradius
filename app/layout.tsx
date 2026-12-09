import type { ReactNode } from "react";
import "./globals.css";

export const metadata = {
  title: "Care Radius",
  description: "Check whether a home's daily care routes survive a failure, using synthetic sample data or a live route check.",
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

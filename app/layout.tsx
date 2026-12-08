import type { ReactNode } from "react";

export const metadata = {
  title: "Care Radius",
  description: "Care Radius resilience engine",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

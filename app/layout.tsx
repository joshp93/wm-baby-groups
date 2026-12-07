import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "West Midlands Baby Groups",
  description:
    "Map of baby and toddler groups, classes and drop-ins across Birmingham, Coventry, Dudley, Sandwell, Solihull, Walsall and Wolverhampton.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-GB" className="h-full antialiased">
      <body className="h-full">{children}</body>
    </html>
  );
}

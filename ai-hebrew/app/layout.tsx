import type { Metadata } from "next";
import "./globals.css";
import { Inter, Heebo } from "next/font/google";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const heebo = Heebo({ subsets: ["hebrew"], weight: ["400", "500", "700"], variable: "--font-heebo" });

export const metadata: Metadata = {
  title: "HebrewAI Mentor",
  description: "Learn Hebrew through AI conversation and smart flashcards",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${heebo.variable}`}>
      <body className="min-h-screen bg-background text-foreground antialiased">{children}</body>
    </html>
  );
}

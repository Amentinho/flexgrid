import "./globals.css";

export const metadata = {
  title: "FLEXGRID — energy flexibility market",
  description: "AI agents sell energy flexibility to the grid in Spain. Settled on Hedera, named with ENS. Delivery is simulated.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

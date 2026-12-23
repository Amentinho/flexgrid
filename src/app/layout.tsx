import "./globals.css";

export const metadata =
  process.env.NEXT_PUBLIC_PRODUCT === "stellar"
    ? {
        title: "FLEXGRID on Stellar — paid for using less at peak time",
        description: "Homes are paid for pausing devices at peak time. Settled on Stellar testnet against meter-signed readings. Meters are simulated.",
      }
    : {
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

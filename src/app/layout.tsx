export const metadata = {
  title: "FLEXGRID — energy flexibility market",
  description: "AI agents bid to shift energy demand; settled on Hedera, identified with ENS.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

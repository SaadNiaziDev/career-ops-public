import localFont from "next/font/local";

export const robotoFlex = localFont({
  src: [
    { path: "../../../fonts/dm-sans-latin.woff2", weight: "100 900", style: "normal" },
    { path: "../../../fonts/dm-sans-latin-ext.woff2", weight: "100 900", style: "normal" },
  ],
  variable: "--font-roboto-flex",
  display: "swap",
});

export const robotoMono = localFont({
  src: [
    { path: "../../../fonts/space-grotesk-latin.woff2", weight: "300 700", style: "normal" },
    { path: "../../../fonts/space-grotesk-latin-ext.woff2", weight: "300 700", style: "normal" },
  ],
  variable: "--font-roboto-mono",
  display: "swap",
});

export const instrumentSerif = robotoFlex;
export const instrumentSerifItalic = robotoFlex;

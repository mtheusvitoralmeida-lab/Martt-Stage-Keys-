import { type PropsWithChildren } from "react";
import { ScrollViewStyleReset } from "expo-router/html";

/** Metadados exclusivos da versão web instalável; não é usado pelo Android/iOS. */
export default function RootHtml({ children }: PropsWithChildren) {
  return (
    <html lang="pt-BR">
      <head>
        <meta charSet="utf-8" />
        <meta name="theme-color" content="#102417" />
        <meta name="application-name" content="Martt Stage Keys" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="Martt Stage Keys" />
        <link rel="manifest" href="/manifest.webmanifest" />
      </head>
      <body>
        <ScrollViewStyleReset />
        {children}
      </body>
    </html>
  );
}

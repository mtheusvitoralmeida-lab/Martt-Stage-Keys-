import "dotenv/config";
import express from "express";
import { createServer } from "http";
import path from "path";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerStorageProxy } from "./storageProxy";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { createCorsMiddleware } from "./cors";
import { clearLegacySessionCookie } from "./cookies";

async function startServer() {
  const app = express();
  const server = createServer(app);

  app.use(createCorsMiddleware());
  app.use(clearLegacySessionCookie());

  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  // Recursos web instaláveis; não participam do bundle nem do caminho Android.
  app.use(express.static(path.resolve(process.cwd(), "public"), { index: false }));
  app.get("/soundfonts/GeneralUser-GS.sf2", (_req, res) => {
    res.sendFile(path.resolve(process.cwd(), "engine/assets/soundfonts/GeneralUser-GS.sf2"));
  });

  // A workstation web é um bundle autocontido. Servi-lo na raiz torna o
  // endereço publicado utilizável em desktop e celular, além do Expo Preview.
  const engineHtml = path.resolve(process.cwd(), "assets/engine/martt-stage.html");
  app.get(["/", "/index.html"], (_req, res) => {
    res.sendFile(engineHtml);
  });

  registerStorageProxy(app);
  registerOAuthRoutes(app);

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, timestamp: Date.now() });
  });

  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    }),
  );

  const port = parseInt(process.env.PORT || "3000");
  server.listen(port, () => {
    console.log("[api] server listening");
  });
}

startServer().catch(() => {
  console.error("[api] server failed to start");
});

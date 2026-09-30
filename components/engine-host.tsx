/**
 * Hospeda o motor do MARTT STAGE KEYS em um WebView (Android/iOS).
 * A página é carregada de uma string com baseUrl https/localhost para que o
 * WebView seja um contexto seguro — requisito do AudioWorklet e do microfone.
 *
 * O WebView é memoizado com props estáveis: se o host re-renderizasse com um
 * novo objeto `source`, o WebView recarregaria a página e o motor perderia o
 * estado (biblioteca, áudio iniciado, presets em edição).
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import { ENGINE_HTML } from "@/lib/engine/engine-html";
import { handleHostRequest, type HostRequest } from "@/lib/native/host";

/**
 * A base precisa ser uma origem segura e com armazenamento disponível:
 * `https://localhost` dá contexto seguro (AudioWorklet, microfone) e mantém
 * localStorage/IndexedDB funcionando no WebView das duas plataformas.
 */
const BASE_URL = "https://localhost/";

interface EngineWebViewProps {
  webRef: React.RefObject<WebView | null>;
  onMessage: (event: WebViewMessageEvent) => void;
  onReady: () => void;
}

const EngineWebView = memo(function EngineWebView({
  webRef,
  onMessage,
  onReady,
}: EngineWebViewProps) {
  const source = useMemo(() => ({ html: ENGINE_HTML, baseUrl: BASE_URL }), []);
  const handleError = useCallback(() => onReady(), [onReady]);
  return (
    <WebView
      ref={webRef}
      source={source}
      originWhitelist={["*"]}
      javaScriptEnabled
      domStorageEnabled
      allowFileAccess
      allowFileAccessFromFileURLs
      allowUniversalAccessFromFileURLs
      mediaPlaybackRequiresUserAction={false}
      allowsInlineMediaPlayback
      mediaCapturePermissionGrantType="grant"
      androidLayerType="hardware"
      setBuiltInZoomControls={false}
      overScrollMode="never"
      bounces={false}
      scrollEnabled={false}
      style={styles.web}
      containerStyle={styles.web}
      onMessage={onMessage}
      onError={handleError}
      onLoadEnd={handleError}
    />
  );
});

export function EngineHost() {
  const webRef = useRef<WebView>(null);
  const [booting, setBooting] = useState(true);
  const ready = useCallback(() => setBooting(false), []);

  const onMessage = useCallback(async (event: WebViewMessageEvent) => {
    let request: HostRequest;
    try {
      request = JSON.parse(event.nativeEvent.data) as HostRequest;
    } catch {
      return;
    }
    if (!request || request.source === "martt-host") return;

    if (request.type === "engine-ready") {
      setBooting(false);
      return;
    }

    const response = await handleHostRequest(request);
    const payload = JSON.stringify(JSON.stringify(response));
    webRef.current?.injectJavaScript(
      `window.__marttHost && window.__marttHost(${payload}); true;`,
    );
  }, []);

  // mantém a tela ligada enquanto o instrumento está aberto
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const keepAwake = await import("expo-keep-awake");
        if (active) keepAwake.activateKeepAwakeAsync?.("martt-stage");
      } catch {
        /* opcional */
      }
    })();
    return () => {
      active = false;
      void import("expo-keep-awake")
        .then((m) => m.deactivateKeepAwake?.("martt-stage"))
        .catch(() => undefined);
    };
  }, []);

  return (
    <View style={styles.root}>
      <EngineWebView webRef={webRef} onMessage={onMessage} onReady={ready} />
      {booting ? (
        <View style={styles.splash} pointerEvents="none">
          <Text style={styles.splashTitle}>MARTT STAGE KEYS</Text>
          <ActivityIndicator color="#7CFF9B" />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#07090A" },
  web: { flex: 1, backgroundColor: "#07090A" },
  splash: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    backgroundColor: "#07090A",
  },
  splashTitle: {
    color: "#7CFF9B",
    fontSize: 15,
    letterSpacing: 4,
    fontWeight: "700",
  },
});

/**
 * Versão web: o motor roda em um iframe com srcdoc (mesma origem do app, o que
 * garante contexto seguro para AudioWorklet e microfone).
 *
 * O iframe é criado uma única vez de forma imperativa: se o React o
 * re-renderizasse (por exemplo ao esconder a tela de abertura), o srcdoc seria
 * reaplicado, a página recarregaria e o motor perderia o estado — inclusive a
 * biblioteca carregada e o áudio já iniciado.
 */

import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { ENGINE_HTML } from "@/lib/engine/engine-html";

const FRAME_STYLE: Partial<CSSStyleDeclaration> = {
  border: "none",
  width: "100%",
  height: "100%",
  display: "block",
  backgroundColor: "#07090A",
};

export function EngineHost() {
  const holder = useRef<HTMLDivElement | null>(null);
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    const host = holder.current;
    if (!host) return;
    let frame = host.querySelector("iframe");
    if (!frame) {
      frame = document.createElement("iframe");
      frame.title = "MARTT STAGE KEYS";
      frame.setAttribute("allow", "microphone; autoplay; midi; fullscreen");
      frame.setAttribute("srcdoc", ENGINE_HTML);
      Object.assign(frame.style, FRAME_STYLE);
      host.appendChild(frame);
    }
    const timer = setTimeout(() => setBooting(false), 2500);
    return () => clearTimeout(timer);
  }, []);

  return (
    <View style={styles.root}>
      <div ref={holder} style={{ width: "100%", height: "100%" }} />
      {booting ? (
        <View style={styles.splash} pointerEvents="none">
          <Text style={styles.splashTitle}>MARTT STAGE KEYS</Text>
          <Text style={styles.splashSub}>iniciando engine…</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#07090A" },
  splash: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    backgroundColor: "#07090A",
  },
  splashTitle: { color: "#7CFF9B", fontSize: 15, letterSpacing: 4, fontWeight: "700" },
  splashSub: { color: "#3FA05E", fontSize: 10, letterSpacing: 2 },
});

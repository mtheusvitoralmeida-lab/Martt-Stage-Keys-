import { StatusBar } from "expo-status-bar";
import { StyleSheet, View } from "react-native";

import { EngineHost } from "@/components/engine-host";

/**
 * MARTT STAGE KEYS — tela única em tela cheia.
 * O instrumento inteiro vive dentro do host do motor (WebView no nativo,
 * iframe na web), em modo retrato por padrão e adaptável a tablet/desktop.
 */
export default function WorkstationScreen() {
  return (
    <View style={styles.root}>
      <StatusBar style="light" hidden />
      <EngineHost />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#07090A" },
});

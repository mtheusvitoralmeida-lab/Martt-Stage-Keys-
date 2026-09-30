import { Tabs } from "expo-router";

/**
 * O MARTT STAGE KEYS usa uma tela única em tela cheia (a navegação interna do
 * instrumento é feita pelas abas KEYS/MIXER/FX/SOUND/PRESET/MIDI/ZONES), por
 * isso a barra de abas do starter fica oculta.
 */
export default function TabLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: { display: "none" },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "MARTT STAGE KEYS" }} />
    </Tabs>
  );
}

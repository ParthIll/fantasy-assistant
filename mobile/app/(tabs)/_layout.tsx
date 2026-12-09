import { Ionicons } from "@expo/vector-icons";
import { Link, Tabs } from "expo-router";
import { Pressable } from "react-native";
import { C } from "../../src/theme";

type Icon = keyof typeof Ionicons.glyphMap;
const icon = (name: Icon) => ({ color, size }: { color: any; size: number }) => <Ionicons name={name} color={color} size={size} />;

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: C.bg },
        headerTintColor: C.text,
        headerTitleStyle: { fontWeight: "800" },
        tabBarStyle: { backgroundColor: C.card, borderTopColor: C.line },
        tabBarActiveTintColor: C.accent,
        tabBarInactiveTintColor: C.faint,
        headerRight: () => (
          <Link href="/settings" asChild>
            <Pressable hitSlop={12} style={{ marginRight: 16 }}>
              <Ionicons name="settings-outline" size={22} color={C.sub} />
            </Pressable>
          </Link>
        ),
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Home", tabBarIcon: icon("home-outline") }} />
      <Tabs.Screen name="team" options={{ title: "My Team", tabBarIcon: icon("shirt-outline") }} />
      <Tabs.Screen name="rankings" options={{ title: "Rankings", tabBarIcon: icon("podium-outline") }} />
      <Tabs.Screen name="waivers" options={{ title: "Waivers", tabBarIcon: icon("add-circle-outline") }} />
      <Tabs.Screen name="chat" options={{ title: "Ask", tabBarIcon: icon("chatbubble-ellipses-outline") }} />
    </Tabs>
  );
}

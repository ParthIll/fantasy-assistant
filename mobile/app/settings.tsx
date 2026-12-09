// Settings: your server address and app password (kept in the keychain), which
// league the app looks at, and connecting Yahoo.
import { Stack } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { api, call, clearConn, loadConn, saveConn, type League, type Overview } from "../src/api";
import { C, font, space } from "../src/theme";
import { Button, Card, Screen } from "../src/ui";

export default function Settings() {
  const [url, setUrl] = useState("");
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leagues, setLeagues] = useState<League[] | null>(null);
  const [yahoo, setYahoo] = useState<{ configured: boolean; connected: boolean } | null>(null);
  const [code, setCode] = useState("");
  const [manual, setManual] = useState(false);

  async function refresh() {
    api.leagues().then((r) => setLeagues(r.leagues)).catch(() => setLeagues(null));
    api.yahooStatus().then(setYahoo).catch(() => setYahoo(null));
  }

  useEffect(() => {
    loadConn().then((c) => {
      if (c) {
        setUrl(c.url);
        setPassword(c.password);
        refresh();
      }
    });
  }, []);

  return (
    <Screen>
      <Stack.Screen options={{ title: "Settings" }} />
      <Card title="Your server">
        <Text style={font.sub}>The address of your fantasy-assistant server and the app password you set there (APP_PASSWORD). They're stored in this phone's keychain.</Text>
        <Field value={url} onChange={setUrl} placeholder="https://your-app.onrender.com" />
        <Field value={password} onChange={setPassword} placeholder="App password" secure />
        <Button
          label="Save and test"
          busy={busy}
          onPress={async () => {
            setBusy(true);
            setStatus(null);
            try {
              const c = { url, password };
              const o = await call<Overview>("/api/overview", undefined, { url: url.trim().replace(/\/+$/, ""), password });
              await saveConn(c);
              setStatus(`Connected to ${o.league.name}.`);
              refresh();
            } catch (e: any) {
              setStatus(e.message);
            } finally {
              setBusy(false);
            }
          }}
        />
        {status ? <Text style={font.sub}>{status}</Text> : null}
      </Card>

      {leagues && leagues.length > 1 ? (
        <Card title="League">
          {leagues.map((l) => (
            <Pressable
              key={l.id}
              onPress={() => api.selectLeague(l.id).then((r) => setLeagues(r.leagues))}
              style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: space(2) }}
            >
              <Text style={font.body}>{l.label}</Text>
              {l.active ? <Text style={{ color: C.accent, fontWeight: "800" }}>✓</Text> : null}
            </Pressable>
          ))}
        </Card>
      ) : null}

      {yahoo?.configured ? (
        <Card title="Yahoo">
          <Text style={font.body}>{yahoo.connected ? "Connected." : "Not connected yet."}</Text>
          <Button
            label={yahoo.connected ? "Reconnect Yahoo" : "Connect Yahoo"}
            kind={yahoo.connected ? "ghost" : "primary"}
            onPress={async () => {
              try {
                const r = await api.yahooConnect();
                setManual(r.manualCode);
                await WebBrowser.openBrowserAsync(r.url);
                refresh();
              } catch (e: any) {
                setStatus(e.message);
              }
            }}
          />
          {manual ? (
            <View style={{ gap: space(2) }}>
              <Text style={font.sub}>After you allow access, Yahoo shows a code. Paste it here.</Text>
              <Field value={code} onChange={setCode} placeholder="Yahoo code" />
              <Button
                label="Finish connecting"
                disabled={!code.trim()}
                onPress={async () => {
                  try {
                    const r = await api.yahooCode(code.trim());
                    setStatus(r.connected ? "Yahoo is connected." : "That code didn't work. Try connecting again.");
                    setCode("");
                    refresh();
                  } catch (e: any) {
                    setStatus(e.message);
                  }
                }}
              />
            </View>
          ) : null}
        </Card>
      ) : null}

      <Button
        label="Forget this server"
        kind="ghost"
        onPress={async () => {
          await clearConn();
          setUrl("");
          setPassword("");
          setLeagues(null);
          setYahoo(null);
          setStatus("Removed from this phone.");
        }}
      />
    </Screen>
  );
}

function Field({ value, onChange, placeholder, secure }: { value: string; onChange: (v: string) => void; placeholder: string; secure?: boolean }) {
  return (
    <TextInput
      value={value}
      onChangeText={onChange}
      placeholder={placeholder}
      placeholderTextColor={C.faint}
      secureTextEntry={secure}
      autoCapitalize="none"
      autoCorrect={false}
      style={{ color: C.text, backgroundColor: C.cardHi, borderRadius: 10, padding: space(3), fontSize: 15 }}
    />
  );
}

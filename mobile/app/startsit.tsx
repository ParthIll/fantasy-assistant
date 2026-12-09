// Start/sit: pick 2 to 4 players and see them ranked for this week.
import { Stack } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { api, type PlayerRow } from "../src/api";
import { C, font, space } from "../src/theme";
import { Button, Card, ErrorBox, PlayerLine, Screen } from "../src/ui";

type Found = PlayerRow & { ownedBy: string | null; mine: boolean };

export default function StartSit() {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  const [picked, setPicked] = useState<Found[]>([]);
  const [result, setResult] = useState<{ week: number; coinFlip: boolean; ranked: PlayerRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) return setFound([]);
    const t = setTimeout(() => {
      api
        .search(q.trim())
        .then((r) => setFound(r.players.slice(0, 8)))
        .catch((e) => setError(e.message));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const max = result ? Math.max(1, ...result.ranked.map((p) => p.proj ?? 0)) : 1;
  return (
    <Screen>
      <Stack.Screen options={{ title: "Who do I start?" }} />
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder="Search a player"
        placeholderTextColor={C.faint}
        autoCorrect={false}
        style={{ color: C.text, backgroundColor: C.card, borderRadius: 12, padding: space(3), fontSize: 15 }}
      />
      {found.length ? (
        <Card>
          {found.map((p) => (
            <PlayerLine
              key={p.id}
              p={p}
              onPress={() => {
                if (picked.length < 4 && !picked.some((x) => x.id === p.id)) setPicked([...picked, p]);
                setQ("");
                setResult(null);
              }}
              right={<Text style={font.sub}>{p.mine ? "Yours" : p.ownedBy ?? "FA"}</Text>}
            />
          ))}
        </Card>
      ) : null}
      <Card title={`Comparing ${picked.length} of 4`}>
        {picked.length === 0 ? <Text style={font.sub}>Add two to four players.</Text> : null}
        {picked.map((p) => (
          <View key={p.id} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={font.body}>
              {p.name} <Text style={font.sub}>{p.pos}</Text>
            </Text>
            <Pressable onPress={() => (setPicked(picked.filter((x) => x.id !== p.id)), setResult(null))}>
              <Text style={{ color: C.bad, fontWeight: "700" }}>Remove</Text>
            </Pressable>
          </View>
        ))}
        <Button
          label="Compare"
          disabled={picked.length < 2}
          busy={busy}
          onPress={async () => {
            setBusy(true);
            setError(null);
            try {
              setResult(await api.startSit(picked.map((p) => p.name)));
            } catch (e: any) {
              setError(e.message);
            } finally {
              setBusy(false);
            }
          }}
        />
      </Card>
      {error ? <ErrorBox message={error} /> : null}
      {result ? (
        <Card title={`Week ${result.week}`}>
          <Text style={font.h2}>
            Start <Text style={{ color: C.accent }}>{result.ranked[0]?.name}</Text>
          </Text>
          {result.coinFlip ? <Text style={font.sub}>It's close. Go with the one whose game you trust more.</Text> : null}
          {result.ranked.map((p, i) => (
            <PlayerLine key={p.id} p={p} max={max} left={<Text style={[font.num, { width: 20, color: i === 0 ? C.accent : C.sub }]}>{i + 1}</Text>} />
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}

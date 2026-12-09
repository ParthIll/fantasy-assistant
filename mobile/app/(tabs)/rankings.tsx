// Weekly rankings by position, from the server's projections for your league's scoring.
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { api } from "../../src/api";
import { C, font, space } from "../../src/theme";
import { Card, ErrorBox, Loading, PlayerLine, Screen, Segmented, useData } from "../../src/ui";

const POSITIONS = ["QB", "RB", "WR", "TE"] as const;
type Pos = (typeof POSITIONS)[number];

export default function Rankings() {
  const [pos, setPos] = useState<Pos>("RB");
  const [faOnly, setFaOnly] = useState(false);
  const { data, error, loading, reload } = useData(() => api.rankings(pos, { fa: faOnly }), [pos, faOnly]);
  const max = data ? Math.max(1, ...data.rows.map((r) => r.proj ?? 0)) : 1;
  return (
    <Screen onRefresh={reload} refreshing={loading && !!data}>
      <Segmented value={pos} options={[...POSITIONS]} onChange={setPos} />
      <View style={{ flexDirection: "row", gap: space(2) }}>
        <Toggle label="All players" on={!faOnly} onPress={() => setFaOnly(false)} />
        <Toggle label="Free agents" on={faOnly} onPress={() => setFaOnly(true)} />
      </View>
      {loading && !data ? <Loading /> : null}
      {error ? <ErrorBox message={error} onRetry={reload} /> : null}
      {data && !data.projections ? <Text style={font.sub}>Projections are still loading on the server.</Text> : null}
      {data ? (
        <Card title={`Week ${data.week} ${data.pos}`}>
          {data.rows.map((r) => (
            <PlayerLine
              key={r.id}
              p={r}
              max={max}
              left={<Text style={[font.num, { width: 26, color: C.sub }]}>{r.rank}</Text>}
              right={
                <View style={{ alignItems: "flex-end", gap: 2 }}>
                  <Text style={font.num}>{r.proj?.toFixed(1) ?? "–"}</Text>
                  <Text style={[font.tiny, { color: r.owner === "you" ? C.accent : r.owner === "FA" ? C.link : C.faint }]} numberOfLines={1}>
                    {r.owner === "you" ? "YOURS" : r.owner === "FA" ? "FREE AGENT" : r.owner.toUpperCase().slice(0, 12)}
                  </Text>
                </View>
              }
            />
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}

function Toggle({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20, borderWidth: 1, borderColor: on ? C.accent : C.line, backgroundColor: on ? C.accentDim : "transparent" }}
    >
      <Text style={{ color: on ? C.text : C.sub, fontWeight: "600", fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

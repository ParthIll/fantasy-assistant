// Home: where my week stands at a glance, and the tools one tap away.
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { api } from "../../src/api";
import { C, font, space } from "../../src/theme";
import { Button, Card, ConfirmCard, ErrorBox, Loading, Screen, useData } from "../../src/ui";

export default function Home() {
  const router = useRouter();
  const { data, error, loading, reload } = useData(() => api.overview());
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useFocusEffect(useCallback(() => void reload(), [reload]));

  if (error && /Settings/.test(error))
    return (
      <Screen>
        <Card title="Welcome">
          <Text style={font.body}>Connect this app to your fantasy-assistant server to get started.</Text>
          <Button label="Open Settings" onPress={() => router.push("/settings")} />
        </Card>
      </Screen>
    );

  return (
    <Screen onRefresh={reload} refreshing={loading && !!data}>
      {loading && !data ? <Loading /> : null}
      {error ? <ErrorBox message={error} onRetry={reload} /> : null}
      {data ? (
        <>
          <View style={{ gap: 2 }}>
            <Text style={font.tiny}>
              {data.platform.toUpperCase()} · WEEK {data.league.week} · {data.league.scoring.replace("_", " ").toUpperCase()}
            </Text>
            <Text style={font.h1}>{data.team?.name ?? data.league.name}</Text>
            {data.team ? (
              <Text style={font.sub}>
                {data.team.record}
                {data.team.rank ? ` · ${ordinal(data.team.rank)} of ${data.league.teams}` : ""}
                {data.team.faab != null ? ` · $${data.team.faab} FAAB` : ""}
              </Text>
            ) : null}
          </View>

          {data.pending ? <ConfirmCard pending={data.pending} onDone={(r) => (setMsg(r), reload())} /> : null}
          {msg ? (
            <Card>
              <Text style={font.body}>{msg}</Text>
            </Card>
          ) : null}

          {data.matchup ? (
            <Card title={`Week ${data.matchup.week} matchup`}>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Score label="You" pts={data.matchup.me} lead={data.matchup.me >= (data.matchup.them ?? 0)} />
                <Text style={[font.sub, { marginHorizontal: space(3) }]}>vs</Text>
                <Score label={data.matchup.opponent ?? "Opponent"} pts={data.matchup.them ?? 0} lead={(data.matchup.them ?? 0) > data.matchup.me} />
              </View>
            </Card>
          ) : null}

          {data.lineup ? (
            <Card title="Lineup check" right={<Health ok={!data.lineup.swaps && !data.lineup.problems.length} />}>
              {data.lineup.problems.map((p) => (
                <Text key={p} style={[font.body, { color: C.bad }]}>
                  {p}
                </Text>
              ))}
              {data.lineup.swaps ? (
                <>
                  <Text style={font.body}>
                    {data.lineup.swaps} swap{data.lineup.swaps > 1 ? "s" : ""} would add {(data.lineup.best - data.lineup.projected).toFixed(1)} projected points.
                  </Text>
                  <Button
                    label={data.canSubmitMoves ? "Fix my lineup" : "See the fix"}
                    busy={busy}
                    onPress={async () => {
                      if (!data.canSubmitMoves) return router.push("/team");
                      setBusy(true);
                      try {
                        const r = await api.proposeLineup();
                        setMsg(r.pending ? null : r.reply);
                        reload();
                      } catch (e: any) {
                        setMsg(e.message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  />
                </>
              ) : (
                <Text style={font.sub}>Best projected lineup is in: {data.lineup.projected.toFixed(1)} pts.</Text>
              )}
            </Card>
          ) : !data.projections ? (
            <Card title="Lineup check">
              <Text style={font.sub}>Projections are still loading on the server. Pull to refresh in a minute.</Text>
            </Card>
          ) : null}

          <View style={{ flexDirection: "row", gap: space(3) }}>
            <Tile icon="swap-vertical" label="Start / Sit" onPress={() => router.push("/startsit")} />
            <Tile icon="git-compare-outline" label="Trade Analyzer" onPress={() => router.push("/trade")} />
          </View>
          <View style={{ flexDirection: "row", gap: space(3) }}>
            <Tile icon="add-circle-outline" label="Waiver Picks" onPress={() => router.push("/waivers")} />
            <Tile icon="chatbubble-ellipses-outline" label="Ask anything" onPress={() => router.push("/chat")} />
          </View>

          {!data.canSubmitMoves ? (
            <Text style={font.sub}>
              {data.platform === "espn" ? "ESPN" : "Sleeper"} doesn't let apps make moves, so confirmed moves open in its app for you to finish.
            </Text>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

function Score({ label, pts, lead }: { label: string; pts: number; lead: boolean }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={font.sub} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[font.h1, { color: lead ? C.accent : C.text }]}>{pts.toFixed(1)}</Text>
    </View>
  );
}

function Health({ ok }: { ok: boolean }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Ionicons name={ok ? "checkmark-circle" : "alert-circle"} size={16} color={ok ? C.good : C.warn} />
      <Text style={[font.tiny, { color: ok ? C.good : C.warn }]}>{ok ? "SET" : "NEEDS A LOOK"}</Text>
    </View>
  );
}

function Tile({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [{ flex: 1, opacity: pressed ? 0.7 : 1 }]}>
      <Card style={{ alignItems: "flex-start", gap: space(2) }}>
        <Ionicons name={icon} size={22} color={C.accent} />
        <Text style={font.h3}>{label}</Text>
      </Card>
    </Pressable>
  );
}

const ordinal = (n: number) => `${n}${["th", "st", "nd", "rd"][n % 100 >= 11 && n % 100 <= 13 ? 0 : Math.min(n % 10, 4) % 4] ?? "th"}`;

// My Team: roster with this week's projections, and the lineup optimizer.
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { api, type PendingMove } from "../../src/api";
import { C, font } from "../../src/theme";
import { Button, Card, ConfirmCard, ErrorBox, Loading, PlayerLine, Screen, Segmented, useData } from "../../src/ui";

type View_ = "Roster" | "Best lineup";

export default function Team() {
  const [tab, setTab] = useState<View_>("Roster");
  const team = useData(() => api.team());
  const lineup = useData(() => api.lineup());
  const [pending, setPending] = useState<PendingMove | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reload = () => (team.reload(), lineup.reload());
  useFocusEffect(useCallback(() => void reload(), []));

  const t = team.data;
  const max = t ? Math.max(1, ...[...t.starters, ...t.bench].map((p) => p.proj ?? 0)) : 1;
  const l = lineup.data;

  return (
    <Screen onRefresh={reload} refreshing={(team.loading && !!t) || (lineup.loading && !!l)}>
      <Segmented value={tab} options={["Roster", "Best lineup"]} onChange={setTab} />
      {pending ? <ConfirmCard pending={pending} onDone={(r) => (setPending(null), setMsg(r), reload())} /> : null}
      {msg ? (
        <Card>
          <Text style={font.body}>{msg}</Text>
        </Card>
      ) : null}

      {tab === "Roster" ? (
        <>
          {team.loading && !t ? <Loading /> : null}
          {team.error ? <ErrorBox message={team.error} onRetry={team.reload} /> : null}
          {t ? (
            <>
              <Text style={font.sub}>
                {t.record} · week {t.week} projections
              </Text>
              <Card title="Starters">
                {t.starters.map((p) => (
                  <PlayerLine key={p.id} p={p} max={max} left={<Text style={[font.tiny, { width: 38 }]}>{(p.slot ?? p.pos).replace("SUPER_FLEX", "SFLX")}</Text>} />
                ))}
              </Card>
              <Card title="Bench">
                {t.bench.length ? t.bench.map((p) => <PlayerLine key={p.id} p={p} max={max} />) : <Text style={font.sub}>Nobody on the bench.</Text>}
              </Card>
              {t.ir.length ? (
                <Card title="Injured reserve">
                  {t.ir.map((p) => (
                    <PlayerLine key={p.id} p={p} />
                  ))}
                </Card>
              ) : null}
            </>
          ) : null}
        </>
      ) : (
        <>
          {lineup.loading && !l ? <Loading /> : null}
          {lineup.error ? <ErrorBox message={lineup.error} onRetry={lineup.reload} /> : null}
          {l ? (
            <>
              <Card title={`Week ${l.week}`}>
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <Stat label="Current" value={l.current} />
                  <Stat label="Best" value={l.best} accent />
                  <Stat label="Gain" value={l.best - l.current} sign />
                </View>
                {l.problems.map((p) => (
                  <Text key={p} style={[font.body, { color: C.bad }]}>
                    {p}
                  </Text>
                ))}
              </Card>
              <Card title="Best lineup">
                {l.slots.map((x, i) =>
                  x.player ? (
                    <PlayerLine
                      key={`${x.slot}${i}`}
                      p={x.player}
                      max={Math.max(1, ...l.slots.map((y) => y.player?.proj ?? 0))}
                      left={<Text style={[font.tiny, { width: 38 }]}>{x.slot.replace("SUPER_FLEX", "SFLX")}</Text>}
                    />
                  ) : (
                    <Text key={`${x.slot}${i}`} style={font.sub}>
                      {x.slot}: empty
                    </Text>
                  ),
                )}
              </Card>
              {l.changes.length ? (
                <Card title="Moves to make">
                  {l.changes.map((c) => (
                    <Text key={c.name} style={font.body}>
                      {c.name}: {c.from} → <Text style={{ color: c.to === "BN" ? C.sub : C.accent }}>{c.to}</Text>
                    </Text>
                  ))}
                  <Button
                    label={l.canSubmit ? "Set this lineup" : "Line it up"}
                    busy={busy}
                    onPress={async () => {
                      setBusy(true);
                      try {
                        const r = await api.proposeLineup(l.week);
                        setPending(r.pending);
                        if (!r.pending) setMsg(r.reply);
                      } catch (e: any) {
                        setMsg(e.message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  />
                  {!l.canSubmit ? <Text style={font.sub}>This platform doesn't take lineup changes from apps; Confirm opens its app for you to finish.</Text> : null}
                </Card>
              ) : (
                <Text style={font.sub}>Your best projected lineup is already in.</Text>
              )}
            </>
          ) : null}
        </>
      )}
    </Screen>
  );
}

function Stat({ label, value, accent, sign }: { label: string; value: number; accent?: boolean; sign?: boolean }) {
  return (
    <View style={{ alignItems: "center", flex: 1 }}>
      <Text style={[font.h2, accent && { color: C.accent }]}>
        {sign && value > 0 ? "+" : ""}
        {value.toFixed(1)}
      </Text>
      <Text style={font.tiny}>{label.toUpperCase()}</Text>
    </View>
  );
}

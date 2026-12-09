// Waiver picks: who on the wire beats your roster, who to drop, and a suggested bid.
// Claiming stages the move; it only goes through after Confirm.
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { api, type PendingMove, type WaiverRec } from "../../src/api";
import { C, font, space } from "../../src/theme";
import { Button, Card, ConfirmCard, ErrorBox, Loading, PlayerLine, Screen, Segmented, useData } from "../../src/ui";

const POS = ["All", "QB", "RB", "WR", "TE"] as const;

export default function Waivers() {
  const [pos, setPos] = useState<(typeof POS)[number]>("All");
  const { data, error, loading, reload } = useData(() => api.waivers(pos === "All" ? undefined : pos), [pos]);
  const [pending, setPending] = useState<PendingMove | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <Screen onRefresh={reload} refreshing={loading && !!data}>
      <Segmented value={pos} options={[...POS]} onChange={setPos} />
      {data?.faab != null ? <Text style={font.sub}>You have ${data.faab} FAAB left. Bids are a rule of thumb, not what others will bid.</Text> : null}
      {pending ? <ConfirmCard pending={pending} onDone={(r) => (setPending(null), setMsg(r), reload())} /> : null}
      {msg ? (
        <Card>
          <Text style={font.body}>{msg}</Text>
        </Card>
      ) : null}
      {loading && !data ? <Loading /> : null}
      {error ? <ErrorBox message={error} onRetry={reload} /> : null}
      {data?.recs.length === 0 ? <Text style={font.sub}>Nobody on the wire right now.</Text> : null}
      {data?.recs.map((r) => (
        <Rec
          key={r.id}
          r={r}
          canSubmit={data.canSubmit}
          onStaged={(p, reply) => {
            setPending(p);
            setMsg(p ? null : reply);
          }}
        />
      ))}
    </Screen>
  );
}

function Rec({ r, canSubmit, onStaged }: { r: WaiverRec; canSubmit: boolean; onStaged: (p: PendingMove | null, reply: string) => void }) {
  const [bid, setBid] = useState(r.bid != null ? String(r.bid) : "");
  const [busy, setBusy] = useState(false);
  const upgrade = r.upgrade > 0.3;
  return (
    <Card>
      <PlayerLine
        p={r}
        right={
          <View style={{ alignItems: "flex-end" }}>
            <Text style={[font.num, { color: upgrade ? C.accent : C.sub }]}>
              {r.upgrade > 0 ? "+" : ""}
              {r.upgrade.toFixed(1)}
            </Text>
            <Text style={font.tiny}>PTS/WK</Text>
          </View>
        }
      />
      <Text style={font.sub}>{r.why}</Text>
      {upgrade ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space(2) }}>
          <Text style={[font.body, { flex: 1 }]} numberOfLines={1}>
            {r.drop ? `Drop ${r.drop.name}` : "No drop needed"}
          </Text>
          {r.bid != null ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Text style={font.sub}>$</Text>
              <TextInput
                value={bid}
                onChangeText={(t) => setBid(t.replace(/[^0-9]/g, ""))}
                keyboardType="number-pad"
                style={{ color: C.text, borderWidth: 1, borderColor: C.line, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, minWidth: 44, textAlign: "center" }}
              />
            </View>
          ) : null}
          <Button
            label={canSubmit ? "Claim" : "Line up"}
            busy={busy}
            onPress={async () => {
              setBusy(true);
              try {
                const res = await api.claim([r.name], r.drop ? [r.drop.name] : [], bid ? Number(bid) : null);
                onStaged(res.pending, res.reply);
              } catch (e: any) {
                onStaged(null, e.message);
              } finally {
                setBusy(false);
              }
            }}
          />
        </View>
      ) : null}
    </Card>
  );
}

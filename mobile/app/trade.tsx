// Trade analyzer: build a deal, see how it scores, and (on Yahoo) send it after Confirm.
import { Stack } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { api, type PendingMove, type PlayerRow, type TradeView } from "../src/api";
import { C, font, space } from "../src/theme";
import { Button, Card, ConfirmCard, ErrorBox, PosChip, Screen, Segmented } from "../src/ui";

type Found = PlayerRow & { ownedBy: string | null; mine: boolean };
type Verdict = "good" | "good_but_lopsided" | "even" | "bad";

const VERDICT: Record<Verdict, { label: string; color: string }> = {
  good: { label: "Good for you", color: C.good },
  good_but_lopsided: { label: "Good for you, hard to get accepted", color: C.warn },
  even: { label: "About even", color: C.link },
  bad: { label: "Bad for you", color: C.bad },
};

export default function Trade() {
  const [tab, setTab] = useState<"Build" | "Ideas">("Build");
  const [give, setGive] = useState<Found[]>([]);
  const [get, setGet] = useState<Found[]>([]);
  const [result, setResult] = useState<{ verdict: Verdict; trade: TradeView } | null>(null);
  const [ideas, setIdeas] = useState<TradeView[] | null>(null);
  const [pending, setPending] = useState<PendingMove | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"eval" | "send" | "ideas" | null>(null);

  useEffect(() => setResult(null), [give, get]);

  async function evaluate() {
    setBusy("eval");
    setError(null);
    try {
      setResult(await api.evaluate(give.map((p) => p.name), get.map((p) => p.name)));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: "Trade analyzer" }} />
      <Segmented
        value={tab}
        options={["Build", "Ideas"]}
        onChange={(t) => {
          setTab(t);
          if (t === "Ideas" && !ideas) {
            setBusy("ideas");
            api
              .tradeIdeas()
              .then((r) => setIdeas(r.trades))
              .catch((e) => setError(e.message))
              .finally(() => setBusy(null));
          }
        }}
      />
      {pending ? <ConfirmCard pending={pending} onDone={(r) => (setPending(null), setMsg(r ?? "Cancelled. Nothing was sent."))} /> : null}
      {msg ? (
        <Card>
          <Text style={font.body}>{msg}</Text>
        </Card>
      ) : null}
      {error ? <ErrorBox message={error} /> : null}

      {tab === "Build" ? (
        <>
          <Side title="You give" players={give} onChange={setGive} mine />
          <Side title="You get" players={get} onChange={setGet} />
          <Button label="Analyze trade" disabled={!give.length || !get.length} busy={busy === "eval"} onPress={evaluate} />
          {result ? (
            <TradeCard
              t={result.trade}
              verdict={result.verdict}
              action={
                <Button
                  label="Send this offer"
                  kind="ghost"
                  busy={busy === "send"}
                  onPress={async () => {
                    setBusy("send");
                    try {
                      const r = await api.proposeTrade(give.map((p) => p.name), get.map((p) => p.name), result.trade.partner);
                      setPending(r.pending);
                      if (!r.pending) setMsg(r.reply);
                    } catch (e: any) {
                      setError(e.message);
                    } finally {
                      setBusy(null);
                    }
                  }}
                />
              }
            />
          ) : null}
        </>
      ) : (
        <>
          {busy === "ideas" ? <Text style={font.sub}>Looking around the league…</Text> : null}
          {ideas?.length === 0 ? <Text style={font.sub}>No trades that help both sides right now.</Text> : null}
          {ideas?.map((t, i) => (
            <TradeCard key={i} t={t} />
          ))}
        </>
      )}
    </Screen>
  );
}

function Side({ title, players, onChange, mine }: { title: string; players: Found[]; onChange: (p: Found[]) => void; mine?: boolean }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) return setFound([]);
    const t = setTimeout(() => {
      api
        .search(q.trim())
        .then((r) => setFound(r.players.filter((p) => (mine ? p.mine : !!p.ownedBy && !p.mine)).slice(0, 6)))
        .catch(() => setFound([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q, mine]);
  return (
    <Card title={title}>
      {players.map((p) => (
        <View key={p.id} style={{ flexDirection: "row", alignItems: "center", gap: space(2) }}>
          <PosChip pos={p.pos} />
          <Text style={[font.body, { flex: 1 }]}>{p.name}</Text>
          {!mine && p.ownedBy ? <Text style={font.sub}>{p.ownedBy}</Text> : null}
          <Pressable onPress={() => onChange(players.filter((x) => x.id !== p.id))}>
            <Text style={{ color: C.bad, fontWeight: "700" }}>✕</Text>
          </Pressable>
        </View>
      ))}
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder={mine ? "Add one of your players" : "Add a player from another team"}
        placeholderTextColor={C.faint}
        autoCorrect={false}
        style={{ color: C.text, backgroundColor: C.cardHi, borderRadius: 10, padding: space(2.5) }}
      />
      {found.map((p) => (
        <Pressable
          key={p.id}
          onPress={() => {
            if (!players.some((x) => x.id === p.id)) onChange([...players, p]);
            setQ("");
          }}
          style={{ flexDirection: "row", gap: space(2), alignItems: "center", paddingVertical: 4 }}
        >
          <PosChip pos={p.pos} />
          <Text style={font.body}>{p.name}</Text>
          <Text style={font.sub}>{mine ? "" : p.ownedBy}</Text>
        </Pressable>
      ))}
    </Card>
  );
}

function TradeCard({ t, verdict, action }: { t: TradeView; verdict?: Verdict; action?: React.ReactNode }) {
  const v = verdict ? VERDICT[verdict] : null;
  // Fairness is 0..1 where 1 is even; show it as a meter.
  const fair = Math.max(0, Math.min(1, t.market_fairness));
  return (
    <Card title={`With ${t.partner}`}>
      {v ? <Text style={[font.h2, { color: v.color }]}>{v.label}</Text> : null}
      <View style={{ flexDirection: "row", gap: space(3) }}>
        <Col label="You give" ps={t.you_give} />
        <Col label="You get" ps={t.you_get} />
      </View>
      <View style={{ gap: 4 }}>
        <Text style={font.tiny}>HOW EVEN THE MARKET SEES IT</Text>
        <View style={{ height: 6, backgroundColor: C.cardHi, borderRadius: 3 }}>
          <View style={{ width: `${fair * 100}%`, height: 6, borderRadius: 3, backgroundColor: fair > 0.8 ? C.good : fair > 0.6 ? C.warn : C.bad }} />
        </View>
      </View>
      <Text style={font.body}>
        Value change for you: <Text style={{ color: t.your_value_gain >= 0 ? C.good : C.bad, fontWeight: "700" }}>{t.your_value_gain >= 0 ? "+" : ""}{t.your_value_gain.toFixed(0)}</Text>
        {t.your_proj_pts_per_week != null ? `  ·  ${t.your_proj_pts_per_week >= 0 ? "+" : ""}${t.your_proj_pts_per_week.toFixed(1)} pts/wk` : ""}
      </Text>
      {[...(t.outlook ?? []), ...(t.notes ?? [])].map((n) => (
        <Text key={n} style={font.sub}>
          {n}
        </Text>
      ))}
      {action}
    </Card>
  );
}

function Col({ label, ps }: { label: string; ps: TradeView["you_give"] }) {
  return (
    <View style={{ flex: 1, gap: 6 }}>
      <Text style={font.tiny}>{label.toUpperCase()}</Text>
      {ps.map((p) => (
        <View key={p.name} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <PosChip pos={p.pos} />
          <Text style={font.body} numberOfLines={1}>
            {p.name}
          </Text>
        </View>
      ))}
    </View>
  );
}

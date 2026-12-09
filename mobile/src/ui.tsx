// Shared pieces: cards, player rows, projection bars, the confirm card for moves,
// and a small data hook with pull-to-refresh.
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, type ViewStyle } from "react-native";
import { api, type PendingMove, type PlayerRow } from "./api";
import { C, POS_COLOR, font, space } from "./theme";

export function useData<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);
  const run = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const d = await load();
      if (alive.current) setData(d);
    } catch (e: any) {
      if (alive.current) setError(e?.message ?? String(e));
    } finally {
      if (alive.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    alive.current = true;
    run();
    return () => {
      alive.current = false;
    };
  }, [run]);
  return { data, error, loading, reload: run, setData };
}

export function Screen({ children, onRefresh, refreshing = false }: { children: ReactNode; onRefresh?: () => void; refreshing?: boolean }) {
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: C.bg }}
      contentContainerStyle={{ padding: space(4), gap: space(3), paddingBottom: space(12) }}
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.accent} /> : undefined}
    >
      {children}
    </ScrollView>
  );
}

export function Card({ children, style, title, right }: { children?: ReactNode; style?: ViewStyle; title?: string; right?: ReactNode }) {
  return (
    <View style={[s.card, style]}>
      {title ? (
        <View style={s.cardHead}>
          <Text style={font.tiny}>{title.toUpperCase()}</Text>
          {right}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function PosChip({ pos }: { pos: string }) {
  const color = POS_COLOR[pos] ?? C.faint;
  return (
    <View style={[s.chip, { borderColor: color }]}>
      <Text style={[s.chipText, { color }]}>{pos}</Text>
    </View>
  );
}

export function InjuryTag({ status }: { status: string | null }) {
  if (!status) return null;
  const bad = /out|ir|doubtful|sus/i.test(status);
  return <Text style={[s.inj, { color: bad ? C.bad : C.warn }]}>{status.slice(0, 1).toUpperCase() === "Q" ? "Q" : status.toUpperCase().slice(0, 3)}</Text>;
}

/** A thin bar for a projection, scaled against the best in the list. */
export function ProjBar({ value, max }: { value: number | null; max: number }) {
  const pct = value == null || max <= 0 ? 0 : Math.max(0.03, Math.min(1, value / max));
  return (
    <View style={s.barTrack}>
      <View style={[s.barFill, { width: `${pct * 100}%` }]} />
    </View>
  );
}

export function PlayerLine({ p, max, left, right, onPress }: { p: PlayerRow; max?: number; left?: ReactNode; right?: ReactNode; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [s.row, pressed && { opacity: 0.7 }]}>
      {left}
      <PosChip pos={p.pos} />
      <View style={{ flex: 1, gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={font.h3} numberOfLines={1}>
            {p.name}
          </Text>
          <InjuryTag status={p.injury} />
        </View>
        <Text style={font.sub} numberOfLines={1}>
          {[p.nfl, p.opp].filter(Boolean).join("  ")}
        </Text>
        {max ? <ProjBar value={p.proj} max={max} /> : null}
      </View>
      {right ?? (
        <View style={{ alignItems: "flex-end" }}>
          <Text style={font.num}>{p.proj != null ? p.proj.toFixed(1) : "–"}</Text>
          <Text style={font.tiny}>PROJ</Text>
        </View>
      )}
    </Pressable>
  );
}

export function Button({ label, onPress, kind = "primary", disabled, busy }: { label: string; onPress: () => void; kind?: "primary" | "ghost" | "danger"; disabled?: boolean; busy?: boolean }) {
  const bg = kind === "primary" ? C.accent : kind === "danger" ? C.bad : "transparent";
  const fg = kind === "primary" ? "#06281A" : kind === "danger" ? "#2A0A0D" : C.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [s.btn, { backgroundColor: bg, borderColor: kind === "ghost" ? C.line : bg, opacity: disabled ? 0.4 : pressed ? 0.8 : 1 }]}
    >
      {busy ? <ActivityIndicator color={fg} /> : <Text style={[s.btnText, { color: fg }]}>{label}</Text>}
    </Pressable>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: T[]; onChange: (v: T) => void }) {
  return (
    <View style={s.seg}>
      {options.map((o) => (
        <Pressable key={o} onPress={() => onChange(o)} style={[s.segItem, o === value && s.segOn]}>
          <Text style={[s.segText, o === value && { color: C.bg }]}>{o}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Loading() {
  return (
    <View style={{ padding: space(10), alignItems: "center" }}>
      <ActivityIndicator color={C.accent} />
    </View>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Card>
      <Text style={[font.body, { color: C.bad }]}>{message}</Text>
      {onRetry ? <Button label="Try again" kind="ghost" onPress={onRetry} /> : null}
    </Card>
  );
}

/**
 * The only way a move happens: the server stages it with a code, this card shows
 * exactly what it is, and nothing is sent until the owner taps Confirm.
 */
export function ConfirmCard({ pending, note, onDone }: { pending: PendingMove; note?: string; onDone: (reply: string | null) => void }) {
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  const [left, setLeft] = useState(Math.max(0, pending.expiresAt - Date.now()));
  useEffect(() => {
    const t = setInterval(() => setLeft(Math.max(0, pending.expiresAt - Date.now())), 1000);
    return () => clearInterval(t);
  }, [pending.expiresAt]);
  const expired = left <= 0;
  const mins = Math.floor(left / 60000);
  const secs = Math.floor((left % 60000) / 1000);
  const kind = pending.kind === "add_drop" ? "Waiver claim" : pending.kind === "trade" ? "Trade offer" : "Lineup change";
  return (
    <View style={s.confirm}>
      <Text style={[font.tiny, { color: C.warn }]}>{kind.toUpperCase()} · NEEDS YOUR OK</Text>
      <Text style={font.h3}>{pending.summary}</Text>
      {note ? <Text style={font.sub}>{note}</Text> : null}
      <Text style={font.sub}>{expired ? "This expired. Line it up again." : `Expires in ${mins}:${String(secs).padStart(2, "0")}`}</Text>
      <View style={{ flexDirection: "row", gap: space(2) }}>
        <View style={{ flex: 1 }}>
          <Button
            label="Confirm"
            disabled={expired}
            busy={busy === "yes"}
            onPress={async () => {
              setBusy("yes");
              try {
                const r = await api.confirm(pending.code);
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                onDone(r.reply);
              } catch (e: any) {
                onDone(e?.message ?? "Couldn't confirm.");
              } finally {
                setBusy(null);
              }
            }}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            label="Cancel"
            kind="ghost"
            busy={busy === "no"}
            onPress={async () => {
              setBusy("no");
              await api.cancel().catch(() => {});
              setBusy(null);
              onDone(null);
            }}
          />
        </View>
      </View>
    </View>
  );
}

export const s = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 16, padding: space(4), gap: space(3), borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  cardHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  chip: { borderWidth: 1.5, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 2, minWidth: 34, alignItems: "center" },
  chipText: { fontSize: 11, fontWeight: "800" },
  inj: { fontSize: 11, fontWeight: "800" },
  barTrack: { height: 4, backgroundColor: C.cardHi, borderRadius: 2, overflow: "hidden" },
  barFill: { height: 4, backgroundColor: C.accent, borderRadius: 2 },
  row: { flexDirection: "row", alignItems: "center", gap: space(3), paddingVertical: space(2) },
  btn: { borderRadius: 12, paddingVertical: 12, paddingHorizontal: 16, alignItems: "center", borderWidth: 1 },
  btnText: { fontSize: 15, fontWeight: "700" },
  seg: { flexDirection: "row", backgroundColor: C.card, borderRadius: 10, padding: 3, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  segItem: { flex: 1, paddingVertical: 7, borderRadius: 8, alignItems: "center" },
  segOn: { backgroundColor: C.accent },
  segText: { color: C.sub, fontWeight: "700", fontSize: 13 },
  confirm: { backgroundColor: "#211A0C", borderColor: C.warn, borderWidth: 1, borderRadius: 16, padding: space(4), gap: space(2) },
});

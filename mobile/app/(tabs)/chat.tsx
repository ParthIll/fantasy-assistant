// Ask anything: the same assistant as texting, in the app. Moves it lines up show a
// Confirm card; nothing is sent until you tap it.
import { useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View, type ScrollViewInstance } from "react-native";
import { api, type PendingMove } from "../../src/api";
import { C, font, space } from "../../src/theme";
import { ConfirmCard } from "../../src/ui";

interface Msg {
  from: "me" | "bot";
  text: string;
}

const STARTERS = ["Who should I start at flex?", "Any waiver pickups?", "Is my lineup right?", "What do I need to do this week?", "How's my playoff schedule?"];

export default function Chat() {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingMove | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);

  async function send(t: string) {
    const q = t.trim();
    if (!q || busy) return;
    setText("");
    setMsgs((m) => [...m, { from: "me", text: q }]);
    setBusy(true);
    try {
      const r = await api.chat(q);
      setMsgs((m) => [...m, { from: "bot", text: r.reply }]);
      setPending(r.pending);
    } catch (e: any) {
      setMsgs((m) => [...m, { from: "bot", text: e.message }]);
    } finally {
      setBusy(false);
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      <ScrollView ref={scroll} contentContainerStyle={{ padding: space(4), gap: space(3) }}>
        {msgs.length === 0 ? (
          <View style={{ gap: space(2) }}>
            <Text style={font.sub}>Ask about your team in your own words. A few to try:</Text>
            {STARTERS.map((s) => (
              <Pressable key={s} onPress={() => send(s)} style={{ borderWidth: 1, borderColor: C.line, borderRadius: 12, padding: space(3) }}>
                <Text style={font.body}>{s}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {msgs.map((m, i) => (
          <View
            key={i}
            style={{
              alignSelf: m.from === "me" ? "flex-end" : "flex-start",
              maxWidth: "88%",
              backgroundColor: m.from === "me" ? C.accentDim : C.card,
              borderRadius: 14,
              padding: space(3),
            }}
          >
            <Text style={font.body} selectable>
              {m.text}
            </Text>
          </View>
        ))}
        {busy ? <Text style={font.sub}>Thinking…</Text> : null}
        {pending ? (
          <ConfirmCard
            pending={pending}
            onDone={(r) => {
              setPending(null);
              setMsgs((m) => [...m, { from: "bot", text: r ?? "Cancelled. Nothing was sent." }]);
            }}
          />
        ) : null}
      </ScrollView>
      <View style={{ flexDirection: "row", gap: space(2), padding: space(3), borderTopWidth: 1, borderColor: C.line, backgroundColor: C.bg }}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Ask about your team"
          placeholderTextColor={C.faint}
          onSubmitEditing={() => send(text)}
          returnKeyType="send"
          style={{ flex: 1, color: C.text, backgroundColor: C.card, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10, fontSize: 15 }}
        />
        <Pressable onPress={() => send(text)} disabled={busy || !text.trim()} style={{ justifyContent: "center", paddingHorizontal: 8, opacity: busy || !text.trim() ? 0.4 : 1 }}>
          <Text style={{ color: C.accent, fontWeight: "800", fontSize: 16 }}>Send</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

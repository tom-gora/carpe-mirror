import { useCallback, useEffect, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemeToggle } from '@/components/theme-toggle';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { addNote, listNotesForDay, localDayBounds, type Note } from '@/data/notes';
import { debug } from '@/data/debug';
import { useTheme } from '@/hooks/use-theme';

function formatTime(ts: number): string {
  const date = new Date(ts);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatDate(date: Date): string {
  return date.toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

export default function HomeScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  const [notes, setNotes] = useState<Note[]>([]);
  const [draft, setDraft] = useState('');

  const refresh = useCallback(async () => {
    const { from, to } = localDayBounds();
    setNotes(await listNotesForDay(from, to));
  }, []);

  useEffect(() => {
    // The database read is async, so this does not setState synchronously
    // during render. The flag guards against setting state after unmount.
    let cancelled = false;

    (async () => {
      const { from, to } = localDayBounds();
      const loaded = await listNotesForDay(from, to);
      if (!cancelled) setNotes(loaded);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const onAdd = useCallback(async () => {
    const body = draft.trim();
    if (body.length === 0) return;

    const note = await addNote(body);
    debug.logValues('local', 'wrote note', { id: note.id, ts: note.ts });
    setDraft('');
    await refresh();
  }, [draft, refresh]);

  const onClear = useCallback(() => {
    setDraft('');
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: Note }) => (
      <View style={styles.row}>
        <ThemedText style={styles.timestamp}>{formatTime(item.ts)}</ThemedText>
        <ThemedText style={styles.body}>{item.body}</ThemedText>
      </View>
    ),
    []
  );

  return (
    <ThemedView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={[styles.header, { paddingTop: insets.top + Spacing.three }]}>
          <ThemeToggle />
          <ThemedText type="subtitle">{formatDate(new Date())}</ThemedText>
        </View>

        {/*
          Newest at the bottom, just above the input.

          The data layer returns notes oldest-first (the natural chronological
          order). `inverted` flips the list vertically, so the first item
          renders at the bottom and the list opens anchored there. Feeding it
          newest-first therefore puts the newest entry directly above the input
          box, with older notes extending upward as you scroll back.
        */}
        <FlatList
          style={styles.flex}
          data={[...notes].reverse()}
          inverted
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listContent}
        />

        <View
          style={[
            styles.composer,
            {
              borderTopColor: theme.backgroundElement,
              paddingBottom: insets.bottom + Spacing.two,
            },
          ]}
        >
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: theme.backgroundElement,
                color: theme.text,
              },
            ]}
            placeholder="what are you doing right now?"
            placeholderTextColor={theme.textSecondary}
            value={draft}
            onChangeText={setDraft}
            multiline
          />
          <View style={styles.buttons}>
            <Pressable
              style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
              onPress={onClear}
            >
              <ThemedText themeColor="textSecondary">Clear</ThemedText>
            </Pressable>
            <Pressable
              style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
              onPress={onAdd}
            >
              <ThemedText type="linkPrimary">Add</ThemedText>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  header: {
    paddingHorizontal: Spacing.three,
    paddingBottom: Spacing.two,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  listContent: {
    paddingHorizontal: Spacing.three,
    paddingBottom: Spacing.two,
    gap: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.two,
    alignItems: 'flex-start',
  },
  timestamp: {
    fontSize: 14,
    lineHeight: 22,
    fontVariant: ['tabular-nums'],
    opacity: 0.6,
    minWidth: 44,
  },
  body: {
    flex: 1,
    fontSize: 16,
    lineHeight: 22,
  },
  composer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
    gap: Spacing.two,
  },
  input: {
    minHeight: 72,
    maxHeight: 140,
    borderRadius: Spacing.two,
    padding: Spacing.two,
    fontSize: 16,
    lineHeight: 22,
    textAlignVertical: 'top',
  },
  buttons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: Spacing.two,
  },
  button: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
  },
  buttonPressed: {
    opacity: 0.5,
  },
});

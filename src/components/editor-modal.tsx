/**
 * A Material 3 dialog that collects a single string value.
 *
 * The dialog, the text field, and the buttons are all real Compose
 * components — all from `@expo/ui`, all following the device's Material
 * You palette.
 *
 * The owning screen owns the *truth* — this component only owns its draft
 * text and its busy/error UI. The `apply` callback runs the parent's
 * verify-and-save flow and reports back via thrown errors.
 */

import { useState } from "react";

import {
  BasicAlertDialog,
  Button,
  Column,
  Host,
  OutlinedButton,
  Row,
  Spacer,
  Surface,
  Text,
  TextField,
  useNativeState,
} from "@expo/ui/jetpack-compose";
import {
  clip,
  fillMaxWidth,
  padding,
  Shapes,
  weight,
  width,
} from "@expo/ui/jetpack-compose/modifiers";

import { useThemeContext } from "@/components/theme-provider";

export type EditorModalProps = {
  visible: boolean;
  title: string;
  initialValue: string;
  placeholder?: string;
  confirmLabel?: string;
  /**
   * Runs the parent's verify-and-save flow. Throw to surface an error in
   * the modal; resolve to dismiss.
   */
  apply: (next: string) => Promise<void>;
  onDismiss: () => void;
};

// Material 3 dialog metrics. The surface uses a 28dp corner radius — the
// spec value for the `Dialog`'s elevated surface container.
const DIALOG_CORNER_RADIUS = 28;
const DIALOG_PADDING = 24;
const CONTENT_GAP = 16;
const BUTTON_GAP = 8;

export function EditorModal({
  visible,
  title,
  initialValue,
  placeholder,
  confirmLabel = "Restart to apply",
  apply,
  onDismiss,
}: EditorModalProps) {
  const { scheme } = useThemeContext();
  // The native state backs the Compose text field. The React `text` mirrors
  // it for the dirty check, the busy label, and the apply payload.
  const nativeText = useNativeState(initialValue);
  const [text, setText] = useState(initialValue);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Draft state is initialised from `initialValue` on mount. The parent
  // remounts this component on each open by gating the render with `open`,
  // which gives a fresh draft without a reset effect.

  const dirty = text.trim() !== initialValue.trim();

  const onCancel = () => {
    if (busy) return;
    onDismiss();
  };

  const onConfirm = async () => {
    if (busy || !dirty) return;
    setBusy(true);
    setError(null);
    try {
      await apply(text.trim());
      onDismiss();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setBusy(false);
    }
  };

  if (!visible) return null;

  return (
    <Host colorScheme={scheme} matchContents>
      <BasicAlertDialog
        onDismissRequest={onCancel}
        properties={{
          dismissOnBackPress: !busy,
          dismissOnClickOutside: !busy,
          usePlatformDefaultWidth: true,
          decorFitsSystemWindows: true,
        }}
      >
        <Surface
          tonalElevation={6}
          modifiers={[clip(Shapes.RoundedCorner(DIALOG_CORNER_RADIUS))]}
        >
          <Column
            modifiers={[
              padding(
                DIALOG_PADDING,
                DIALOG_PADDING,
                DIALOG_PADDING,
                DIALOG_PADDING,
              ),
            ]}
            verticalArrangement={{ spacedBy: CONTENT_GAP }}
          >
            <TextField
              value={nativeText}
              onValueChange={(next) => {
                setText(next);
                if (error !== null) setError(null);
              }}
              autoFocus
              enabled={!busy}
              isError={error !== null}
              keyboardOptions={{
                keyboardType: "uri",
                imeAction: "done",
                autoCorrectEnabled: false,
                capitalization: "none",
              }}
              modifiers={[fillMaxWidth()]}
              colors={{
                // Transparent so the dialog surface shows through; only
                // the bottom indicator line stays visible.
                focusedContainerColor: "transparent",
                unfocusedContainerColor: "transparent",
                disabledContainerColor: "transparent",
                errorContainerColor: "transparent",
              }}
            >
              <TextField.Label>
                <Text>{title}</Text>
              </TextField.Label>
              {placeholder !== undefined && (
                <TextField.Placeholder>
                  <Text>{placeholder}</Text>
                </TextField.Placeholder>
              )}
              {error !== null && (
                <TextField.SupportingText>
                  <Text>{error}</Text>
                </TextField.SupportingText>
              )}
            </TextField>

            <Row verticalAlignment="center">
              <Spacer modifiers={[weight(1)]} />
              <OutlinedButton onClick={onCancel} enabled={!busy}>
                <Text>Cancel</Text>
              </OutlinedButton>
              <Spacer modifiers={[width(BUTTON_GAP)]} />
              <Button onClick={() => void onConfirm()} enabled={dirty && !busy}>
                <Text>{busy ? "Checking…" : confirmLabel}</Text>
              </Button>
            </Row>
          </Column>
        </Surface>
      </BasicAlertDialog>
    </Host>
  );
}

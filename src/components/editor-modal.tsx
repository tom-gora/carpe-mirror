// SRC:
// https://docs.expo.dev/versions/latest/sdk/ui/jetpack-compose/basicalertdialog/
// NOTE: custom-filled and styled to look just like native modals of modern android that can be observed
// in say developer settings. for more native feel.
//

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
  // runs parent's verify-and-save flow, throw to show error inline, resolve to dismiss
  apply: (next: string) => Promise<void>;
  onDismiss: () => void;
};

// material 3 dialog metrics, 28dp is the spec value for elevated surface container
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
  // native state backs the compose text field, react text mirrors it for dirty check and apply payload
  const nativeText = useNativeState(initialValue);
  const [text, setText] = useState(initialValue);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // draft inits from initialValue on mount, parent remounts on each open so fresh draft comes for free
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
              colors={{
                // transparent so dialog surface shows through, only the bottom indicator line stays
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

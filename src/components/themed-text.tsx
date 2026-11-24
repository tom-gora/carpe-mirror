import { Platform, StyleSheet, Text, type TextProps } from "react-native";

import { Fonts, ThemeColor } from "@/constants/theme";
import { Typography } from "@/constants/typography";
import { useTheme } from "@/hooks/use-theme";

export type ThemedTextProps = TextProps & {
  type?:
    | "default"
    | "title"
    | "small"
    | "smallBold"
    | "subtitle"
    | "link"
    | "linkPrimary"
    | "code";
  themeColor?: ThemeColor;
};

export function ThemedText({
  style,
  type = "default",
  themeColor,
  ...rest
}: ThemedTextProps) {
  const theme = useTheme();

  // overrides text colour with theme accent
  // applied through js because getting theme through js hook
  const color =
    type === "linkPrimary" ? theme.primary : theme[themeColor ?? "text"];

  return <Text style={[{ color }, styles[type], style]} {...rest} />;
}

const styles = StyleSheet.create({
  small: {
    ...Typography.small,
    fontWeight: 500,
  },
  smallBold: {
    ...Typography.small,
    fontWeight: 700,
  },
  default: {
    ...Typography.body,
    fontWeight: 500,
  },
  title: {
    ...Typography.display,
    fontWeight: 600,
  },
  subtitle: {
    ...Typography.title,
    fontWeight: 600,
  },
  link: {
    ...Typography.small,
  },
  linkPrimary: {
    ...Typography.small,
    fontWeight: 500,
  },
  code: {
    fontFamily: Fonts.mono,
    fontWeight: Platform.select({ android: 700 }) ?? 500,
    ...Typography.code,
  },
});

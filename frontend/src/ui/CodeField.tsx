// One input for an emailed code (S10 R8.4, D19): a text input with a numeric keyboard, so a leading zero survives,
// and one-time-code autofill, so paste and the OS code suggestion fill it in one go.
import { TextField, type TextFieldProps } from "./TextField";

export type CodeFieldProps = Omit<TextFieldProps, "type" | "inputMode" | "autoComplete">;

export function CodeField(props: CodeFieldProps) {
  return <TextField {...props} type="text" inputMode="numeric" autoComplete="one-time-code" />;
}

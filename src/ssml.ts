// A deliberately small SSML subset: self-closing breaks with a quoted time.
// Reuse inline cues so normalization and chunking share the same pause policy.
export function ssmlBreaksToCues(text: string): string {
  return text.replace(
    /<break\s+time\s*=\s*(["'])(\d+(?:\.\d+)?|\.\d+)(ms|s)\1\s*\/>/g,
    (_match, _quote: string, value: string, unit: string) =>
      ` [pause ${value.startsWith(".") ? `0${value}` : value}${unit}] `,
  );
}

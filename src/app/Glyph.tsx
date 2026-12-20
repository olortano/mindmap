interface GlyphProps {
  readonly className?: string;
  readonly children: string;
}

export function Glyph({ className = '', children }: GlyphProps) {
  return (
    <span aria-hidden="true" className={`glyph ${className}`.trimEnd()}>
      {children}
    </span>
  );
}

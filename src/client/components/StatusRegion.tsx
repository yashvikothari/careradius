interface Props {
  message: string;
}

/** Polite live region. Keep it mounted so changes are announced. */
export function StatusRegion({ message }: Props) {
  return (
    <div aria-live="polite" role="status" className="status-region" title={message || undefined}>
      {message}
    </div>
  );
}
